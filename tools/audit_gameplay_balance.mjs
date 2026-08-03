import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  GAME_CONFIG,
  GAS_SLOTS,
  LEVELS,
  PART_SLOTS,
} from "../src/game/config.js";

const toolsDir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(toolsDir, "..");
const builderPath = path.join(toolsDir, "build_underwater_levels.py");
const levelsDir = path.join(rootDir, "levels");
const reportPath = path.join(rootDir, "audit", "gameplay_balance_report.json");
const ASSUMED_ANSWER_SECONDS = 8;
const CORRECT_FEEDBACK_SECONDS = 0.26;
const WRONG_FEEDBACK_SECONDS = 0.85;

function fullMoveSeconds(distance) {
  return distance / GAME_CONFIG.movement.swimSpeed;
}

const EXTERIOR_MOVE_SECONDS = fullMoveSeconds(GAME_CONFIG.movement.exteriorDistance);
const INTERIOR_MOVE_SECONDS = fullMoveSeconds(GAME_CONFIG.movement.interiorDistance);
const exteriorCycleSeconds = ASSUMED_ANSWER_SECONDS + CORRECT_FEEDBACK_SECONDS + EXTERIOR_MOVE_SECONDS;
const interiorCycleSeconds = ASSUMED_ANSWER_SECONDS + CORRECT_FEEDBACK_SECONDS + INTERIOR_MOVE_SECONDS;
const WRONG_CYCLE_OXYGEN = GAME_CONFIG.oxygen.answerCost
  + GAME_CONFIG.oxygen.passiveDrainPerSecond * (ASSUMED_ANSWER_SECONDS + WRONG_FEEDBACK_SECONDS);

function oxygenForMoves(moves, cycleSeconds) {
  return moves * (
    GAME_CONFIG.oxygen.answerCost
    + GAME_CONFIG.oxygen.passiveDrainPerSecond * cycleSeconds
  );
}

function wrongAnswerReserve(oxygen) {
  return Math.max(0, Math.floor((oxygen - 0.001) / WRONG_CYCLE_OXYGEN));
}

function distance2D(a, b) {
  return Math.hypot(b[0] - a[0], b[1] - a[1]);
}

function parseRoutes() {
  const source = fs.readFileSync(builderPath, "utf8");
  const block = source.match(/ROUTES\s*=\s*\{([\s\S]*?)\n\}/)?.[1];
  if (!block) throw new Error("ROUTES was not found in build_underwater_levels.py");

  const routes = {};
  const entryPattern = /"([^"]+)"\s*:\s*\[([\s\S]*?)\],/g;
  for (const match of block.matchAll(entryPattern)) {
    const points = [...match[2].matchAll(/\((-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)\)/g)]
      .map((point) => [Number(point[1]), Number(point[2])]);
    if (points.length < 2) throw new Error(`Route ${match[1]} has fewer than two points`);
    routes[match[1]] = points;
  }
  return routes;
}

function routeMetrics(points) {
  const segmentLengths = points.slice(1).map((point, index) => distance2D(points[index], point));
  const length = segmentLengths.reduce((sum, value) => sum + value, 0);
  const step = GAME_CONFIG.movement.exteriorDistance;
  const idealMoves = Math.ceil(length / step);
  // Following each authored corridor bend is a deliberately conservative
  // upper bound; free steering can merge the remainder of adjacent steps.
  const corridorMoves = segmentLengths.reduce((sum, value) => sum + Math.ceil(value / step), 0);
  return {
    lengthMeters: length,
    segmentLengthsMeters: segmentLengths,
    idealMoves,
    corridorMoves,
    idealOneWayOxygen: oxygenForMoves(idealMoves, exteriorCycleSeconds),
    corridorOneWayOxygen: oxygenForMoves(corridorMoves, exteriorCycleSeconds),
    idealOneWayActiveSeconds: idealMoves * exteriorCycleSeconds,
    corridorOneWayActiveSeconds: corridorMoves * exteriorCycleSeconds,
  };
}

function identityMatrix() {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}

function multiplyMatrices(a, b) {
  const result = new Array(16).fill(0);
  for (let column = 0; column < 4; column += 1) {
    for (let row = 0; row < 4; row += 1) {
      for (let index = 0; index < 4; index += 1) {
        result[column * 4 + row] += a[index * 4 + row] * b[column * 4 + index];
      }
    }
  }
  return result;
}

function matrixFromNode(node) {
  if (Array.isArray(node.matrix)) return node.matrix;
  const [x, y, z, w] = node.rotation ?? [0, 0, 0, 1];
  const [sx, sy, sz] = node.scale ?? [1, 1, 1];
  const [tx, ty, tz] = node.translation ?? [0, 0, 0];
  const x2 = x + x;
  const y2 = y + y;
  const z2 = z + z;
  const xx = x * x2;
  const xy = x * y2;
  const xz = x * z2;
  const yy = y * y2;
  const yz = y * z2;
  const zz = z * z2;
  const wx = w * x2;
  const wy = w * y2;
  const wz = w * z2;
  return [
    (1 - (yy + zz)) * sx, (xy + wz) * sx, (xz - wy) * sx, 0,
    (xy - wz) * sy, (1 - (xx + zz)) * sy, (yz + wx) * sy, 0,
    (xz + wy) * sz, (yz - wx) * sz, (1 - (xx + yy)) * sz, 0,
    tx, ty, tz, 1,
  ];
}

function readGlbJson(filePath) {
  const buffer = fs.readFileSync(filePath);
  if (buffer.readUInt32LE(0) !== 0x46546c67) throw new Error(`${path.basename(filePath)} is not a GLB file`);
  let offset = 12;
  while (offset + 8 <= buffer.length) {
    const chunkLength = buffer.readUInt32LE(offset);
    const chunkType = buffer.readUInt32LE(offset + 4);
    if (chunkType === 0x4e4f534a) {
      return JSON.parse(buffer.subarray(offset + 8, offset + 8 + chunkLength).toString("utf8").trim());
    }
    offset += 8 + chunkLength;
  }
  throw new Error(`JSON chunk is missing in ${path.basename(filePath)}`);
}

function namedWorldPositions(gltf) {
  const nodes = gltf.nodes ?? [];
  const parents = new Map();
  nodes.forEach((node, parentIndex) => {
    for (const childIndex of node.children ?? []) parents.set(childIndex, parentIndex);
  });
  const cache = new Map();
  const worldMatrix = (index) => {
    if (cache.has(index)) return cache.get(index);
    const local = matrixFromNode(nodes[index]);
    const parent = parents.get(index);
    const world = parent === undefined ? local : multiplyMatrices(worldMatrix(parent), local);
    cache.set(index, world);
    return world;
  };
  const positions = new Map();
  nodes.forEach((node, index) => {
    if (!node.name) return;
    const matrix = worldMatrix(index);
    positions.set(node.name, [matrix[12], matrix[13], matrix[14]]);
  });
  return positions;
}

function withOffset(position, offset) {
  return [
    position[0] + (offset?.[0] ?? 0),
    position[1] + (offset?.[1] ?? 0),
    position[2] + (offset?.[2] ?? 0),
  ];
}

function navDistance(a, b) {
  // glTF is Y-up; gameplay navigation is measured in the X/Z plane.
  return Math.hypot(b[0] - a[0], b[2] - a[2]);
}

function segmentMoves(a, b, step) {
  return Math.ceil(navDistance(a, b) / step);
}

function simulateInteriorOrder({ startOxygen, spawn, part, gas, portal, gasFirst }) {
  const step = GAME_CONFIG.movement.interiorDistance;
  const max = GAME_CONFIG.oxygen.max;
  const restore = GAME_CONFIG.oxygen.cylinderRestore;
  const first = gasFirst ? gas : part;
  const second = gasFirst ? part : gas;
  const legs = [
    { label: gasFirst ? "spawn_to_gas" : "spawn_to_part", from: spawn, to: first },
    { label: gasFirst ? "gas_to_part" : "part_to_gas", from: first, to: second },
    { label: gasFirst ? "part_to_portal" : "gas_to_portal", from: second, to: portal },
  ].map((leg) => ({
    ...leg,
    meters: navDistance(leg.from, leg.to),
    moves: segmentMoves(leg.from, leg.to, step),
  }));

  let oxygen = startOxygen;
  for (let index = 0; index < legs.length; index += 1) {
    oxygen -= oxygenForMoves(legs[index].moves, interiorCycleSeconds);
    const reachesGas = gasFirst ? index === 0 : index === 1;
    if (reachesGas && oxygen > 0) oxygen = Math.min(max, oxygen + restore);
  }
  return {
    order: gasFirst ? "gas_then_part" : "part_then_gas",
    legs: legs.map(({ label, meters, moves }) => ({
      label,
      meters,
      moves,
      activeSeconds: moves * interiorCycleSeconds,
      oxygenCost: oxygenForMoves(moves, interiorCycleSeconds),
    })),
    totalMeters: legs.reduce((sum, leg) => sum + leg.meters, 0),
    totalMoves: legs.reduce((sum, leg) => sum + leg.moves, 0),
    oxygenAtExteriorPortal: oxygen,
  };
}

function exteriorGasFor(siteId) {
  return GAS_SLOTS.find((slot) => slot.levelId === "seafloor_world" && slot.anchor.includes(`__${siteId}__`));
}

function interiorGasFor(siteId) {
  return GAS_SLOTS.find((slot) => slot.levelId === siteId);
}

function simulateExteriorGas(arrivalOxygen, slot) {
  if (!slot) return null;
  const offsetDistance = Math.hypot(slot.offset?.[0] ?? 0, slot.offset?.[2] ?? 0);
  const approachMoves = Math.ceil(offsetDistance / GAME_CONFIG.movement.exteriorDistance);
  const approachCost = oxygenForMoves(approachMoves, exteriorCycleSeconds);
  let oxygen = arrivalOxygen - approachCost;
  const canReach = oxygen > 0;
  if (canReach) oxygen = Math.min(GAME_CONFIG.oxygen.max, oxygen + GAME_CONFIG.oxygen.cylinderRestore);
  oxygen -= approachCost;
  return {
    id: slot.id,
    offsetDistanceMeters: offsetDistance,
    approachMovesEachWay: approachMoves,
    approachOxygenEachWay: approachCost,
    canReach,
    oxygenBackAtPortal: oxygen,
  };
}

function round(value) {
  return Math.round(value * 100) / 100;
}

const routes = parseRoutes();
const results = [];
const errors = [];
if (GAME_CONFIG.oxygen.answerCost !== 2) {
  errors.push(`answerCost must be exactly 2 O2, got ${GAME_CONFIG.oxygen.answerCost}`);
}
if (GAME_CONFIG.oxygen.passiveDrainPerSecond !== 0.24) {
  errors.push(`passiveDrainPerSecond must be the accelerated 0.24 O2/s, got ${GAME_CONFIG.oxygen.passiveDrainPerSecond}`);
}

for (const [siteId, points] of Object.entries(routes)) {
  const route = routeMetrics(points);
  const exteriorGas = exteriorGasFor(siteId);
  const interiorGasSlot = interiorGasFor(siteId);
  const partSlot = PART_SLOTS.find((slot) => slot.levelId === siteId);
  const arrivalOxygen = GAME_CONFIG.oxygen.max - route.corridorOneWayOxygen;
  const gasExcursion = simulateExteriorGas(arrivalOxygen, exteriorGas);
  const oxygenAtInterior = gasExcursion?.oxygenBackAtPortal ?? arrivalOxygen;

  let interior = null;
  if (partSlot && interiorGasSlot) {
    const gltf = readGlbJson(path.join(levelsDir, LEVELS[siteId].file));
    const positions = namedWorldPositions(gltf);
    const spawnName = `SPAWN__${siteId}__ENTRY`;
    const portalName = `PORTAL__${siteId}__TO_EXTERIOR`;
    const required = [spawnName, portalName, partSlot.anchor, interiorGasSlot.anchor];
    const missing = required.filter((name) => !positions.has(name));
    if (missing.length) {
      errors.push(`${siteId}: missing GLB nodes: ${missing.join(", ")}`);
    } else {
      const spawn = positions.get(spawnName);
      const portal = positions.get(portalName);
      const part = withOffset(positions.get(partSlot.anchor), partSlot.offset);
      const gas = withOffset(positions.get(interiorGasSlot.anchor), interiorGasSlot.offset);
      const orders = [
        simulateInteriorOrder({ startOxygen: oxygenAtInterior, spawn, part, gas, portal, gasFirst: false }),
        simulateInteriorOrder({ startOxygen: oxygenAtInterior, spawn, part, gas, portal, gasFirst: true }),
      ];
      for (const order of orders) {
        order.finalOxygenAtBase = order.oxygenAtExteriorPortal - route.corridorOneWayOxygen;
        order.wrongAnswerReserve = wrongAnswerReserve(order.finalOxygenAtBase);
      }
      interior = {
        gasId: interiorGasSlot.id,
        partSlotId: partSlot.id,
        orders,
        bestOrder: [...orders].sort((a, b) => b.finalOxygenAtBase - a.finalOxygenAtBase)[0].order,
        bestFinalOxygenAtBase: Math.max(...orders.map((order) => order.finalOxygenAtBase)),
      };
    }
  }

  const exteriorReturnOxygen = oxygenAtInterior - route.corridorOneWayOxygen;
  const requiredChecks = {
    stationReachableOnInitialTank: arrivalOxygen > 0,
    exteriorCylinderPresent: Boolean(exteriorGas),
    exteriorCylinderReachable: Boolean(gasExcursion?.canReach),
    interiorCylinderPresent: Boolean(interiorGasSlot),
    interiorPartRunSurvives: Boolean(interior && interior.bestFinalOxygenAtBase > 0),
  };
  const advisoryChecks = {
    // The intended far-site loop includes the interior cylinder. Turning back
    // at the doorway is still reported so designers can see how risky it is,
    // but it is not a validity condition for a complete expedition.
    exteriorOnlyAbortSurvives: exteriorReturnOxygen > 0,
  };
  for (const [check, passed] of Object.entries(requiredChecks)) {
    if (!passed) errors.push(`${siteId}: ${check} failed`);
  }
  const checks = { ...requiredChecks, ...advisoryChecks };

  results.push({
    siteId,
    route: {
      ...route,
      lengthMeters: round(route.lengthMeters),
      segmentLengthsMeters: route.segmentLengthsMeters.map(round),
      perfectRoundTripOxygenIdealSteering: route.idealOneWayOxygen * 2,
      perfectRoundTripOxygenCorridorBound: route.corridorOneWayOxygen * 2,
      oxygenOnArrivalCorridorBound: arrivalOxygen,
    },
    exteriorGas: gasExcursion,
    exteriorRoundTrip: {
      finalOxygenAtBase: exteriorReturnOxygen,
      wrongAnswerReserve: wrongAnswerReserve(exteriorReturnOxygen),
    },
    interiorPartRun: interior,
    checks,
  });
}

const report = {
  validator: "Podvodnaya Odissea route and oxygen balance audit",
  generatedAt: new Date().toISOString(),
  assumptions: [
    "ROUTES polyline length is used for the authored exterior corridor.",
    "corridorMoves rounds every route segment up separately, so it is more conservative than normal free steering.",
    "Exterior cylinder detours use the configured X/Z offset from the station portal.",
    "Interior estimates use straight X/Z distances between exported GLB spawn, part, cylinder and exit anchors; navmesh detours may add moves.",
    "Every answer, correct or wrong, consumes the same answerCost in every sector; only correct answers open movement distance.",
    `Passive oxygen drains at ${GAME_CONFIG.oxygen.passiveDrainPerSecond} O2/s during questions, feedback and movement away from base.`,
    `A correct movement cycle assumes ${ASSUMED_ANSWER_SECONDS}s to answer, ${CORRECT_FEEDBACK_SECONDS}s feedback, ${round(EXTERIOR_MOVE_SECONDS)}s exterior movement or ${round(INTERIOR_MOVE_SECONDS)}s interior movement.`,
    "An exterior-only abort is advisory; validity requires the intended full expedition through the interior cylinder and back to base.",
  ],
  config: {
    oxygen: GAME_CONFIG.oxygen,
    movement: GAME_CONFIG.movement,
    auditTiming: {
      assumedAnswerSeconds: ASSUMED_ANSWER_SECONDS,
      correctFeedbackSeconds: CORRECT_FEEDBACK_SECONDS,
      wrongFeedbackSeconds: WRONG_FEEDBACK_SECONDS,
      exteriorFullMoveSeconds: EXTERIOR_MOVE_SECONDS,
      interiorFullMoveSeconds: INTERIOR_MOVE_SECONDS,
      exteriorCorrectCycleSeconds: exteriorCycleSeconds,
      interiorCorrectCycleSeconds: interiorCycleSeconds,
    },
  },
  resultCount: results.length,
  errorCount: errors.length,
  errors,
  valid: errors.length === 0,
  results,
};

fs.mkdirSync(path.dirname(reportPath), { recursive: true });
fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report, null, 2));
if (!report.valid) process.exitCode = 1;
