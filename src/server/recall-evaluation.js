const DEFAULT_MODEL = "gpt-6-luna";
const DEFAULT_TIMEOUT_MS = 45_000;

function compactText(value, maximumLength) {
  return String(value ?? "").replace(/\s+/gu, " ").trim().slice(0, maximumLength);
}

export function normalizeRecallAnswer(value) {
  return String(value ?? "")
    .normalize("NFKC")
    .toLocaleLowerCase("de-DE")
    .replace(/ä/gu, "ae")
    .replace(/ö/gu, "oe")
    .replace(/ü/gu, "ue")
    .replace(/[„“”"'`´.,!?;:()[\]{}]/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

export function localRecallEvaluation(userAnswer, expectedAnswer) {
  const expected = compactText(expectedAnswer, 600);
  const correct = Boolean(expected)
    && normalizeRecallAnswer(userAnswer) === normalizeRecallAnswer(expected);
  return {
    correct,
    explanation: correct
      ? "Ответ совпадает с эталоном."
      : "Нужная немецкая форма или формулировка пока не совпадает с эталоном.",
    correctAnswer: expected,
    evaluator: "local",
  };
}

function jsonFromText(value) {
  const source = String(value ?? "")
    .replace(/^\s*```(?:json)?\s*/iu, "")
    .replace(/\s*```\s*$/u, "")
    .trim();
  try {
    return JSON.parse(source);
  } catch {
    const match = source.match(/\{[\s\S]*\}/u);
    if (!match) return null;
    try {
      return JSON.parse(match[0]);
    } catch {
      return null;
    }
  }
}

function boundedInteger(value, fallback, minimum, maximum) {
  const numeric = Number(value);
  return Number.isInteger(numeric)
    ? Math.max(minimum, Math.min(maximum, numeric))
    : fallback;
}

function selectConfiguration(environment) {
  const tunnelKey = compactText(
    environment.AITUNNEL_API_KEY
      ?? environment.AI_TUNNEL_API_KEY
      ?? environment.AITUNNEL_TOKEN,
    4096,
  );
  const openAiKey = compactText(environment.OPENAI_API_KEY ?? environment.AI_API_KEY, 4096);
  const useTunnel = Boolean(tunnelKey);
  const key = useTunnel ? tunnelKey : openAiKey;
  const sourceModels = useTunnel
    ? environment.AI_MODELS ?? environment.AITUNNEL_MODELS ?? environment.AI_MODEL ?? environment.AITUNNEL_MODEL ?? DEFAULT_MODEL
    : environment.AI_MODELS ?? environment.OPENAI_MODELS ?? environment.AI_MODEL ?? environment.OPENAI_MODEL ?? DEFAULT_MODEL;
  const models = String(sourceModels)
    .split(",")
    .map((model) => compactText(model, 100))
    .filter(Boolean)
    .slice(0, 5);
  const rawBaseUrl = useTunnel
    ? environment.AI_BASE_URL ?? environment.AITUNNEL_BASE_URL ?? "https://api.aitunnel.ru/v1"
    : environment.AI_BASE_URL ?? environment.OPENAI_BASE_URL ?? "https://api.openai.com/v1";
  let baseUrl = "";
  try {
    const parsed = new URL(String(rawBaseUrl));
    const localHttp = parsed.protocol === "http:"
      && ["127.0.0.1", "localhost", "::1"].includes(parsed.hostname);
    if (parsed.protocol === "https:" || localHttp) {
      parsed.username = "";
      parsed.password = "";
      parsed.search = "";
      parsed.hash = "";
      baseUrl = parsed.toString().replace(/\/$/u, "");
    }
  } catch {
    baseUrl = "";
  }
  return {
    key,
    models,
    baseUrl,
    timeoutMs: boundedInteger(
      environment.RECALL_EVALUATION_TIMEOUT_MS ?? environment.AI_TIMEOUT_MS,
      DEFAULT_TIMEOUT_MS,
      3_000,
      120_000,
    ),
    reasoningEffort: (() => {
      const effort = String(environment.AI_REASONING_EFFORT ?? "low").trim().toLowerCase();
      return effort && effort !== "off" ? effort : null;
    })(),
  };
}

function responseContent(payload) {
  const content = payload?.choices?.[0]?.message?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => typeof part === "string" ? part : part?.text ?? part?.content ?? "")
      .filter(Boolean)
      .join("\n");
  }
  if (typeof payload?.output_text === "string") return payload.output_text;
  return "";
}

function normalizePayload(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const expectedAnswer = compactText(input.expectedAnswer, 600);
  const userAnswer = compactText(input.userAnswer, 600);
  if (!expectedAnswer || !userAnswer) return null;
  return {
    prompt: compactText(input.prompt ?? input.question, 500),
    context: compactText(input.context ?? input.display, 500),
    translation: compactText(input.translation, 500),
    expectedAnswer,
    userAnswer,
    level: compactText(input.level, 8),
    lexicalTopic: compactText(input.lexicalTopic, 80),
    grammarTopic: compactText(input.grammarTopic, 80),
  };
}

function buildEvaluationPrompt(payload) {
  return [
    "Ты проверяешь свободный ответ ученика по немецкому языку.",
    "Оцени смысл, грамматику и требуемую форму в конкретном задании.",
    "Не считай ошибками регистр, лишние пробелы, необязательную пунктуацию и эквивалентное написание ä/ae, ö/oe, ü/ue.",
    "Принимай корректную равнозначную формулировку, даже если она не совпадает с эталоном посимвольно.",
    "Не принимай ответ, который меняет целевой смысл, нарушает выбранную грамматическую тему или содержит существенную грамматическую ошибку.",
    "Если ответ неверен, объясни по-русски одну конкретную ошибку. Не упоминай способ проверки или техническую инфраструктуру.",
    "Верни только JSON: {\"correct\":boolean,\"explanation\":\"...\",\"correctAnswer\":\"...\"}.",
    `Уровень: ${payload.level || "не указан"}`,
    `Лексическая тема: ${payload.lexicalTopic || "не указана"}`,
    `Грамматическая тема: ${payload.grammarTopic || "не указана"}`,
    `Инструкция: ${payload.prompt}`,
    `Материал задания: ${payload.context}`,
    `Русская подсказка: ${payload.translation || "не указана"}`,
    `Эталонный ответ: ${payload.expectedAnswer}`,
    `Ответ ученика: ${payload.userAnswer}`,
  ].join("\n");
}

// Предохранитель: после AI_MAX_FAILURES платных неудач подряд проверка моделью выключается на
// AI_PAUSE_MS (каждая следующая пауза вдвое дольше, до 6 ч); ответы сверяются строго.
function createPaidFailureGuard(environment) {
  const maxFailures = Math.max(1, Number(environment.AI_MAX_FAILURES) || 3);
  const pauseMs = Math.max(0, Number(environment.AI_PAUSE_MS ?? 10 * 60_000) || 0);
  const state = { failures: 0, pauses: 0, pausedUntil: 0 };
  return {
    paused: () => state.pausedUntil > Date.now(),
    failure(reason) {
      state.failures += 1;
      if (state.failures < maxFailures) return;
      state.failures = 0;
      state.pauses += 1;
      const ms = Math.min(pauseMs * 2 ** (state.pauses - 1), 6 * 60 * 60_000);
      state.pausedUntil = Date.now() + ms;
      console.warn(`[recall] ${maxFailures} paid failures in a row (last: ${reason}) — AI check paused for ${Math.round(ms / 60_000)} min`);
    },
    success() {
      state.failures = 0;
      state.pauses = 0;
    },
  };
}

export function createRecallEvaluationService({
  environment = process.env,
  request = globalThis.fetch,
} = {}) {
  const configuration = selectConfiguration(environment);
  const guard = createPaidFailureGuard(environment);

  return {
    status() {
      return { ready: Boolean(configuration.key && configuration.baseUrl && configuration.models.length) };
    },

    async evaluate(input) {
      const payload = normalizePayload(input);
      if (!payload) {
        const error = new Error("expectedAnswer and userAnswer are required");
        error.statusCode = 400;
        throw error;
      }

      const exact = localRecallEvaluation(payload.userAnswer, payload.expectedAnswer);
      if (exact.correct || !configuration.key || !configuration.baseUrl || !configuration.models.length) {
        return exact;
      }

      // Следующая модель — только после мгновенного HTTP-отказа (он бесплатен). Таймаут, обрыв или
      // нечитаемый ответ уже оплачены: дальше ответ проверяется строгим сравнением.
      if (guard.paused()) return exact;
      const prompt = buildEvaluationPrompt(payload);
      for (const model of configuration.models) {
        let effort = configuration.reasoningEffort;
        for (;;) {
          const controller = new AbortController();
          const timeout = setTimeout(() => controller.abort(), configuration.timeoutMs);
          let response;
          let bodyText = "";
          let body = null;
          try {
            response = await request(`${configuration.baseUrl}/chat/completions`, {
              method: "POST",
              headers: {
                Authorization: `Bearer ${configuration.key}`,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                model,
                // Рассуждение (даже low) тратит часть лимита: при малом лимите ответ приходил пустым.
                max_tokens: 1200,
                ...(effort ? { reasoning_effort: effort } : {}),
                messages: [{ role: "user", content: prompt }],
              }),
              signal: controller.signal,
            });
            if (response.ok) body = await response.json().catch(() => null);
            else bodyText = await response.text().catch(() => "");
          } catch (error) {
            guard.failure(`${model}: ${error?.name === "AbortError" ? "timeout" : error?.message || error}`);
            return exact;
          } finally {
            clearTimeout(timeout);
          }
          if (!response.ok) {
            if (response.status === 400 && effort && /reasoning/iu.test(bodyText)) {
              effort = null;
              continue;
            }
            break;
          }
          const parsed = jsonFromText(responseContent(body));
          if (typeof parsed?.correct !== "boolean") {
            console.warn(`[recall] ${model}: unreadable answer: ${compactText(responseContent(body), 300)}`);
            guard.failure(`${model}: unreadable answer`);
            return exact;
          }
          guard.success();
          return {
            correct: parsed.correct,
            explanation: compactText(parsed.explanation, 500)
              || (parsed.correct ? "Ответ верен." : exact.explanation),
            correctAnswer: compactText(parsed.correctAnswer, 600) || payload.expectedAnswer,
            evaluator: "semantic",
          };
        }
      }
      return exact;
    },
  };
}
