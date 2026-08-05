import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { GAME_CONFIG } from "../src/game/config.js";
import {
  hasLeviathanReachedHome,
  hasLeviathanReachedPlayer,
  isInsideLeviathanSearchZone,
  leviathanApproachSpeed,
  leviathanIdleProgress,
  leviathanSearchDelaySeconds,
  shouldLeviathanNoticeIdlePlayer,
} from "../src/game/leviathan-rules.js";

const controllerSource = await readFile(new URL("../src/game/leviathan.js", import.meta.url), "utf8");
const gameSource = await readFile(new URL("../src/game/game.js", import.meta.url), "utf8");

assert.equal(GAME_CONFIG.leviathan.searchRadius, 50, "search radius must be exactly 50 m");
assert.equal(leviathanSearchDelaySeconds("recognition", 0), 25, "recognition minimum is 20 + 5 seconds");
assert.equal(leviathanSearchDelaySeconds("recognition", 1), 40, "recognition maximum is 20 + 20 seconds");
assert.equal(leviathanSearchDelaySeconds("recall", 0), 50, "recall minimum must be doubled");
assert.equal(leviathanSearchDelaySeconds("recall", 1), 80, "recall maximum must be doubled");

assert.equal(GAME_CONFIG.leviathan.idleGraceSeconds, 120, "standing still must be free for two full minutes");
assert.equal(shouldLeviathanNoticeIdlePlayer(0), false, "a fresh dive may never start a hunt");
assert.equal(shouldLeviathanNoticeIdlePlayer(119.9), false, "the diver is safe until the grace period expires");
assert.equal(shouldLeviathanNoticeIdlePlayer(120), true, "two minutes of inaction must always be noticed");
assert.equal(leviathanIdleProgress(60), 0.5, "idle progress reports the share of the grace period spent");
assert.equal(leviathanIdleProgress(1e6), 1, "idle progress is capped at one");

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

const home = { x: 10, y: 4, z: -6 };
const arrival = GAME_CONFIG.leviathan.homeArrivalDistance;
assert.equal(hasLeviathanReachedHome({ x: 10, y: 4, z: -6 + arrival }, home), true, "arrival range is inclusive");
assert.equal(
  hasLeviathanReachedHome({ x: 10, y: 4, z: -6 + arrival + 0.01 }, home),
  false,
  "the retreat is not finished until the anchor is actually reached",
);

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
assert.match(
  controllerSource,
  /shouldLeviathanNoticeIdlePlayer\(this\.idleSeconds, this\.config\.idleGraceSeconds\)\) return;/u,
  "the ambient hunt may only start once the grace period is fully spent",
);
assert.match(controllerSource, /startSearch\(playerPosition, mode, now, "idle-player"\)/u, "the only ambient trigger is a motionless diver");
assert.doesNotMatch(controllerSource, /this\.random\(\) < /u, "ambient detection must be deterministic, not a dice roll");
assert.match(controllerSource, /this\.state = enteringExterior \? "patrol" : "inactive"/u, "leviathan must patrol outside hunts");
assert.equal(
  (controllerSource.match(/this\.beginReturnHome\(\);/gu) ?? []).length,
  2,
  "both hunt endings — escape and a missed lunge — must return the creature home",
);
assert.match(controllerSource, /this\.resetToHome\(\);/u, "a fresh dive must put the creature back on its anchor");
assert.match(
  controllerSource,
  /this\.search\.deadlineAt = Math\.max\(this\.search\.deadlineAt, now \+ reprieveMs\)/u,
  "a correct answer must push the hunt deadline back instead of letting the lunge land",
);
assert.match(
  resolveContactBody,
  /isInsideLeviathanSearchZone\(playerPosition, this\.strike\.center, this\.config\.searchRadius\)/u,
  "leaving the 50 m zone must call off a committed lunge, and it must be tested every frame",
);
assert.ok(
  resolveContactBody.indexOf("abortStrike(now, \"escape\")") < resolveContactBody.indexOf("this.onKill?."),
  "the escape test must run before the kill can be reported",
);
assert.match(
  controllerSource,
  /strike = \{ startedAt: now, center: this\.search\?\.center\?\.clone\(\)/u,
  "the lunge must inherit the hunt's zone so the escape rule survives the commitment",
);
assert.match(
  controllerSource,
  /hasLeviathanReachedHome\(this\.root\.position, this\.homePosition/u,
  "the retreat must end at the home anchor, not at an arbitrary patrol point",
);
assert.match(gameSource, /notifyWrongAnswer\(this\.player\.position, this\.activeQuestionMode/u, "wrong answers must activate the hunt with the current mode");
assert.match(
  gameSource,
  /notifyCorrectAnswer\(this\.player\.position, this\.activeQuestionMode/u,
  "a correct answer must restart the diver's grace period with the current mode's timing",
);
assert.match(gameSource, /onKill: \(cause\) => this\.die\(cause\)/u, "leviathan must use the existing death path");
assert.match(gameSource, /this\.state\.registerDeath/u, "death path must retain corpse and carried-part recovery");
assert.match(gameSource, /this\.updateLeviathan\(now, dt\)/u, "runtime must update the leviathan");

console.log(`Leviathan behavior validation passed: patrol, ${GAME_CONFIG.leviathan.idleGraceSeconds} s idle grace before any ambient hunt, return to the home anchor after every failed hunt, 50 m escape zone, 25–40/50–80 s searches, contact-only kill within ${contact} m, and death recovery integration.`);
