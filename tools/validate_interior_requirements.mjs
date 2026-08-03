import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const JSON_CHUNK_TYPE = 0x4e4f534a;
const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(scriptDir, "..");

const levelsDir = path.resolve(process.argv[2] ?? path.join(projectRoot, "levels"));
const requirementsPath = path.resolve(
  process.argv[3] ??
    path.join(projectRoot, "levels", "interior_requirements.json"),
);
const manifestPath = path.resolve(
  process.argv[4] ?? path.join(projectRoot, "levels", "level_manifest.json"),
);
const reportPath = path.resolve(
  process.argv[5] ??
    path.join(projectRoot, "audit", "interior_requirements_report.json"),
);

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function readGlb(filePath) {
  const buffer = fs.readFileSync(filePath);
  if (buffer.length < 20) {
    throw new Error(`GLB is too short: ${buffer.length} bytes`);
  }

  const magic = buffer.toString("utf8", 0, 4);
  const version = buffer.readUInt32LE(4);
  const declaredLength = buffer.readUInt32LE(8);
  if (magic !== "glTF") {
    throw new Error(`Invalid GLB magic: ${JSON.stringify(magic)}`);
  }
  if (version !== 2) {
    throw new Error(`Unsupported GLB version: ${version}`);
  }
  if (declaredLength !== buffer.length) {
    throw new Error(
      `Declared GLB length ${declaredLength} differs from ${buffer.length}`,
    );
  }

  let offset = 12;
  let jsonChunk = null;
  while (offset + 8 <= buffer.length) {
    const chunkLength = buffer.readUInt32LE(offset);
    const chunkType = buffer.readUInt32LE(offset + 4);
    const chunkStart = offset + 8;
    const chunkEnd = chunkStart + chunkLength;
    if (chunkEnd > buffer.length) {
      throw new Error(`GLB chunk at ${offset} exceeds declared file length`);
    }
    if (chunkType === JSON_CHUNK_TYPE && jsonChunk === null) {
      jsonChunk = buffer.subarray(chunkStart, chunkEnd);
    }
    offset = chunkEnd;
  }

  if (offset !== buffer.length) {
    throw new Error(`GLB has ${buffer.length - offset} trailing bytes`);
  }
  if (jsonChunk === null) {
    throw new Error("GLB does not contain a JSON chunk");
  }

  const jsonText = jsonChunk
    .toString("utf8")
    .replace(/\u0000+$/u, "")
    .trim();
  return {
    bytes: buffer.length,
    gltf: JSON.parse(jsonText),
  };
}

function countBy(values, keyFn) {
  const counts = {};
  for (const value of values) {
    const key = keyFn(value);
    if (key) counts[key] = (counts[key] ?? 0) + 1;
  }
  return Object.fromEntries(
    Object.entries(counts).sort(([left], [right]) =>
      left.localeCompare(right),
    ),
  );
}

function nodeByName(nodes, name) {
  return nodes.find((node) => node.name === name);
}

function checkZones(nodes, requirements, errors) {
  const actualZones = nodes.filter(
    (node) =>
      node.name?.startsWith("ZONE__") ||
      node.extras?.kind === "interior_zone",
  );
  const checks = requirements.map((required) => {
    const matches = actualZones.filter((node) => node.name === required.name);
    const node = matches[0];
    const kindMatches = node?.extras?.kind === "interior_zone";
    const purposeMatches = node?.extras?.purpose === required.purpose;
    const valid =
      matches.length === 1 && Boolean(node) && kindMatches && purposeMatches;

    if (matches.length === 0) {
      errors.push(`Missing required zone ${required.name}`);
    } else if (matches.length > 1) {
      errors.push(`Zone ${required.name} occurs ${matches.length} times`);
    }
    if (node && !kindMatches) {
      errors.push(`${required.name} does not have kind=interior_zone`);
    }
    if (node && !purposeMatches) {
      errors.push(
        `${required.name} purpose is ${JSON.stringify(node.extras?.purpose)}, ` +
          `expected ${JSON.stringify(required.purpose)}`,
      );
    }

    return {
      name: required.name,
      expectedPurpose: required.purpose,
      actualPurpose: node?.extras?.purpose ?? null,
      occurrences: matches.length,
      valid,
    };
  });

  return {
    actualZoneNames: actualZones
      .map((node) => node.name)
      .filter(Boolean)
      .sort(),
    checks,
  };
}

function checkModules(nodes, requirements, errors) {
  const moduleNodes = nodes.filter((node) => node.extras?.module_key);
  const counts = countBy(moduleNodes, (node) => node.extras.module_key);
  const checks = requirements.map((required) => {
    const actualCount = counts[required.module_key] ?? 0;
    const valid = actualCount >= required.min_count;
    if (!valid) {
      errors.push(
        `Module ${required.module_key} count ${actualCount} is below ` +
          `required ${required.min_count}`,
      );
    }
    return {
      moduleKey: required.module_key,
      minimumCount: required.min_count,
      actualCount,
      valid,
    };
  });
  return { counts, checks };
}

function checkPortal(
  nodes,
  required,
  manifestLocation,
  manifestExteriorFile,
  errors,
) {
  const portals = nodes.filter(
    (node) => node.extras?.kind === "level_portal",
  );
  const matches = portals.filter((node) => node.name === required.name);
  const node = matches[0];
  const checks = {
    occurrences: matches.length,
    kind: node?.extras?.kind === "level_portal",
    locationId: node?.extras?.location_id === manifestLocation?.id,
    targetLevel: node?.extras?.target_level === required.target_level,
    targetSpawn: node?.extras?.target_spawn === required.target_spawn,
    loadingScreen: node?.extras?.loading_screen === true,
  };
  const manifestChecks = {
    interiorExitPortal:
      manifestLocation?.interior_exit_portal === required.name,
    targetLevel: required.target_level === manifestExteriorFile,
    targetSpawn:
      manifestLocation?.exterior_return_spawn === required.target_spawn,
  };

  if (portals.length !== 1) {
    errors.push(`Expected exactly one portal node, found ${portals.length}`);
  }
  if (matches.length !== 1) {
    errors.push(
      `Required portal ${required.name} occurs ${matches.length} times`,
    );
  }
  for (const [key, valid] of Object.entries(checks)) {
    if (key !== "occurrences" && !valid) {
      errors.push(`Portal ${required.name} failed ${key} check`);
    }
  }
  if (!manifestChecks.interiorExitPortal) {
    errors.push(
      `Manifest interior_exit_portal does not match ${required.name}`,
    );
  }
  if (!manifestChecks.targetSpawn) {
    errors.push(
      `Manifest exterior_return_spawn does not match ` +
        `${required.target_spawn}`,
    );
  }
  if (!manifestChecks.targetLevel) {
    errors.push(
      `Portal target ${required.target_level} does not match manifest ` +
        `exterior file ${manifestExteriorFile}`,
    );
  }

  return {
    name: required.name,
    actualTargetLevel: node?.extras?.target_level ?? null,
    actualTargetSpawn: node?.extras?.target_spawn ?? null,
    checks,
    manifestChecks,
    valid:
      portals.length === 1 &&
      matches.length === 1 &&
      Object.entries(checks).every(
        ([key, value]) => key === "occurrences" || value,
      ) &&
      manifestChecks.interiorExitPortal &&
      manifestChecks.targetLevel &&
      manifestChecks.targetSpawn,
  };
}

function checkSpawn(nodes, required, manifestLocation, errors) {
  const spawns = nodes.filter(
    (node) => node.extras?.kind === "player_spawn",
  );
  const matches = spawns.filter((node) => node.name === required.name);
  const node = matches[0];
  const checks = {
    occurrences: matches.length,
    kind: node?.extras?.kind === "player_spawn",
    spawnId: node?.extras?.spawn_id === required.spawn_id,
    manifestName:
      manifestLocation?.interior_entry_spawn === required.name,
  };

  if (spawns.length !== 1) {
    errors.push(`Expected exactly one player spawn, found ${spawns.length}`);
  }
  if (matches.length !== 1) {
    errors.push(
      `Required spawn ${required.name} occurs ${matches.length} times`,
    );
  }
  for (const [key, valid] of Object.entries(checks)) {
    if (key !== "occurrences" && !valid) {
      errors.push(`Spawn ${required.name} failed ${key} check`);
    }
  }

  return {
    name: required.name,
    translation: node?.translation ?? [0, 0, 0],
    checks,
    valid:
      spawns.length === 1 &&
      matches.length === 1 &&
      Object.entries(checks).every(
        ([key, value]) => key === "occurrences" || value,
      ),
  };
}

function checkCollisionHints(nodes, requirements, errors) {
  const checks = {};
  for (const [name, required] of Object.entries(requirements)) {
    const semanticNodes = nodes.filter(
      (node) => node.extras?.semantic === required.semantic,
    );
    const matchingNodes = semanticNodes.filter(
      (node) => node.extras?.collision_hint === required.collision_hint,
    );
    const missingHintNodes = semanticNodes
      .filter(
        (node) => node.extras?.collision_hint !== required.collision_hint,
      )
      .map((node) => node.name ?? "(unnamed)");
    const valid =
      matchingNodes.length >= required.min_count &&
      missingHintNodes.length === 0;

    if (matchingNodes.length < required.min_count) {
      errors.push(
        `Collision ${name} count ${matchingNodes.length} is below ` +
          `required ${required.min_count}`,
      );
    }
    if (missingHintNodes.length > 0) {
      errors.push(
        `Nodes with semantic=${required.semantic} missing ` +
          `collision_hint=${required.collision_hint}: ` +
          missingHintNodes.join(", "),
      );
    }
    checks[name] = {
      semantic: required.semantic,
      collisionHint: required.collision_hint,
      minimumCount: required.min_count,
      semanticNodeCount: semanticNodes.length,
      matchingNodeCount: matchingNodes.length,
      missingHintNodes,
      valid,
    };
  }
  return checks;
}

function blenderPositionToGltf(position) {
  return [position[0], position[2], -position[1]];
}

function horizontalDistance(left, right) {
  return Math.hypot(left[0] - right[0], left[2] - right[2]);
}

function checkUnsafeExteriorSpawns(
  requirements,
  manifest,
  exteriorGltf,
  warnings,
  errors,
) {
  const nodes = exteriorGltf.nodes ?? [];
  const checks = [];
  for (const required of requirements) {
    const manifestLocation = manifest.locations.find(
      (location) => location.id === required.location_id,
    );
    const spawn = nodeByName(nodes, required.spawn_name);
    if (!manifestLocation) {
      errors.push(
        `Manifest does not contain location ${required.location_id}`,
      );
    }
    if (!spawn) {
      errors.push(`Exterior does not contain ${required.spawn_name}`);
    }

    const rawCenter = manifestLocation?.exterior_position;
    const center =
      Array.isArray(rawCenter) && rawCenter.length === 3
        ? blenderPositionToGltf(rawCenter)
        : null;
    const spawnPosition =
      Array.isArray(spawn?.translation) && spawn.translation.length === 3
        ? spawn.translation
        : null;
    const distance =
      center && spawnPosition
        ? horizontalDistance(center, spawnPosition)
        : null;
    const unsafe =
      distance !== null &&
      distance < required.minimum_safe_horizontal_distance_m;

    if (unsafe) {
      warnings.push({
        code: "UNSAFE_EXTERIOR_RETURN_SPAWN",
        locationId: required.location_id,
        spawnName: required.spawn_name,
        spawnPositionGltf: spawnPosition.map((value) =>
          Number(value.toFixed(4)),
        ),
        locationCenterGltf: center.map((value) =>
          Number(value.toFixed(4)),
        ),
        horizontalDistanceMeters: Number(distance.toFixed(4)),
        minimumSafeHorizontalDistanceMeters:
          required.minimum_safe_horizontal_distance_m,
        reason: required.reason,
      });
    }

    checks.push({
      locationId: required.location_id,
      spawnName: required.spawn_name,
      nodePresent: Boolean(spawn),
      manifestLocationPresent: Boolean(manifestLocation),
      horizontalDistanceMeters:
        distance === null ? null : Number(distance.toFixed(4)),
      minimumSafeHorizontalDistanceMeters:
        required.minimum_safe_horizontal_distance_m,
      unsafe,
    });
  }
  return checks;
}

const requirements = readJson(requirementsPath);
const manifest = readJson(manifestPath);
const manifestById = new Map(
  manifest.locations.map((location) => [location.id, location]),
);
const results = [];
const globalErrors = [];
const warnings = [];

if (requirements.interiors.length !== 5) {
  globalErrors.push(
    `Requirements define ${requirements.interiors.length} interiors, expected 5`,
  );
}

for (const required of requirements.interiors) {
  const errors = [];
  const filePath = path.join(levelsDir, required.file);
  const manifestLocation = manifestById.get(required.id);
  const result = {
    id: required.id,
    file: required.file,
    exists: fs.existsSync(filePath),
    valid: false,
    errors,
  };

  if (!manifestLocation) {
    errors.push(`Manifest does not contain location ${required.id}`);
  } else if (manifestLocation.interior_file !== required.file) {
    errors.push(
      `Manifest maps ${required.id} to ${manifestLocation.interior_file}, ` +
        `expected ${required.file}`,
    );
  }

  if (!result.exists) {
    errors.push(`Missing interior file ${required.file}`);
    results.push(result);
    continue;
  }

  try {
    const { bytes, gltf } = readGlb(filePath);
    const nodes = gltf.nodes ?? [];
    const root = nodes.find((node) =>
      node.name?.startsWith("LEVEL_ROOT__"),
    );
    const rootValid =
      root?.extras?.level_id === required.id &&
      root?.extras?.level_kind === "interior";
    if (!rootValid) {
      errors.push(
        `Interior root metadata does not identify ${required.id}`,
      );
    }

    result.bytes = bytes;
    result.nodeCount = nodes.length;
    result.root = {
      name: root?.name ?? null,
      levelId: root?.extras?.level_id ?? null,
      levelKind: root?.extras?.level_kind ?? null,
      valid: rootValid,
    };
    result.zones = checkZones(nodes, required.required_zones, errors);
    result.modules = checkModules(
      nodes,
      required.required_modules,
      errors,
    );
    result.portal = checkPortal(
      nodes,
      required.portal,
      manifestLocation,
      manifest.exterior.file,
      errors,
    );
    result.spawn = checkSpawn(
      nodes,
      required.spawn,
      manifestLocation,
      errors,
    );
    result.collision = checkCollisionHints(
      nodes,
      requirements.collision_requirements,
      errors,
    );
  } catch (error) {
    errors.push(`${error.name}: ${error.message}`);
  }

  result.valid = errors.length === 0;
  results.push(result);
}

const exteriorPath = path.join(levelsDir, requirements.exterior.file);
let unsafeExteriorSpawnChecks = [];
if (!fs.existsSync(exteriorPath)) {
  globalErrors.push(`Missing exterior file ${requirements.exterior.file}`);
} else {
  try {
    const { gltf } = readGlb(exteriorPath);
    unsafeExteriorSpawnChecks = checkUnsafeExteriorSpawns(
      requirements.exterior.known_unsafe_return_spawns,
      manifest,
      gltf,
      warnings,
      globalErrors,
    );
  } catch (error) {
    globalErrors.push(
      `Could not inspect exterior GLB: ${error.name}: ${error.message}`,
    );
  }
}

const report = {
  validator: "Abyssal Signal interior requirements validator",
  generatedAt: new Date().toISOString(),
  levelsDir,
  requirementsPath,
  manifestPath,
  expectedInteriorCount: requirements.interiors.length,
  checkedInteriorCount: results.length,
  validInteriorCount: results.filter((result) => result.valid).length,
  invalidInteriorCount: results.filter((result) => !result.valid).length,
  globalErrors,
  warnings,
  warningCount: warnings.length,
  unsafeExteriorSpawnChecks,
  valid:
    globalErrors.length === 0 &&
    results.every((result) => result.valid),
  results,
};

fs.mkdirSync(path.dirname(reportPath), { recursive: true });
fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");

process.stdout.write(
  `${JSON.stringify(
    {
      valid: report.valid,
      expectedInteriorCount: report.expectedInteriorCount,
      checkedInteriorCount: report.checkedInteriorCount,
      validInteriorCount: report.validInteriorCount,
      invalidInteriorCount: report.invalidInteriorCount,
      globalErrorCount: report.globalErrors.length,
      warningCount: report.warningCount,
      reportPath,
    },
    null,
    2,
  )}\n`,
);

if (!report.valid) {
  process.exitCode = 2;
}
