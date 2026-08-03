import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { classifyDeviceProfile, lowDeviceProfile } from "../src/game/device-profile.js";
import { MobileControls } from "../src/game/mobile-controls.js";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const reportPath = path.join(rootDir, "audit", "mobile_delivery_report.json");
const read = (relativePath) => fs.readFileSync(path.join(rootDir, relativePath), "utf8");
const sources = {
  device: read("src/game/device-profile.js"),
  controls: read("src/game/mobile-controls.js"),
  main: read("src/main.js"),
  game: read("src/game/game.js"),
  ocean: read("src/game/ocean-environment.js"),
  html: read("index.html"),
  css: `${read("src/styles.css")}\n${read("src/mobile.css")}`,
};

const checks = [];
function check(name, callback) {
  try {
    const details = callback() ?? {};
    checks.push({ name, passed: true, ...details });
  } catch (error) {
    checks.push({ name, passed: false, error: error.message });
  }
}

function profileFor(tier) {
  const scenarios = {
    high: {
      deviceMemory: 16,
      hardwareConcurrency: 12,
      pixelCount: 2_000_000,
    },
    balanced: {
      deviceMemory: 8,
      hardwareConcurrency: 8,
      touch: true,
      mobile: true,
      pixelCount: 3_000_000,
    },
    low: {
      deviceMemory: 2,
      hardwareConcurrency: 2,
      touch: true,
      mobile: true,
      saveData: true,
      effectiveType: "2g",
      pixelCount: 5_500_000,
    },
  };
  return classifyDeviceProfile(scenarios[tier]);
}

const profiles = Object.fromEntries(["low", "balanced", "high"].map((tier) => [tier, profileFor(tier)]));

check("classifier exposes three deterministic performance tiers", () => {
  assert.deepEqual(Object.values(profiles).map((profile) => profile.tier), ["low", "balanced", "high"]);
  assert.equal(lowDeviceProfile().tier, "low");
  assert.equal(lowDeviceProfile(), lowDeviceProfile(), "the frozen low profile should be reusable");
  assert.ok(Object.values(profiles).every(Object.isFrozen));
  return { tiers: Object.keys(profiles) };
});

check("weak-device selection reacts to memory, cores, network, touch and physical pixels", () => {
  assert.equal(classifyDeviceProfile({ deviceMemory: 2, hardwareConcurrency: 8 }).tier, "balanced");
  assert.equal(classifyDeviceProfile({ deviceMemory: 8, hardwareConcurrency: 2, mobile: true }).tier, "low");
  assert.equal(classifyDeviceProfile({ deviceMemory: 8, hardwareConcurrency: 8, saveData: true, effectiveType: "2g" }).tier, "low");
  assert.equal(classifyDeviceProfile({ deviceMemory: 8, hardwareConcurrency: 8, mobile: true, pixelCount: 6_000_000 }).tier, "balanced");
});

check("low tier disables expensive features and lowers every scalable budget", () => {
  const { low, balanced, high } = profiles;
  assert.equal(low.postFx, false);
  assert.equal(low.shadows, false);
  assert.equal(low.antialias, false);
  for (const key of [
    "pixelRatioCap",
    "pixelBudget",
    "anisotropyCap",
    "cullDistanceScale",
    "oceanQuality",
    "ambientParticleScale",
  ]) {
    assert.ok(low[key] < balanced[key], `${key}: low must be below balanced`);
    assert.ok(balanced[key] <= high[key], `${key}: balanced must not exceed high`);
  }
  assert.ok(low.cullIntervalMs > balanced.cullIntervalMs);
  assert.ok(balanced.cullIntervalMs >= high.cullIntervalMs);
  assert.ok(low.pixelRatioCap <= 1, "low DPR cap must not exceed 1");
  return {
    low: {
      postFx: low.postFx,
      shadows: low.shadows,
      pixelRatioCap: low.pixelRatioCap,
      ambientParticleScale: low.ambientParticleScale,
      cullDistanceScale: low.cullDistanceScale,
      oceanQuality: low.oceanQuality,
    },
  };
});

check("profile choice stays silent and does not write player-facing status", () => {
  assert.doesNotMatch(sources.device, /console\.|alert\s*\(|textContent|innerHTML|localStorage|sessionStorage/u);
  assert.doesNotMatch(sources.game, /(?:toast|interaction-text|objective-text)[^\n]*(?:performance|device|profile|профил)/iu);
  assert.doesNotMatch(sources.main, /(?:textContent|innerHTML)[^\n]*(?:performance|device|profile|профил)/iu);
});

check("entry bootstrap detects once and injects the same silent profile into the game", () => {
  assert.match(sources.main, /const\s+startupPerformanceProfile\s*=\s*detectDeviceProfile\(\)/u);
  assert.match(
    sources.main,
    /new UnderwaterGame\(canvas,\s*\{\s*performanceProfile:\s*startupPerformanceProfile\s*\}\)/u,
  );
  assert.match(
    sources.game,
    /constructor\(canvas,\s*\{\s*performanceProfile\s*=\s*detectDeviceProfile\(\)\s*\}\s*=\s*\{\}\)/u,
  );
  assert.match(sources.game, /this\.performanceProfile\s*=\s*performanceProfile/u);
});

check("renderer, particles, culling and ocean consume the selected tier", () => {
  for (const signal of [
    "detectDeviceProfile()",
    "antialias: this.performanceProfile.antialias",
    "this.performanceProfile.shadows",
    "this.performanceProfile.postFx",
    "this.performanceProfile.pixelRatioCap",
    "this.performanceProfile.pixelBudget",
    "this.performanceProfile.ambientParticleScale",
    "this.performanceProfile.cullDistanceScale",
    "this.performanceProfile.cullIntervalMs",
    "quality: this.performanceProfile.oceanQuality",
    "this.oceanEnvironment.setQuality(this.performanceProfile.oceanQuality)",
  ]) assert.ok(sources.game.includes(signal), `runtime integration is missing: ${signal}`);
  assert.match(sources.game, /this\.performanceProfile\s*=\s*lowDeviceProfile\(\)/u);
  assert.match(sources.game, /this\.renderer\.shadowMap\.enabled\s*=\s*false/u);
  assert.match(sources.game, /this\.postFxPermanentlyDisabled\s*=\s*true/u);
  assert.match(sources.game, /this\.particles\.geometry\.setDrawRange\s*\(/u);
  assert.match(sources.game, /particleCount\s*\*\s*this\.performanceProfile\.ambientParticleScale/u);
  assert.match(sources.game, /accentBudget\s*=\s*this\.performanceProfile\.tier\s*===\s*["']low["']\s*\?\s*1/u);
  assert.match(sources.game, /index\s*>=\s*accentBudget[\s\S]{0,100}light\.intensity\s*=\s*0/u);
});

check("ocean quality scales shafts, microfauna, bubbles and instanced fauna", () => {
  for (const signal of [
    "shaftCount",
    "bubbleCount",
    "microfaunaCount",
    "faunaCount",
    "setQuality(quality)",
    "setDrawRange",
    "geometry.instanceCount",
  ]) assert.ok(sources.ocean.includes(signal), `ocean budget is missing: ${signal}`);
  assert.match(sources.ocean, /this\.quality\s*=\s*THREE\.MathUtils\.clamp/u);
});

class FakeClassList {
  constructor() {
    this.values = new Set();
  }

  add(value) { this.values.add(value); }

  remove(value) { this.values.delete(value); }

  toggle(value, enabled) {
    if (enabled) this.add(value);
    else this.remove(value);
  }

  contains(value) { return this.values.has(value); }
}

class FakeElement {
  constructor(dataset = {}) {
    this.dataset = dataset;
    this.listeners = new Map();
    this.classList = new FakeClassList();
    this.disabled = false;
    this.attributes = new Map();
    this.label = { textContent: "" };
  }

  addEventListener(type, callback) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(callback);
  }

  dispatch(type, properties = {}) {
    const event = {
      type,
      pointerId: 0,
      clientX: 0,
      clientY: 0,
      preventDefault() {},
      ...properties,
    };
    for (const callback of this.listeners.get(type) ?? []) callback(event);
  }

  setPointerCapture() {}

  setAttribute(name, value) { this.attributes.set(name, String(value)); }

  querySelector(selector) { return selector === "span" ? this.label : null; }
}

class FakeRoot extends FakeElement {
  constructor() {
    super();
    this.moves = ["KeyW", "KeyA", "KeyS", "KeyD"].map((moveCode) => new FakeElement({ moveCode }));
    this.look = new FakeElement();
    this.interact = new FakeElement();
    this.sonar = new FakeElement();
  }

  querySelectorAll(selector) { return selector === "[data-move-code]" ? this.moves : []; }

  querySelector(selector) {
    return {
      "[data-look-pad]": this.look,
      "[data-mobile-interact]": this.interact,
      "[data-mobile-sonar]": this.sonar,
    }[selector] ?? null;
  }
}

check("mobile controller maps W/A/S/D, touch look, interact and sonar", () => {
  const root = new FakeRoot();
  const moveStarts = [];
  const moveEnds = [];
  const looks = [];
  let interactions = 0;
  let sonarPulses = 0;
  const controls = new MobileControls({
    root,
    onMoveStart: (code) => moveStarts.push(code),
    onMoveEnd: (code) => moveEnds.push(code),
    onLook: (dx, dy) => looks.push([dx, dy]),
    onInteract: () => { interactions += 1; },
    onSonar: () => { sonarPulses += 1; },
  });

  root.moves.forEach((button, index) => {
    button.dispatch("pointerdown", { pointerId: index + 1 });
    button.dispatch("pointerup", { pointerId: index + 1 });
  });
  assert.deepEqual(moveStarts, ["KeyW", "KeyA", "KeyS", "KeyD"]);
  assert.deepEqual(moveEnds, moveStarts);

  root.look.dispatch("pointerdown", { pointerId: 20, clientX: 100, clientY: 80 });
  root.look.dispatch("pointermove", { pointerId: 20, clientX: 112, clientY: 73 });
  root.look.dispatch("pointerup", { pointerId: 20 });
  assert.deepEqual(looks, [[12, -7]]);
  root.interact.dispatch("click");
  root.sonar.dispatch("click");
  assert.equal(interactions, 1);
  assert.equal(sonarPulses, 1);

  controls.setInteraction({ available: true, label: "Войти" });
  assert.equal(root.interact.disabled, false);
  assert.equal(root.interact.classList.contains("available"), true);
  assert.equal(root.interact.label.textContent, "Войти");
});

check("multiple touches cannot release a direction prematurely", () => {
  const root = new FakeRoot();
  const button = root.moves[0];
  const events = [];
  const controls = new MobileControls({
    root,
    onMoveStart: (code) => events.push(`start:${code}`),
    onMoveEnd: (code) => events.push(`end:${code}`),
  });
  button.dispatch("pointerdown", { pointerId: 31 });
  button.dispatch("pointerdown", { pointerId: 32 });
  button.dispatch("pointerup", { pointerId: 31 });
  assert.deepEqual(events, ["start:KeyW"]);
  assert.equal(button.classList.contains("pressed"), true);
  button.dispatch("pointerup", { pointerId: 32 });
  assert.deepEqual(events, ["start:KeyW", "end:KeyW"]);
  controls.releaseAll();
});

check("mobile controls markup provides every gameplay action", () => {
  assert.match(sources.html, /id=["']mobile-controls["']/u);
  for (const code of ["KeyW", "KeyA", "KeyS", "KeyD"]) {
    assert.match(sources.html, new RegExp(`data-move-code=["']${code}["']`, "u"));
  }
  assert.match(sources.html, /data-look-pad/u);
  assert.match(sources.html, /data-mobile-interact/u);
  assert.match(sources.html, /data-mobile-sonar/u);
  assert.match(sources.html, /<meta\s+name=["']viewport["'][^>]*width=device-width/iu);
});

check("responsive CSS exposes touch controls without browser gestures", () => {
  assert.match(sources.html, /<link[^>]+href=["']\.\/src\/mobile\.css["']/iu);
  assert.match(sources.css, /#mobile-controls/u);
  assert.match(sources.css, /(?:\[data-move-code\]|\.mobile-move)/u);
  assert.match(sources.css, /(?:\[data-look-pad\]|\.mobile-look)/u);
  assert.match(sources.css, /touch-action\s*:\s*none/u);
  assert.match(sources.css, /@media[^\{]*(?:pointer\s*:\s*coarse|hover\s*:\s*none|max-width\s*:)/iu);
  assert.match(sources.css, /safe-area-inset-(?:bottom|left|right)/u);
});

check("game runtime wires mobile controls into gameplay methods", () => {
  assert.match(sources.game, /new MobileControls\s*\(/u);
  for (const signal of [
    "onVirtualMoveStart",
    "onVirtualMoveEnd",
    "onTouchLook",
    "onInteract: () => this.interact()",
    "onSonar: () => this.sonarPulse()",
    "setInteraction({ available: true",
    "setInteraction({ available: false",
  ]) assert.ok(sources.game.includes(signal), `mobile runtime signal is missing: ${signal}`);
});

const errors = checks.filter((entry) => !entry.passed);
const report = {
  validator: "Podvodnaya Odissea mobile controls and silent device profiles",
  generatedAt: new Date().toISOString(),
  valid: errors.length === 0,
  errorCount: errors.length,
  profiles,
  checks,
};

fs.mkdirSync(path.dirname(reportPath), { recursive: true });
fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
console.log(JSON.stringify(report, null, 2));
if (!report.valid) process.exitCode = 1;
