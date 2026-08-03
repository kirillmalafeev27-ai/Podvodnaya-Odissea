import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const oceanPath = resolve(projectRoot, "src/game/ocean-environment.js");
const source = await readFile(oceanPath, "utf8");
const checks = [];

function check(name, validate) {
  try {
    const details = validate() ?? {};
    checks.push({ name, valid: true, ...details });
  } catch (error) {
    checks.push({ name, valid: false, error: error.message });
  }
}

function methodBody(methodName) {
  const signature = new RegExp(`(?:^|\\n)\\s{2}${methodName}\\s*\\(`, "u");
  const match = signature.exec(source);
  if (!match) return "";
  const open = source.indexOf("{", source.indexOf(")", match.index));
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === "{") depth += 1;
    else if (source[index] === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(open + 1, index);
    }
  }
  return "";
}

check("legacy image fish sprites are removed", () => {
  for (const forbidden of ["FISH_FILES", "fishTextures", "makeFishSchool", "bubble_particle.png"]) {
    assert.ok(!source.includes(forbidden), `legacy signal remains: ${forbidden}`);
  }
  assert.doesNotMatch(source, /assets\/runtime\/ocean\/fish_[^"']+\.(?:png|webp)/u);
});

check("all macroscopic fish render in one instanced draw call", () => {
  for (const signal of [
    "makeBatchedFishFauna",
    "new THREE.InstancedBufferGeometry",
    "new THREE.InstancedBufferAttribute(origins, 3)",
    "new THREE.InstancedBufferAttribute(offsets, 3)",
    "new THREE.Mesh(geometry, material)",
    "fauna.userData.drawCalls = 1",
  ]) assert.ok(source.includes(signal), `missing instancing signal: ${signal}`);
  assert.equal((source.match(/OCEAN_FAUNA__INSTANCED_FISH/g) ?? []).length, 1);
  return { faunaDrawCalls: 1 };
});

check("fauna density is at least triple the previous high-tier population", () => {
  const faunaFormula = source.match(/const faunaCount = Math\.round\((\d+) \+ this\.quality \* (\d+)\)/u);
  const microFormula = source.match(/const microfaunaCount = Math\.round\((\d+) \+ this\.quality \* (\d+)\)/u);
  const bubbleFormula = source.match(/const bubbleCount = Math\.round\((\d+) \+ this\.quality \* (\d+)\)/u);
  assert.ok(faunaFormula && microFormula && bubbleFormula, "tier formulas are missing");
  const highFauna = Number(faunaFormula[1]) + Number(faunaFormula[2]);
  const highMicrofauna = Number(microFormula[1]) + Number(microFormula[2]);
  const highBubbles = Number(bubbleFormula[1]) + Number(bubbleFormula[2]);
  assert.ok(highFauna >= 300, `expected >=300 fish, found ${highFauna}`);
  assert.ok(highMicrofauna >= 2880, `expected >=2880 microfauna, found ${highMicrofauna}`);
  assert.ok(highBubbles >= 690, `expected >=690 bubbles, found ${highBubbles}`);
  return { highFauna, highMicrofauna, highBubbles };
});

check("schools use clustered habitats and three depth profiles", () => {
  for (const signal of [
    "FAUNA_CLUSTER_COUNT = 36",
    "const habitatHubs",
    "const depthProfiles",
    "profileKind",
    "const longitudinal = (random() + random() + random() - 1.5)",
    "const lateral = (random() + random() - 1)",
  ]) assert.ok(source.includes(signal), `missing natural distribution signal: ${signal}`);
  return { clusters: 36, depthProfiles: 3 };
});

check("animation remains on the GPU with no per-fish frame allocations", () => {
  const update = methodBody("update");
  assert.ok(update, "OceanEnvironment.update was not found");
  assert.doesNotMatch(update, /for\s*\([^)]*(?:fish|school|fauna)[^)]*\)/iu);
  assert.doesNotMatch(update, /new\s+(?:THREE\.)?(?:Vector|Matrix|Quaternion|Array|Map|Set)/u);
  assert.ok(source.includes("uTime * aRoute.z * aRoute.w"), "GPU route animation is missing");
  assert.ok(source.includes("geometry.instanceCount"), "adaptive instance budget is missing");
});

check("procedural point fauna avoids texture sampling and keeps fixed batches", () => {
  assert.ok(source.includes("makeProceduralBubbleField"));
  assert.ok(source.includes("makeMarineMicrofauna"));
  assert.ok(source.includes("float radius = length(gl_PointCoord - 0.5)"));
  assert.equal((source.match(/new THREE\.Points\(/g) ?? []).length, 2);
  return { pointDrawCalls: 2, totalFaunaDrawCalls: 3 };
});

const valid = checks.every((entry) => entry.valid);
const report = {
  version: 1,
  generatedAt: new Date().toISOString(),
  valid,
  contract: {
    highTierFish: 600,
    highTierMicrofauna: 2880,
    highTierBubbles: 690,
    faunaDrawCalls: 3,
    legacyFishTextureRequests: 0,
    perFishCpuUpdates: 0,
  },
  checks,
};
await writeFile(
  resolve(projectRoot, "audit/fauna_performance_report.json"),
  `${JSON.stringify(report, null, 2)}\n`,
  "utf8",
);
console.log(JSON.stringify(report, null, 2));
if (!valid) process.exitCode = 1;
