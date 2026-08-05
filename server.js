import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, isAbsolute, join, normalize, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  QuestionRequestError,
  createQuestionGenerationService,
} from "./src/server/question-generation.js";
import { createRecallEvaluationService } from "./src/server/recall-evaluation.js";

const projectRoot = fileURLToPath(new URL(".", import.meta.url));
const JSON_LIMIT = 32 * 1024;
const GENERATION_PATHS = new Set(["/api/questions/generate", "/api/generate-questions"]);
const STATUS_PATHS = new Set(["/api/questions/status", "/api/quiz/status"]);
const RECALL_PATH = "/api/check-recall-answer";
const HEALTH_PATH = "/healthz";
// Публичные домены платформ, которые выдаются автоматически и меняются при пересоздании сервиса.
const PLATFORM_HOST_SUFFIXES = [".onrender.com", ".code.run", ".northflank.app"];
// Внутренние DNS-суффиксы контейнерных сетей: по ним ходят health-проверки платформы.
const INTERNAL_HOST_SUFFIXES = [".svc.cluster.local", ".cluster.local", ".internal", ".local"];
// Признаки управляемого окружения: там сервер обязан слушать 0.0.0.0, иначе снаружи будет отказ соединения.
const MANAGED_ENVIRONMENT_KEYS = [
  "PORT",
  "RENDER",
  "NORTHFLANK",
  "NF_INSTANCE_ID",
  "NF_SERVICE_ID",
  "NF_PROJECT_ID",
  "KUBERNETES_SERVICE_HOST",
  "DYNO",
  "FLY_APP_NAME",
  "RAILWAY_ENVIRONMENT",
];

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".glb": "model/gltf-binary",
  ".wasm": "application/wasm",
  ".png": "image/png",
  ".webp": "image/webp",
  ".hdr": "image/vnd.radiance",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
};

function commonHeaders() {
  return {
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Embedder-Policy": "require-corp",
    "Cross-Origin-Resource-Policy": "same-origin",
    "X-Content-Type-Options": "nosniff",
  };
}

function sendJson(response, status, value) {
  if (response.writableEnded) return;
  const body = JSON.stringify(value);
  response.writeHead(status, {
    ...commonHeaders(),
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
  });
  response.end(body);
}

function safeFilePath(requestUrl, servingRoot) {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(requestUrl, "http://localhost").pathname);
  } catch {
    return null;
  }
  const candidate = normalize(join(servingRoot, pathname));
  const initialRelation = relative(servingRoot, candidate);
  if (initialRelation.startsWith("..") || isAbsolute(initialRelation)) return null;
  const initialPublicPath = initialRelation.replace(/\\/gu, "/").toLowerCase();
  if (
    initialPublicPath.startsWith("src/server/")
    || initialPublicPath.split("/").some((segment) => segment.startsWith("."))
  ) return null;

  let filePath = candidate;
  if (existsSync(filePath) && statSync(filePath).isDirectory()) filePath = join(filePath, "index.html");
  if (!existsSync(filePath) && !extname(filePath) && !pathname.startsWith("/api/")) {
    filePath = join(servingRoot, "index.html");
  }
  const finalRelation = relative(servingRoot, filePath);
  if (finalRelation.startsWith("..") || isAbsolute(finalRelation)) return null;
  const publicPath = finalRelation.replace(/\\/gu, "/").toLowerCase();
  const publicFile = publicPath === "index.html"
    || publicPath.startsWith("src/")
    || publicPath.startsWith("vendor/")
    || publicPath.startsWith("levels/")
    || publicPath.startsWith("assets/");
  const privateFile = publicPath.startsWith("src/server/")
    || publicPath.split("/").some((segment) => segment.startsWith("."));
  if (!publicFile || privateFile) return null;
  return filePath;
}

function readJsonBody(request) {
  return new Promise((resolveBody, rejectBody) => {
    let raw = "";
    let size = 0;
    let exceeded = false;
    request.setEncoding("utf8");
    request.on("data", (chunk) => {
      size += Buffer.byteLength(chunk);
      if (size > JSON_LIMIT) {
        exceeded = true;
        raw = "";
        return;
      }
      if (!exceeded) raw += chunk;
    });
    request.on("end", () => {
      if (exceeded) {
        rejectBody(new QuestionRequestError("Request body is too large", 413));
        return;
      }
      if (!raw.trim()) {
        resolveBody({});
        return;
      }
      try {
        resolveBody(JSON.parse(raw));
      } catch {
        rejectBody(new QuestionRequestError("Invalid JSON", 400));
      }
    });
    request.on("error", rejectBody);
  });
}

function requestIsSameOrigin(request) {
  if (String(request.headers["sec-fetch-site"] || "").toLowerCase() === "cross-site") return false;
  const origin = request.headers.origin;
  if (!origin) return true;
  try {
    const parsed = new URL(origin);
    return (parsed.protocol === "http:" || parsed.protocol === "https:")
      && parsed.host === request.headers.host;
  } catch {
    return false;
  }
}

function normalizedHostname(value) {
  try {
    const source = String(value || "").trim();
    if (!source) return "";
    const parsed = new URL(source.includes("://") ? source : `http://${source}`);
    return parsed.hostname.toLowerCase();
  } catch {
    return "";
  }
}

function isPrivateAddress(hostname) {
  const literal = hostname.startsWith("[") && hostname.endsWith("]")
    ? hostname.slice(1, -1)
    : hostname;
  if (literal.includes(":")) {
    const lowered = literal.toLowerCase();
    return lowered === "::1" || lowered.startsWith("fc") || lowered.startsWith("fd");
  }
  const octets = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/u.exec(literal);
  if (!octets) return false;
  const [first, second] = octets.slice(1).map(Number);
  if (octets.slice(1).some((value) => Number(value) > 255)) return false;
  if (first === 10 || first === 127) return true;
  if (first === 192 && second === 168) return true;
  if (first === 169 && second === 254) return true;
  return first === 172 && second >= 16 && second <= 31;
}

// Адреса, которые не могут быть публичным доменом: имя сервиса внутри кластера,
// приватный IP пода или внутренний DNS-суффикс. Через них платформа делает health-проверки.
function isInternalHostname(hostname) {
  if (!hostname) return false;
  if (!hostname.includes(".") && !hostname.includes(":")) return true;
  if (isPrivateAddress(hostname)) return true;
  return INTERNAL_HOST_SUFFIXES.some((suffix) => hostname.endsWith(suffix));
}

export function hostPolicyFromEnvironment(environment = process.env) {
  const hostnames = new Set(["localhost", "127.0.0.1", "[::1]"]);
  const suffixes = new Set(PLATFORM_HOST_SUFFIXES);
  let allowAny = false;
  const candidates = [
    environment.RENDER_EXTERNAL_HOSTNAME,
    environment.NORTHFLANK_EXTERNAL_HOSTNAME,
    environment.APP_PUBLIC_HOSTNAME,
    ...(String(environment.APP_ALLOWED_HOSTS || "").split(",")),
  ];
  for (const candidate of candidates) {
    const raw = String(candidate || "").trim();
    if (!raw) continue;
    if (raw === "*") {
      allowAny = true;
      continue;
    }
    if (raw.startsWith("*.")) {
      const suffix = normalizedHostname(raw.slice(2));
      if (suffix) suffixes.add(`.${suffix}`);
      continue;
    }
    const hostname = normalizedHostname(raw);
    if (hostname) hostnames.add(hostname);
  }
  return { hostnames, suffixes: [...suffixes], allowAny };
}

function requestHostIsAllowed(request, policy) {
  if (policy.allowAny) return true;
  const hostname = normalizedHostname(request.headers.host);
  if (!hostname) return false;
  if (policy.hostnames.has(hostname)) return true;
  if (isInternalHostname(hostname)) return true;
  return policy.suffixes.some((suffix) => hostname.length > suffix.length && hostname.endsWith(suffix));
}

function sendHealth(response, method) {
  const body = JSON.stringify({ ok: true });
  response.writeHead(200, {
    ...commonHeaders(),
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
  });
  response.end(method === "HEAD" ? undefined : body);
}

function createRateLimiter({ maximum = 30, windowMs = 60_000 } = {}) {
  const clients = new Map();
  return (request) => {
    const now = Date.now();
    const address = request.socket.remoteAddress || "local";
    const current = clients.get(address);
    const entry = !current || now - current.startedAt >= windowMs
      ? { startedAt: now, count: 0 }
      : current;
    entry.count += 1;
    clients.set(address, entry);
    if (clients.size > 512) {
      for (const [key, value] of clients) {
        if (now - value.startedAt >= windowMs) clients.delete(key);
      }
    }
    return entry.count <= maximum;
  };
}

async function dispatchQuestionApi(request, response, pathname, questionService, acceptGeneration) {
  if (STATUS_PATHS.has(pathname)) {
    if (request.method !== "GET" && request.method !== "HEAD") {
      sendJson(response, 405, { ready: false });
      return true;
    }
    const status = questionService.status();
    sendJson(response, 200, { ready: Boolean(status.ready) });
    return true;
  }

  if (!GENERATION_PATHS.has(pathname)) return false;
  if (request.method !== "POST") {
    sendJson(response, 405, { questions: [] });
    return true;
  }
  if (!requestIsSameOrigin(request)) {
    sendJson(response, 403, { questions: [] });
    return true;
  }
  if (!String(request.headers["content-type"] || "").toLowerCase().startsWith("application/json")) {
    sendJson(response, 415, { questions: [] });
    return true;
  }
  const contentLength = Number(request.headers["content-length"] || 0);
  if (Number.isFinite(contentLength) && contentLength > JSON_LIMIT) {
    request.resume();
    sendJson(response, 413, { questions: [] });
    return true;
  }
  if (!acceptGeneration(request)) {
    sendJson(response, 429, { questions: [] });
    return true;
  }

  try {
    const input = await readJsonBody(request);
    const questions = await questionService.generate(input);
    sendJson(response, 200, { questions });
  } catch (error) {
    const status = error instanceof QuestionRequestError ? error.statusCode : 200;
    sendJson(response, status, { questions: [] });
  }
  return true;
}

async function dispatchRecallApi(request, response, pathname, recallService, acceptEvaluation) {
  if (pathname !== RECALL_PATH) return false;
  if (request.method !== "POST") {
    sendJson(response, 405, { correct: false });
    return true;
  }
  if (!requestIsSameOrigin(request)) {
    sendJson(response, 403, { correct: false });
    return true;
  }
  if (!String(request.headers["content-type"] || "").toLowerCase().startsWith("application/json")) {
    sendJson(response, 415, { correct: false });
    return true;
  }
  const contentLength = Number(request.headers["content-length"] || 0);
  if (Number.isFinite(contentLength) && contentLength > JSON_LIMIT) {
    request.resume();
    sendJson(response, 413, { correct: false });
    return true;
  }
  if (!acceptEvaluation(request)) {
    sendJson(response, 429, { correct: false });
    return true;
  }
  try {
    const input = await readJsonBody(request);
    const result = await recallService.evaluate(input);
    sendJson(response, 200, result);
  } catch (error) {
    sendJson(response, Number(error?.statusCode) || 500, {
      correct: false,
      error: "Answer evaluation failed",
    });
  }
  return true;
}

export function createApplicationServer({
  servingRoot = projectRoot,
  questionService = createQuestionGenerationService(),
  recallService = createRecallEvaluationService(),
  environment = process.env,
} = {}) {
  const root = resolve(servingRoot);
  const acceptGeneration = createRateLimiter();
  const acceptEvaluation = createRateLimiter({ maximum: 60 });
  const hostPolicy = hostPolicyFromEnvironment(environment);

  const applicationServer = createServer(async (request, response) => {
    let pathname = "/";
    try {
      pathname = new URL(request.url || "/", `http://${request.headers.host || "localhost"}`).pathname;
    } catch {
      sendJson(response, 400, { questions: [] });
      return;
    }

    if (!requestHostIsAllowed(request, hostPolicy)) {
      if (pathname.startsWith("/api/")) sendJson(response, 403, { questions: [] });
      else {
        response.writeHead(403, { ...commonHeaders(), "Content-Type": "text/plain; charset=utf-8" });
        response.end("Forbidden");
      }
      return;
    }

    if (pathname === HEALTH_PATH) {
      if (request.method !== "GET" && request.method !== "HEAD") {
        response.writeHead(405, { ...commonHeaders(), Allow: "GET, HEAD" });
        response.end("Method not allowed");
        return;
      }
      sendHealth(response, request.method);
      return;
    }

    if (await dispatchQuestionApi(request, response, pathname, questionService, acceptGeneration)) return;
    if (await dispatchRecallApi(request, response, pathname, recallService, acceptEvaluation)) return;

    if (request.method !== "GET" && request.method !== "HEAD") {
      response.writeHead(405, { ...commonHeaders(), Allow: "GET, HEAD" });
      response.end("Method not allowed");
      return;
    }

    const filePath = safeFilePath(request.url || "/", root);
    if (!filePath || !existsSync(filePath) || !statSync(filePath).isFile()) {
      response.writeHead(404, {
        ...commonHeaders(),
        "Content-Type": "text/plain; charset=utf-8",
      });
      response.end("Not found");
      return;
    }

    response.writeHead(200, {
      ...commonHeaders(),
      "Content-Type": MIME[extname(filePath).toLowerCase()] || "application/octet-stream",
      "Cache-Control": filePath.endsWith(".glb") ? "public, max-age=3600" : "no-cache",
    });
    if (request.method === "HEAD") {
      response.end();
      return;
    }
    const stream = createReadStream(filePath);
    stream.on("error", () => {
      if (!response.writableEnded) response.destroy();
    });
    stream.pipe(response);
  });
  applicationServer.headersTimeout = 10_000;
  applicationServer.requestTimeout = 20_000;
  applicationServer.keepAliveTimeout = 5_000;
  return applicationServer;
}

function argumentValue(args, name, fallback) {
  const index = args.indexOf(name);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
}

export function environmentIsManaged(environment = process.env) {
  if (String(environment.NODE_ENV || "").toLowerCase() === "production") return true;
  return MANAGED_ENVIRONMENT_KEYS.some((key) => String(environment[key] || "").trim() !== "");
}

// Render, Northflank и любой контейнер проксируют трафик снаружи, поэтому там нужен 0.0.0.0.
// Локальный запуск остаётся на 127.0.0.1, пока явно не передан --host или HOST.
export function resolveListenHost(args = [], environment = process.env) {
  const explicit = argumentValue(args, "--host", environment.HOST);
  if (explicit) return String(explicit);
  return environmentIsManaged(environment) ? "0.0.0.0" : "127.0.0.1";
}

const isMainModule = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isMainModule) {
  const args = process.argv.slice(2);
  const servingRoot = resolve(projectRoot, argumentValue(args, "--root", "."));
  const port = Number(argumentValue(args, "--port", process.env.PORT || 5173));
  const host = resolveListenHost(args, process.env);
  const browserHost = host === "0.0.0.0" || host === "::" ? "localhost" : host;
  const server = createApplicationServer({ servingRoot });
  server.listen(port, host, () => {
    console.log(`Подводная Одиссея: http://${browserHost}:${port}`);
    console.log(`Слушаем интерфейс: ${host}:${port}`);
    console.log(`Статические файлы: ${servingRoot}`);
  });
}
