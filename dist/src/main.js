import { UnderwaterGame } from "./game/game.js";
import { detectDeviceProfile } from "./game/device-profile.js";
import {
  DEFAULT_QUESTION_SETTINGS,
  GRAMMAR_TOPICS,
  LEXICAL_TOPICS,
  getQuestionSettings,
  setQuestionSettings,
} from "./game/question-engine.js";

const canvas = document.getElementById("game-canvas");
const entry = document.getElementById("entry-screen");
const startButton = document.getElementById("entry-start");
const saveStatus = document.getElementById("entry-save-status");
const lexicalTopicSelect = document.getElementById("entry-lexical-topic");
const grammarTopicSelect = document.getElementById("entry-grammar-topic");
const startupPerformanceProfile = detectDeviceProfile();
document.documentElement.classList.toggle("reduced-effects", startupPerformanceProfile.tier === "low");
let starting = false;

const DEFAULT_LEXICAL_TOPIC = DEFAULT_QUESTION_SETTINGS.lexicalTopic;
const DEFAULT_GRAMMAR_TOPIC = DEFAULT_QUESTION_SETTINGS.grammarTopic;

const LEXICAL_TOPIC_GROUPS = Object.freeze([
  { label: "Повседневная жизнь", topics: LEXICAL_TOPICS.slice(0, 10) },
  { label: "Учёба и работа", topics: LEXICAL_TOPICS.slice(10, 15) },
  { label: "Путешествия и окружающий мир", topics: LEXICAL_TOPICS.slice(15, 22) },
  { label: "Экология и технологии", topics: LEXICAL_TOPICS.slice(22, 30) },
  { label: "Культура и общество", topics: LEXICAL_TOPICS.slice(30, 43) },
  { label: "Общение и жизненные ситуации", topics: LEXICAL_TOPICS.slice(43) },
]);

const GRAMMAR_TOPIC_GROUPS = Object.freeze([
  { label: "Времена и наклонение", topics: GRAMMAR_TOPICS.slice(0, 6) },
  { label: "Глаголы", topics: GRAMMAR_TOPICS.slice(6, 13) },
  { label: "Падежи, артикли и местоимения", topics: GRAMMAR_TOPICS.slice(13, 23) },
  { label: "Формы слов", topics: GRAMMAR_TOPICS.slice(23, 28) },
  {
    label: "Предлоги",
    topics: Object.freeze([...GRAMMAR_TOPICS.slice(28, 33), GRAMMAR_TOPICS.at(-1)]),
  },
  { label: "Построение предложения", topics: GRAMMAR_TOPICS.slice(33, 44) },
  { label: "Продвинутая грамматика", topics: GRAMMAR_TOPICS.slice(44, -1) },
]);

function populateTopicSelect(select, groups) {
  if (!select) return;
  const fragment = document.createDocumentFragment();
  groups.forEach((group) => {
    const optgroup = document.createElement("optgroup");
    optgroup.label = group.label;
    group.topics.forEach((topic) => {
      const option = document.createElement("option");
      option.value = topic;
      option.textContent = topic;
      optgroup.append(option);
    });
    fragment.append(optgroup);
  });
  select.replaceChildren(fragment);
}

function renderQuestionSettings() {
  const settings = getQuestionSettings();
  document.querySelectorAll("[data-question-level]").forEach((button) => {
    const selected = button.dataset.questionLevel === settings.level;
    button.classList.toggle("selected", selected);
    button.setAttribute("aria-pressed", selected ? "true" : "false");
  });
  document.querySelectorAll("[data-question-mode]").forEach((button) => {
    const selected = button.dataset.questionMode === settings.mode;
    button.classList.toggle("selected", selected);
    button.setAttribute("aria-pressed", selected ? "true" : "false");
  });
  if (lexicalTopicSelect) {
    lexicalTopicSelect.value = settings.lexicalTopic || DEFAULT_LEXICAL_TOPIC;
  }
  if (grammarTopicSelect) {
    grammarTopicSelect.value = settings.grammarTopic || DEFAULT_GRAMMAR_TOPIC;
  }
}

function renderSaveStatus() {
  try {
    const saved = JSON.parse(localStorage.getItem("podvodnaya-odissea-save-v2") || "null");
    if (!saved) return;
    const delivered = Array.isArray(saved.deliveredPartIds) ? saved.deliveredPartIds.length : 0;
    const deaths = Math.max(0, Number(saved.deaths) || 0);
    startButton.querySelector("span").textContent = "ПРОДОЛЖИТЬ ИГРУ";
    saveStatus.textContent = `Сохранение найдено · модулей ${delivered}/5 · погружений потеряно ${deaths}`;
  } catch {
    saveStatus.textContent = "Новая игра";
  }
}

function launch() {
  if (starting) return;
  starting = true;
  window.removeEventListener("keydown", onEntryKeyDown);
  startButton.disabled = true;
  entry.classList.add("leaving");
  document.documentElement.dataset.gameReady = "0";

  const game = new UnderwaterGame(canvas, { performanceProfile: startupPerformanceProfile });
  window.__PODVODNAYA_ODISSEA__ = game;
  game.start();
  window.setTimeout(() => {
    entry.hidden = true;
  }, 420);
}

entry.addEventListener("click", (event) => {
  const level = event.target.closest("[data-question-level]");
  if (level) {
    setQuestionSettings({ level: level.dataset.questionLevel });
    renderQuestionSettings();
    return;
  }
  const mode = event.target.closest("[data-question-mode]");
  if (mode) {
    setQuestionSettings({ mode: mode.dataset.questionMode });
    renderQuestionSettings();
  }
});

entry.addEventListener("change", (event) => {
  if (event.target === lexicalTopicSelect) {
    setQuestionSettings({ lexicalTopic: lexicalTopicSelect.value });
    renderQuestionSettings();
  }
  if (event.target === grammarTopicSelect) {
    setQuestionSettings({ grammarTopic: grammarTopicSelect.value });
    renderQuestionSettings();
  }
});

startButton.addEventListener("click", launch);
function onEntryKeyDown(event) {
  const target = event.target;
  const isInteractive = target instanceof Element && Boolean(target.closest("button, select, input, textarea, a[href]"));
  if (!entry.hidden && event.code === "Enter" && !isInteractive && !event.repeat) launch();
}
window.addEventListener("keydown", onEntryKeyDown);

populateTopicSelect(lexicalTopicSelect, LEXICAL_TOPIC_GROUPS);
populateTopicSelect(grammarTopicSelect, GRAMMAR_TOPIC_GROUPS);
renderQuestionSettings();
renderSaveStatus();
