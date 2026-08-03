import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { GAME_CONFIG } from "../src/game/config.js";
import {
  hasLeviathanReachedPlayer,
  isInsideLeviathanSearchZone,
  leviathanApproachSpeed,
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

const contact = GAME_CONFIG.leviathan.contactDistance;
const origin = { x: 0, y: 0, z: 0 };
assert.equal(hasLeviathanReachedPlayer(origin, { x: 0, y: 0, z: contact }), true, "contact range is inclusive");
assert.equal(
  hasLeviathanReachedPlayer(origin, { x: 0, y: 0, z: contact + 0.01 }, contact),
  false,
  "a body outside contact range must never kill",
);
assert.ok(
  contact < GAME_CONFIG.leviathan.displayLength / 2,
  "contact must land while the head already covers the camera",
);
assert.ok(
  GAME_CONFIG.leviathan.strikeSpeed > GAME_CONFIG.movement.swimSpeed,
  "a committed lunge must outrun the diver so it can actually connect",
);
assert.ok(
  GAME_CONFIG.leviathan.standoffDistance > contact,
  "the stalking orbit must stay outside contact range so the lunge is what kills",
);
assert.equal(leviathanApproachSpeed(0, 10), GAME_CONFIG.leviathan.searchSpeed, "approach never drops below cruise");
assert.equal(leviathanApproachSpeed(1e6, 10), GAME_CONFIG.leviathan.approachSpeedLimit, "approach speed is capped");
assert.equal(leviathanApproachSpeed(400, 20), 20, "approach covers the remaining gap within the remaining time");

assert.match(controllerSource, /cancelSearch\("escape", true\)/u, "controller must cancel the hunt after escape");
assert.match(controllerSource, /now >= this\.search\.deadlineAt\) this\.beginStrike\(now\)/u, "the deadline may only commit the lunge");
assert.match(controllerSource, /hasLeviathanReachedPlayer\(this\.root\.position, playerPosition/u, "the kill must be gated on real contact");
assert.match(controllerSource, /this\.resolveContact\(now, playerPosition\)/u, "contact must be resolved every frame, not on the logic tick");
assert.match(controllerSource, /this\.holdStandoff\(TEMP_TARGET, playerPosition\)/u, "the search orbit must keep its distance until the lunge");
assert.match(controllerSource, /strikeTimeoutSeconds \* 1000\) this\.abortStrike\(now\)/u, "an unlandable lunge must be dropped, not converted into a free kill");

const killCalls = controllerSource.match(/this\.onKill\?\./gu) ?? [];
assert.equal(killCalls.length, 1, "there must be exactly one death path");
const resolveContactBody = controllerSource.slice(
  controllerSource.indexOf("resolveContact(now, playerPosition) {"),
  controllerSource.indexOf("updateRig(now) {"),
);
assert.match(resolveContactBody, /this\.onKill\?\.\("leviathan"\)/u, "the only death path must live behind the contact test");
assert.doesNotMatch(
  controllerSource.replace(resolveContactBody, ""),
  /this\.onKill\?\./u,
  "no other branch may report a leviathan death",
);
assert.match(controllerSource, /detectionRollIntervalSeconds/u, "ambient detection must be sampled on an interval");
assert.match(controllerSource, /this\.state = enteringExterior \? "patrol" : "inactive"/u, "leviathan must patrol outside hunts");
assert.match(controllerSource, /startSearch\(playerPosition, questionMode, now, "ambient-detection"\)/u, "ambient recall searches must use doubled recall timing");
assert.match(gameSource, /notifyWrongAnswer\(this\.player\.position, this\.activeQuestionMode/u, "wrong answers must activate the hunt with the current mode");
assert.match(gameSource, /onKill: \(cause\) => this\.die\(cause\)/u, "leviathan must use the existing death path");
assert.match(gameSource, /this\.state\.registerDeath/u, "death path must retain corpse and carried-part recovery");
assert.match(gameSource, /this\.updateLeviathan\(now, dt\)/u, "runtime must update the leviathan");

console.log(`Leviathan behavior validation passed: patrol, 50 m escape zone, 25–40/50–80 s searches, capped idle detection, contact-only kill within ${contact} m, and death recovery integration.`);
