import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createApplicationServer } from "../server.js";
import {
  createQuestionGenerationService,
  normalizeGeneratedQuestion,
  normalizeQuestionRequest,
  parseQuestionResponse,
} from "../src/server/question-generation.js";

const projectRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));

function generatedRecords(count) {
  return Array.from({ length: count }, (_, index) => {
    const answers = [
      `Осторожно плыви к станции ${index + 1}`,
      `Вернись на базу ${index + 1}`,
      `Проверь баллон ${index + 1}`,
    ];
    const correct = index % 3;
    return {
      prompt: `Что означает немецкая команда номер ${index + 1}?`,
      context: `Schwimm vorsichtig zur Station Nummer ${index + 1}.`,
      answers,
      correct,
      correctAnswer: answers[correct],
      rationale: "Немецкая команда однозначно соответствует выбранному русскому варианту.",
    };
  });
}

function completionResponse(records) {
  return new Response(JSON.stringify({
    choices: [{ message: { content: JSON.stringify({ questions: records }) } }],
  }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

const request = normalizeQuestionRequest({
  level: "a2",
  mode: "mixed",
  lexicalTopic: "Notfälle & Sicherheit",
  grammarTopic: "Präsens",
  count: 4,
  context: { location: "Затонувшая станция", action: "поиск шлюза" },
  exclude: ["Старый вопрос", { prompt: "Другой старый вопрос" }],
});
assert.equal(request.level, "A2");
assert.equal(request.count, 4);
assert.match(request.context, /location:/u);
assert.equal(request.mode, "mixed");
assert.equal(request.topic, "Notfälle & Sicherheit");
assert.equal(request.lexicalTopic, "Notfälle & Sicherheit");
assert.equal(request.grammarTopic, "Präsens");
assert.equal(request.isWortstellung, false);
assert.throws(() => normalizeQuestionRequest({ level: "C2", topic: "Навигация", count: 4 }));
assert.throws(() => normalizeQuestionRequest({ level: "A2", topic: "Навигация", count: 21 }));
assert.throws(() => normalizeQuestionRequest({
  level: "A2",
  lexicalTopic: "Неизвестная тема",
  grammarTopic: "Präsens",
  count: 4,
}));
assert.throws(() => normalizeQuestionRequest({
  level: "A2",
  lexicalTopic: "Alltag & Routinen",
  grammarTopic: "Неизвестная грамматика",
  count: 4,
}));
assert.throws(() => normalizeQuestionRequest({
  level: "A2",
  lexicalTopic: "Künstliche Intelligenz",
  grammarTopic: "Präsens",
  count: 4,
}));

const defaultTopicsRequest = normalizeQuestionRequest({ level: "A1", count: 1 });
assert.equal(defaultTopicsRequest.lexicalTopic, "Alltag & Routinen");
assert.equal(defaultTopicsRequest.grammarTopic, "Präsens");
assert.equal(defaultTopicsRequest.topic, "Alltag & Routinen");
assert.equal(normalizeQuestionRequest({
  level: "A2",
  mode: "mixed",
  lexicalTopic: "Alltag & Routinen",
  grammarTopic: "Wortstellung im Hauptsatz",
  count: 1,
}).isWortstellung, true, "mixed mode lost its selected word-order focus");

const mixedWordOrderRequest = normalizeQuestionRequest({
  level: "A2",
  mode: "mixed",
  lexicalTopic: "Alltag & Routinen",
  grammarTopic: "Wortstellung im Hauptsatz",
  count: 1,
});
assert.ok(normalizeGeneratedQuestion({
  prompt: "Что означает немецкая команда?",
  context: "Schwimm vorsichtig zur Station.",
  answers: ["Плыви к станции", "Вернись на базу", "Проверь давление"],
  correct: 0,
  correctAnswer: "Плыви к станции",
  rationale: "Команда означает движение к станции.",
}, mixedWordOrderRequest), "mixed word-order focus rejected a valid lexical question");

const wordOrderRequest = normalizeQuestionRequest({
  level: "B1",
  mode: "grammar",
  grammarTopic: "Wortstellung im Nebensatz",
  lexicalTopic: "Wissenschaft & Forschung",
  isWortstellung: true,
  count: 1,
  context: "Шлюз исследовательской станции",
});
assert.equal(wordOrderRequest.mode, "grammar");
assert.equal(wordOrderRequest.grammarTopic, "Wortstellung im Nebensatz");
assert.equal(wordOrderRequest.lexicalTopic, "Wissenschaft & Forschung");
assert.equal(wordOrderRequest.topic, "Wortstellung im Nebensatz");
assert.equal(wordOrderRequest.isWortstellung, true);
assert.ok(normalizeGeneratedQuestion({
  prompt: "Выберите предложение с правильным порядком слов.",
  context: "Wir bleiben hier, weil der Druck steigt.",
  answers: [
    "Wir bleiben hier, weil der Druck steigt.",
    "Wir bleiben hier, weil steigt der Druck.",
    "Wir hier bleiben, weil der Druck steigt.",
  ],
  correct: 0,
  correctAnswer: "Wir bleiben hier, weil der Druck steigt.",
  rationale: "В придаточном с weil спрягаемый глагол стоит в конце.",
}, wordOrderRequest));
assert.equal(normalizeGeneratedQuestion({
  prompt: "Выберите предложение с правильным порядком слов.",
  context: "Wir bleiben hier, weil der Druck steigt.",
  answers: ["Первый вариант", "Второй вариант", "Третий вариант"],
  correct: 0,
  correctAnswer: "Первый вариант",
  rationale: "Проверка отклоняет варианты без немецкой фразы.",
}, wordOrderRequest), null);
assert.equal(normalizeGeneratedQuestion({
  prompt: "Пусть ИИ выберет правильный ответ.",
  context: "Öffne vorsichtig die schwere Tür.",
  answers: ["Открой дверь", "Закрой дверь", "Осмотри дверь"],
  correct: 0,
  correctAnswer: "Открой дверь",
  rationale: "Глагол öffnen означает открыть.",
}, request), null, "a technical runtime label passed output validation");

assert.ok(normalizeGeneratedQuestion({
  prompt: "Что нужно сделать участнику экспедиции?",
  context: "Langsam schwimmen.",
  answers: ["Плыть медленно", "Плыть назад", "Проверить дверь"],
  correct: 0,
  correctAnswer: "Плыть медленно",
  rationale: "Langsam означает медленно, а schwimmen — плыть.",
}, request), "a natural two-word German command was rejected");

for (const technicalPrompt of [
  "Что предложил OpenAI?",
  "Что ответил ChatGPT?",
  "Что выбрала GPT?",
  "Что создала нейросеть?",
  "Что решил искусственный интеллект?",
]) {
  assert.equal(normalizeGeneratedQuestion({
    prompt: technicalPrompt,
    context: "Öffne vorsichtig die schwere Tür.",
    answers: ["Открой дверь", "Закрой дверь", "Осмотри дверь"],
    correct: 0,
    correctAnswer: "Открой дверь",
    rationale: "Глагол öffnen означает открыть.",
  }, request), null, `technical label escaped filtering: ${technicalPrompt}`);
}

const normalizedLegacy = normalizeGeneratedQuestion({
  text: "Выберите правильный перевод немецкой команды.",
  display: "Öffne vorsichtig die schwere Tür.",
  options: ["Открой дверь", "Закрой шлюз", "Проверь давление"],
  correct: "A",
  correctAnswer: "Открой дверь",
  rationale: "Глагол öffnen означает открыть.",
}, request);
assert.ok(normalizedLegacy);
assert.equal(normalizedLegacy.answers.length, 3);
assert.equal(normalizedLegacy.correct, 0);
assert.equal(normalizeGeneratedQuestion({
  text: "Выберите правильный перевод немецкой команды.",
  display: "Öffne vorsichtig die schwere Tür.",
  options: ["Открой дверь", "Закрой шлюз", "Проверь давление"],
  correct: 0,
  correctAnswer: "Закрой шлюз",
  rationale: "Намеренно несогласованный контрольный пример.",
}, request), null, "a mismatched declared answer and index was accepted");
assert.deepEqual(parseQuestionResponse("```json\n{\"questions\":[]}\n```", request), []);

let upstreamCalls = 0;
let authorizationHeader = "";
const upstreamPrompts = [];
const service = createQuestionGenerationService({
  env: {
    OPENAI_API_KEY: "server-secret",
    OPENAI_BASE_URL: "http://127.0.0.1:9123/v1",
    OPENAI_MODEL: "test-model",
    QUESTION_GENERATION_TIMEOUT_MS: "5000",
  },
  fetchImpl: async (_url, options) => {
    upstreamCalls += 1;
    authorizationHeader = options.headers.Authorization;
    const outbound = JSON.parse(options.body);
    upstreamPrompts.push(JSON.parse(outbound.messages[1].content));
    await Promise.resolve();
    return completionResponse(generatedRecords(4));
  },
});
assert.deepEqual(service.status(), { ready: true });

const [first, coalesced] = await Promise.all([
  service.generate(request),
  service.generate(request),
]);
assert.equal(upstreamCalls, 1, "identical in-flight requests were not coalesced");
assert.equal(first.length, 4);
assert.deepEqual(coalesced, first);
assert.equal(authorizationHeader, "Bearer server-secret");
assert.equal(upstreamPrompts[0].lexicalTopic, "Notfälle & Sicherheit");
assert.equal(upstreamPrompts[0].grammarTopic, "Präsens");
first[0].answers[0] = "mutated";
const cached = await service.generate(request);
assert.equal(upstreamCalls, 1, "cached request reached the upstream service");
assert.notEqual(cached[0].answers[0], "mutated", "cached questions leaked a mutable reference");
assert.ok(cached.every((question) => question.answers.length === 3));
assert.ok(cached.every((question) => question.correct >= 0 && question.correct <= 2));

await service.generate({ ...request, lexicalTopic: "Natur & Tiere" });
assert.equal(upstreamCalls, 2, "lexical topic did not create an independent mixed pool");
assert.equal(upstreamPrompts.at(-1).lexicalTopic, "Natur & Tiere");
await service.generate({ ...request, grammarTopic: "Perfekt" });
assert.equal(upstreamCalls, 3, "grammar topic did not create an independent mixed pool");
assert.equal(upstreamPrompts.at(-1).grammarTopic, "Perfekt");

const expeditionRequest = normalizeQuestionRequest({
  level: "A2",
  mode: "expedition",
  lexicalTopic: "Reisen & Tourismus",
  grammarTopic: "Präsens",
  count: 4,
  context: "Внешний сектор",
});
await service.generate(expeditionRequest);
assert.equal(upstreamCalls, 4);
assert.equal(upstreamPrompts.at(-1).lexicalTopic, "Reisen & Tourismus");
assert.equal(upstreamPrompts.at(-1).grammarTopic, undefined);
assert.equal(upstreamPrompts.at(-1).isWortstellung, false);
await service.generate({ ...expeditionRequest, grammarTopic: "Wortstellung im Hauptsatz" });
assert.equal(upstreamCalls, 4, "unused grammar topic fragmented an expedition cache");

let unconfiguredFetches = 0;
const unconfigured = createQuestionGenerationService({
  env: {},
  fetchImpl: async () => {
    unconfiguredFetches += 1;
    return completionResponse(generatedRecords(4));
  },
});
assert.deepEqual(unconfigured.status(), { ready: false });
assert.deepEqual(await unconfigured.generate(request), []);
assert.equal(unconfiguredFetches, 0, "an unconfigured service made a network request");

let incompleteCalls = 0;
const incomplete = createQuestionGenerationService({
  env: {
    OPENAI_API_KEY: "server-secret",
    OPENAI_BASE_URL: "http://127.0.0.1:9123/v1",
    OPENAI_MODEL: "test-model",
    QUESTION_GENERATION_TIMEOUT_MS: "5000",
  },
  fetchImpl: async () => {
    incompleteCalls += 1;
    return completionResponse(generatedRecords(1));
  },
});
assert.deepEqual(await incomplete.generate(request), [], "an incomplete batch was accepted");
assert.equal(incompleteCalls, 2, "an incomplete batch did not receive the default retry");

let tunnelUrl = "";
let tunnelAuthorization = "";
const tunnelService = createQuestionGenerationService({
  env: {
    AITUNNEL_API_KEY: "tunnel-secret",
    OPENAI_API_KEY: "other-secret",
    OPENAI_BASE_URL: "https://wrong-provider.invalid/v1",
    AITUNNEL_MODEL: "tunnel-model",
  },
  fetchImpl: async (url, options) => {
    tunnelUrl = String(url);
    tunnelAuthorization = options.headers.Authorization;
    return completionResponse(generatedRecords(4));
  },
});
assert.equal((await tunnelService.generate(request)).length, 4);
assert.equal(tunnelUrl, "https://api.aitunnel.ru/v1/chat/completions");
assert.equal(tunnelAuthorization, "Bearer tunnel-secret");

const endpointService = {
  status: () => ({ ready: true, provider: "must-not-leak" }),
  generate: async (input) => {
    const spec = normalizeQuestionRequest(input);
    return generatedRecords(spec.count).map((record) => normalizeGeneratedQuestion(record, spec));
  },
};
const server = createApplicationServer({ servingRoot: projectRoot, questionService: endpointService });
await new Promise((resolveListen, rejectListen) => {
  server.once("error", rejectListen);
  server.listen(0, "127.0.0.1", resolveListen);
});

try {
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const statusResponse = await fetch(`${baseUrl}/api/questions/status`);
  assert.equal(statusResponse.status, 200);
  assert.deepEqual(await statusResponse.json(), { ready: true });

  const endpointResponse = await fetch(`${baseUrl}/api/questions/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: baseUrl },
    body: JSON.stringify({
      level: "A2",
      mode: "grammar",
      lexicalTopic: "Notfälle & Sicherheit",
      grammarTopic: "Dativ",
      count: 3,
      context: "Внешний сектор",
    }),
  });
  assert.equal(endpointResponse.status, 200);
  assert.equal(endpointResponse.headers.get("cache-control"), "no-store");
  const endpointPayload = await endpointResponse.json();
  assert.deepEqual(Object.keys(endpointPayload), ["questions"]);
  assert.equal(endpointPayload.questions.length, 3);
  assert.ok(endpointPayload.questions.every((question) => question.answers.length === 3));
  assert.ok(endpointPayload.questions.every((question) => question.topic === "Dativ"));
  assert.doesNotMatch(JSON.stringify(endpointPayload), /provider|model|baseUrl|server-secret/iu);
  assert.doesNotMatch(JSON.stringify(endpointPayload), /correctAnswer|rationale/u);

  const aliasResponse = await fetch(`${baseUrl}/api/generate-questions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: baseUrl },
    body: JSON.stringify({ level: "A1", topic: "Кислород", count: 1, context: "База" }),
  });
  assert.equal(aliasResponse.status, 200);
  assert.equal((await aliasResponse.json()).questions.length, 1);

  const crossSiteResponse = await fetch(`${baseUrl}/api/questions/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "https://example.invalid" },
    body: JSON.stringify({ level: "A2", topic: "Навигация", count: 1, context: "Сектор" }),
  });
  assert.equal(crossSiteResponse.status, 403);
  assert.deepEqual(await crossSiteResponse.json(), { questions: [] });

  const serverSourceResponse = await fetch(`${baseUrl}/src/server/question-generation.js`);
  assert.equal(serverSourceResponse.status, 404, "server-only source was exposed as a static asset");
  const encodedServerSourceResponse = await fetch(`${baseUrl}/SRC%5cSERVER%5cquestion-generation.js`);
  assert.equal(encodedServerSourceResponse.status, 404, "encoded Windows separators bypassed the static allowlist");
  const uppercaseServerResponse = await fetch(`${baseUrl}/SERVER.JS`);
  assert.equal(uppercaseServerResponse.status, 404, "case variation bypassed the static allowlist");
  const dotEnvResponse = await fetch(`${baseUrl}/.env`);
  assert.equal(dotEnvResponse.status, 404, "a dotfile was exposed as a static asset");
  const packageResponse = await fetch(`${baseUrl}/package.json`);
  assert.equal(packageResponse.status, 404, "server configuration was exposed as a static asset");
} finally {
  await new Promise((resolveClose) => server.close(resolveClose));
}

const report = {
  valid: true,
  generatedAt: new Date().toISOString(),
  checks: {
    normalizedRequest: true,
    exactlyThreeAnswers: true,
    completeBatchRequired: true,
    unconfiguredFallback: true,
    inFlightDeduplication: true,
    memoryCache: true,
    cacheIsolation: true,
    topicAllowlists: true,
    topicPromptPropagation: true,
    modeSpecificTopicCache: true,
    sameOriginGuard: true,
    neutralStatus: true,
    serverOnlyCredential: true,
    serverSourceNotPublic: true,
    modeSpecificPromptContract: true,
    wordOrderValidation: true,
    declaredAnswerConsistency: true,
    unicodeRuntimeLabelFilter: true,
    invalidBatchRetry: true,
  },
};
await writeFile(
  resolve(projectRoot, "audit", "question_generation_report.json"),
  `${JSON.stringify(report, null, 2)}\n`,
  "utf8",
);
console.log(JSON.stringify(report, null, 2));
