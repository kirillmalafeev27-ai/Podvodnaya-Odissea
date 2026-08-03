import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const reportPath = resolve(root, "audit/visual_target_report.json");
const buildReportPath = resolve(root, "audit/level_build_report.json");
const exteriorPath = resolve(root, "levels/exterior_seafloor_all_locations.glb");
const oceanPath = resolve(root, "src/game/ocean-environment.js");
const gamePath = resolve(root, "src/game/game.js");
const generatorPath = resolve(root, "tools/build_underwater_levels.py");

const report = {
  version: 1,
  generatedAt: new Date().toISOString(),
  valid: true,
  checks: {},
  errors: [],
  warnings: [],
};

function readText(path) {
  return existsSync(path) ? readFileSync(path, "utf8") : "";
}

function readJson(path) {
  return existsSync(path) ? JSON.parse(readText(path)) : null;
}

function finite(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function addCheck(id, valid, details = {}, error = id) {
  report.checks[id] = { valid: Boolean(valid), ...details };
  if (!valid) report.errors.push(error);
}

function minimum(id, value, expected, label, unit = "") {
  const number = finite(value);
  addCheck(
    id,
    number !== null && number >= expected,
    { value: number, minimum: expected, unit },
    `${label}: требуется не менее ${expected}${unit ? ` ${unit}` : ""}, получено ${number ?? "нет данных"}.`,
  );
}

function maximum(id, value, expected, label, unit = "") {
  const number = finite(value);
  addCheck(
    id,
    number !== null && number <= expected,
    { value: number, maximum: expected, unit },
    `${label}: допускается не более ${expected}${unit ? ` ${unit}` : ""}, получено ${number ?? "нет данных"}.`,
  );
}

function includesAll(source, tokens) {
  return tokens.filter((token) => !source.includes(token));
}

function glbJson(path) {
  const bytes = readFileSync(path);
  if (bytes.toString("utf8", 0, 4) !== "glTF" || bytes.readUInt32LE(4) !== 2) {
    throw new Error(`${path} is not a glTF 2 GLB.`);
  }
  const jsonLength = bytes.readUInt32LE(12);
  return JSON.parse(bytes.toString("utf8", 20, 20 + jsonLength).replace(/[\0\s]+$/u, ""));
}

const build = readJson(buildReportPath);
const exterior = (build?.levels ?? []).find((item) => item.level_id === "seafloor_world") ?? {};
const terrain = exterior.terrain_metrics ?? exterior.terrain ?? exterior;
const oceanSource = readText(oceanPath);
const gameSource = readText(gamePath);
const generatorSource = readText(generatorPath);

minimum("terrainRange", terrain.terrain_range_z, 50, "Перепад рельефа", "м");
minimum("terrainVariation", terrain.terrain_height_std_m, 9, "Среднеквадратическая вариативность высоты", "м");
minimum("terrainPercentileSpan", terrain.terrain_p95_p05_m, 30, "Рабочий диапазон высот P95–P05", "м");
minimum("steepTerrainShare", terrain.terrain_slope_over_18deg_fraction, 0.45, "Доля склонов круче 18°");
minimum("siteShelter", terrain.site_shelter_min_median_rise_m, 8, "Медианное укрытие баз окружающим рельефом", "м");
maximum("routeSlope", terrain.route_slope_p95, 0.46, "Уклон 95% маршрутов");

minimum("biomeObjects", exterior.biome_object_count, 2800, "Количество природных объектов");
minimum("rocks", exterior.rock_count, 450, "Количество камней");
minimum("largeRocks", exterior.large_rock_count, 200, "Количество крупных камней");
minimum("corals", exterior.coral_patch_count, 550, "Количество коралловых кластеров");
minimum("kelp", exterior.kelp_ribbon_count, 350, "Количество лент водорослей");
minimum("seagrass", exterior.seagrass_patch_count, 700, "Количество пятен морской травы");
minimum("reefGroundcover", exterior.reef_groundcover_count, 300, "Количество низких рифовых ковров");
minimum("effectivePolyps", exterior.effective_reef_polyp_count, 2800, "Количество полипов внутри повторно используемых ковров");
minimum("modularBiomes", exterior.modular_biome_count, 250, "Количество модульных биомов");
minimum("geologyLandmarks", exterior.geology_landmark_count, 130, "Количество геологических ориентиров");
minimum("biomeClusters", exterior.biome_cluster_count, 60, "Количество природных островов-кластеров");
minimum("clusteredInstances", exterior.clustered_instance_count, 2200, "Количество объектов внутри кластеров");
minimum("kelpClusters", exterior.kelp_cluster_count, 45, "Количество кластеров водорослей");
minimum("lowSilhouetteProfile", exterior.low_profile_count, 1100, "Количество объектов нижнего силуэтного профиля");
minimum("midSilhouetteProfile", exterior.mid_profile_count, 1300, "Количество объектов среднего силуэтного профиля");
minimum("highSilhouetteProfile", exterior.high_profile_count, 500, "Количество объектов высокого силуэтного профиля");
minimum("clusterDensityCv", exterior.cluster_density_cv, 0.5, "Неравномерность насыщенности кластеров");
minimum("clusterDensityContrast", exterior.cluster_density_contrast, 10, "Контраст плотного и разреженного кластеров");
minimum("clusterVoidFraction", exterior.cluster_void_fraction, 0.14, "Доля внутренних пустот в кластерах");
minimum("sharedMeshReuse", exterior.mesh_objects / Math.max(1, exterior.unique_meshes), 30, "Коэффициент повторного использования мешей");
maximum("uniqueMeshes", exterior.unique_meshes, 125, "Количество уникальных мешей");
maximum("uniqueTriangles", exterior.unique_mesh_triangles, 500000, "Количество треугольников уникальной геометрии");
maximum("instancedTriangles", exterior.total_instance_triangles, 7500000, "Суммарное число инстансированных треугольников");
minimum("terrainMaterialLayers", exterior.terrain_material_layer_count, 4, "Количество PBR-слоёв грунта");
minimum("siteIntegrations", exterior.site_integration_count, 5, "Количество встроенных в рельеф баз");
minimum("siteIntegrationRocks", exterior.site_integration_rock_count, 20, "Количество стыковочных каменных модулей у баз");

const terrainSignals = [
  "broad", "mid_relief", "ridged_texture", "local_ripple",
  "shelter_ridge_height", "sample_scatter_point", "align_object_to_terrain",
  "make_ground_material", "make_rock_material", "dominant-axis projection",
  "terrain_biome_cluster_count", "site_integration_rock",
  "make_reef_carpet_mesh", "sample_ecological_cluster_point",
  "weighted_ecological_anchor", "silhouette_profile",
];
const missingTerrainSignals = includesAll(generatorSource, terrainSignals);
addCheck(
  "authoredTerrainPipeline",
  missingTerrainSignals.length === 0,
  { missing: missingTerrainSignals },
  `Генератор рельефа потерял обязательные macro/meso/micro или biome-сигналы: ${missingTerrainSignals.join(", ")}.`,
);

const oceanSignals = [
  "makeSurfaceGeometry", "makeShaftGeometry", "makeMarineMicrofauna", "makeProceduralBubbleField",
  "makeBatchedFishFauna", "patchCaustics", "EXTERIOR_FOG", "EXTERIOR_DENSITY",
  "tonemapping_fragment", "colorspace_fragment",
];
const missingOceanSignals = includesAll(oceanSource, oceanSignals);
addCheck(
  "layeredOceanAtmosphere",
  missingOceanSignals.length === 0,
  { missing: missingOceanSignals },
  `Не хватает слоёв океанской атмосферы: ${missingOceanSignals.join(", ")}.`,
);

const renderingSignals = [
  "ACESFilmicToneMapping", "toneMappingExposure", "SRGBColorSpace",
  "envMapIntensity", "configureLoadedScene", "exterior", "WebGLRenderTarget",
  "uBloomStrength", "uWaterDistortion", "updateDistanceCulling",
];
const missingRenderingSignals = includesAll(gameSource, renderingSignals);
addCheck(
  "colorAndLightingPipeline",
  missingRenderingSignals.length === 0,
  { missing: missingRenderingSignals },
  `Не хватает сигналов цветового/светового pipeline: ${missingRenderingSignals.join(", ")}.`,
);

if (!existsSync(exteriorPath)) {
  addCheck("exteriorGlb", false, { path: exteriorPath }, "Внешний GLB отсутствует.");
} else {
  const gltf = glbJson(exteriorPath);
  const materialNames = (gltf.materials ?? []).map((material) => material.name ?? "");
  const naturalMaterialFamilies = ["Seafloor", "Rock", "Silt", "BIO_", "OCEAN_"]
    .filter((family) => materialNames.some((name) => name.includes(family)));
  addCheck(
    "materialFamilies",
    naturalMaterialFamilies.length >= 5,
    { families: naturalMaterialFamilies, materialCount: materialNames.length },
    "Во внешнем GLB должно сохраняться не менее пяти семейств природных материалов.",
  );
  const bytes = statSync(exteriorPath).size;
  maximum("exteriorSize", bytes, 12_500_000, "Размер внешнего GLB", "байт");
  const locationCount = (gltf.nodes ?? []).filter((node) => /^LOCATION__/u.test(node.name ?? "")).length;
  addCheck(
    "fiveExteriorLocations",
    locationCount === 5,
    { value: locationCount, expected: 5 },
    `Во внешнем GLB должно быть ровно пять оболочек локаций, получено ${locationCount}.`,
  );
}

report.valid = report.errors.length === 0;
writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
if (!report.valid) process.exitCode = 2;
