import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { GAME_CONFIG, SHIP_PARTS } from "../src/game/config.js";
import { GameState } from "../src/game/state.js";

class MemoryStorage {
  constructor() {
    this.values = new Map();
  }

  getItem(key) {
    return this.values.get(key) ?? null;
  }

  setItem(key, value) {
    this.values.set(key, String(value));
  }
}

const storage = new MemoryStorage();
globalThis.localStorage = storage;

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const reportPath = path.join(rootDir, "audit", "death_recovery_report.json");
const gameSource = fs.readFileSync(path.join(rootDir, "src", "game", "game.js"), "utf8");
const checks = [];

function check(name, callback) {
  try {
    callback();
    checks.push({ name, passed: true });
  } catch (error) {
    checks.push({ name, passed: false, error: error.message });
  }
}

check("oxygen rules use the requested exact values", () => {
  assert.equal(GAME_CONFIG.oxygen.answerCost, 2);
  assert.equal(GAME_CONFIG.oxygen.passiveDrainPerSecond, 0.24);
});

const state = new GameState();
state.reset();
const partId = SHIP_PARTS[0].id;
state.collectPart(partId);
const deathPosition = [12.5, 9.25, -4.75];
const firstDeath = state.registerDeath(
  "seafloor_world",
  { toArray: () => [...deathPosition] },
  0.62,
);

check("death atomically creates a corpse and drops the carried module", () => {
  assert.equal(firstDeath.droppedPartId, partId);
  assert.equal(state.data.carriedPartId, null);
  assert.equal(state.data.deaths, 1);
  const corpse = state.data.corpses.at(-1);
  const location = state.data.partLocations[partId];
  assert.equal(corpse.id, firstDeath.corpse.id);
  assert.equal(corpse.droppedPartId, partId);
  assert.equal(location.state, "world");
  assert.equal(location.levelId, "seafloor_world");
  assert.equal(location.deathDrop.corpseId, corpse.id);
  assert.equal(location.position.length, 3);
  assert.ok(location.position.every(Number.isFinite));
  const distance = Math.hypot(...location.position.map((value, index) => value - corpse.position[index]));
  assert.ok(distance >= 1 && distance <= 1.75, `unexpected corpse/module separation: ${distance}`);
});

check("death drop survives a full save/reload", () => {
  const saved = JSON.parse(storage.getItem(GAME_CONFIG.storageKey));
  assert.equal(saved.version, 4);
  const reloaded = new GameState();
  const location = reloaded.data.partLocations[partId];
  const corpse = reloaded.data.corpses.find((entry) => entry.id === location.deathDrop.corpseId);
  assert.ok(corpse);
  assert.equal(corpse.droppedPartId, partId);
  assert.deepEqual(location.position, saved.partLocations[partId].position);
  assert.deepEqual(location.deathDrop, saved.partLocations[partId].deathDrop);
});

check("recovered death drop can be collected again and persists as carried", () => {
  const reloaded = new GameState();
  const corpseId = reloaded.data.partLocations[partId].deathDrop.corpseId;
  reloaded.collectPart(partId);
  assert.equal(reloaded.data.carriedPartId, partId);
  assert.equal(reloaded.data.partLocations[partId].state, "carried");
  assert.equal(reloaded.data.partLocations[partId].deathDrop, null);
  assert.equal(reloaded.data.corpses.find((entry) => entry.id === corpseId).droppedPartId, null);
  const afterReload = new GameState();
  assert.equal(afterReload.data.carriedPartId, partId);
  assert.equal(afterReload.data.partLocations[partId].state, "carried");
});

check("existing v3 saves recover modules that were projected away from a corpse", () => {
  const legacy = JSON.parse(storage.getItem(GAME_CONFIG.storageKey));
  legacy.version = 3;
  legacy.carriedPartId = null;
  legacy.deaths = 1;
  legacy.corpses = [{
    id: "corpse-v3-recovery",
    levelId: "seafloor_world",
    position: [31, 18, -27],
    heading: -0.45,
    phase: 1.2,
    createdAt: new Date(0).toISOString(),
  }];
  legacy.partLocations[partId] = {
    ...legacy.partLocations[partId],
    levelId: "seafloor_world",
    state: "world",
    position: [...legacy.corpses[0].position],
  };
  delete legacy.partLocations[partId].deathDrop;
  storage.setItem(GAME_CONFIG.storageKey, JSON.stringify(legacy));

  const migrated = new GameState();
  const location = migrated.data.partLocations[partId];
  assert.equal(migrated.data.version, 4);
  assert.equal(location.deathDrop.corpseId, "corpse-v3-recovery");
  assert.equal(migrated.data.corpses[0].droppedPartId, partId);
  assert.notDeepEqual(location.position, legacy.corpses[0].position);
});

check("runtime renders a death drop beside the drifting corpse without navmesh projection", () => {
  assert.match(gameSource, /corpseData\s*&&\s*Array\.isArray\(deathDrop\.offset\)/u);
  assert.match(gameSource, /visual\.userData\.deathDrop\s*=\s*true/u);
  assert.match(gameSource, /corpseCurrentPosition\(/u);
  assert.match(gameSource, /this\.state\.registerDeath\(/u);
});

check("every answer uses the same configured two-O2 cost", () => {
  assert.match(
    gameSource,
    /answerCost\(\)\s*\{\s*return GAME_CONFIG\.oxygen\.answerCost;\s*\}/u,
  );
});

const errors = checks.filter((entry) => !entry.passed);
const report = {
  validator: "Podvodnaya Odissea death-drop persistence and oxygen rules",
  generatedAt: new Date().toISOString(),
  valid: errors.length === 0,
  errorCount: errors.length,
  config: {
    answerCost: GAME_CONFIG.oxygen.answerCost,
    passiveDrainPerSecond: GAME_CONFIG.oxygen.passiveDrainPerSecond,
  },
  checks,
};

fs.mkdirSync(path.dirname(reportPath), { recursive: true });
fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report, null, 2));
if (!report.valid) process.exitCode = 1;
