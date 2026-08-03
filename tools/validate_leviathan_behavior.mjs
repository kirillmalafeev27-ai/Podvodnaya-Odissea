import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { GAME_CONFIG } from "../src/game/config.js";
import {
  isInsideLeviathanSearchZone,
  leviathanDetectionChance,
  leviathanSearchDelaySeconds,
} from "../src/game/leviathan-rules.js";

const controllerSource = await readFile(new URL("../src/game/leviathan.js", import.meta.url), "utf8");
const gameSource = await readFile(new URL("../src/game/game.js", import.meta.url), "utf8");

assert.equal(GAME_CONFIG.leviathan.searchRadius, 50, "search radius must be exactly 50 m");
assert.equal(leviathanSearchDelaySeconds("recognition", 0), 25, "recognition minimum is 20 + 5 seconds");
assert.equal(leviathanSearchDelaySeconds("recognition", 1), 40, "recognition maximum is 20 + 20 seconds");
assert.equal(leviathanSearchDelaySeconds("recall", 0), 50, "recall minimum must be doubled");
assert.equal(leviathanSearchDelaySeconds("recall", 1), 80, "recall maximum must be doubled");

assert.equal(leviathanDetectionChance(0), 0.10, "base detection chance must be 10%");
assert.ok(Math.abs(leviathanDetectionChance(20) - 0.15) < 1e-9, "twenty idle seconds add five percentage points");
assert.equal(
  leviathanDetectionChance(10000),
  GAME_CONFIG.leviathan.maximumDetectionChance,
  "detection chance must be capped",
);

const center = { x: 5, y: 2, z: -3 };
assert.equal(isInsideLeviathanSearchZone({ x: 55, y: 2, z: -3 }, center), true, "zone boundary is inclusive");
assert.equal(isInsideLeviathanSearchZone({ x: 55.01, y: 2, z: -3 }, center), false, "leaving 50 m zone cancels search");

assert.match(controllerSource, /cancelSearch\("escape", true\)/u, "controller must cancel the hunt after escape");
assert.match(controllerSource, /now >= this\.search\.deadlineAt/u, "kill must wait for the deadline");
assert.match(controllerSource, /detectionRollIntervalSeconds/u, "ambient detection must be sampled on an interval");
assert.match(controllerSource, /this\.state = enteringExterior \? "patrol" : "inactive"/u, "leviathan must patrol outside hunts");
assert.match(controllerSource, /startSearch\(playerPosition, questionMode, now, "ambient-detection"\)/u, "ambient recall searches must use doubled recall timing");
assert.match(gameSource, /notifyWrongAnswer\(this\.player\.position, this\.activeQuestionMode/u, "wrong answers must activate the hunt with the current mode");
assert.match(gameSource, /onKill: \(cause\) => this\.die\(cause\)/u, "leviathan must use the existing death path");
assert.match(gameSource, /this\.state\.registerDeath/u, "death path must retain corpse and carried-part recovery");
assert.match(gameSource, /this\.updateLeviathan\(now, dt\)/u, "runtime must update the leviathan");

console.log("Leviathan behavior validation passed: patrol, 50 m escape zone, 25–40/50–80 s searches, capped idle detection, and death recovery integration.");
