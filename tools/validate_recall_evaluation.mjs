import assert from "node:assert/strict";
import { once } from "node:events";
import { createApplicationServer } from "../server.js";
import {
  createRecallEvaluationService,
  localRecallEvaluation,
  normalizeRecallAnswer,
} from "../src/server/recall-evaluation.js";

assert.equal(normalizeRecallAnswer("  Öffne die Tür! "), "oeffne die tuer");
assert.equal(normalizeRecallAnswer("OEFFNE die Tuer"), "oeffne die tuer");
assert.equal(localRecallEvaluation("Könnte", "koennte").correct, true);
assert.equal(localRecallEvaluation("gehe", "geht").correct, false);

let semanticRequests = 0;
const semanticService = createRecallEvaluationService({
  environment: {
    OPENAI_API_KEY: "test-key",
    OPENAI_BASE_URL: "https://example.test/v1",
    OPENAI_MODEL: "test-model",
  },
  request: async (_url, options) => {
    semanticRequests += 1;
    const requestBody = JSON.parse(options.body);
    assert.equal(requestBody.model, "test-model");
    assert.match(requestBody.messages[0].content, /Ответ ученика: Ich kaufe Brot/u);
    return {
      ok: true,
      json: async () => ({
        choices: [{ message: { content: JSON.stringify({
          correct: true,
          explanation: "Формулировка передаёт тот же смысл.",
          correctAnswer: "Ich kaufe heute Brot.",
        }) } }],
      }),
    };
  },
});

const semanticResult = await semanticService.evaluate({
  prompt: "Переведите на немецкий.",
  context: "Ich kaufe ___ Brot.",
  translation: "Сегодня я покупаю хлеб.",
  expectedAnswer: "Ich kaufe heute Brot.",
  userAnswer: "Ich kaufe Brot",
  level: "A1",
  lexicalTopic: "Einkaufen & Konsum",
  grammarTopic: "Präsens",
});
assert.equal(semanticRequests, 1);
assert.equal(semanticResult.correct, true);

const exactResult = await semanticService.evaluate({
  expectedAnswer: "für meine Familie",
  userAnswer: "fuer meine Familie",
});
assert.equal(exactResult.correct, true);
assert.equal(semanticRequests, 1, "exact answers must not use remote evaluation");

const server = createApplicationServer({
  environment: {},
  questionService: {
    status: () => ({ ready: false }),
    generate: async () => [],
  },
  recallService: createRecallEvaluationService({ environment: {} }),
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const address = server.address();
try {
  const response = await fetch(`http://127.0.0.1:${address.port}/api/check-recall-answer`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: `http://127.0.0.1:${address.port}`,
    },
    body: JSON.stringify({ expectedAnswer: "Guten Morgen", userAnswer: "guten morgen!" }),
  });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.correct, true);
  assert.equal(body.correctAnswer, "Guten Morgen");
} finally {
  server.close();
  await once(server, "close");
}

console.log("Recall evaluation validation passed.");
