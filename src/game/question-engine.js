const SETTINGS_KEY = "atemzug.learning.v3";
const REQUEST_ENDPOINT = "/api/questions/generate";
const DEFAULT_BATCH_SIZE = 8;
const DEFAULT_LOW_WATER_MARK = 3;
// Сервер ждёт модель до 90 с; оборвать раньше — выбросить уже оплаченный пакет.
const REQUEST_TIMEOUT_MS = 100000;
const RECENT_LIMIT = 80;

export const LANGUAGE_LEVELS = Object.freeze(["A1", "A2", "B1", "B2"]);

export const QUESTION_MODES = Object.freeze([
  { id: "recognition", label: "Узнавание" },
  { id: "recall", label: "Воспроизведение" },
]);

export const LEXICAL_TOPICS = Object.freeze([
  "Alltag & Routinen",
  "Familie & Beziehungen",
  "Wohnen & Nachbarschaft",
  "Essen & Ernährung",
  "Einkaufen & Konsum",
  "Kleidung & Mode",
  "Gesundheit & Wohlbefinden",
  "Körper & Bewegung",
  "Sport & Fitness",
  "Freizeit & Hobbys",
  "Schule & Lernen",
  "Studium & Universität",
  "Arbeit & Beruf",
  "Bewerbung & Karriere",
  "Büro & Remote Work",
  "Reisen & Tourismus",
  "Hotel & Unterkunft",
  "Verkehr & Mobilität",
  "Stadt & öffentlicher Raum",
  "Landleben",
  "Natur & Tiere",
  "Wetter & Jahreszeiten",
  "Umwelt & Klimawandel",
  "Energie & Nachhaltigkeit",
  "Müll & Kreislaufwirtschaft",
  "Technik & Innovation",
  "Internet & digitale Dienste",
  "Smartphones & Apps",
  "Soziale Medien & Influencer",
  "Datenschutz & Cybersicherheit",
  "Nachrichten & Medienkompetenz",
  "Filme, Serien & Streaming",
  "Musik & Podcasts",
  "Bücher & Literatur",
  "Kunst & Kultur",
  "Deutschland & DACH-Länder",
  "Feste, Traditionen & Feiertage",
  "Gesellschaft & Zusammenleben",
  "Migration & Integration",
  "Vielfalt & Inklusion",
  "Politik & Demokratie",
  "Wirtschaft & Finanzen",
  "Wissenschaft & Forschung",
  "Kommunikation & Konflikte",
  "Gefühle & mentale Gesundheit",
  "Freundschaft & Partnerschaft",
  "Termine & Zeitmanagement",
  "Notfälle & Sicherheit",
  "Zukunft & Lebensplanung",
]);

export const GRAMMAR_TOPICS = Object.freeze([
  "Präsens",
  "Perfekt",
  "Präteritum",
  "Futur I",
  "Imperativ",
  "Modalverben",
  "Trennbare Verben",
  "Untrennbare Verben",
  "Reflexive Verben",
  "Verben mit Präpositionen",
  "Lassen",
  "Werden",
  "Sein vs. haben",
  "Nominativ",
  "Akkusativ",
  "Dativ",
  "Genitiv",
  "Artikel",
  "Possessivartikel",
  "Pronomen",
  "Personalpronomen",
  "Relativpronomen",
  "Fragewörter",
  "Negation",
  "Adjektivdeklination",
  "Komparativ",
  "Superlativ",
  "Zahlen und Datum",
  "Temporale Präpositionen",
  "Lokale Präpositionen",
  "Wechselpräpositionen",
  "Präpositionen mit Dativ",
  "Präpositionen mit Akkusativ",
  "Satzklammer",
  "Wortstellung im Hauptsatz",
  "Wortstellung im Nebensatz",
  "weil-Sätze",
  "dass-Sätze",
  "wenn-Sätze",
  "obwohl-Sätze",
  "damit-Sätze",
  "Relativsätze",
  "Indirekte Fragen",
  "Infinitiv mit zu",
  "Konjunktiv II",
  "Passiv",
  "Plusquamperfekt",
  "Doppelkonjunktionen",
  "als vs. wenn",
  "Partizip I und II",
  "Genitivpräpositionen",
]);

export const DEFAULT_QUESTION_SETTINGS = Object.freeze({
  level: "A2",
  mode: "recognition",
  lexicalTopic: "Alltag & Routinen",
  grammarTopic: "Präsens",
});

function safeStorageGet(key) {
  try {
    return globalThis.window?.localStorage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function safeStorageSet(key, value) {
  try {
    globalThis.window?.localStorage?.setItem(key, value);
  } catch {
    // A session remains playable when browser storage is unavailable.
  }
}

export function normalizeQuestionSettings(candidate = {}) {
  const source = candidate && typeof candidate === "object" && !Array.isArray(candidate)
    ? candidate
    : {};
  const requestedLevel = cleanText(source.level, 8).toUpperCase();
  const requestedMode = cleanText(source.mode, 24).toLowerCase();
  const requestedLexicalTopic = cleanText(source.lexicalTopic, 80).normalize("NFKC");
  const requestedGrammarTopic = cleanText(source.grammarTopic, 80).normalize("NFKC");
  const level = LANGUAGE_LEVELS.includes(requestedLevel)
    ? requestedLevel
    : DEFAULT_QUESTION_SETTINGS.level;
  const mode = QUESTION_MODES.some((entry) => entry.id === requestedMode)
    ? requestedMode
    : DEFAULT_QUESTION_SETTINGS.mode;
  const lexicalTopic = LEXICAL_TOPICS.find((topic) => topic.normalize("NFKC") === requestedLexicalTopic)
    ?? DEFAULT_QUESTION_SETTINGS.lexicalTopic;
  const grammarTopic = GRAMMAR_TOPICS.find((topic) => topic.normalize("NFKC") === requestedGrammarTopic)
    ?? DEFAULT_QUESTION_SETTINGS.grammarTopic;
  return { level, mode, lexicalTopic, grammarTopic };
}

export function getQuestionSettings() {
  const raw = safeStorageGet(SETTINGS_KEY);
  if (!raw) return { ...DEFAULT_QUESTION_SETTINGS };
  try {
    return normalizeQuestionSettings(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_QUESTION_SETTINGS };
  }
}

export function setQuestionSettings(next) {
  const settings = normalizeQuestionSettings({ ...getQuestionSettings(), ...next });
  safeStorageSet(SETTINGS_KEY, JSON.stringify(settings));
  return settings;
}

export function shuffledCopy(values, rng = Math.random) {
  const copy = [...values];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(rng() * (index + 1));
    [copy[index], copy[swap]] = [copy[swap], copy[index]];
  }
  return copy;
}

function cleanText(value, maximumLength) {
  if (typeof value !== "string") return "";
  return value.replace(/\s+/g, " ").trim().slice(0, maximumLength);
}

export function questionFingerprint(question) {
  return [question?.prompt, ...(question?.answers ?? [])]
    .map((value) => cleanText(value, 240).toLocaleLowerCase("de-DE"))
    .join("|");
}

/**
 * Convert either the server contract or a compatible local entry into the
 * single shape consumed by both learning gates. Exactly four distinct choices are
 * accepted so malformed network data can never create an ambiguous answer.
 */
export function normalizeQuestion(candidate, sequence = 0) {
  if (!candidate || typeof candidate !== "object") return null;
  const prompt = cleanText(candidate.prompt ?? candidate.text ?? candidate.q, 280);
  const context = cleanText(candidate.context ?? candidate.display ?? candidate.topic, 180);
  const translation = cleanText(candidate.translation ?? candidate.russianTranslation, 240);
  const rawAnswers = candidate.answers ?? candidate.options ?? candidate.choices;
  if (!prompt || !Array.isArray(rawAnswers) || rawAnswers.length !== 4) return null;

  const answers = rawAnswers.map((answer) => cleanText(answer, 160));
  if (answers.some((answer) => !answer)) return null;
  if (new Set(answers.map((answer) => answer.toLocaleLowerCase("de-DE"))).size !== 4) return null;

  let correct = candidate.correct;
  if (!Number.isInteger(correct)) correct = candidate.correctIndex;
  if (!Number.isInteger(correct) && typeof candidate.answer === "string") {
    correct = answers.findIndex((answer) => answer === cleanText(candidate.answer, 160));
  }
  if (!Number.isInteger(correct) || correct < 0 || correct > 3) return null;

  const identity = questionFingerprint({ prompt, answers });
  const id = cleanText(candidate.id, 100) || `question-${hashText(identity)}-${sequence}`;
  return {
    id,
    prompt,
    context: context || "Немецкий язык",
    translation: translation || undefined,
    answers,
    correct,
    level: LANGUAGE_LEVELS.includes(candidate.level) ? candidate.level : undefined,
    topic: cleanText(candidate.topic, 100) || undefined,
    mode: cleanText(candidate.mode, 40) || undefined,
    lexicalTopic: cleanText(candidate.lexicalTopic, 80) || undefined,
    grammarTopic: cleanText(candidate.grammarTopic, 80) || undefined,
    reservePriority: candidate.reservePriority === 1 ? 1 : 0,
  };
}

function hashText(value) {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function shuffleAnswers(question, rng) {
  const entries = question.answers.map((label, originalIndex) => ({ label, originalIndex }));
  const shuffled = shuffledCopy(entries, rng);
  return {
    ...question,
    answers: shuffled.map((entry) => entry.label),
    correct: shuffled.findIndex((entry) => entry.originalIndex === question.correct),
  };
}

function normalizeContext(context = {}, settings = getQuestionSettings()) {
  const levelId = cleanText(context.levelId ?? context.scene ?? context.id, 80) || "seafloor_world";
  // World state is deliberately not passed into the learning generator. The
  // quiz is a standalone German exercise, not a narration of current gameplay.
  const topic = `${settings.lexicalTopic} · ${settings.grammarTopic}`;
  const details = `Немецкий язык, уровень ${settings.level}. Лексическая тема: ${settings.lexicalTopic}. Грамматическая тема: ${settings.grammarTopic}.`;
  return { levelId, location: "", zone: "", objective: "", topic, details };
}

/**
 * Buffered asynchronous question stream. Network work is never required for
 * gameplay continuity: a valid local reserve is always available immediately.
 */
export class QuestionStream {
  constructor({
    resolveReserve,
    request = globalThis.fetch?.bind(globalThis),
    rng = Math.random,
    endpoint = REQUEST_ENDPOINT,
    batchSize = DEFAULT_BATCH_SIZE,
    lowWaterMark = DEFAULT_LOW_WATER_MARK,
    timeoutMs = REQUEST_TIMEOUT_MS,
  } = {}) {
    if (typeof resolveReserve !== "function") {
      throw new TypeError("QuestionStream requires resolveReserve(context, settings)");
    }
    this.resolveReserve = resolveReserve;
    this.request = request;
    this.rng = rng;
    this.endpoint = endpoint;
    this.batchSize = Math.max(3, Math.min(12, Number(batchSize) || DEFAULT_BATCH_SIZE));
    this.lowWaterMark = Math.max(1, Math.min(this.batchSize - 1, Number(lowWaterMark) || DEFAULT_LOW_WATER_MARK));
    this.timeoutMs = Math.max(250, Number(timeoutMs) || REQUEST_TIMEOUT_MS);
    this.queues = new Map();
    this.inFlight = new Map();
    this.reserveBags = new Map();
    this.recent = [];
    this.lastFingerprint = "";
    this.activeKey = "";
  }

  keyFor(context, settings) {
    return [
      settings.level,
      settings.lexicalTopic,
      settings.grammarTopic,
    ].join("|");
  }

  remember(question) {
    const fingerprint = questionFingerprint(question);
    if (!fingerprint) return;
    this.lastFingerprint = fingerprint;
    this.recent = this.recent.filter((entry) => entry.fingerprint !== fingerprint);
    this.recent.push({ fingerprint, prompt: question.prompt });
    if (this.recent.length > RECENT_LIMIT) this.recent.splice(0, this.recent.length - RECENT_LIMIT);
  }

  recentSet() {
    return new Set(this.recent.map((entry) => entry.fingerprint));
  }

  async next(rawContext = {}) {
    const settings = getQuestionSettings();
    const context = normalizeContext(rawContext, settings);
    const key = this.keyFor(context, settings);
    this.activeKey = key;
    let queue = this.queues.get(key) ?? [];

    if (!queue.length) {
      // Never hold the movement gate open for a network round trip. The local
      // reserve answers this move while the batch becomes available later.
      void this.fill(context, settings);
    }

    let question = queue.shift() ?? this.nextFromReserve(context, settings, key);
    if (!question) throw new Error("Question reserve is empty");
    if (questionFingerprint(question) === this.lastFingerprint) {
      const replacement = queue.shift() ?? this.nextFromReserve(context, settings, key);
      if (replacement) {
        queue.push(question);
        question = replacement;
      }
    }
    this.queues.set(key, queue);
    this.remember(question);
    if (queue.length < this.lowWaterMark) void this.fill(context, settings);
    return shuffleAnswers(question, this.rng);
  }

  prefetch(rawContext = {}) {
    const settings = getQuestionSettings();
    const context = normalizeContext(rawContext, settings);
    this.activeKey = this.keyFor(context, settings);
    return this.fill(context, settings);
  }

  // Shared-pool lifecycle: a correct answer consumes the question,
  // while a wrong recall answer puts the same exercise back into the shared
  // pool so it can be attempted again later.
  accept(question) {
    return Boolean(normalizeQuestion(question));
  }

  release(question) {
    const normalized = normalizeQuestion(question);
    if (!normalized || !this.activeKey) return false;
    const queue = this.queues.get(this.activeKey) ?? [];
    const fingerprint = questionFingerprint(normalized);
    if (!queue.some((entry) => questionFingerprint(entry) === fingerprint)) {
      queue.push(normalized);
      this.queues.set(this.activeKey, queue);
    }
    return true;
  }

  fill(context, settings) {
    if (typeof this.request !== "function") return Promise.resolve([]);
    const key = this.keyFor(context, settings);
    const current = this.queues.get(key) ?? [];
    if (current.length >= this.lowWaterMark) return Promise.resolve(current);
    if (this.inFlight.has(key)) return this.inFlight.get(key);

    const controller = typeof AbortController === "function" ? new AbortController() : null;
    const timeout = controller ? setTimeout(() => controller.abort(), this.timeoutMs) : null;
    const task = Promise.resolve()
      .then(() => this.request(this.endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          level: settings.level,
          // Recognition and recall deliberately share one generated pool.
          // The client decides whether choices are shown or hidden.
          mode: settings.mode,
          topic: settings.lexicalTopic,
          lexicalTopic: settings.lexicalTopic,
          grammarTopic: settings.grammarTopic,
          isWortstellung: /wortstellung/iu.test(settings.grammarTopic),
          count: this.batchSize,
          context: context.details,
          exclude: this.recent.map((entry) => entry.prompt).slice(-60),
        }),
        ...(controller ? { signal: controller.signal } : {}),
      }))
      .then(async (response) => {
        if (!response?.ok) return { questions: [] };
        return response.json().catch(() => ({ questions: [] }));
      })
      .then((payload) => {
        const liveSettings = getQuestionSettings();
        if (
          this.activeKey !== key
          || this.keyFor(context, liveSettings) !== key
        ) return this.queues.get(key) ?? [];
        const known = this.recentSet();
        for (const queued of this.queues.get(key) ?? []) known.add(questionFingerprint(queued));
        const accepted = [];
        for (const [index, candidate] of (Array.isArray(payload?.questions) ? payload.questions : []).entries()) {
          const question = normalizeQuestion(candidate, index);
          const fingerprint = questionFingerprint(question);
          if (!question || !fingerprint || known.has(fingerprint)) continue;
          known.add(fingerprint);
          accepted.push(question);
        }
        const queue = this.queues.get(key) ?? [];
        queue.push(...shuffledCopy(accepted, this.rng));
        this.queues.set(key, queue);
        return queue;
      })
      .catch(() => this.queues.get(key) ?? [])
      .finally(() => {
        if (timeout) clearTimeout(timeout);
        this.inFlight.delete(key);
      });
    this.inFlight.set(key, task);
    return task;
  }

  nextFromReserve(context, settings, key) {
    const pool = this.resolveReserve(context.levelId, settings)
      .map((question, index) => normalizeQuestion(question, index))
      .filter(Boolean);
    if (!pool.length) return null;
    const byId = new Map(pool.map((question) => [question.id, question]));
    const signature = [...byId.keys()].sort().join(",");
    let bag = this.reserveBags.get(key);
    if (!bag || bag.signature !== signature || bag.cursor >= bag.order.length) {
      const preferred = [];
      const supplemental = [];
      for (const [id, question] of byId) {
        (question.reservePriority === 1 ? preferred : supplemental).push(id);
      }
      const order = [
        ...shuffledCopy(preferred, this.rng),
        ...shuffledCopy(supplemental, this.rng),
      ];
      if (order.length > 1 && questionFingerprint(byId.get(order[0])) === this.lastFingerprint) {
        [order[0], order[1]] = [order[1], order[0]];
      }
      bag = { signature, order, cursor: 0 };
      this.reserveBags.set(key, bag);
    }
    const id = bag.order[bag.cursor++];
    return byId.get(id) ?? pool[0];
  }
}
