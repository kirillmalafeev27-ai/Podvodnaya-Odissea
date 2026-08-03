import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createQuestionGenerationService,
  normalizeGeneratedQuestion,
  normalizeQuestionRequest,
  parseQuestionResponse,
} from "../src/server/question-generation.js";
import { createApplicationServer } from "../server.js";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function generatedRecords(count, offset = 0) {
  return Array.from({ length: count }, (_, index) => {
    const number = index + offset;
    return {
      prompt: "Вставьте правильную немецкую форму.",
      context: `Maria kauft heute ___ Apfel Nummer ${number}.`,
      translation: `Сегодня Мария покупает свежее яблоко номер ${number}.`,
      answers: [`einen ${number}`, `einem ${number}`, `einer ${number}`, `eines ${number}`],
      correct: 0,
      correctAnswer: `einen ${number}`,
      rationale: "После kaufen прямое дополнение мужского рода стоит в Akkusativ.",
    };
  });
}

function completionResponse(records) {
  return {
    ok: true,
    status: 200,
    body: null,
    text: async () => JSON.stringify({ choices: [{ message: { content: JSON.stringify({ questions: records }) } }] }),
  };
}

const recognitionRequest = normalizeQuestionRequest({
  level: "A2",
  mode: "recognition",
  lexicalTopic: "Einkaufen & Konsum",
  grammarTopic: "Akkusativ",
  count: 4,
  context: "Подводная экспедиция на морском дне",
});
assert.equal(recognitionRequest.mode, "recognition");
assert.equal(recognitionRequest.lexicalTopic, "Einkaufen & Konsum");
assert.equal(recognitionRequest.grammarTopic, "Akkusativ");
assert.doesNotMatch(recognitionRequest.context, /подвод|экспедиц|морск.*дн/iu);
const recallRequest = normalizeQuestionRequest({ ...recognitionRequest, mode: "recall" });
assert.equal(recallRequest.mode, "recall");
assert.equal(normalizeQuestionRequest({ level: "A1", count: 1 }).mode, "recognition");
assert.throws(() => normalizeQuestionRequest({ level: "A2", mode: "mixed", count: 4 }));
assert.throws(() => normalizeQuestionRequest({ level: "C2", mode: "recognition", count: 4 }));
assert.throws(() => normalizeQuestionRequest({ level: "A2", mode: "recognition", count: 21 }));
assert.throws(() => normalizeQuestionRequest({
  level: "A2",
  mode: "recognition",
  lexicalTopic: "Неизвестная тема",
  grammarTopic: "Präsens",
  count: 4,
}));
assert.throws(() => normalizeQuestionRequest({
  level: "A2",
  mode: "recall",
  lexicalTopic: "Alltag & Routinen",
  grammarTopic: "Неизвестная грамматика",
  count: 4,
}));

const validQuestion = normalizeGeneratedQuestion(generatedRecords(1)[0], recognitionRequest);
assert.ok(validQuestion);
assert.equal(validQuestion.answers.length, 4);
assert.match(validQuestion.translation, /Мария/u);
assert.equal(validQuestion.lexicalTopic, "Einkaufen & Konsum");
assert.equal(validQuestion.grammarTopic, "Akkusativ");
assert.equal(normalizeGeneratedQuestion({ ...generatedRecords(1)[0], answers: ["eins", "zwei", "drei"] }, recognitionRequest), null);
assert.equal(normalizeGeneratedQuestion({ ...generatedRecords(1)[0], translation: "" }, recognitionRequest), null);
assert.equal(normalizeGeneratedQuestion({ ...generatedRecords(1)[0], answers: ["один", "два", "три", "четыре"] }, recognitionRequest), null);
assert.equal(normalizeGeneratedQuestion({
  ...generatedRecords(1)[0],
  context: "Die Unterwasserexpedition sucht eine Sauerstoffflasche.",
}, recognitionRequest), null, "gameplay story escaped neutral-content validation");
assert.deepEqual(parseQuestionResponse("```json\n{\"questions\":[]}\n```", recognitionRequest), []);

let upstreamCalls = 0;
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
    const outbound = JSON.parse(options.body);
    upstreamPrompts.push(JSON.parse(outbound.messages[1].content));
    return completionResponse(generatedRecords(4, upstreamCalls * 10));
  },
});
assert.deepEqual(service.status(), { ready: true });
const first = await service.generate(recognitionRequest);
assert.equal(first.length, 4);
assert.equal(first.every((question) => question.answers.length === 4), true);
assert.equal(upstreamCalls, 1);
const samePoolRecall = await service.generate(recallRequest);
assert.equal(upstreamCalls, 1, "recognition and recall did not share the generated pool");
assert.deepEqual(samePoolRecall, first);
assert.equal(upstreamPrompts[0].mode, undefined, "presentation mode leaked into generation prompt");
assert.equal(upstreamPrompts[0].lexicalTopic, "Einkaufen & Konsum");
assert.equal(upstreamPrompts[0].grammarTopic, "Akkusativ");
assert.doesNotMatch(JSON.stringify(upstreamPrompts[0]), /подвод|экспедиц|кислород|сонар|морск.*дн/iu);

await service.generate({ ...recognitionRequest, lexicalTopic: "Natur & Tiere" });
assert.equal(upstreamCalls, 2, "lexical topic did not isolate the cache");
await service.generate({ ...recognitionRequest, grammarTopic: "Dativ" });
assert.equal(upstreamCalls, 3, "grammar topic did not isolate the cache");

let unconfiguredFetches = 0;
const unconfigured = createQuestionGenerationService({
  env: {},
  fetchImpl: async () => {
    unconfiguredFetches += 1;
    return completionResponse(generatedRecords(4));
  },
});
assert.deepEqual(unconfigured.status(), { ready: false });
assert.deepEqual(await unconfigured.generate(recognitionRequest), []);
assert.equal(unconfiguredFetches, 0);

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
      mode: "recall",
      lexicalTopic: "Einkaufen & Konsum",
      grammarTopic: "Akkusativ",
      count: 3,
      context: "Внешний сектор",
    }),
  });
  assert.equal(endpointResponse.status, 200);
  const endpointPayload = await endpointResponse.json();
  assert.deepEqual(Object.keys(endpointPayload), ["questions"]);
  assert.equal(endpointPayload.questions.length, 3);
  assert.ok(endpointPayload.questions.every((question) => question.answers.length === 4));
  assert.ok(endpointPayload.questions.every((question) => question.translation));
  assert.doesNotMatch(JSON.stringify(endpointPayload), /provider|model|baseUrl|server-secret/iu);
  assert.doesNotMatch(JSON.stringify(endpointPayload), /correctAnswer|rationale/u);

  const invalidMode = await fetch(`${baseUrl}/api/questions/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: baseUrl },
    body: JSON.stringify({ level: "A2", mode: "grammar", count: 1 }),
  });
  assert.equal(invalidMode.status, 400);

  const crossSite = await fetch(`${baseUrl}/api/questions/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "https://example.invalid" },
    body: JSON.stringify({ level: "A2", mode: "recognition", count: 1 }),
  });
  assert.equal(crossSite.status, 403);
} finally {
  await new Promise((resolveClose) => server.close(resolveClose));
}

const report = {
  valid: true,
  generatedAt: new Date().toISOString(),
  checks: {
    strictTwoModeAllowlist: true,
    exactlyFourGermanAnswers: true,
    translationRequired: true,
    neutralLearningContent: true,
    sharedRecognitionRecallGeneration: true,
    topicCacheIsolation: true,
    unconfiguredFallback: true,
    sameOriginGuard: true,
    neutralStatus: true,
  },
};
await mkdir(resolve(projectRoot, "audit"), { recursive: true });
await writeFile(resolve(projectRoot, "audit", "question_generation_report.json"), `${JSON.stringify(report, null, 2)}\n`, "utf8");
console.log(JSON.stringify(report, null, 2));
