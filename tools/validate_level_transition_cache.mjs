import { readFileSync } from "node:fs";

const game = readFileSync(new URL("../src/game/game.js", import.meta.url), "utf8");
const gameplayAssets = readFileSync(new URL("../src/game/gameplay-assets.js", import.meta.url), "utf8");

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

assert(game.includes("this.levelCache = new Map()"), "Parsed level cache is missing.");
assert(game.includes("this.levelLoadPromises = new Map()"), "In-flight level requests are not deduplicated.");
assert(game.includes("loadLevelResource(levelId"), "Level transitions do not use the shared resource loader.");
assert(game.includes("if (entry.nav)"), "Previously built navigation is not reused.");
assert(game.includes("entry.nav = this.nav"), "Built navigation is not retained by level.");
assert(game.includes("this.prefetchNearbyPortalLevel(now)"), "Portal preloading is not checked while the player explores.");
assert(game.includes('this.preloadLevel("seafloor_world")'), "Interiors do not keep the exterior return path warm.");
assert(game.includes('this.performanceProfile.tier === "low" ? 1 : 2'), "DRACO worker use is not capped for weak devices.");
assert(game.includes("this.trimLevelCache()"), "The level cache has no memory-pressure eviction path.");
assert(!game.includes("disposeTree(this.levelContainer)"), "Transitions still dispose the reusable static level tree.");
assert(!/setTimeout\(resolve,\s*260\)/u.test(game), "A fixed transition delay is still present.");

assert(gameplayAssets.includes("this.loadPromise = null"), "Gameplay asset loading is not idempotent.");
assert(gameplayAssets.includes("if (this.loadPromise) return this.loadPromise"), "Concurrent gameplay asset loads are not deduplicated.");

console.log("Level transition cache contract: OK");
