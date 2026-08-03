import assert from "node:assert/strict";

class MemoryStorage {
  constructor() {
    this.values = new Map();
  }

  getItem(key) {
    return this.values.has(key) ? this.values.get(key) : null;
  }

  setItem(key, value) {
    this.values.set(key, String(value));
  }
}

globalThis.window = { localStorage: new MemoryStorage() };

const {
  DEFAULT_QUESTION_SETTINGS,
  GRAMMAR_TOPICS,
  LEXICAL_TOPICS,
  QuestionStream,
  getQuestionSettings,
  normalizeQuestion,
  normalizeQuestionSettings,
  questionFingerprint,
  setQuestionSettings,
} = await import("../src/game/question-engine.js");
const { QuestionDeck } = await import("../src/game/questions.js");

function seededRandom(seed = 0x5ea5) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function question(index, prefix = "remote") {
  return {
    id: `${prefix}-${index}`,
    prompt: `Taucherfrage ${prefix} ${index}`,
    context: "Unterwasserstation",
    answers: [`richtig-${index}`, `falsch-a-${index}`, `falsch-b-${index}`],
    correct: 0,
    level: "A2",
    topic: "Unterwasserexpedition",
  };
}

function reserve(mode = "mixed") {
  return Array.from({ length: 7 }, (_, index) => ({
    ...question(index, `reserve-${mode}`),
    mode,
  }));
}

const context = {
  levelId: "seafloor_world",
  location: "Морское дно",
  zone: "Коралловая гряда",
  objective: "Найти модуль корабля",
};

assert.deepEqual(normalizeQuestionSettings({ level: "???", mode: "???" }), {
  level: "A2",
  mode: "mixed",
  lexicalTopic: "Alltag & Routinen",
  grammarTopic: "Präsens",
});
assert.equal(LEXICAL_TOPICS.length, 49);
assert.equal(GRAMMAR_TOPICS.length, 51);
assert.ok(!LEXICAL_TOPICS.includes("Künstliche Intelligenz"));
assert.deepEqual(normalizeQuestionSettings({
  level: "b1",
  mode: "GRAMMAR",
  lexicalTopic: "  Natur & Tiere  ",
  grammarTopic: "Pra\u0308sens",
}), {
  level: "B1",
  mode: "grammar",
  lexicalTopic: "Natur & Tiere",
  grammarTopic: "Präsens",
});
assert.deepEqual(normalizeQuestionSettings({
  lexicalTopic: "Неизвестная тема",
  grammarTopic: "Неизвестная грамматика",
}), DEFAULT_QUESTION_SETTINGS);
setQuestionSettings({
  level: "A2",
  mode: "mixed",
  lexicalTopic: "Natur & Tiere",
  grammarTopic: "Perfekt",
});
assert.deepEqual(getQuestionSettings(), {
  level: "A2",
  mode: "mixed",
  lexicalTopic: "Natur & Tiere",
  grammarTopic: "Perfekt",
});

assert.equal(normalizeQuestion(question(1))?.answers.length, 3);
assert.equal(normalizeQuestion({ ...question(1), answers: ["a", "b", "c", "d"] }), null);
assert.equal(normalizeQuestion({ ...question(1), answers: ["a", "a", "c"] }), null);
assert.equal(normalizeQuestion({ ...question(1), correct: 4 }), null);

const calls = [];
const request = async (url, options) => {
  calls.push({ url, body: JSON.parse(options.body) });
  return {
    ok: true,
    json: async () => ({
      questions: [
        ...Array.from({ length: 5 }, (_, index) => question(index)),
        question(0),
        { ...question(8), answers: ["gleich", "gleich", "anders"] },
        { ...question(9), correct: 9 },
      ],
    }),
  };
};

const stream = new QuestionStream({
  resolveReserve: (_levelId, settings) => reserve(settings.mode),
  request,
  rng: seededRandom(),
  batchSize: 8,
});
const firstPrefetch = stream.prefetch(context);
const coalescedPrefetch = stream.prefetch(context);
assert.strictEqual(firstPrefetch, coalescedPrefetch, "parallel prefetch was not coalesced");
await firstPrefetch;
assert.equal(calls.length, 1, "more than one request was sent for one tuple");
const initialCoalescedRequestCount = calls.length;
assert.equal(calls[0].url, "/api/questions/generate");
assert.equal(calls[0].body.level, "A2");
assert.equal(calls[0].body.mode, "mixed");
assert.match(calls[0].body.context, /Морское дно/);
assert.equal(calls[0].body.topic, "Natur & Tiere");
assert.equal(calls[0].body.lexicalTopic, "Natur & Tiere");
assert.equal(calls[0].body.grammarTopic, "Perfekt");
assert.equal(calls[0].body.isWortstellung, false);
assert.deepEqual(calls[0].body.exclude, []);

const seen = new Set();
for (let index = 0; index < 5; index += 1) {
  const item = await stream.next(context);
  assert.equal(item.answers.length, 3);
  assert.ok(item.correct >= 0 && item.correct <= 2);
  const number = Number(item.id.split("-").at(-1));
  assert.equal(item.answers[item.correct], `richtig-${number}`, "answer shuffle lost the correct index");
  assert.ok(!seen.has(questionFingerprint(item)), "duplicate entered the queue");
  seen.add(questionFingerprint(item));
}

const wordOrderCalls = [];
setQuestionSettings({
  level: "A2",
  mode: "mixed",
  lexicalTopic: "Alltag & Routinen",
  grammarTopic: "Wortstellung im Hauptsatz",
});
const wordOrderStream = new QuestionStream({
  resolveReserve: (_levelId, settings) => reserve(settings.mode),
  request: async (_url, options) => {
    wordOrderCalls.push(JSON.parse(options.body));
    return { ok: true, json: async () => ({ questions: [] }) };
  },
  rng: seededRandom(5),
});
await wordOrderStream.prefetch(context);
assert.equal(wordOrderCalls[0].grammarTopic, "Wortstellung im Hauptsatz");
assert.equal(wordOrderCalls[0].isWortstellung, true);

// A network failure never blocks the move and yields a valid local question.
const quietStream = new QuestionStream({
  resolveReserve: (_levelId, settings) => reserve(settings.mode),
  request: async () => { throw new Error("offline"); },
  rng: seededRandom(7),
});
const quietQuestion = await quietStream.next(context);
assert.match(quietQuestion.id, /^reserve-mixed-/);
assert.equal(quietQuestion.answers.length, 3);
await new Promise((resolve) => setTimeout(resolve, 0));

// Used prompts are included in the next request's exclusion list.
const exclusionCalls = [];
const exclusionStream = new QuestionStream({
  resolveReserve: (_levelId, settings) => reserve(settings.mode),
  request: async (_url, options) => {
    exclusionCalls.push(JSON.parse(options.body));
    return { ok: true, json: async () => ({ questions: [] }) };
  },
  rng: seededRandom(9),
});
const reserved = await exclusionStream.next(context);
await [...exclusionStream.inFlight.values()][0];
await exclusionStream.prefetch(context);
assert.ok(exclusionCalls.at(-1).exclude.includes(reserved.prompt));

// A response belonging to old topic settings is discarded even when level and
// mode stay unchanged.
let releaseOldRequest;
let controlledCalls = 0;
const controlledStream = new QuestionStream({
  resolveReserve: (_levelId, settings) => reserve(settings.mode),
  request: () => {
    controlledCalls += 1;
    if (controlledCalls === 1) {
      return new Promise((resolve) => { releaseOldRequest = resolve; });
    }
    return Promise.resolve({ ok: true, json: async () => ({ questions: [] }) });
  },
  rng: seededRandom(11),
});
setQuestionSettings({
  level: "A2",
  mode: "mixed",
  lexicalTopic: "Alltag & Routinen",
  grammarTopic: "Präsens",
});
const oldRequest = controlledStream.prefetch(context);
await Promise.resolve();
setQuestionSettings({
  level: "A2",
  mode: "mixed",
  lexicalTopic: "Natur & Tiere",
  grammarTopic: "Perfekt",
});
const currentQuestion = await controlledStream.next(context);
assert.match(currentQuestion.id, /^reserve-mixed-/);
releaseOldRequest({ ok: true, json: async () => ({ questions: [question(55, "stale")] }) });
await oldRequest;
const oldKey = "A2|mixed|Alltag & Routinen|Präsens|seafloor_world|Коралловая гряда";
assert.equal(controlledStream.queues.get(oldKey)?.length ?? 0, 0, "stale response entered a live queue");

// Grammar does not fragment expedition queues, but it is part of mixed and
// grammar keys because it changes those generated pools.
const expeditionSettings = normalizeQuestionSettings({
  level: "A2",
  mode: "expedition",
  lexicalTopic: "Reisen & Tourismus",
  grammarTopic: "Präsens",
});
const expeditionKey = controlledStream.keyFor(context, expeditionSettings);
assert.equal(controlledStream.keyFor(context, {
  ...expeditionSettings,
  grammarTopic: "Perfekt",
}), expeditionKey);
assert.notEqual(controlledStream.keyFor(context, {
  ...expeditionSettings,
  mode: "mixed",
}), controlledStream.keyFor(context, {
  ...expeditionSettings,
  mode: "mixed",
  grammarTopic: "Perfekt",
}));

// The public adapter remains usable with the real local banks.
setQuestionSettings({
  level: "A1",
  mode: "expedition",
  lexicalTopic: "Notfälle & Sicherheit",
  grammarTopic: "Imperativ",
});
const deck = new QuestionDeck(seededRandom(13), {
  request: async () => ({ ok: true, json: async () => ({ questions: [] }) }),
});
const deckQuestion = await deck.next("research_outpost", context);
assert.equal(deckQuestion.answers.length, 3);
assert.ok(deckQuestion.answers[deckQuestion.correct]);

// The offline grammar reserve prioritizes the selected topic, understands the
// normalized singular/plural labels used by older local entries, and fills a
// short topic pool only with level-safe questions.
setQuestionSettings({
  level: "B1",
  mode: "grammar",
  lexicalTopic: "Wissenschaft & Forschung",
  grammarTopic: "Relativsätze",
});
const topicalDeck = new QuestionDeck(seededRandom(17), {
  request: async () => ({ ok: true, json: async () => ({ questions: [] }) }),
});
const topicalQuestion = await topicalDeck.next("research_outpost", context);
assert.equal(topicalQuestion.topic, "Relativsatz");
assert.equal(topicalQuestion.lexicalTopic, "Wissenschaft & Forschung");
assert.equal(topicalQuestion.grammarTopic, "Relativsätze");
assert.equal(topicalQuestion.reservePriority, 1);

setQuestionSettings({
  level: "A1",
  mode: "grammar",
  lexicalTopic: "Alltag & Routinen",
  grammarTopic: "Dativ",
});
const safeDeck = new QuestionDeck(seededRandom(19), {
  request: async () => ({ ok: true, json: async () => ({ questions: [] }) }),
});
const safeSettings = getQuestionSettings();
const safePool = safeDeck.engine.resolveReserve("seafloor_world", safeSettings);
assert.ok(safePool.length >= 3);
assert.ok(safePool.every((item) => item.level === "A1"));
assert.ok(safePool.every((item) => item.lexicalTopic === "Alltag & Routinen"));
assert.ok(safePool.every((item) => item.grammarTopic === "Dativ"));

console.log(JSON.stringify({
  valid: true,
  contract: {
    answerCount: 3,
    coalescedRequests: initialCoalescedRequestCount,
    acceptedUnique: seen.size,
    staleRejected: true,
    topicsPersisted: true,
    modeSpecificTopicKeys: true,
    localReserve: true,
    topicAwareLocalReserve: true,
    levelSafeReserveSupplement: true,
  },
}, null, 2));
