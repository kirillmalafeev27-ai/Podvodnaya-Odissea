import assert from "node:assert/strict";
import { request as httpRequest } from "node:http";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createApplicationServer,
  environmentIsManaged,
  hostPolicyFromEnvironment,
  resolveListenHost,
} from "../server.js";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));

// Локальный запуск без признаков платформы остаётся закрытым от сети.
assert.equal(resolveListenHost([], {}), "127.0.0.1");
assert.equal(environmentIsManaged({}), false);

// Northflank выдаёт PORT и собственные NF_*-переменные: там нужен 0.0.0.0, иначе снаружи Connection refused.
assert.equal(resolveListenHost([], { PORT: "8080" }), "0.0.0.0");
assert.equal(resolveListenHost([], { NF_INSTANCE_ID: "abc" }), "0.0.0.0");
assert.equal(resolveListenHost([], { KUBERNETES_SERVICE_HOST: "10.0.0.1" }), "0.0.0.0");
assert.equal(resolveListenHost([], { RENDER: "true", PORT: "10000" }), "0.0.0.0");
assert.equal(resolveListenHost([], { NODE_ENV: "production" }), "0.0.0.0");

// Явное указание всегда сильнее автоопределения.
assert.equal(resolveListenHost(["--host", "127.0.0.1"], { PORT: "8080" }), "127.0.0.1");
assert.equal(resolveListenHost([], { PORT: "8080", HOST: "127.0.0.1" }), "127.0.0.1");

const wildcardPolicy = hostPolicyFromEnvironment({ APP_ALLOWED_HOSTS: "*" });
assert.equal(wildcardPolicy.allowAny, true);
const suffixPolicy = hostPolicyFromEnvironment({ APP_ALLOWED_HOSTS: "*.example.com, odissea.ru" });
assert.ok(suffixPolicy.suffixes.includes(".example.com"));
assert.ok(suffixPolicy.hostnames.has("odissea.ru"));

const questionService = {
  status: () => ({ ready: false }),
  generate: async () => [],
};
const environment = { PORT: "8080", NF_INSTANCE_ID: "mosty-0" };
const server = createApplicationServer({
  servingRoot: root,
  questionService,
  environment,
});

await new Promise((resolveListen, rejectListen) => {
  server.once("error", rejectListen);
  server.listen(0, "127.0.0.1", resolveListen);
});

function request(pathname, { method = "GET", host } = {}) {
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
        body: Buffer.concat(chunks).toString("utf8"),
      }));
    });
    outgoing.on("error", rejectRequest);
    outgoing.end();
  });
}

const publicHostname = "mosty--mosty--54ysfymkpmwc.code.run";

try {
  const health = await request("/healthz", { host: publicHostname });
  assert.equal(health.status, 200);
  assert.deepEqual(JSON.parse(health.body), { ok: true });

  const homepage = await request("/", { host: publicHostname });
  assert.equal(homepage.status, 200);
  assert.match(homepage.body, /<title>Подводная Одиссея<\/title>/u);

  const status = await request("/api/questions/status", { host: publicHostname });
  assert.equal(status.status, 200);
  assert.deepEqual(JSON.parse(status.body), { ready: false });

  // Health-проверки платформы приходят на имя сервиса или приватный IP пода.
  const serviceHost = await request("/healthz", { host: "mosty:8080" });
  assert.equal(serviceHost.status, 200);
  const podHost = await request("/healthz", { host: "10.42.0.17:8080" });
  assert.equal(podHost.status, 200);
  const clusterHost = await request("/healthz", { host: "mosty.mosty.svc.cluster.local:8080" });
  assert.equal(clusterHost.status, 200);

  // Посторонний публичный домен по-прежнему отклоняется.
  const unknownHost = await request("/healthz", { host: "unexpected.example" });
  assert.equal(unknownHost.status, 403);
  const lookalikeHost = await request("/healthz", { host: "evil-code.run" });
  assert.equal(lookalikeHost.status, 403);
} finally {
  await new Promise((resolveClose) => server.close(resolveClose));
}

console.log(JSON.stringify({
  valid: true,
  platform: "northflank",
  managedBindAddress: "0.0.0.0",
  localBindAddress: "127.0.0.1",
  publicHostnameAccepted: publicHostname,
  internalProbesAccepted: true,
  unknownHostnameRejected: true,
}, null, 2));
