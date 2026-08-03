import { QuestionStream } from "./question-engine.js";

const BASE_QUESTIONS = [
  {
    id: "direction-forward",
    prompt: "Что означает команда «Schwimm geradeaus»?",
    context: "Навигационный канал · направление",
    answers: ["Плыви прямо", "Поверни назад", "Поднимись выше"],
    correct: 0,
  },
  {
    id: "direction-left",
    prompt: "Система передаёт: «Dreh nach links.»",
    context: "Выберите правильный манёвр",
    answers: ["Повернуть вправо", "Повернуть влево", "Остановиться"],
    correct: 1,
  },
  {
    id: "direction-right",
    prompt: "Как выполнить команду «nach rechts»?",
    context: "Курс отмечен на немецком",
    answers: ["Направо", "Назад", "Вниз"],
    correct: 0,
  },
  {
    id: "oxygen-low",
    prompt: "Что сообщает фраза «Der Sauerstoff ist fast leer»?",
    context: "Предупреждение костюма",
    answers: ["Баллон повреждён", "Кислород почти закончился", "База совсем рядом"],
    correct: 1,
  },
  {
    id: "return-base",
    prompt: "Переведите: «Kehre zur Basis zurück.»",
    context: "Сообщение диспетчера",
    answers: ["Исследуй станцию", "Вернись на базу", "Найди другой баллон"],
    correct: 1,
  },
  {
    id: "door-open",
    prompt: "Выберите правильную команду: «Открой дверь».",
    context: "Герметичный шлюз",
    answers: ["Schließe die Tür.", "Öffne die Tür.", "Prüfe den Anzug."],
    correct: 1,
  },
  {
    id: "door-article",
    prompt: "Дополните: «Öffne ___ Tür.»",
    context: "Слово die Tür — женского рода",
    answers: ["den", "das", "die"],
    correct: 2,
  },
  {
    id: "module-find",
    prompt: "Что значит «Finde das Ersatzteil»?",
    context: "Цель поисковой вылазки",
    answers: ["Найди запчасть", "Проверь глубину", "Почини прожектор"],
    correct: 0,
  },
  {
    id: "module-carry",
    prompt: "Переведите: «Ich trage ein Modul.»",
    context: "Доклад на базу",
    answers: ["Я потерял модуль", "Я несу модуль", "Я собираю корабль"],
    correct: 1,
  },
  {
    id: "distance",
    prompt: "Сонар сообщает: «Die Station ist in der Nähe.»",
    context: "Оценка расстояния",
    answers: ["Станция далеко", "Станция рядом", "Станция закрыта"],
    correct: 1,
  },
  {
    id: "danger",
    prompt: "Какое слово обозначает опасность?",
    context: "Маркировка аварийного сектора",
    answers: ["die Gefahr", "die Karte", "die Tiefe"],
    correct: 0,
  },
  {
    id: "pressure",
    prompt: "«Der Druck steigt.» Что происходит?",
    context: "Датчик глубины",
    answers: ["Давление растёт", "Температура падает", "Связь восстановлена"],
    correct: 0,
  },
  {
    id: "signal",
    prompt: "Дополните фразу: «Wir empfangen ein ___.»",
    context: "Ретранслятор принял передачу",
    answers: ["Signal", "Tauchanzug", "Werkzeug"],
    correct: 0,
  },
  {
    id: "base-where",
    prompt: "Вопрос «Wo ist die Basis?» означает…",
    context: "Запрос навигации",
    answers: ["Когда открыта база?", "Где находится база?", "Кто строит базу?"],
    correct: 1,
  },
  {
    id: "listen",
    prompt: "Выберите перевод: «Hör auf das Sonar.»",
    context: "Инструкция оператора",
    answers: ["Смотри на дверь", "Слушай сонар", "Отключи питание"],
    correct: 1,
  },
  {
    id: "collect",
    prompt: "Что значит глагол «einsammeln»?",
    context: "Работа манипулятора",
    answers: ["собирать", "возвращаться", "нырять"],
    correct: 0,
  },
];

const LEVEL_QUESTIONS = {
  main_base: [
    {
      id: "base-workshop",
      prompt: "Где чинят корабль? «in der Werkstatt» — это…",
      context: "Главная база · мастерская",
      answers: ["в мастерской", "на складе", "в шлюзе"],
      correct: 0,
    },
    {
      id: "base-install",
      prompt: "Переведите: «Baue das Modul ein.»",
      context: "Монтаж найденной детали",
      answers: ["Выброси модуль", "Установи модуль", "Проверь баллон"],
      correct: 1,
    },
  ],
  research_outpost: [
    {
      id: "research-sample",
      prompt: "«Untersuche die Probe.» Какое действие требуется?",
      context: "Исследовательский пост · лаборатория",
      answers: ["Исследовать образец", "Открыть капсулу", "Покинуть лабораторию"],
      correct: 0,
    },
    {
      id: "research-living",
      prompt: "Что означает «lebende Organismen»?",
      context: "Биолаборатория",
      answers: ["Повреждённые приборы", "Живые организмы", "Редкие металлы"],
      correct: 1,
    },
  ],
  service_depot: [
    {
      id: "service-repair",
      prompt: "«Der Roboter repariert den Antrieb.»",
      context: "Сервисная станция · ремонтный зал",
      answers: ["Робот ремонтирует двигатель", "Робот переносит кислород", "Робот закрывает шлюз"],
      correct: 0,
    },
    {
      id: "service-cylinder",
      prompt: "Как по-немецки «кислородный баллон»?",
      context: "Склад газа",
      answers: ["die Sauerstoffflasche", "der Bildschirm", "das Ersatzteil"],
      correct: 0,
    },
  ],
  derelict_station: [
    {
      id: "derelict-broken",
      prompt: "Сигнал «Die Steuerung ist beschädigt» означает…",
      context: "Заброшенная станция",
      answers: ["Управление повреждено", "Управление включено", "Дверь заблокирована"],
      correct: 0,
    },
    {
      id: "derelict-careful",
      prompt: "Переведите предупреждение: «Sei vorsichtig!»",
      context: "Аварийный отсек",
      answers: ["Поторопись!", "Будь осторожен!", "Останови двигатель!"],
      correct: 1,
    },
  ],
  sonar_beacon: [
    {
      id: "beacon-activate",
      prompt: "«Aktiviere den Sender.» Что нужно включить?",
      context: "Маяк-ретранслятор",
      answers: ["Передатчик", "Манипулятор", "Запасной баллон"],
      correct: 0,
    },
    {
      id: "beacon-frequency",
      prompt: "Что значит «die Frequenz»?",
      context: "Релейное ядро",
      answers: ["глубина", "частота", "энергия"],
      correct: 1,
    },
  ],
  seafloor_world: [
    {
      id: "seafloor-deeper",
      prompt: "Сонар советует: «Tauche tiefer.»",
      context: "Открытое морское дно",
      answers: ["Погрузись глубже", "Вернись назад", "Плыви медленнее"],
      correct: 0,
    },
    {
      id: "seafloor-coral",
      prompt: "Как переводится «die Koralle»?",
      context: "Биосигнатура морского дна",
      answers: ["водоросль", "коралл", "скала"],
      correct: 1,
    },
  ],
};

// The local reserve is deliberately tied to this expedition. It keeps movement
// available during a slow or unavailable connection while remote batches are
// being prepared in the background.
const LOCAL_GRAMMAR_QUESTIONS = [
  { id: "grammar-diver-article", level: "A1", prompt: "___ Taucher folgt dem Licht.", answers: ["Der", "Die", "Das"], correct: 0, topic: "Artikel" },
  { id: "grammar-door-imperative", level: "A1", prompt: "___ die Schleuse!", answers: ["Öffne", "Öffnet", "Öffnen"], correct: 0, topic: "Imperativ" },
  { id: "grammar-swim-present", level: "A1", prompt: "Ich ___ zur Station.", answers: ["schwimme", "schwimmt", "schwimmen"], correct: 0, topic: "Präsens" },
  { id: "grammar-module-accusative", level: "A1", prompt: "Ich finde ___ Modul.", answers: ["das", "dem", "der"], correct: 0, topic: "Akkusativ" },
  { id: "grammar-three-cylinders", level: "A1", prompt: "Im Depot liegen drei ___.", answers: ["Flaschen", "Flasche", "Flaschenen"], correct: 0, topic: "Plural" },
  { id: "grammar-right-opposite", level: "A1", prompt: "Das Gegenteil von „links“ ist ___.", answers: ["rechts", "unten", "zurück"], correct: 0, topic: "Richtung" },
  { id: "grammar-sonar-listen", level: "A1", prompt: "___ auf das Sonar!", answers: ["Hör", "Hört", "Hören"], correct: 0, topic: "Imperativ" },
  { id: "grammar-station-feminine", level: "A1", prompt: "___ Station ist in der Nähe.", answers: ["Die", "Der", "Das"], correct: 0, topic: "Artikel" },
  { id: "grammar-base-direction", level: "A2", prompt: "Der Taucher schwimmt ___ Basis.", answers: ["zur", "zum", "bei"], correct: 0, topic: "Richtung" },
  { id: "grammar-robot-dative", level: "A2", prompt: "Ich gebe ___ Roboter das Ersatzteil.", answers: ["dem", "den", "der"], correct: 0, topic: "Dativ" },
  { id: "grammar-repair-modal", level: "A2", prompt: "Wir müssen den Antrieb ___.", answers: ["reparieren", "repariert", "Reparatur"], correct: 0, topic: "Modalverben" },
  { id: "grammar-module-location", level: "A2", prompt: "Das Modul liegt ___ Container.", answers: ["im", "zum", "aus"], correct: 0, topic: "Lokale Präpositionen" },
  { id: "grammar-pressure-rises", level: "A2", prompt: "Mit der Tiefe ___ der Druck.", answers: ["steigt", "steigen", "steige"], correct: 0, topic: "Präsens" },
  { id: "grammar-through-tunnel", level: "A2", prompt: "Der Weg führt ___ den Tunnel.", answers: ["durch", "mit", "von"], correct: 0, topic: "Akkusativ" },
  { id: "grammar-before-airlock", level: "A2", prompt: "Wir warten ___ der Schleuse.", answers: ["vor", "durch", "für"], correct: 0, topic: "Ort" },
  { id: "grammar-signal-perfect", level: "A2", prompt: "Wir ___ ein Signal empfangen.", answers: ["haben", "sind", "werden"], correct: 0, topic: "Perfekt" },
  { id: "grammar-oxygen-because", level: "A2", prompt: "Ich kehre zurück, weil der Sauerstoff knapp ___.", answers: ["ist", "sein", "sind"], correct: 0, topic: "Nebensatz" },
  { id: "grammar-careful-diver", level: "A2", prompt: "Der ___ Taucher prüft die Leitung.", answers: ["vorsichtige", "vorsichtig", "vorsichtigen"], correct: 0, topic: "Adjektivdeklination" },
  { id: "grammar-could-help", level: "B1", prompt: "___ Sie mir beim Öffnen der Schleuse helfen?", answers: ["Könnten", "Können", "Konnten"], correct: 0, topic: "Konjunktiv II" },
  { id: "grammar-try-repair", level: "B1", prompt: "Die Technikerin versucht, das Sonar ___ reparieren.", answers: ["zu", "zum", "um"], correct: 0, topic: "Infinitiv mit zu" },
  { id: "grammar-door-passive", level: "B1", prompt: "Die Schleuse ___ automatisch geschlossen.", answers: ["wird", "hat", "werden"], correct: 0, topic: "Passiv" },
  { id: "grammar-robot-relative", level: "B1", prompt: "Das ist der Roboter, ___ wir das Modul gegeben haben.", answers: ["dem", "den", "dessen"], correct: 0, topic: "Relativsatz" },
  { id: "grammar-deeper-comparison", level: "B1", prompt: "Dieser Graben ist ___ als der vorige.", answers: ["tiefer", "tief", "am tiefsten"], correct: 0, topic: "Komparativ" },
  { id: "grammar-damaged-control", level: "B1", prompt: "Obwohl die Steuerung beschädigt ist, ___ der Sender weiter.", answers: ["arbeitet", "arbeiten", "gearbeitet"], correct: 0, topic: "Konnektoren" },
  { id: "grammar-during-dive", level: "B2", prompt: "Während ___ Tauchgangs blieb die Verbindung stabil.", answers: ["des", "dem", "den"], correct: 0, topic: "Genitiv" },
  { id: "grammar-found-before", level: "B2", prompt: "Nachdem wir das Modul gefunden ___, kehrten wir zurück.", answers: ["hatten", "haben", "waren"], correct: 0, topic: "Plusquamperfekt" },
  { id: "grammar-indirect-location", level: "B2", prompt: "Kannst du mir sagen, ___?", answers: ["wo sich die Station befindet", "wo befindet sich die Station", "wo die Station sich befinden"], correct: 0, topic: "Indirekte Frage" },
  { id: "grammar-despite-current", level: "B2", prompt: "___ die Strömung stark ist, setzen wir die Suche fort.", answers: ["Obwohl", "Damit", "Sobald"], correct: 0, topic: "Konnektoren" },
].map((question) => ({
  ...question,
  mode: "grammar",
  context: `Подводная экспедиция · ${question.topic} · ${question.level}`,
}));

const LEVEL_RANK = Object.freeze({ A1: 1, A2: 2, B1: 3, B2: 4 });

const EXPEDITION_LEVEL_BY_ID = Object.freeze({
  "direction-forward": "A1",
  "direction-left": "A1",
  "direction-right": "A1",
  "return-base": "A1",
  "door-open": "A1",
  "module-find": "A1",
  "base-where": "A1",
  collect: "A1",
  "seafloor-coral": "A1",
  "oxygen-low": "A2",
  "door-article": "A2",
  "module-carry": "A2",
  distance: "A2",
  danger: "A2",
  pressure: "A2",
  signal: "A2",
  listen: "A2",
  "base-workshop": "A2",
  "base-install": "A2",
  "research-sample": "A2",
  "research-living": "B1",
  "service-repair": "A2",
  "service-cylinder": "A2",
  "derelict-broken": "B1",
  "derelict-careful": "A2",
  "beacon-activate": "A2",
  "beacon-frequency": "B1",
  "seafloor-deeper": "A2",
});

function expeditionQuestion(question) {
  return {
    ...question,
    level: EXPEDITION_LEVEL_BY_ID[question.id] ?? "A2",
    mode: "expedition",
  };
}

function eligibleForLevel(question, level) {
  return (LEVEL_RANK[question.level] ?? 1) <= (LEVEL_RANK[level] ?? LEVEL_RANK.A2);
}

function normalizedGrammarTopic(value) {
  const normalized = String(value ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/gu, "")
    .replace(/ß/gu, "ss")
    .replace(/[^a-z0-9]+/giu, "")
    .toLocaleLowerCase("de-DE");
  const aliases = {
    relativsatz: "relativsatze",
    indirektefrage: "indirektefragen",
    nebensatz: "wortstellungimnebensatz",
  };
  return aliases[normalized] ?? normalized;
}

function grammarReserveFor(settings) {
  const eligible = LOCAL_GRAMMAR_QUESTIONS
    .filter((question) => eligibleForLevel(question, settings.level));
  const selectedTopic = normalizedGrammarTopic(settings.grammarTopic);
  const preferred = eligible.filter(
    (question) => normalizedGrammarTopic(question.topic) === selectedTopic,
  );
  const preferredIds = new Set(preferred.map((question) => question.id));
  const supplemental = eligible
    .filter((question) => !preferredIds.has(question.id))
    .sort((left, right) => (
      (LEVEL_RANK[right.level] ?? 1) - (LEVEL_RANK[left.level] ?? 1)
      || left.id.localeCompare(right.id, "de")
    ));
  const minimumSize = 3;
  return [
    ...preferred.map((question) => ({ ...question, reservePriority: 1 })),
    ...supplemental
      .slice(0, Math.max(0, minimumSize - preferred.length))
      .map((question) => ({ ...question, reservePriority: 0 })),
  ];
}

function withLearningSelection(question, settings) {
  return {
    ...question,
    lexicalTopic: settings.lexicalTopic,
    grammarTopic: settings.grammarTopic,
  };
}

function resolveQuestionPool(levelId, settings) {
  const expedition = [
    ...BASE_QUESTIONS,
    ...(LEVEL_QUESTIONS[levelId] ?? []),
  ]
    .map(expeditionQuestion)
    .filter((question) => eligibleForLevel(question, settings.level));
  const grammar = grammarReserveFor(settings);
  const selectedPool = settings.mode === "grammar"
    ? grammar
    : settings.mode === "expedition"
      ? expedition
      : [...expedition, ...grammar];
  return selectedPool.map((question) => withLearningSelection(question, settings));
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
}
