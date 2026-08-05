import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createServer, request as httpRequest } from "node:http";
import { networkInterfaces } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const dist = resolve(root, "dist");
const packageJson = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8"));
const serverSource = readFileSync(resolve(root, "server.js"), "utf8");

assert.equal(packageJson.scripts["start:northflank"], "node server.js --root dist --host 0.0.0.0");
assert.match(serverSource, /process\.env\.HOST\s*\|\|\s*"0\.0\.0\.0"/u, "Сервер обязан слушать 0.0.0.0 по умолчанию");
assert.doesNotMatch(serverSource, /defaultHost\s*=\s*.*127\.0\.0\.1/u, "127.0.0.1 не может быть значением по умолчанию");
assert.ok(existsSync(resolve(dist, "index.html")), "Сначала выполните npm run build");

const publicHostname = "game--podvodnaya-odissea--kirillls-team.code.run";

async function freePort() {
  const probe = createServer();
  await new Promise((resolveListen) => probe.listen(0, "127.0.0.1", resolveListen));
  const { port } = probe.address();
  await new Promise((resolveClose) => probe.close(resolveClose));
  return port;
}

function request(address, port, { pathname = "/healthz", host = publicHostname } = {}) {
  return new Promise((resolveRequest, rejectRequest) => {
    const outgoing = httpRequest({
      hostname: address,
      port,
      path: pathname,
      method: "GET",
      headers: { Host: host },
    }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
      response.on("end", () => resolveRequest({
        status: response.statusCode,
        body: Buffer.concat(chunks).toString("utf8"),
      }));
    });
    outgoing.on("error", rejectRequest);
    outgoing.end();
  });
}

function externalAddress() {
  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries || []) {
      if (entry.family === "IPv4" && !entry.internal) return entry.address;
    }
  }
  return "";
}

// Northflank задаёт порт через PORT и не передаёт HOST, поэтому запускаем
// сервер ровно так же, как это делает платформа.
const port = await freePort();
const child = spawn(process.execPath, ["server.js", "--root", "dist"], {
  cwd: root,
  env: { ...process.env, PORT: String(port), HOST: "", RENDER: "" },
  stdio: ["ignore", "pipe", "pipe"],
});

let startupLog = "";
const started = new Promise((resolveStart, rejectStart) => {
  const timer = setTimeout(() => rejectStart(new Error("Сервер не стартовал за 15 секунд")), 15_000);
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    startupLog += chunk;
    if (startupLog.includes("bind 0.0.0.0")) {
      clearTimeout(timer);
      resolveStart();
    }
  });
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => { startupLog += chunk; });
  child.once("exit", (code) => {
    clearTimeout(timer);
    rejectStart(new Error(`Сервер завершился с кодом ${code}: ${startupLog}`));
  });
});

let externalReachable = false;
try {
  await started;
  assert.match(startupLog, /bind 0\.0\.0\.0/u, "В логе запуска должен быть bind 0.0.0.0, а не 127.0.0.1");

  const health = await request("127.0.0.1", port);
  assert.equal(health.status, 200);
  assert.deepEqual(JSON.parse(health.body), { ok: true });

  const homepage = await request("127.0.0.1", port, { pathname: "/" });
  assert.equal(homepage.status, 200);
  assert.match(homepage.body, /<title>Подводная Одиссея<\/title>/u);

  const localHost = await request("127.0.0.1", port, { host: `localhost:${port}` });
  assert.equal(localHost.status, 200);

  const unknownHost = await request("127.0.0.1", port, { host: "unexpected.example" });
  assert.equal(unknownHost.status, 403, "Посторонний домен обязан получать 403");

  // Обращение по внешнему интерфейсу контейнера повторяет путь публичного
  // трафика Northflank: при слушателе на 127.0.0.1 здесь был бы ECONNREFUSED.
  const address = externalAddress();
  if (address) {
    const external = await request(address, port);
    assert.equal(external.status, 200);
    externalReachable = true;
  }
} finally {
  child.kill("SIGTERM");
}

console.log(JSON.stringify({
  valid: true,
  platform: "northflank",
  startCommand: "npm run start:northflank",
  publicRoot: "dist",
  healthCheckPath: "/healthz",
  boundInterface: "0.0.0.0",
  portFromEnvironment: port,
  publicHostnameAccepted: publicHostname,
  unknownHostnameRejected: true,
  externalInterfaceReachable: externalReachable,
}, null, 2));
