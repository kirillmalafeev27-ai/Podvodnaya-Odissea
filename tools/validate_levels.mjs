import fs from "node:fs";
import path from "node:path";

const levelsDir = process.argv[2];
const manifestPath = process.argv[3];
const reportPath = process.argv[4];

if (!levelsDir || !manifestPath || !reportPath) {
  throw new Error(
    "Usage: node validate_levels.mjs <levels_dir> <manifest_json> <report_json>",
  );
}

function readGlb(filePath) {
  const buffer = fs.readFileSync(filePath);
  const magic = buffer.toString("utf8", 0, 4);
  const version = buffer.readUInt32LE(4);
  const declaredLength = buffer.readUInt32LE(8);
  const jsonLength = buffer.readUInt32LE(12);
  const jsonType = buffer.toString("utf8", 16, 20);
  const gltf = JSON.parse(buffer.toString("utf8", 20, 20 + jsonLength).trim());
  return { buffer, magic, version, declaredLength, jsonType, gltf };
}

const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
const expectedFiles = [
  manifest.exterior.file,
  ...manifest.locations.map((location) => location.interior_file),
];
const expectedSet = new Set(expectedFiles);
const allowedAncillaryFiles = new Set(["gameplay_assets.glb"]);
const actualFiles = fs
  .readdirSync(levelsDir)
  .filter((name) => name.toLowerCase().endsWith(".glb"))
  .sort();

const portalRequirements = new Map();
portalRequirements.set(
  manifest.exterior.file,
  [
    "SPAWN__PLAYER_START",
    ...manifest.locations.flatMap((location) => [
      location.exterior_portal,
      location.exterior_return_spawn,
    ]),
  ],
);
for (const location of manifest.locations) {
  portalRequirements.set(location.interior_file, [
    location.interior_entry_spawn,
    location.interior_exit_portal,
  ]);
}

const results = [];

for (const name of actualFiles.filter((file) => expectedSet.has(file))) {
  const filePath = path.join(levelsDir, name);
  const { buffer, magic, version, declaredLength, jsonType, gltf } =
    readGlb(filePath);
  const nodes = gltf.nodes ?? [];
  const meshes = gltf.meshes ?? [];
  const nodeNames = new Set(nodes.map((node) => node.name).filter(Boolean));
  const missingMarkers = (portalRequirements.get(name) ?? []).filter(
    (required) => !nodeNames.has(required),
  );
  const portalNodes = nodes.filter(
    (node) => node.extras?.kind === "level_portal",
  );
  const spawnNodes = nodes.filter(
    (node) => node.extras?.kind === "player_spawn",
  );
  const moduleNodes = nodes.filter((node) => node.extras?.module_key);
  const sourceFiles = moduleNodes
    .map((node) => node.extras?.source_glb ?? "")
    .filter(Boolean);
  const glassBiomePresent = sourceFiles.some((source) =>
    source.includes("Glass_Biomes"),
  );

  const meshRefsByModule = new Map();
  for (const node of moduleNodes) {
    const key = node.extras.module_key;
    if (!meshRefsByModule.has(key)) meshRefsByModule.set(key, new Set());
    if (Number.isInteger(node.mesh)) meshRefsByModule.get(key).add(node.mesh);
  }
  const nonSharedModules = [...meshRefsByModule.entries()]
    .filter(([, refs]) => refs.size > 1)
    .map(([key, refs]) => ({ key, meshRefs: [...refs] }));

  const primitiveCount = meshes.reduce(
    (sum, mesh) => sum + (mesh.primitives?.length ?? 0),
    0,
  );
  const materialPrimitives = meshes.reduce(
    (sum, mesh) =>
      sum +
      (mesh.primitives ?? []).filter((primitive) =>
        Number.isInteger(primitive.material),
      ).length,
    0,
  );
  const dracoPrimitives = meshes.reduce(
    (sum, mesh) =>
      sum +
      (mesh.primitives ?? []).filter((primitive) =>
        Object.hasOwn(
          primitive.extensions ?? {},
          "KHR_draco_mesh_compression",
        ),
      ).length,
    0,
  );

  const isExterior = name === manifest.exterior.file;
  const hasTerrain = nodeNames.has("TERRAIN__SEAFLOOR");
  const containsWrongLevelGeometry = isExterior
    ? nodes.some((node) => node.name?.startsWith("LEVEL_ROOT__") &&
        node.name.includes("INTERIOR"))
    : hasTerrain || nodes.some((node) => node.name?.startsWith("LOCATION__"));

  const rootNode = nodes.find((node) => node.name?.startsWith("LEVEL_ROOT__"));
  const extrasPreserved =
    Boolean(rootNode?.extras?.level_id) &&
    portalNodes.every(
      (node) =>
        node.extras?.target_level &&
        node.extras?.target_spawn &&
        node.extras?.loading_screen === true,
    );
  const expectedPortals = isExterior ? manifest.locations.length : 1;
  const expectedSpawns = isExterior ? manifest.locations.length + 1 : 1;

  const valid =
    magic === "glTF" &&
    version === 2 &&
    declaredLength === buffer.length &&
    jsonType === "JSON" &&
    expectedSet.has(name) &&
    missingMarkers.length === 0 &&
    portalNodes.length === expectedPortals &&
    spawnNodes.length === expectedSpawns &&
    extrasPreserved &&
    !glassBiomePresent &&
    nonSharedModules.length === 0 &&
    primitiveCount > 0 &&
    materialPrimitives === primitiveCount &&
    dracoPrimitives === primitiveCount &&
    !containsWrongLevelGeometry;

  results.push({
    file: name,
    bytes: buffer.length,
    nodes: nodes.length,
    meshes: meshes.length,
    materials: gltf.materials?.length ?? 0,
    images: gltf.images?.length ?? 0,
    portalNodes: portalNodes.length,
    spawnNodes: spawnNodes.length,
    missingMarkers,
    moduleKinds: meshRefsByModule.size,
    nonSharedModules,
    primitiveCount,
    materialPrimitives,
    dracoPrimitives,
    extrasPreserved,
    glassBiomePresent,
    containsWrongLevelGeometry,
    valid,
  });
}

const missingFiles = expectedFiles.filter((name) => !actualFiles.includes(name));
const unexpectedFiles = actualFiles.filter(
  (name) => !expectedSet.has(name) && !allowedAncillaryFiles.has(name),
);
const ancillaryFiles = actualFiles.filter((name) => allowedAncillaryFiles.has(name));
const report = {
  expectedFileCount: expectedFiles.length,
  actualFileCount: actualFiles.length,
  missingFiles,
  unexpectedFiles,
  ancillaryFiles,
  validCount: results.filter((result) => result.valid).length,
  invalidCount: results.filter((result) => !result.valid).length,
  results,
};

fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
process.stdout.write(
  `${JSON.stringify({ ...report, results: undefined }, null, 2)}\n`,
);

if (
  missingFiles.length > 0 ||
  unexpectedFiles.length > 0 ||
  report.invalidCount > 0
) {
  process.exitCode = 2;
}
