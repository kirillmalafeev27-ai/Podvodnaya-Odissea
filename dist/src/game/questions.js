import { QuestionStream } from "./question-engine.js";

// Offline reserve shared by both modes. Recognition shows the four German
// choices; recall hides them and checks free input against answers[correct].
// The material is intentionally independent from the underwater game world.
const LOCAL_QUESTIONS = [
  { id: "a1-article-train", level: "A1", lexicalTopic: "Verkehr & Mobilität", grammarTopic: "Artikel", prompt: "Вставьте правильную немецкую форму.", context: "___ Zug kommt um acht Uhr.", translation: "Поезд прибывает в восемь часов.", answers: ["Der", "Die", "Das", "Den"], correct: 0 },
  { id: "a1-present-coffee", level: "A1", lexicalTopic: "Essen & Ernährung", grammarTopic: "Präsens", prompt: "Вставьте правильную немецкую форму.", context: "Maria ___ jeden Morgen Kaffee.", translation: "Мария пьёт кофе каждое утро.", answers: ["trinkt", "trinken", "trinke", "trinkst"], correct: 0 },
  { id: "a1-accusative-dog", level: "A1", lexicalTopic: "Natur & Tiere", grammarTopic: "Akkusativ", prompt: "Вставьте правильную немецкую форму.", context: "Ich sehe ___ Hund im Park.", translation: "Я вижу собаку в парке.", answers: ["den", "der", "dem", "das"], correct: 0 },
  { id: "a1-word-order-berlin", level: "A1", lexicalTopic: "Reisen & Tourismus", grammarTopic: "Wortstellung im Hauptsatz", prompt: "Составьте немецкое предложение.", context: "morgen / ich / fahre / nach Berlin", translation: "Завтра я еду в Берлин.", answers: ["Morgen fahre ich nach Berlin.", "Morgen ich fahre nach Berlin.", "Ich nach Berlin fahre morgen.", "Fahre ich morgen nach Berlin."], correct: 0 },
  { id: "a1-negation-time", level: "A1", lexicalTopic: "Termine & Zeitmanagement", grammarTopic: "Negation", prompt: "Вставьте правильную немецкую форму.", context: "Wir haben ___ Zeit.", translation: "У нас нет времени.", answers: ["keine", "nicht", "kein", "keinen"], correct: 0 },
  { id: "a1-modal-school", level: "A1", lexicalTopic: "Schule & Lernen", grammarTopic: "Modalverben", prompt: "Вставьте правильную немецкую форму.", context: "Ich ___ heute lernen.", translation: "Сегодня мне нужно учиться.", answers: ["muss", "musst", "müssen", "müsst"], correct: 0 },
  { id: "a2-perfect-museum", level: "A2", lexicalTopic: "Kunst & Kultur", grammarTopic: "Perfekt", prompt: "Вставьте правильную немецкую форму.", context: "Gestern ___ wir ins Museum gegangen.", translation: "Вчера мы ходили в музей.", answers: ["sind", "haben", "sein", "hat"], correct: 0 },
  { id: "a2-dative-neighbour", level: "A2", lexicalTopic: "Wohnen & Nachbarschaft", grammarTopic: "Dativ", prompt: "Вставьте правильную немецкую форму.", context: "Ich helfe ___ neuen Nachbarin.", translation: "Я помогаю новой соседке.", answers: ["der", "die", "den", "dem"], correct: 0 },
  { id: "a2-modal-evening", level: "A2", lexicalTopic: "Alltag & Routinen", grammarTopic: "Modalverben", prompt: "Вставьте правильную немецкую форму.", context: "Am Abend ___ Lukas noch lernen.", translation: "Вечером Лукасу ещё нужно учиться.", answers: ["muss", "musst", "müssen", "müsst"], correct: 0 },
  { id: "a2-two-way-table", level: "A2", lexicalTopic: "Wohnen & Nachbarschaft", grammarTopic: "Wechselpräpositionen", prompt: "Вставьте правильную немецкую форму.", context: "Das Buch liegt auf ___ Tisch.", translation: "Книга лежит на столе.", answers: ["dem", "den", "der", "das"], correct: 0 },
  { id: "a2-separable-train", level: "A2", lexicalTopic: "Verkehr & Mobilität", grammarTopic: "Trennbare Verben", prompt: "Вставьте правильную немецкую форму.", context: "Der Zug ___ um neun Uhr ___.", translation: "Поезд прибывает в девять часов.", answers: ["kommt ... an", "ankommt ...", "kommt ... auf", "kommt ... mit"], correct: 0 },
  { id: "a2-because-home", level: "A2", lexicalTopic: "Gesundheit & Wohlbefinden", grammarTopic: "weil-Sätze", prompt: "Завершите немецкое предложение.", context: "Ich bleibe zu Hause, weil ...", translation: "Я остаюсь дома, потому что болен.", answers: ["ich krank bin.", "ich bin krank.", "bin ich krank.", "krank ich bin."], correct: 0 },
  { id: "a2-adjective-place", level: "A2", lexicalTopic: "Stadt & öffentlicher Raum", grammarTopic: "Adjektivdeklination", prompt: "Вставьте правильную немецкую форму.", context: "Das ist ein ___ Platz.", translation: "Это тихое место.", answers: ["ruhiger", "ruhige", "ruhigen", "ruhiges"], correct: 0 },
  { id: "a2-imperative-door", level: "A2", lexicalTopic: "Alltag & Routinen", grammarTopic: "Imperativ", prompt: "Вставьте правильную немецкую форму.", context: "___ bitte die Tür!", translation: "Пожалуйста, закрой дверь!", answers: ["Schließ", "Schließt", "Schließen", "Geschlossen"], correct: 0 },
  { id: "b1-konjunktiv-help", level: "B1", lexicalTopic: "Kommunikation & Konflikte", grammarTopic: "Konjunktiv II", prompt: "Вставьте правильную немецкую форму.", context: "___ Sie mir bitte helfen?", translation: "Не могли бы Вы мне помочь?", answers: ["Könnten", "Können", "Konnten", "Kann"], correct: 0 },
  { id: "b1-infinitive-text", level: "B1", lexicalTopic: "Schule & Lernen", grammarTopic: "Infinitiv mit zu", prompt: "Вставьте правильную немецкую форму.", context: "Anna versucht, den Text ___ verstehen.", translation: "Анна пытается понять текст.", answers: ["zu", "zum", "um zu", "ohne"], correct: 0 },
  { id: "b1-passive-door", level: "B1", lexicalTopic: "Wohnen & Nachbarschaft", grammarTopic: "Passiv", prompt: "Вставьте правильную немецкую форму.", context: "Die Tür ___ jeden Abend geschlossen.", translation: "Дверь закрывают каждый вечер.", answers: ["wird", "ist", "hat", "werden"], correct: 0 },
  { id: "b1-relative-man", level: "B1", lexicalTopic: "Familie & Beziehungen", grammarTopic: "Relativpronomen", prompt: "Вставьте правильную немецкую форму.", context: "Das ist der Mann, ___ ich gestern geholfen habe.", translation: "Это мужчина, которому я вчера помог.", answers: ["dem", "den", "der", "dessen"], correct: 0 },
  { id: "b1-preterite-child", level: "B1", lexicalTopic: "Familie & Beziehungen", grammarTopic: "Präteritum", prompt: "Вставьте правильную немецкую форму.", context: "Als Kind ___ sie oft am Meer.", translation: "В детстве она часто бывала у моря.", answers: ["war", "ist", "sein", "wäre"], correct: 0 },
  { id: "b1-double-film", level: "B1", lexicalTopic: "Filme, Serien & Streaming", grammarTopic: "Doppelkonjunktionen", prompt: "Вставьте правильную немецкую конструкцию.", context: "___ der Film war spannend, ___ die Musik war gut.", translation: "Не только фильм был захватывающим, но и музыка была хорошей.", answers: ["Nicht nur ... sondern auch", "Entweder ... aber", "Sowohl ... oder", "Je ... sondern"], correct: 0 },
  { id: "b2-genitive-meeting", level: "B2", lexicalTopic: "Arbeit & Beruf", grammarTopic: "Genitiv", prompt: "Вставьте правильную немецкую форму.", context: "Während ___ Treffens blieb das Handy aus.", translation: "Во время встречи телефон оставался выключенным.", answers: ["des", "dem", "den", "der"], correct: 0 },
  { id: "b2-pluperfect-meal", level: "B2", lexicalTopic: "Essen & Ernährung", grammarTopic: "Plusquamperfekt", prompt: "Вставьте правильную немецкую форму.", context: "Nachdem er gegessen ___, ging er los.", translation: "После того как он поел, он отправился в путь.", answers: ["hatte", "hat", "war", "wurde"], correct: 0 },
  { id: "b2-indirect-course", level: "B2", lexicalTopic: "Studium & Universität", grammarTopic: "Indirekte Fragen", prompt: "Завершите немецкий вопрос.", context: "Kannst du mir sagen, ...", translation: "Можешь сказать мне, когда начинается курс?", answers: ["wann der Kurs beginnt?", "wann beginnt der Kurs?", "wann der Kurs beginnt.", "wann beginnt Kurs der?"], correct: 0 },
  { id: "b2-although-rain", level: "B2", lexicalTopic: "Wetter & Jahreszeiten", grammarTopic: "obwohl-Sätze", prompt: "Вставьте правильный немецкий союз.", context: "___ es stark regnet, gehen wir spazieren.", translation: "Хотя идёт сильный дождь, мы идём гулять.", answers: ["Obwohl", "Weil", "Damit", "Sobald"], correct: 0 },
  { id: "b2-word-order-punctual", level: "B2", lexicalTopic: "Termine & Zeitmanagement", grammarTopic: "Wortstellung im Hauptsatz", prompt: "Составьте немецкое предложение.", context: "trotzdem / kommt / er / pünktlich", translation: "Тем не менее он приходит вовремя.", answers: ["Trotzdem kommt er pünktlich.", "Trotzdem er kommt pünktlich.", "Er pünktlich kommt trotzdem.", "Kommt trotzdem er pünktlich."], correct: 0 },
];

const LEVEL_RANK = Object.freeze({ A1: 1, A2: 2, B1: 3, B2: 4 });

function normalizedTopic(value) {
  const normalized = String(value ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/gu, "")
    .replace(/ß/gu, "ss")
    .replace(/[^a-z0-9]+/giu, "")
    .toLocaleLowerCase("de-DE");
  const aliases = {
    relativsatz: "relativpronomen",
    relativsatze: "relativpronomen",
    indirektefrage: "indirektefragen",
    nebensatz: "wortstellungimnebensatz",
  };
  return aliases[normalized] ?? normalized;
}

function resolveQuestionPool(_levelId, settings) {
  const maximumRank = LEVEL_RANK[settings.level] ?? LEVEL_RANK.A2;
  const eligible = LOCAL_QUESTIONS.filter(
    (question) => (LEVEL_RANK[question.level] ?? 1) <= maximumRank,
  );
  const grammarKey = normalizedTopic(settings.grammarTopic);
  const lexicalKey = normalizedTopic(settings.lexicalTopic);
  return eligible
    .map((question) => {
      const grammarMatch = normalizedTopic(question.grammarTopic) === grammarKey;
      const lexicalMatch = normalizedTopic(question.lexicalTopic) === lexicalKey;
      return {
        ...question,
        mode: settings.mode,
        topic: question.grammarTopic,
        lexicalTopic: settings.lexicalTopic,
        grammarTopic: settings.grammarTopic,
        reservePriority: grammarMatch || lexicalMatch ? 1 : 0,
      };
    })
    .sort((left, right) => right.reservePriority - left.reservePriority);
}

export class QuestionDeck {
  constructor(rng = Math.random, options = {}) {
    this.engine = new QuestionStream({
      rng,
      ...options,
      resolveReserve: (levelId, settings) => resolveQuestionPool(levelId, settings),
    });
  }

  next(levelId, context = {}) {
    return this.engine.next({ ...context, levelId });
  }

  prefetch(levelId, context = {}) {
    return this.engine.prefetch({ ...context, levelId });
  }

  accept(question) {
    return this.engine.accept(question);
  }

  release(question) {
    return this.engine.release(question);
  }
}
