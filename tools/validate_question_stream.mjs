import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const storage = new Map();
globalThis.window = {
  localStorage: {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, String(value)),
  },
};

const {
  DEFAULT_QUESTION_SETTINGS,
  QUESTION_MODES,
  QuestionStream,
  getQuestionSettings,
  normalizeQuestion,
  normalizeQuestionSettings,
  setQuestionSettings,
} = await import("../src/game/question-engine.js");
const { QuestionDeck } = await import("../src/game/questions.js");

function rawQuestion(index, prefix = "pool") {
  return {
    id: `${prefix}-${index}`,
    prompt: "Вставьте правильную немецкую форму.",
    context: `Ich lerne heute Wort ${index} ___.`,
    translation: `Сегодня я учу немецкое слово ${index}.`,
    answers: [`gern${index}`, `gerne${index}`, `guter${index}`, `gutes${index}`],
    correct: 0,
    lexicalTopic: "Alltag & Routinen",
    grammarTopic: "Präsens",
  };
}

assert.deepEqual(QUESTION_MODES.map(({ id }) => id), ["recognition", "recall"]);
assert.deepEqual(DEFAULT_QUESTION_SETTINGS, {
  level: "A2",
  mode: "recognition",
  lexicalTopic: "Alltag & Routinen",
  grammarTopic: "Präsens",
});
assert.deepEqual(normalizeQuestionSettings({ level: "???", mode: "mixed" }), DEFAULT_QUESTION_SETTINGS);
assert.deepEqual(normalizeQuestionSettings({
  level: "b1",
  mode: "RECALL",
  lexicalTopic: "Natur & Tiere",
  grammarTopic: "Pra\u0308sens",
}), {
  level: "B1",
  mode: "recall",
  lexicalTopic: "Natur & Tiere",
  grammarTopic: "Präsens",
});
assert.deepEqual(setQuestionSettings({ mode: "recall", grammarTopic: "Perfekt" }), {
  level: "A2",
  mode: "recall",
  lexicalTopic: "Alltag & Routinen",
  grammarTopic: "Perfekt",
});
assert.deepEqual(getQuestionSettings(), {
  level: "A2",
  mode: "recall",
  lexicalTopic: "Alltag & Routinen",
  grammarTopic: "Perfekt",
});

assert.equal(normalizeQuestion({ ...rawQuestion(1), answers: ["eins", "zwei", "drei"] }), null);
assert.equal(normalizeQuestion({ ...rawQuestion(1), answers: ["eins", "zwei", "drei", "drei"] }), null);
assert.ok(normalizeQuestion(rawQuestion(1)));

setQuestionSettings({
  level: "A2",
  mode: "recognition",
  lexicalTopic: "Natur & Tiere",
  grammarTopic: "Perfekt",
});
const calls = [];
const stream = new QuestionStream({
  rng: () => 0.4,
  batchSize: 4,
  lowWaterMark: 2,
  resolveReserve: () => [rawQuestion(1, "reserve"), rawQuestion(2, "reserve"), rawQuestion(3, "reserve")],
  request: async (_url, options) => {
    calls.push(JSON.parse(options.body));
    return {
      ok: true,
      json: async () => ({ questions: [rawQuestion(10, "remote"), rawQuestion(11, "remote"), rawQuestion(12, "remote"), rawQuestion(13, "remote")] }),
    };
  },
});
const context = { levelId: "seafloor_world", location: "морское дно", zone: "Коралловая гряда" };
const first = await stream.next(context);
assert.equal(first.answers.length, 4);
await new Promise((resolveWait) => setTimeout(resolveWait, 0));
assert.equal(calls.length, 1);
assert.equal(calls[0].mode, "recognition");
assert.equal(calls[0].lexicalTopic, "Natur & Tiere");
assert.equal(calls[0].grammarTopic, "Perfekt");
assert.doesNotMatch(calls[0].context, /море|дно|экспедиц|кислород|баз/iu);

const recognitionSettings = normalizeQuestionSettings({
  level: "A2",
  mode: "recognition",
  lexicalTopic: "Natur & Tiere",
  grammarTopic: "Perfekt",
});
const recallSettings = { ...recognitionSettings, mode: "recall" };
assert.equal(
  stream.keyFor({ levelId: "first", zone: "one" }, recognitionSettings),
  stream.keyFor({ levelId: "another", zone: "two" }, recallSettings),
  "recognition and recall must share one topic pool",
);
assert.notEqual(
  stream.keyFor(context, recognitionSettings),
  stream.keyFor(context, { ...recognitionSettings, grammarTopic: "Dativ" }),
  "grammar topics must not share a pool",
);

assert.equal(stream.release(first), true);
assert.ok((stream.queues.get(stream.activeKey) ?? []).some((entry) => entry.id === first.id));
assert.equal(stream.release(first), true);
assert.equal((stream.queues.get(stream.activeKey) ?? []).filter((entry) => entry.id === first.id).length, 1);
assert.equal(stream.accept(first), true);

// An old request is discarded when its topic selection becomes stale, while a
// recognition/recall switch deliberately keeps the same shared pool valid.
let resolveRemote;
const delayed = new QuestionStream({
  resolveReserve: () => [rawQuestion(20, "reserve"), rawQuestion(21, "reserve"), rawQuestion(22, "reserve")],
  request: () => new Promise((resolveRequest) => { resolveRemote = resolveRequest; }),
});
setQuestionSettings({ mode: "recognition", lexicalTopic: "Alltag & Routinen", grammarTopic: "Präsens" });
const recognitionPending = delayed.prefetch(context);
await new Promise((resolveWait) => setTimeout(resolveWait, 0));
setQuestionSettings({ mode: "recall" });
const recallPending = delayed.prefetch(context);
assert.equal(delayed.inFlight.size, 1, "mode switch fragmented a shared in-flight pool");
setQuestionSettings({ lexicalTopic: "Natur & Tiere" });
resolveRemote({ ok: true, json: async () => ({ questions: [rawQuestion(30, "stale")] }) });
await Promise.all([recognitionPending, recallPending]);
assert.equal([...delayed.queues.values()].flat().some((item) => item.id === "stale-30"), false);

setQuestionSettings({ level: "B2", mode: "recognition", lexicalTopic: "Arbeit & Beruf", grammarTopic: "Genitiv" });
const deck = new QuestionDeck(() => 0.25, { request: null });
const fallback = await deck.next("research_outpost", context);
assert.equal(fallback.answers.length, 4);
assert.equal(fallback.translation?.length > 0, true);
assert.equal(fallback.lexicalTopic, "Arbeit & Beruf");
assert.equal(fallback.grammarTopic, "Genitiv");
assert.doesNotMatch(JSON.stringify(fallback), /экспедиц|подвод|кислород|станц|модул|сонар/iu);
assert.equal(deck.release(fallback), true);
assert.equal(deck.accept(fallback), true);

const report = {
  valid: true,
  generatedAt: new Date().toISOString(),
  checks: {
    twoModesOnly: true,
    settingsPersisted: true,
    exactlyFourGermanAnswers: true,
    sharedRecognitionRecallPool: true,
    topicCacheIsolation: true,
    staleTopicDiscarded: true,
    neutralLocalReserve: true,
    releaseAndAcceptLifecycle: true,
  },
};
await mkdir(resolve(projectRoot, "audit"), { recursive: true });
await writeFile(resolve(projectRoot, "audit", "question_stream_report.json"), `${JSON.stringify(report, null, 2)}\n`, "utf8");
console.log(JSON.stringify(report, null, 2));
