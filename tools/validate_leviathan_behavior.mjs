import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { GAME_CONFIG } from "../src/game/config.js";
import {
  hasLeviathanFoundPlayer,
  hasLeviathanReachedHome,
  hasLeviathanReachedPlayer,
  isInsideLeviathanSearchZone,
  leviathanIdleProgress,
  leviathanSpeed,
  shouldLeviathanNoticeIdlePlayer,
} from "../src/game/leviathan-rules.js";

const controllerSource = await readFile(new URL("../src/game/leviathan.js", import.meta.url), "utf8");
const gameSource = await readFile(new URL("../src/game/game.js", import.meta.url), "utf8");

// --- One speed, and it is slower than the diver -----------------------------
// This is the rule the whole encounter rests on: the creature never accelerates,
// so a diver who is moving can always leave it behind.
assert.ok(
  leviathanSpeed() < GAME_CONFIG.movement.swimSpeed,
  "the creature must be slower than the diver, so swimming away always works",
);
assert.equal(leviathanSpeed(), GAME_CONFIG.leviathan.cruiseSpeed, "there is exactly one speed in the config");
assert.equal(GAME_CONFIG.leviathan.answeredSlowFactor, 4, "a correct answer must quarter the creature's speed");
assert.equal(
  leviathanSpeed(true),
  GAME_CONFIG.leviathan.cruiseSpeed / 4,
  "the slowed speed is exactly a quarter of the cruise",
);
assert.ok(leviathanSpeed(true) < leviathanSpeed(false), "the only modifier in the game must favour the diver");
for (const forbidden of ["strikeSpeed", "searchSpeed", "patrolSpeed", "returnSpeed", "approachSpeedLimit"]) {
  assert.equal(
    GAME_CONFIG.leviathan[forbidden],
    undefined,
    `${forbidden} would reintroduce a second, faster gear`,
  );
}
const updateVisualBody = controllerSource.slice(
  controllerSource.indexOf("updateVisual(now, dt, playerPosition) {"),
  controllerSource.indexOf("resolveContact(now, playerPosition) {"),
);
assert.match(
  updateVisualBody,
  /const speed = leviathanSpeed\(this\.isSlowedInZone\(\), this\.config\);/u,
  "the body must advance at the one speed, quartered only by the slowdown",
);
assert.match(updateVisualBody, /Math\.min\(distance, speed \* dt\)/u, "movement must use that speed and nothing else");
assert.equal(
  (updateVisualBody.match(/leviathanSpeed\(/gu) ?? []).length,
  1,
  "movement must read its speed from a single call site, so no state can have its own gear",
);
assert.match(
  controllerSource,
  /isInsideLeviathanSearchZone\(this\.root\.position, this\.hunt\.center, this\.config\.searchRadius\)/u,
  "the slowdown must be gated on the creature itself being inside the zone",
);
assert.match(controllerSource, /this\.hunt\.slowed = true;/u, "a correct answer must slow an ongoing hunt");
assert.match(controllerSource, /slowed: false,/u, "a fresh mistake must restore the creature's full speed");
assert.doesNotMatch(controllerSource, /strikeSpeed|approachSpeedLimit|standoffDistance/u, "no lunge machinery may remain");

// --- The zone is the contract ----------------------------------------------
assert.equal(GAME_CONFIG.leviathan.searchRadius, 50, "search radius must be exactly 50 m");
const center = { x: 5, y: 2, z: -3 };
assert.equal(isInsideLeviathanSearchZone({ x: 55, y: 2, z: -3 }, center), true, "zone boundary is inclusive");
assert.equal(isInsideLeviathanSearchZone({ x: 55.01, y: 2, z: -3 }, center), false, "leaving the 50 m zone ends the hunt");

// Sight is earned by arriving: a creature still crossing the map has not found
// anyone, however motionless the diver is.
assert.equal(
  hasLeviathanFoundPlayer({ x: 400, y: 2, z: -3 }, center, center),
  false,
  "a creature outside the zone has not found the diver yet",
);
assert.equal(
  hasLeviathanFoundPlayer({ x: 50, y: 2, z: -3 }, center, center),
  true,
  "arriving inside the zone with the diver still in it is a find",
);
assert.equal(
  hasLeviathanFoundPlayer(center, { x: 400, y: 2, z: -3 }, center),
  false,
  "a diver who already left cannot be found",
);

// --- Standing still is the only ambient trigger ------------------------------
assert.equal(GAME_CONFIG.leviathan.idleGraceSeconds, 120, "standing still must be free for two full minutes");
assert.equal(shouldLeviathanNoticeIdlePlayer(0), false, "a fresh dive may never start a hunt");
assert.equal(shouldLeviathanNoticeIdlePlayer(119.9), false, "the diver is safe until the grace period expires");
assert.equal(shouldLeviathanNoticeIdlePlayer(120), true, "two minutes of inaction must always be noticed");
assert.equal(leviathanIdleProgress(60), 0.5, "idle progress reports the share of the grace period spent");
assert.equal(leviathanIdleProgress(1e6), 1, "idle progress is capped at one");

// --- Death still needs a body on the diver -----------------------------------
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
assert.ok(contact < GAME_CONFIG.leviathan.searchRadius, "the kill must happen well inside the escapable zone");

const home = { x: 10, y: 4, z: -6 };
const arrival = GAME_CONFIG.leviathan.homeArrivalDistance;
assert.equal(hasLeviathanReachedHome({ x: 10, y: 4, z: -6 + arrival }, home), true, "arrival range is inclusive");
assert.equal(
  hasLeviathanReachedHome({ x: 10, y: 4, z: -6 + arrival + 0.01 }, home),
  false,
  "the retreat is not finished until the anchor is actually reached",
);

// --- Controller wiring -------------------------------------------------------
assert.match(controllerSource, /this\.cancelHunt\("escape", true\)/u, "leaving the zone must end the hunt");
assert.match(
  controllerSource,
  /hasLeviathanFoundPlayer\(this\.root\.position, playerPosition, this\.hunt\.center/u,
  "the creature must reach the zone before it can follow the diver",
);
assert.match(
  controllerSource,
  /TEMP_TARGET\.copy\(this\.hunt\.found \? playerPosition : this\.hunt\.center\)/u,
  "an unfound diver is searched for at the zone centre, not tracked through the map",
);
assert.match(controllerSource, /hasLeviathanReachedPlayer\(this\.root\.position, playerPosition/u, "the kill must be gated on real contact");
assert.match(controllerSource, /this\.resolveContact\(now, playerPosition\)/u, "contact must be resolved every frame, not on the logic tick");
assert.doesNotMatch(controllerSource, /beginStrike|abortStrike|holdStandoff/u, "the lunge and its standoff orbit are gone");
assert.doesNotMatch(controllerSource, /deadlineAt|strikeTimeout/u, "nothing in the hunt may run on a timer");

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
assert.match(
  resolveContactBody,
  /isInsideLeviathanSearchZone\(playerPosition, this\.hunt\.center, this\.config\.searchRadius\)/u,
  "the escape must be tested every frame, alongside contact",
);
assert.ok(
  resolveContactBody.indexOf("cancelHunt(\"escape\", true)") < resolveContactBody.indexOf("this.onKill?."),
  "the escape test must run before the kill can be reported",
);

assert.match(
  controllerSource,
  /shouldLeviathanNoticeIdlePlayer\(this\.idleSeconds, this\.config\.idleGraceSeconds\)\) return;/u,
  "the ambient hunt may only start once the grace period is fully spent",
);
assert.match(controllerSource, /startHunt\(playerPosition, now, "idle-player"\)/u, "the only ambient trigger is a motionless diver");
assert.doesNotMatch(controllerSource, /this\.random\(\)/u, "nothing about the encounter may be random any more");
assert.match(controllerSource, /this\.state = enteringExterior \? "patrol" : "inactive"/u, "leviathan must patrol outside hunts");
assert.match(controllerSource, /this\.beginReturnHome\(\);/u, "an ended hunt must send the creature home");
assert.match(controllerSource, /this\.resetToHome\(\);/u, "a fresh dive must put the creature back on its anchor");
assert.match(
  controllerSource,
  /hasLeviathanReachedHome\(this\.root\.position, this\.homePosition/u,
  "the retreat must end at the home anchor, not at an arbitrary patrol point",
);

assert.match(gameSource, /notifyWrongAnswer\(this\.player\.position, performance\.now\(\)\)/u, "a wrong answer must anchor a hunt on the diver");
assert.match(
  gameSource,
  /notifyCorrectAnswer\(this\.player\.position, performance\.now\(\)\)/u,
  "a correct answer must restart the diver's grace period",
);
assert.match(gameSource, /onKill: \(cause\) => this\.die\(cause\)/u, "leviathan must use the existing death path");
assert.match(gameSource, /this\.state\.registerDeath/u, "death path must retain corpse and carried-part recovery");
assert.match(gameSource, /this\.updateLeviathan\(now, dt\)/u, "runtime must update the leviathan");

// A single correct answer buys 32 m — not enough to clear the zone on its own,
// so an escape always costs at least two of them.
assert.ok(
  GAME_CONFIG.movement.exteriorDistance < GAME_CONFIG.leviathan.searchRadius,
  "one answer must not be enough to leave the zone",
);
assert.ok(
  GAME_CONFIG.movement.exteriorDistance * 2 > GAME_CONFIG.leviathan.searchRadius,
  "two answers must be enough, or the zone could never be left",
);

console.log(`Leviathan behavior validation passed: one ${leviathanSpeed()} m/s speed for patrol, hunt and retreat, dropping to ${leviathanSpeed(true)} m/s inside the zone after a correct answer (diver swims ${GAME_CONFIG.movement.swimSpeed} m/s), ${GAME_CONFIG.leviathan.idleGraceSeconds} s idle grace, 50 m zone as the only escape, contact-only kill within ${contact} m, and return to the home anchor after every failed hunt.`);
