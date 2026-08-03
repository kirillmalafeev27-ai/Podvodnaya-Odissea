import fs from "node:fs";
import path from "node:path";

const outputDir = process.argv[2];
const reportPath = process.argv[3];

if (!outputDir || !reportPath) {
  throw new Error("Usage: node validate_glb.mjs <output_dir> <report_json>");
}

const files = fs
  .readdirSync(outputDir)
  .filter((name) => name.toLowerCase().endsWith(".glb"))
  .sort();

const results = [];

for (const name of files) {
  const filePath = path.join(outputDir, name);
  const buffer = fs.readFileSync(filePath);
  const magic = buffer.toString("utf8", 0, 4);
  const version = buffer.readUInt32LE(4);
  const declaredLength = buffer.readUInt32LE(8);
  const jsonLength = buffer.readUInt32LE(12);
  const jsonType = buffer.toString("utf8", 16, 20);
  const gltf = JSON.parse(buffer.toString("utf8", 20, 20 + jsonLength).trim());

  const primitiveCount = (gltf.meshes ?? []).reduce(
    (sum, mesh) => sum + (mesh.primitives?.length ?? 0),
    0,
  );
  const uvPrimitives = (gltf.meshes ?? []).reduce(
    (sum, mesh) =>
      sum +
      (mesh.primitives ?? []).filter((primitive) =>
        Object.hasOwn(primitive.attributes ?? {}, "TEXCOORD_0"),
      ).length,
    0,
  );
  const dracoPrimitives = (gltf.meshes ?? []).reduce(
    (sum, mesh) =>
      sum +
      (mesh.primitives ?? []).filter((primitive) =>
        Object.hasOwn(primitive.extensions ?? {}, "KHR_draco_mesh_compression"),
      ).length,
    0,
  );
  const nearestSampler = (gltf.samplers ?? []).some(
    (sampler) => sampler.magFilter === 9728,
  );

  const valid =
    magic === "glTF" &&
    version === 2 &&
    declaredLength === buffer.length &&
    jsonType === "JSON" &&
    (gltf.materials?.length ?? 0) >= 2 &&
    (gltf.images?.length ?? 0) >= 1 &&
    uvPrimitives === primitiveCount &&
    dracoPrimitives === primitiveCount &&
    nearestSampler;

  results.push({
    file: filePath,
    bytes: buffer.length,
    materials: gltf.materials?.length ?? 0,
    images: gltf.images?.length ?? 0,
    samplers: gltf.samplers?.length ?? 0,
    primitiveCount,
    uvPrimitives,
    dracoPrimitives,
    nearestSampler,
    valid,
  });
}

const report = {
  modelCount: results.length,
  validCount: results.filter((item) => item.valid).length,
  invalidCount: results.filter((item) => !item.valid).length,
  results,
};

fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
process.stdout.write(`${JSON.stringify({ ...report, results: undefined }, null, 2)}\n`);

if (report.invalidCount > 0) {
  process.exitCode = 2;
}
