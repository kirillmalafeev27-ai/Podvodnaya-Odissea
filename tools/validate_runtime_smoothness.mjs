import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const game = await readFile(new URL("../src/game/game.js", import.meta.url), "utf8");
const state = await readFile(new URL("../src/game/state.js", import.meta.url), "utf8");

assert.match(game, /const UI_TICK_INTERVAL_MS = 100/u, "HUD/context updates must be capped at 10 Hz");
assert.match(game, /now - this\.lastUiTickAt >= UI_TICK_INTERVAL_MS/u, "animation loop must throttle DOM work");
assert.match(game, /const MOVEMENT_UI_INTERVAL_MS = 80/u, "movement HUD must be rate limited");
assert.match(game, /this\.distanceCullCursor/u, "distance culling must retain an incremental cursor");
assert.match(game, /const batchSize = force \? count/u, "distance culling must be split across frames");
assert.match(game, /if \(shouldCull === entry\.culled\) continue/u, "unchanged render layers must not be rewritten");
assert.doesNotMatch(
  game,
  /\[\.\.\.this\.worldParts\.values\(\), \.\.\.this\.worldGas\.values\(\)\]/u,
  "world animation must not allocate a combined resource array every frame",
);
assert.match(game, /this\.state\.scheduleSave\(\)/u, "periodic oxygen persistence must be deferred to browser idle time");
assert.match(state, /scheduleSave\(\)/u, "game state must expose deferred persistence");
assert.match(state, /requestIdleCallback/u, "deferred persistence must use idle callbacks when available");

console.log("Runtime smoothness contract passed: incremental culling, throttled DOM, deferred saves, zero resource-array churn.");
