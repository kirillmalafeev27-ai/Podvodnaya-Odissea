import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const thresholds = Object.freeze({
  terrainRangeMeters: 48,
  terrainMaximumMeters: 31.1,
  terrainHeightStdMeters: 8,
  terrainPercentileSpanMeters: 26,
  rockCount: 450,
  largeRockCount: 180,
  largeRockMinimumSizeMeters: 6,
  rockP90SizeMeters: 8,
  kelpRibbonCount: 350,
  coralPatchCount: 520,
  seagrassPatchCount: 700,
  reefGroundcoverCount: 300,
  terrainMaterialLayerCount: 4,
  biomeClusterCount: 60,
  clusteredInstanceCount: 2200,
  lowProfileCount: 1000,
  midProfileCount: 1200,
  highProfileCount: 480,
  clusterDensityCv: 0.5,
  clusterDensityContrast: 8,
  clusterVoidFraction: 0.13,
  siteIntegrationCount: 5,
});

const report = {
  version: 1,
  generatedAt: new Date().toISOString(),
  valid: true,
  exteriorFile: null,
  thresholds,
  metrics: {},
  checks: {},
  errors: [],
  warnings: [],
};

function finiteNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function firstNumber(objects, keys) {
  for (const object of objects) {
    if (!object || typeof object !== "object") continue;
    for (const key of keys) {
      const number = finiteNumber(object[key]);
      if (number !== null) return number;
    }
  }
  return null;
}

function firstString(objects, keys) {
  for (const object of objects) {
    if (!object || typeof object !== "object") continue;
    for (const key of keys) {
      if (typeof object[key] === "string" && object[key].trim()) return object[key].trim();
    }
  }
  return null;
}

function parseGlb(bytes, filePath) {
  if (bytes.length < 20 || bytes.toString("utf8", 0, 4) !== "glTF") {
    throw new Error(`${filePath} is not a valid GLB file.`);
  }
  if (bytes.readUInt32LE(4) !== 2) throw new Error(`${filePath} is not glTF 2.0.`);
  if (bytes.readUInt32LE(8) !== bytes.length) {
    throw new Error(`${filePath} has a mismatched declared byte length.`);
  }

  let json = null;
  let binary = null;
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const byteLength = bytes.readUInt32LE(offset);
    const type = bytes.readUInt32LE(offset + 4);
    const start = offset + 8;
    const end = start + byteLength;
    if (end > bytes.length) throw new Error(`${filePath} contains a truncated GLB chunk.`);
    if (type === 0x4e4f534a) {
      json = JSON.parse(bytes.toString("utf8", start, end).replace(/[\0\s]+$/u, ""));
    } else if (type === 0x004e4942) {
      binary = bytes.subarray(start, end);
    }
    offset = end;
  }
  if (!json) throw new Error(`${filePath} has no JSON chunk.`);
  return { json, binary };
}

function multiplyMatrices(a, b) {
  const result = new Array(16).fill(0);
  for (let column = 0; column < 4; column += 1) {
    for (let row = 0; row < 4; row += 1) {
      for (let inner = 0; inner < 4; inner += 1) {
        result[column * 4 + row] += a[inner * 4 + row] * b[column * 4 + inner];
      }
    }
  }
  return result;
}

function nodeMatrix(node) {
  if (Array.isArray(node.matrix) && node.matrix.length === 16) return [...node.matrix];
  const [tx, ty, tz] = node.translation ?? [0, 0, 0];
  const [qx, qy, qz, qw] = node.rotation ?? [0, 0, 0, 1];
  const [sx, sy, sz] = node.scale ?? [1, 1, 1];
  const xx = qx * qx;
  const yy = qy * qy;
  const zz = qz * qz;
  const xy = qx * qy;
  const xz = qx * qz;
  const yz = qy * qz;
  const wx = qw * qx;
  const wy = qw * qy;
  const wz = qw * qz;
  return [
    (1 - 2 * (yy + zz)) * sx,
    (2 * (xy + wz)) * sx,
    (2 * (xz - wy)) * sx,
    0,
    (2 * (xy - wz)) * sy,
    (1 - 2 * (xx + zz)) * sy,
    (2 * (yz + wx)) * sy,
    0,
    (2 * (xz + wy)) * sz,
    (2 * (yz - wx)) * sz,
    (1 - 2 * (xx + yy)) * sz,
    0,
    tx,
    ty,
    tz,
    1,
  ];
}

function transformPoint(matrix, point) {
  const [x, y, z] = point;
  return [
    matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12],
    matrix[1] * x + matrix[5] * y + matrix[9] * z + matrix[13],
    matrix[2] * x + matrix[6] * y + matrix[10] * z + matrix[14],
  ];
}

function makeWorldMatrices(gltf) {
  const nodes = gltf.nodes ?? [];
  const parents = new Array(nodes.length).fill(-1);
  for (let parent = 0; parent < nodes.length; parent += 1) {
    for (const child of nodes[parent].children ?? []) parents[child] = parent;
  }
  const cache = new Array(nodes.length);
  const visiting = new Set();
  function world(index) {
    if (cache[index]) return cache[index];
    if (visiting.has(index)) throw new Error(`Cycle detected in glTF node hierarchy at node ${index}.`);
    visiting.add(index);
    const local = nodeMatrix(nodes[index]);
    const parent = parents[index];
    cache[index] = parent >= 0 ? multiplyMatrices(world(parent), local) : local;
    visiting.delete(index);
    return cache[index];
  }
  for (let index = 0; index < nodes.length; index += 1) world(index);
  return cache;
}

const accessorComponents = Object.freeze({ SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 });
const componentReaders = Object.freeze({
  5120: { bytes: 1, read: (buffer, offset) => buffer.readInt8(offset) },
  5121: { bytes: 1, read: (buffer, offset) => buffer.readUInt8(offset) },
  5122: { bytes: 2, read: (buffer, offset) => buffer.readInt16LE(offset) },
  5123: { bytes: 2, read: (buffer, offset) => buffer.readUInt16LE(offset) },
  5125: { bytes: 4, read: (buffer, offset) => buffer.readUInt32LE(offset) },
  5126: { bytes: 4, read: (buffer, offset) => buffer.readFloatLE(offset) },
});

function readAccessor(gltf, binary, accessorIndex) {
  const accessor = gltf.accessors?.[accessorIndex];
  if (!accessor || !binary || !Number.isInteger(accessor.bufferView)) return null;
  const view = gltf.bufferViews?.[accessor.bufferView];
  const component = componentReaders[accessor.componentType];
  const componentCount = accessorComponents[accessor.type];
  if (!view || view.buffer !== 0 || !component || !componentCount) return null;
  const itemBytes = component.bytes * componentCount;
  const stride = view.byteStride ?? itemBytes;
  const start = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  if (start + Math.max(0, accessor.count - 1) * stride + itemBytes > binary.length) return null;
  const values = new Array(accessor.count);
  for (let index = 0; index < accessor.count; index += 1) {
    const itemOffset = start + index * stride;
    const item = new Array(componentCount);
    for (let axis = 0; axis < componentCount; axis += 1) {
      item[axis] = component.read(binary, itemOffset + axis * component.bytes);
    }
    values[index] = item;
  }
  return values;
}

function accessorBounds(gltf, accessorIndex) {
  const accessor = gltf.accessors?.[accessorIndex];
  if (!accessor || !Array.isArray(accessor.min) || !Array.isArray(accessor.max)) return null;
  if (accessor.min.length < 3 || accessor.max.length < 3) return null;
  return { min: accessor.min.slice(0, 3), max: accessor.max.slice(0, 3) };
}

function mergeBounds(target, point) {
  for (let axis = 0; axis < 3; axis += 1) {
    target.min[axis] = Math.min(target.min[axis], point[axis]);
    target.max[axis] = Math.max(target.max[axis], point[axis]);
  }
}

function transformedBounds(localBounds, matrix) {
  const bounds = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  for (const x of [localBounds.min[0], localBounds.max[0]]) {
    for (const y of [localBounds.min[1], localBounds.max[1]]) {
      for (const z of [localBounds.min[2], localBounds.max[2]]) {
        mergeBounds(bounds, transformPoint(matrix, [x, y, z]));
      }
    }
  }
  return bounds;
}

function meshBounds(gltf, meshIndex) {
  const mesh = gltf.meshes?.[meshIndex];
  if (!mesh) return null;
  const bounds = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  let found = false;
  for (const primitive of mesh.primitives ?? []) {
    const positionAccessor = primitive.attributes?.POSITION;
    if (!Number.isInteger(positionAccessor)) continue;
    const local = accessorBounds(gltf, positionAccessor);
    if (!local) continue;
    mergeBounds(bounds, local.min);
    mergeBounds(bounds, local.max);
    found = true;
  }
  return found ? bounds : null;
}

function percentile(sorted, ratio) {
  if (!sorted.length) return null;
  const position = (sorted.length - 1) * ratio;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  if (lower === upper) return sorted[lower];
  const mix = position - lower;
  return sorted[lower] * (1 - mix) + sorted[upper] * mix;
}

function summarizeHeights(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length;
  const p05 = percentile(sorted, 0.05);
  const p95 = percentile(sorted, 0.95);
  return {
    samples: values.length,
    min: sorted[0],
    max: sorted.at(-1),
    range: sorted.at(-1) - sorted[0],
    mean,
    std: Math.sqrt(variance),
    p05,
    p50: percentile(sorted, 0.5),
    p95,
    percentileSpan: p95 - p05,
  };
}

function analyzeGlb(gltf, binary) {
  const nodes = gltf.nodes ?? [];
  const worldMatrices = makeWorldMatrices(gltf);
  const terrainIndex = nodes.findIndex((node) => node.name === "TERRAIN__SEAFLOOR");
  if (terrainIndex < 0) throw new Error("TERRAIN__SEAFLOOR is missing from the exterior GLB.");
  const terrainNode = nodes[terrainIndex];
  if (!Number.isInteger(terrainNode.mesh)) throw new Error("TERRAIN__SEAFLOOR has no mesh.");

  const terrainPoints = [];
  const terrainBounds = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  let boundsFound = false;
  for (const primitive of gltf.meshes?.[terrainNode.mesh]?.primitives ?? []) {
    const accessorIndex = primitive.attributes?.POSITION;
    if (!Number.isInteger(accessorIndex)) continue;
    const positions = readAccessor(gltf, binary, accessorIndex);
    if (positions) {
      for (const position of positions) terrainPoints.push(transformPoint(worldMatrices[terrainIndex], position));
    }
    const localBounds = accessorBounds(gltf, accessorIndex);
    if (localBounds) {
      const worldBounds = transformedBounds(localBounds, worldMatrices[terrainIndex]);
      mergeBounds(terrainBounds, worldBounds.min);
      mergeBounds(terrainBounds, worldBounds.max);
      boundsFound = true;
    }
  }
  if (!boundsFound && terrainPoints.length) {
    for (const point of terrainPoints) mergeBounds(terrainBounds, point);
    boundsFound = true;
  }
  if (!boundsFound) throw new Error("Terrain POSITION bounds are unavailable.");
  const spans = terrainBounds.max.map((maximum, axis) => maximum - terrainBounds.min[axis]);
  const verticalAxis = spans.indexOf(Math.min(...spans));
  const decodedHeightSummary = terrainPoints.length
    ? summarizeHeights(terrainPoints.map((point) => point[verticalAxis]))
    : null;
  const terrain = decodedHeightSummary ?? {
    samples: 0,
    min: terrainBounds.min[verticalAxis],
    max: terrainBounds.max[verticalAxis],
    range: spans[verticalAxis],
    mean: null,
    std: null,
    p05: null,
    p50: null,
    p95: null,
    percentileSpan: null,
  };

  const meshBoundsCache = new Map();
  function nodeSize(index) {
    const node = nodes[index];
    const authoredDiameter = finiteNumber(node.extras?.rock_diameter_m);
    if (authoredDiameter !== null) return authoredDiameter;
    if (!Number.isInteger(node.mesh)) return null;
    if (!meshBoundsCache.has(node.mesh)) meshBoundsCache.set(node.mesh, meshBounds(gltf, node.mesh));
    const local = meshBoundsCache.get(node.mesh);
    if (!local) return null;
    const bounds = transformedBounds(local, worldMatrices[index]);
    return Math.max(...bounds.max.map((maximum, axis) => maximum - bounds.min[axis]));
  }

  const rockIndices = [];
  const coralClusters = new Set();
  let kelpRibbons = 0;
  let seagrassPatches = 0;
  let reefGroundcovers = 0;
  let modularCorals = 0;
  let modularKelp = 0;
  let shelterOutcrops = 0;
  const silhouetteProfiles = { low: 0, mid: 0, high: 0 };
  for (let index = 0; index < nodes.length; index += 1) {
    const node = nodes[index];
    const name = node.name ?? "";
    const semantic = String(node.extras?.semantic ?? "").toLowerCase();
    const moduleKey = String(node.extras?.module_key ?? "").toLowerCase();
    const silhouetteProfile = String(node.extras?.silhouette_profile ?? "").toLowerCase();
    if (Object.hasOwn(silhouetteProfiles, silhouetteProfile)) silhouetteProfiles[silhouetteProfile] += 1;
    if (["seafloor_rock", "boulder", "terrain_rock"].includes(semantic) || /^(?:ROCK|BOULDER)__/u.test(name)) {
      rockIndices.push(index);
    }
    if (semantic === "shelter_outcrop") shelterOutcrops += 1;
    if (semantic === "kelp_ribbon" || /^OCEAN__KELP_RIBBON/u.test(name)) kelpRibbons += 1;
    if (semantic === "seagrass_patch") seagrassPatches += 1;
    if (semantic === "reef_groundcover") reefGroundcovers += 1;
    if (moduleKey.includes("coral_garden") || moduleKey.includes("coral_stone")) modularCorals += 1;
    if (moduleKey.includes("kelp_garden")) modularKelp += 1;
    if (["coral", "coral_tip", "coral_patch"].includes(semantic) || /^CORAL__/u.test(name)) {
      coralClusters.add(name.replace(/__(?:TRUNK|CROWN|BRANCH_\d+|TIP_\d+)$/u, ""));
    }
  }
  const rockSizes = rockIndices.map(nodeSize).filter(Number.isFinite).sort((a, b) => a - b);
  const largeRockCount = rockSizes.filter((size) => size >= thresholds.largeRockMinimumSizeMeters).length;

  return {
    terrain,
    terrainVerticalAxis: ["X", "Y", "Z"][verticalAxis],
    terrainDecodedFromBinary: Boolean(decodedHeightSummary),
    terrainExtras: terrainNode.extras ?? {},
    rootExtras: nodes.find((node) =>
      node.extras?.level_id === "seafloor_world" || /^LEVEL_ROOT__SEAFLOOR/u.test(node.name ?? ""),
    )?.extras ?? {},
    counts: {
      rocks: rockIndices.length,
      measuredRocks: rockSizes.length,
      largeRocks: largeRockCount,
      kelpRibbons,
      coralPatches: coralClusters.size,
      seagrassPatches,
      reefGroundcovers,
      modularCorals,
      modularKelp,
      shelterOutcrops,
      silhouetteProfiles,
    },
    rockSize: rockSizes.length ? {
      min: rockSizes[0],
      p50: percentile(rockSizes, 0.5),
      p90: percentile(rockSizes, 0.9),
      max: rockSizes.at(-1),
    } : null,
  };
}

async function readJsonIfPresent(path) {
  if (!existsSync(path)) return null;
  return JSON.parse(await readFile(path, "utf8"));
}

const manifestPath = resolve(projectRoot, "levels/level_manifest.json");
const buildReportPath = resolve(projectRoot, "audit/level_build_report.json");
const manifest = await readJsonIfPresent(manifestPath);
const buildReport = await readJsonIfPresent(buildReportPath);
const requestedExterior = process.argv[2]
  ? resolve(projectRoot, process.argv[2])
  : null;
const exteriorCandidates = [
  requestedExterior,
  manifest?.exterior?.file ? resolve(projectRoot, "levels", manifest.exterior.file) : null,
  resolve(projectRoot, "levels/exterior_seafloor_all_locations.glb"),
  resolve(projectRoot, "levels/exterior_seafloor.glb"),
].filter(Boolean);
const exteriorPath = exteriorCandidates.find((candidate) => existsSync(candidate));

if (!exteriorPath) {
  report.errors.push(`Exterior GLB is missing. Tried: ${[...new Set(exteriorCandidates)].join(", ")}`);
} else {
  report.exteriorFile = exteriorPath;
  try {
    const { json: gltf, binary } = parseGlb(await readFile(exteriorPath), exteriorPath);
    const glb = analyzeGlb(gltf, binary);
    const exteriorBuild = (buildReport?.levels ?? []).find((level) => level.level_id === "seafloor_world") ?? null;
    const exteriorManifest = (manifest?.files ?? []).find((file) =>
      file.level_id === "seafloor_world" || file.file === manifest?.exterior?.file,
    ) ?? null;
    const metricSources = [
      glb.terrainExtras,
      glb.rootExtras,
      exteriorBuild?.terrain_metrics,
      exteriorBuild?.terrain,
      exteriorBuild,
      exteriorManifest?.terrain_metrics,
      exteriorManifest?.terrain,
      exteriorManifest,
      buildReport?.terrain_metrics,
      buildReport?.terrain,
      buildReport,
      manifest?.terrain_metrics,
      manifest?.terrain,
      manifest,
    ];
    const fallbackStd = firstNumber(metricSources, [
      "terrain_height_std_m", "terrain_height_std_z", "terrain_height_std", "terrain_std_z", "height_std_m", "height_std",
    ]);
    const fallbackP05 = firstNumber(metricSources, ["terrain_p05_z", "terrain_height_p05_z", "height_p05_z", "p05_z"]);
    const fallbackP95 = firstNumber(metricSources, ["terrain_p95_z", "terrain_height_p95_z", "height_p95_z", "p95_z"]);
    const fallbackPercentileSpan = firstNumber(metricSources, [
      "terrain_p95_p05_m", "terrain_p95_p05_z", "terrain_percentile_span_m", "terrain_percentile_span_z", "height_p95_p05_m", "p95_p05_z",
    ]);
    const terrainRange = glb.terrain.range ?? firstNumber(metricSources, ["terrain_range_z", "range_z", "terrain_range_m"]);
    const terrainMaximum = glb.terrain.max ?? firstNumber(metricSources, ["terrain_max_z", "max_z", "terrain_maximum_m"]);
    const terrainStd = glb.terrain.std ?? fallbackStd;
    const terrainP05 = glb.terrain.p05 ?? fallbackP05;
    const terrainP95 = glb.terrain.p95 ?? fallbackP95;
    const percentileSpan = glb.terrain.percentileSpan
      ?? fallbackPercentileSpan
      ?? (terrainP05 !== null && terrainP95 !== null ? terrainP95 - terrainP05 : null);
    const rockCount = glb.counts.rocks || firstNumber(metricSources, [
      "terrain_rock_count", "rock_count", "seafloor_rock_count", "boulder_count",
    ]);
    const largeRockCount = glb.counts.measuredRocks
      ? glb.counts.largeRocks
      : firstNumber(metricSources, ["terrain_large_rock_count", "large_rock_count", "large_boulder_count"]);
    const rockP90Size = glb.rockSize?.p90
      ?? firstNumber(metricSources, ["rock_size_p90_m", "boulder_size_p90_m", "rock_p90_size_m"]);
    const kelpCount = glb.counts.kelpRibbons
      || firstNumber(metricSources, ["ocean_kelp_ribbons", "kelp_ribbon_count", "kelp_count"]);
    const coralCount = glb.counts.coralPatches
      || firstNumber(metricSources, ["terrain_coral_patch_count", "coral_patch_count", "coral_cluster_count", "coral_count"]);
    const seagrassCount = glb.counts.seagrassPatches
      || firstNumber(metricSources, ["terrain_seagrass_patch_count", "seagrass_patch_count"]);
    const reefGroundcoverCount = glb.counts.reefGroundcovers
      || firstNumber(metricSources, ["terrain_reef_groundcover_count", "reef_groundcover_count"]);
    const profile = firstString(metricSources, ["terrain_profile", "profile"]);
    const terrainMaterialLayerCount = firstNumber(metricSources, [
      "terrain_material_layer_count", "terrainMaterialLayerCount",
    ]);
    const terrainMaterialProjection = firstString(metricSources, [
      "terrain_material_projection", "terrainMaterialProjection",
    ]);
    const biomeClusterCount = firstNumber(metricSources, [
      "terrain_biome_cluster_count", "biome_cluster_count", "biomeClusterCount",
    ]);
    const clusteredInstanceCount = firstNumber(metricSources, [
      "terrain_clustered_instance_count", "clustered_instance_count", "clusteredInstanceCount",
    ]);
    const lowProfileCount = glb.counts.silhouetteProfiles.low
      || firstNumber(metricSources, ["terrain_low_profile_count", "low_profile_count"]);
    const midProfileCount = glb.counts.silhouetteProfiles.mid
      || firstNumber(metricSources, ["terrain_mid_profile_count", "mid_profile_count"]);
    const highProfileCount = glb.counts.silhouetteProfiles.high
      || firstNumber(metricSources, ["terrain_high_profile_count", "high_profile_count"]);
    const clusterDensityCv = firstNumber(metricSources, [
      "terrain_cluster_density_cv", "cluster_density_cv",
    ]);
    const clusterDensityContrast = firstNumber(metricSources, [
      "terrain_cluster_density_contrast", "cluster_density_contrast",
    ]);
    const clusterVoidFraction = firstNumber(metricSources, [
      "terrain_cluster_void_fraction", "cluster_void_fraction",
    ]);
    const siteIntegrationCount = firstNumber(metricSources, [
      "site_integration_count", "siteIntegrationCount",
    ]);

    report.metrics = {
      terrainProfile: profile,
      terrainVerticalAxis: glb.terrainVerticalAxis,
      terrainDecodedFromBinary: glb.terrainDecodedFromBinary,
      terrainSamples: glb.terrain.samples,
      terrainMinimumMeters: glb.terrain.min,
      terrainMaximumMeters: terrainMaximum,
      terrainRangeMeters: terrainRange,
      terrainHeightStdMeters: terrainStd,
      terrainP05Meters: terrainP05,
      terrainP50Meters: glb.terrain.p50,
      terrainP95Meters: terrainP95,
      terrainPercentileSpanMeters: percentileSpan,
      rockCount,
      measuredRockCount: glb.counts.measuredRocks,
      largeRockCount,
      rockSizeMeters: glb.rockSize,
      rockP90SizeMeters: rockP90Size,
      kelpRibbonCount: kelpCount,
      coralPatchCount: coralCount,
      seagrassPatchCount: seagrassCount,
      reefGroundcoverCount,
      modularCoralCount: glb.counts.modularCorals,
      modularKelpCount: glb.counts.modularKelp,
      shelterOutcropCount: glb.counts.shelterOutcrops,
      vegetationClusterCount:
        (kelpCount ?? 0) + (coralCount ?? 0) + (seagrassCount ?? 0) + (reefGroundcoverCount ?? 0)
        + glb.counts.modularCorals + glb.counts.modularKelp,
      terrainMaterialLayerCount,
      terrainMaterialProjection,
      biomeClusterCount,
      clusteredInstanceCount,
      lowProfileCount,
      midProfileCount,
      highProfileCount,
      clusterDensityCv,
      clusterDensityContrast,
      clusterVoidFraction,
      siteIntegrationCount,
    };

    function minimumCheck(id, label, value, minimum, unit = "") {
      const valid = value !== null && Number.isFinite(value) && value >= minimum;
      report.checks[id] = { valid, value, minimum, unit };
      if (!valid) {
        report.errors.push(value === null || !Number.isFinite(value)
          ? `${label} is unavailable; export it in terrain extras or audit/level_build_report.json.`
          : `${label} is ${value}${unit}; expected at least ${minimum}${unit}.`);
      }
    }
    function maximumCheck(id, label, value, maximum, unit = "") {
      const valid = value !== null && Number.isFinite(value) && value <= maximum;
      report.checks[id] = { valid, value, maximum, unit };
      if (!valid) {
        report.errors.push(value === null || !Number.isFinite(value)
          ? `${label} is unavailable; export it in terrain extras or audit/level_build_report.json.`
          : `${label} is ${value}${unit}; expected no more than ${maximum}${unit}.`);
      }
    }

    const profileValid = typeof profile === "string" && /mountain|ridge|hill/u.test(profile);
    report.checks.mountainousProfile = { valid: profileValid, value: profile };
    if (!profileValid) report.errors.push(`Terrain profile is ${profile ?? "unavailable"}; expected an explicit mountainous/ridged profile.`);
    minimumCheck("terrainRange", "Terrain vertical range", terrainRange, thresholds.terrainRangeMeters, " m");
    maximumCheck("terrainMaximum", "Terrain maximum height", terrainMaximum, thresholds.terrainMaximumMeters, " m");
    minimumCheck("terrainHeightStd", "Terrain height standard deviation", terrainStd, thresholds.terrainHeightStdMeters, " m");
    minimumCheck("terrainPercentileSpan", "Terrain p95-p05 span", percentileSpan, thresholds.terrainPercentileSpanMeters, " m");
    minimumCheck("rockCount", "Seafloor rock count", rockCount, thresholds.rockCount);
    minimumCheck("largeRockCount", `Rocks at least ${thresholds.largeRockMinimumSizeMeters} m across`, largeRockCount, thresholds.largeRockCount);
    minimumCheck("rockP90Size", "Rock p90 size", rockP90Size, thresholds.rockP90SizeMeters, " m");
    minimumCheck("kelpDensity", "Kelp ribbon count", kelpCount, thresholds.kelpRibbonCount);
    minimumCheck("coralDensity", "Distinct coral patch count", coralCount, thresholds.coralPatchCount);
    minimumCheck("seagrassDensity", "Low seagrass patch count", seagrassCount, thresholds.seagrassPatchCount);
    minimumCheck("reefGroundcoverDensity", "Low reef-carpet count", reefGroundcoverCount, thresholds.reefGroundcoverCount);
    minimumCheck(
      "terrainMaterialLayers",
      "Terrain PBR material layer count",
      terrainMaterialLayerCount,
      thresholds.terrainMaterialLayerCount,
    );
    minimumCheck(
      "biomeClusters",
      "Authored biome island count",
      biomeClusterCount,
      thresholds.biomeClusterCount,
    );
    minimumCheck(
      "clusteredInstances",
      "Hero/medium/groundcover clustered instances",
      clusteredInstanceCount,
      thresholds.clusteredInstanceCount,
    );
    minimumCheck("lowProfile", "Low silhouette profile count", lowProfileCount, thresholds.lowProfileCount);
    minimumCheck("midProfile", "Mid silhouette profile count", midProfileCount, thresholds.midProfileCount);
    minimumCheck("highProfile", "High silhouette profile count", highProfileCount, thresholds.highProfileCount);
    minimumCheck("clusterDensityCv", "Cluster density coefficient of variation", clusterDensityCv, thresholds.clusterDensityCv);
    minimumCheck("clusterDensityContrast", "Cluster maximum/minimum member contrast", clusterDensityContrast, thresholds.clusterDensityContrast);
    minimumCheck("clusterVoidFraction", "Mean authored cluster void fraction", clusterVoidFraction, thresholds.clusterVoidFraction);
    minimumCheck(
      "siteIntegration",
      "Terrain-integrated exterior sites",
      siteIntegrationCount,
      thresholds.siteIntegrationCount,
    );
    const projectionValid = terrainMaterialProjection === "dominant_axis_glb_safe";
    report.checks.terrainMaterialProjection = {
      valid: projectionValid,
      value: terrainMaterialProjection,
      expected: "dominant_axis_glb_safe",
    };
    if (!projectionValid) {
      report.errors.push(`Terrain material projection is ${terrainMaterialProjection ?? "unavailable"}; expected dominant_axis_glb_safe.`);
    }

    const shelterRise = firstNumber(metricSources, [
      "site_shelter_min_rise_m", "site_shelter_min_median_rise_m",
      "minimum_site_shelter_rise_m", "site_ridge_min_rise_m",
    ]);
    if (shelterRise !== null) {
      report.metrics.siteShelterMinimumRiseMeters = shelterRise;
      report.checks.siteShelter = { valid: shelterRise >= 7, value: shelterRise, minimum: 7, unit: "m" };
      if (shelterRise < 7) report.errors.push(`Minimum base shelter rise is ${shelterRise} m; expected at least 7 m.`);
    } else {
      report.warnings.push("Per-base shelter-rise metric is unavailable; terrain shape checks still run, but base concealment was not numerically verified.");
    }
    if (!glb.terrainDecodedFromBinary && (fallbackStd === null || (fallbackPercentileSpan === null && (fallbackP05 === null || fallbackP95 === null)))) {
      report.warnings.push("Terrain is Draco-compressed, so distribution metrics must be exported as glTF extras or build-report fields.");
    }
  } catch (error) {
    report.errors.push(error instanceof Error ? error.message : String(error));
  }
}

report.valid = report.errors.length === 0;
const outputPath = process.argv[3]
  ? resolve(projectRoot, process.argv[3])
  : resolve(projectRoot, "audit/terrain_relief_report.json");
await mkdir(dirname(outputPath), { recursive: true });
await writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
console.log(JSON.stringify({
  valid: report.valid,
  errors: report.errors,
  warnings: report.warnings,
  metrics: report.metrics,
  reportPath: outputPath,
}, null, 2));
if (!report.valid) process.exitCode = 1;
