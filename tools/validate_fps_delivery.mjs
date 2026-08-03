import { readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));

async function glbJson(relativePath) {
  const bytes = await readFile(resolve(projectRoot, relativePath));
  if (bytes.toString("utf8", 0, 4) !== "glTF") throw new Error(`${relativePath} is not GLB`);
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const length = bytes.readUInt32LE(offset);
    const type = bytes.readUInt32LE(offset + 4);
    if (type === 0x4e4f534a) {
      return JSON.parse(bytes.toString("utf8", offset + 8, offset + 8 + length).replace(/\0+$/u, ""));
    }
    offset += 8 + length;
  }
  throw new Error(`${relativePath} has no JSON chunk`);
}

function includesEvery(haystack, needles) {
  return needles.filter((needle) => !haystack.includes(needle));
}

function methodBody(source, methodName) {
  const signature = new RegExp(`(?:^|\\n)\\s{2}${methodName}\\s*\\(`, "u");
  const match = signature.exec(source);
  if (!match) return "";
  const openParenthesis = source.indexOf("(", match.index);
  let parenthesisDepth = 0;
  let closeParenthesis = -1;
  for (let index = openParenthesis; index < source.length; index += 1) {
    if (source[index] === "(") parenthesisDepth += 1;
    else if (source[index] === ")") {
      parenthesisDepth -= 1;
      if (parenthesisDepth === 0) {
        closeParenthesis = index;
        break;
      }
    }
  }
  if (closeParenthesis < 0) return "";
  const openBrace = source.indexOf("{", closeParenthesis);
  if (openBrace < 0) return "";
  let depth = 0;
  for (let index = openBrace; index < source.length; index += 1) {
    if (source[index] === "{") depth += 1;
    else if (source[index] === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(openBrace + 1, index);
    }
  }
  return "";
}

const report = {
  version: 1,
  generatedAt: new Date().toISOString(),
  valid: true,
  checks: {},
  errors: [],
  warnings: [],
};

const gamePath = resolve(projectRoot, "src/game/game.js");
const gameSource = existsSync(gamePath) ? await readFile(gamePath, "utf8") : "";
const configPath = resolve(projectRoot, "src/game/config.js");
const configSource = existsSync(configPath) ? await readFile(configPath, "utf8") : "";
const navPath = resolve(projectRoot, "src/game/navmesh.js");
const navSource = existsSync(navPath) ? await readFile(navPath, "utf8") : "";
const editorPath = resolve(projectRoot, "src/game/runtime-editor.js");
const editorSource = existsSync(editorPath) ? await readFile(editorPath, "utf8") : "";
const htmlPath = resolve(projectRoot, "index.html");
const htmlSource = existsSync(htmlPath) ? await readFile(htmlPath, "utf8") : "";
const oceanPath = resolve(projectRoot, "src/game/ocean-environment.js");
const oceanSource = existsSync(oceanPath) ? await readFile(oceanPath, "utf8") : "";
const forbiddenGameplayPrimitives = [
  "new THREE.BoxGeometry",
  "new THREE.CylinderGeometry",
  "new THREE.SphereGeometry",
  "new THREE.CapsuleGeometry",
  "new THREE.TorusGeometry",
  "new THREE.CircleGeometry",
  "function createDiver",
  "function createPartVisual",
  "function createGasVisual",
  "function createShipAssembly",
];
const primitiveHits = forbiddenGameplayPrimitives.filter((token) => gameSource.includes(token));
report.checks.noProceduralGameplayPlaceholders = {
  valid: primitiveHits.length === 0,
  hits: primitiveHits,
};
if (primitiveHits.length) report.errors.push(`Procedural gameplay placeholders remain: ${primitiveHits.join(", ")}`);

const missingFpsSignals = includesEvery(gameSource, [
  "requestPointerLock",
  "pointerlockchange",
  "pointerLockElement",
  "movementX",
  "movementY",
]);
report.checks.firstPersonInput = {
  valid: missingFpsSignals.length === 0,
  missing: missingFpsSignals,
};
if (missingFpsSignals.length) report.errors.push(`First-person input signals missing: ${missingFpsSignals.join(", ")}`);

const missingSwimSignals = includesEvery(`${gameSource}\n${navSource}\n${configSource}`, [
  "movement.exteriorDistance",
  "movement.interiorDistance",
  "movement.swimSpeed",
  "remainingMoveDistance",
  "movementInputDirection",
  "moveWithSlide",
  "clampSwim",
  "rasterizeExteriorCells",
  "exteriorWorldCeiling",
  "interiorSwimHeight",
  "idleDriftPosition",
  "idleDriftRotation",
  "lastMoveVector",
  "lastMoveAlignment",
  "moveRemaining",
]);
const automaticMovementSignals = ["movementTween", "executeMove(move.direction)"]
  .filter((token) => gameSource.includes(token));
const flattensForward = /cameraForward\.y\s*=\s*0/u.test(gameSource);
report.checks.sixDofSwimming = {
  valid: missingSwimSignals.length === 0 && automaticMovementSignals.length === 0 && !flattensForward,
  missingSignals: missingSwimSignals,
  automaticMovementSignals,
  flattensForward,
};
if (missingSwimSignals.length) report.errors.push(`6DOF swimming signals missing: ${missingSwimSignals.join(", ")}`);
if (automaticMovementSignals.length) report.errors.push(`Automatic movement signals remain: ${automaticMovementSignals.join(", ")}`);
if (flattensForward) report.errors.push("Forward direction is still flattened to the XZ plane.");

const missingEditorSignals = includesEvery(`${gameSource}\n${navSource}\n${editorSource}\n${htmlSource}`, [
  "duplicateSelected",
  "exportJson",
  "navEditorStorageKey",
  "cloneEditableRegion",
  "navEditable",
  "editableColliders",
  "navCollisionShape",
  "refreshColliderCache",
  "refreshColliderVisuals",
  "pickPriority",
  "nav-editor-translate",
  "nav-editor-rotate",
  "nav-editor-scale",
  "nav-editor-delete",
  "nav-editor-duplicate",
  "nav-editor-export",
  "editor-duplicate",
  "editor-export",
]);
report.checks.runtimeEditors = {
  valid: missingEditorSignals.length === 0,
  missingSignals: missingEditorSignals,
};
if (missingEditorSignals.length) report.errors.push(`Runtime editor signals missing: ${missingEditorSignals.join(", ")}`);

const portalUiSignals = includesEvery(`${gameSource}\n${configSource}\n${htmlSource}`, [
  "portalPromptRadiusExterior",
  "portalPromptRadiusInterior",
  "portalAutoRadiusExterior",
  "portalInteractionRadius",
  "interaction-hint\")?.addEventListener(\"click\"",
  "0,0 из 16 м",
  "Нажмите W, A, S или D, чтобы двигаться. Доступная дистанция ограничена.",
]);
const interactionHintIsButton = /<button\s+type="button"\s+id="interaction-hint"/u.test(htmlSource);
report.checks.portalInteractionUi = {
  valid: portalUiSignals.length === 0 && interactionHintIsButton,
  missingSignals: portalUiSignals,
  interactionHintIsButton,
};
if (portalUiSignals.length || !interactionHintIsButton) {
  report.errors.push(`Portal interaction UI regression: ${[
    ...portalUiSignals,
    ...(!interactionHintIsButton ? ["clickable interaction-hint button"] : []),
  ].join(", ")}`);
}

const ceilingHidden = /CEILING__[\s\S]{0,180}\.visible\s*=\s*false/u.test(gameSource);
report.checks.ceilingsVisibleInFps = { valid: !ceilingHidden };
if (ceilingHidden) report.errors.push("Interior ceilings are still hidden by the runtime.");

const missingOceanSignals = includesEvery(oceanSource, [
  "EquirectangularReflectionMapping",
  "patchCaustics",
  "makeSurfaceGeometry",
  "makeShaftGeometry",
  "makeMarineMicrofauna",
  "makeProceduralBubbleField",
  "makeBatchedFishFauna",
  "switchLevel",
]);
const oceanRuntimeFiles = [
  "assets/runtime/ocean/ocean_skybox_4k.webp",
  "assets/runtime/ocean/caustics_atlas_16f.png",
];
const missingOceanFiles = oceanRuntimeFiles.filter((file) => !existsSync(resolve(projectRoot, file)));
report.checks.oceanAtmosphere = {
  valid: missingOceanSignals.length === 0 && missingOceanFiles.length === 0,
  missingSignals: missingOceanSignals,
  missingFiles: missingOceanFiles,
};
if (missingOceanSignals.length) report.errors.push(`Ocean runtime signals missing: ${missingOceanSignals.join(", ")}`);
if (missingOceanFiles.length) report.errors.push(`Ocean runtime files missing: ${missingOceanFiles.join(", ")}`);

const oceanUpdateBody = methodBody(oceanSource, "update");
const gpuInstancing = oceanSource.includes("new THREE.InstancedBufferGeometry")
  && oceanSource.includes("geometry.instanceCount")
  && oceanSource.includes('new THREE.InstancedBufferAttribute(origins, 3)');
const noCpuFishLoop = !/for\s*\([^)]*(?:school|fish|fauna)[^)]*\)/iu.test(oceanUpdateBody);
const cameraAnchoredFish = /this\.fauna\.position\.set\([\s\S]{0,260}cameraPosition/u.test(oceanUpdateBody);
const fishDistanceLod = /distanceVisibility\s*=\s*1\.0\s*-\s*smoothstep/u.test(oceanSource)
  && /faunaHash\(floor\(gl_FragCoord\.xy\)\)\s*>\s*distanceVisibility/u.test(oceanSource);
const irregularSchoolShape = oceanSource.includes("const longitudinal = (random() + random() + random() - 1.5)")
  && oceanSource.includes("const lateral = (random() + random() - 1)")
  && oceanSource.includes("FAUNA_CLUSTER_COUNT");
report.checks.worldSpaceFishSchools = {
  valid: gpuInstancing && noCpuFishLoop && !cameraAnchoredFish && fishDistanceLod && irregularSchoolShape,
  gpuInstancing,
  noCpuFishLoop,
  cameraAnchoredFish,
  fishDistanceLod,
  irregularSchoolShape,
};
if (!gpuInstancing) report.errors.push("Fish fauna is not a single GPU-instanced batch.");
if (!noCpuFishLoop) report.errors.push("Fish fauna still performs per-school CPU work every frame.");
if (cameraAnchoredFish) report.errors.push("Fish schools still inherit cameraPosition every frame.");
if (!fishDistanceLod) report.errors.push("Instanced fish need distance dithering before sub-pixel geometry appears.");
if (!irregularSchoolShape) report.errors.push("Fish schools still use a line-like formation instead of an irregular volume.");

const patchCausticsBody = methodBody(oceanSource, "patchCaustics");
const clearCausticsBody = methodBody(oceanSource, "clearCaustics");
const switchLevelBody = methodBody(oceanSource, "switchLevel");
const disposeOceanBody = methodBody(oceanSource, "dispose");
const ceilingProjection = (
  /(?:ceiling|upper)[A-Za-z0-9_]*\s*=\s*smoothstep\([^;]*-\s*vOceanWorldNormal\.y/iu.test(patchCausticsBody)
  || (
    /[A-Za-z0-9_]+\s*=\s*normalize\(\s*vOceanWorldNormal\s*\)/u.test(patchCausticsBody)
    && /(?:ceiling|upper)[A-Za-z0-9_]*\s*=\s*smoothstep\([^;]*-\s*[A-Za-z0-9_]+\.y/iu.test(patchCausticsBody)
  )
  || /dot\(\s*-?vOceanWorldNormal\s*,\s*vec3\(\s*0(?:\.0)?\s*,\s*-1(?:\.0)?\s*,\s*0(?:\.0)?\s*\)\s*\)/u.test(patchCausticsBody)
  || /dot\(\s*vOceanWorldNormal\s*,\s*(?:OCEAN_)?(?:CEILING|UPPER)_[A-Z0-9_]+\s*\)/u.test(patchCausticsBody)
);
const ceilingUvAnimation = (
  /(?:ceiling|upper)[A-Za-z0-9_]*(?:uv|projection)[A-Za-z0-9_]*\s*=[^;]*uOceanTime/iu.test(patchCausticsBody)
  || /uOceanTime[^;]*[A-Za-z0-9_]*(?:ceiling|upper)[A-Za-z0-9_]*(?:uv|projection)/iu.test(patchCausticsBody)
);
const ceilingPattern = /(?:ceiling|upper)[A-Za-z0-9_]*(?:light|pattern|caustic)[A-Za-z0-9_]*\s*=[^;]*oceanPattern\s*\(/iu
  .test(patchCausticsBody);
const ceilingAttenuationMatch = patchCausticsBody.match(
  /(?:float\s+)?([A-Za-z0-9_]*(?:ceiling|upper|bounce)[A-Za-z0-9_]*(?:fade|falloff|attenuation|intensity|strength)[A-Za-z0-9_]*)\s*=/iu,
);
const ceilingAttenuation = (
  Boolean(ceilingAttenuationMatch)
  && new RegExp(
    `outgoingLight\\s*\\+=\\s*[^;]*(?:ceiling|upper)[^;]*${ceilingAttenuationMatch?.[1] ?? "__missing__"}`,
    "iu",
  ).test(patchCausticsBody)
);
const causticsRestore = (
  /\.onBeforeCompile\s*=\s*patch\.originalCompile/u.test(clearCausticsBody)
  && /\.customProgramCacheKey\s*=\s*patch\.originalCacheKey/u.test(clearCausticsBody)
  && /causticPatches\.length\s*=\s*0/u.test(clearCausticsBody)
);
const switchClearsBeforePatching = (
  switchLevelBody.indexOf("clearCaustics(") >= 0
  && switchLevelBody.indexOf("patchCaustics(") > switchLevelBody.indexOf("clearCaustics(")
);
const disposeClearsCaustics = disposeOceanBody.includes("clearCaustics(");
const ceilingCausticsFailures = [
  [ceilingProjection, "ceiling-facing projection"],
  [ceilingUvAnimation, "separately animated ceiling UV projection"],
  [ceilingPattern, "separate ceiling caustics sample"],
  [ceilingAttenuation, "separate ceiling attenuation/intensity"],
  [causticsRestore, "material shader restoration in clearCaustics"],
  [switchClearsBeforePatching, "clear-before-patch lifecycle in switchLevel"],
  [disposeClearsCaustics, "caustics cleanup in dispose"],
].filter(([valid]) => !valid).map(([, label]) => label);
report.checks.ceilingCaustics = {
  valid: ceilingCausticsFailures.length === 0,
  ceilingProjection,
  separateUvAnimation: ceilingUvAnimation,
  separatePattern: ceilingPattern,
  separateAttenuation: ceilingAttenuation,
  restoresPatchedMaterials: causticsRestore,
  clearsBeforeLevelPatch: switchClearsBeforePatching,
  clearsOnDispose: disposeClearsCaustics,
  missing: ceilingCausticsFailures,
};
if (ceilingCausticsFailures.length) {
  report.errors.push(`Ceiling caustics regression: missing ${ceilingCausticsFailures.join(", ")}.`);
}

const missingRenderPipelineSignals = includesEvery(gameSource, [
  "RENDER_PROFILES",
  "INTERIOR_RENDER_OVERRIDES",
  "WebGLRenderTarget",
  "HalfFloatType",
  "uBloomThreshold",
  "uWaterDistortion",
  "uSurfaceGradient",
  "ACESFilmicToneMapping",
  "postFxPermanentlyDisabled",
  "renderProfileForCurrentLevel",
  "preferredPixelRatio",
  "prepareDistanceCulling",
  "setStaticLevelOptimization",
  "LEGACY_OCEAN_VFX_PATTERN",
]);
const renderFrameBody = methodBody(gameSource, "renderFrame");
const editorPostFxFallback = renderFrameBody.includes("!this.isEditorActive()");
const adaptivePostFxFallback = methodBody(gameSource, "updatePostFxPerformance")
  .includes("POST_FX_SLOW_FRAME_LIMIT");
report.checks.cinematicRenderPipeline = {
  valid: missingRenderPipelineSignals.length === 0 && editorPostFxFallback && adaptivePostFxFallback,
  missingSignals: missingRenderPipelineSignals,
  editorPostFxFallback,
  adaptivePostFxFallback,
};
if (missingRenderPipelineSignals.length || !editorPostFxFallback || !adaptivePostFxFallback) {
  report.errors.push(`Cinematic render pipeline regression: ${[
    ...missingRenderPipelineSignals,
    ...(!editorPostFxFallback ? ["editor-safe direct render fallback"] : []),
    ...(!adaptivePostFxFallback ? ["adaptive post-FX fallback"] : []),
  ].join(", ")}`);
}

const gameplayAssetPath = "levels/gameplay_assets.glb";
if (!existsSync(resolve(projectRoot, gameplayAssetPath))) {
  report.checks.gameplayAssets = { valid: false, missingFile: gameplayAssetPath };
  report.errors.push(`${gameplayAssetPath} is missing.`);
} else {
  const json = await glbJson(gameplayAssetPath);
  const names = new Set((json.nodes ?? []).map((node) => node.name).filter(Boolean));
  const requiredNames = [
    "GAMEPLAY_ASSETS_ROOT",
    "ASSET__PART__pressure_hull",
    "ASSET__PART__propulsion_core",
    "ASSET__PART__navigation_array",
    "ASSET__PART__life_support",
    "ASSET__PART__power_cell",
    "ASSET__OXYGEN_CYLINDER",
    "ASSET__CORPSE_DIVER",
    "ASSET__SHIP",
    "SHIP_STAGE__1",
    "SHIP_STAGE__2",
    "SHIP_STAGE__3",
    "SHIP_STAGE__4",
    "SHIP_STAGE__5",
  ];
  const missing = requiredNames.filter((name) => !names.has(name));
  report.checks.gameplayAssets = {
    valid: missing.length === 0,
    nodeCount: json.nodes?.length ?? 0,
    meshCount: json.meshes?.length ?? 0,
    materialCount: json.materials?.length ?? 0,
    missing,
  };
  if (missing.length) report.errors.push(`Gameplay asset nodes missing: ${missing.join(", ")}`);
}

const levelFiles = [
  "levels/exterior_seafloor_all_locations.glb",
  "levels/interior_main_base.glb",
  "levels/interior_research_outpost.glb",
  "levels/interior_service_depot.glb",
  "levels/interior_derelict_station.glb",
  "levels/interior_sonar_beacon.glb",
];
for (const file of levelFiles) {
  if (!existsSync(resolve(projectRoot, file))) report.errors.push(`Level file missing: ${file}`);
}
report.checks.levelFiles = {
  valid: levelFiles.every((file) => existsSync(resolve(projectRoot, file))),
  count: levelFiles.length,
};

const buildReportPath = resolve(projectRoot, "audit/level_build_report.json");
if (existsSync(buildReportPath)) {
  const buildReport = JSON.parse(await readFile(buildReportPath, "utf8"));
  const metrics = buildReport.terrain ?? buildReport.terrain_metrics ?? {};
  const exterior = (buildReport.levels ?? []).find((level) => level.level_id === "seafloor_world");
  const range = Number(
    metrics.terrain_range_z
    ?? metrics.range_z
    ?? exterior?.terrain_range_z
    ?? buildReport.terrain_range_z
    ?? 0,
  );
  const terrainMaximum = Number(
    metrics.terrain_max_z
    ?? metrics.max_z
    ?? exterior?.terrain_max_z
    ?? buildReport.terrain_max_z
    ?? Number.POSITIVE_INFINITY,
  );
  const detailCount = Number(
    buildReport.structural_detail_objects
    ?? buildReport.detail_metrics?.structural_detail_objects
    ?? 0,
  );
  const boundsMin = exterior?.bounds_min ?? [];
  const boundsMax = exterior?.bounds_max ?? [];
  const width = Number(boundsMax[0] ?? 0) - Number(boundsMin[0] ?? 0);
  const depth = Number(boundsMax[1] ?? 0) - Number(boundsMin[1] ?? 0);
  report.checks.terrainRelief = {
    valid: range >= 48 && terrainMaximum <= 31.1,
    rangeMeters: range,
    minimumRangeMeters: 48,
    maximumHeightMeters: terrainMaximum,
    maximumAllowedHeightMeters: 31.1,
  };
  report.checks.exteriorScale = {
    valid: width >= 400 && depth >= 350,
    widthMeters: width,
    depthMeters: depth,
    areaSquareMeters: width * depth,
  };
  report.checks.structuralDetail = { valid: detailCount >= 120, objectCount: detailCount };
  if (range < 48) report.errors.push(`Terrain range metric is ${range} m; expected at least 48 m.`);
  if (terrainMaximum > 31.1) {
    report.errors.push(`Terrain maximum is ${terrainMaximum} m; expected no more than 31.1 m.`);
  }
  if (width < 400 || depth < 350) {
    report.errors.push(`Exterior scale is ${width} x ${depth} m; expected at least 400 x 350 m.`);
  }
  if (detailCount < 120) report.warnings.push(`Structural detail metric is ${detailCount}; expected at least 120.`);
} else {
  report.warnings.push("Level build report is missing.");
}

report.valid = report.errors.length === 0;
const reportPath = resolve(projectRoot, "audit/first_person_delivery_report.json");
await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
console.log(JSON.stringify({
  valid: report.valid,
  errors: report.errors.length,
  warnings: report.warnings.length,
  reportPath,
}, null, 2));
if (!report.valid) process.exitCode = 1;
