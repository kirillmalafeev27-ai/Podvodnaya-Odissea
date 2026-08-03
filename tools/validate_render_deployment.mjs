import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createApplicationServer } from "../server.js";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const dist = resolve(root, "dist");
const blueprint = readFileSync(resolve(root, "render.yaml"), "utf8");
const packageJson = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8"));
const serverSource = readFileSync(resolve(root, "server.js"), "utf8");

assert.match(blueprint, /type:\s*web/u);
assert.match(blueprint, /runtime:\s*node/u);
assert.match(blueprint, /buildCommand:\s*.+npm run build/u);
assert.match(blueprint, /startCommand:\s*npm run start:render/u);
assert.match(blueprint, /healthCheckPath:\s*\/healthz/u);
assert.doesNotMatch(blueprint, /(?:API_KEY|TOKEN|SECRET)\s*:\s*\S+/iu);
assert.equal(packageJson.scripts["start:render"], "node server.js --root dist --host 0.0.0.0");
assert.match(packageJson.engines.node, />=20\.18\.0\s+<21\.0\.0/u);
assert.match(serverSource, /process\.env\.PORT\s*\|\|\s*5173/u);
assert.match(serverSource, /const HEALTH_PATH = "\/healthz"/u);
assert.ok(existsSync(resolve(dist, "index.html")), "Run npm run build before validate:render");
assert.ok(!existsSync(resolve(dist, "server.js")), "Server entry leaked into the public dist directory");
assert.ok(!existsSync(resolve(dist, "src", "server")), "Server-only source leaked into public dist");

const questionService = {
  status: () => ({ ready: false }),
  generate: async () => [],
};
const environment = {
  RENDER: "true",
  RENDER_EXTERNAL_HOSTNAME: "podvodnaya-odissea.onrender.com",
};
const server = createApplicationServer({
  servingRoot: dist,
  questionService,
  environment,
});

await new Promise((resolveListen, rejectListen) => {
  server.once("error", rejectListen);
  server.listen(0, "127.0.0.1", resolveListen);
});

function request(pathname, { method = "GET", host = environment.RENDER_EXTERNAL_HOSTNAME } = {}) {
  const address = server.address();
  return new Promise((resolveRequest, rejectRequest) => {
    const outgoing = httpRequest({
      hostname: "127.0.0.1",
      port: address.port,
      path: pathname,
      method,
      headers: { Host: host },
    }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
      response.on("end", () => resolveRequest({
        status: response.statusCode,
        headers: response.headers,
        body: Buffer.concat(chunks).toString("utf8"),
      }));
    });
    outgoing.on("error", rejectRequest);
    outgoing.end();
  });
}

try {
  const health = await request("/healthz");
  assert.equal(health.status, 200);
  assert.deepEqual(JSON.parse(health.body), { ok: true });
  assert.equal(health.headers["cache-control"], "no-store");

  const headHealth = await request("/healthz", { method: "HEAD" });
  assert.equal(headHealth.status, 200);
  assert.equal(headHealth.body, "");

  const homepage = await request("/");
  assert.equal(homepage.status, 200);
  assert.match(homepage.body, /<title>Подводная Одиссея<\/title>/u);

  const status = await request("/api/questions/status");
  assert.equal(status.status, 200);
  assert.deepEqual(JSON.parse(status.body), { ready: false });

  const unknownHost = await request("/healthz", { host: "unexpected.example" });
  assert.equal(unknownHost.status, 403);
} finally {
  await new Promise((resolveClose) => server.close(resolveClose));
}

console.log(JSON.stringify({
  valid: true,
  blueprint: "render.yaml",
  runtime: "node",
  publicRoot: "dist",
  healthCheckPath: "/healthz",
  renderHostnameAccepted: true,
  unknownHostnameRejected: true,
  serverSourceExcludedFromDist: true,
}, null, 2));
