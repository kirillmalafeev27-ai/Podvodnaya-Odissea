import assert from "node:assert/strict";
import { classifyDeviceProfile } from "../src/game/device-profile.js";

assert.equal(classifyDeviceProfile({
  deviceMemory: 16,
  hardwareConcurrency: 12,
  pixelCount: 2_000_000,
}).tier, "high");

assert.equal(classifyDeviceProfile({
  deviceMemory: 8,
  hardwareConcurrency: 8,
  touch: true,
  mobile: true,
  pixelCount: 3_000_000,
}).tier, "balanced");

assert.equal(classifyDeviceProfile({
  deviceMemory: 4,
  hardwareConcurrency: 4,
  touch: true,
  mobile: true,
  pixelCount: 5_500_000,
}).tier, "low");

assert.equal(classifyDeviceProfile({
  deviceMemory: 8,
  hardwareConcurrency: 8,
  saveData: true,
  effectiveType: "2g",
}).tier, "low");

console.log(JSON.stringify({
  valid: true,
  profiles: ["low", "balanced", "high"],
  silentRuntimeSelection: true,
}, null, 2));
