import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const forbiddenCopy = [
  { name: "Holzhacker", pattern: /\bholzhacker\b/iu },
  { name: "AI", pattern: /\bai\b/iu },
  { name: "ИИ", pattern: /\bии\b/iu },
  { name: "нейросеть", pattern: /\bнейросет\w*/iu },
  { name: "генератор", pattern: /\bгенератор\w*/iu },
  { name: "generation", pattern: /\bgenerat(?:ion|or|ed|ing)\b/iu },
  { name: "fallback", pattern: /\bfallback\b/iu },
  { name: "source", pattern: /\bsource\b/iu },
];

function findForbidden(copy, origin) {
  return forbiddenCopy
    .filter(({ pattern }) => pattern.test(copy))
    .map(({ name }) => ({ origin, token: name, copy: copy.trim().replace(/\s+/gu, " ") }));
}

function visibleHtmlCopy(html) {
  const withoutTechnicalBlocks = html
    .replace(/<!--[\s\S]*?-->/gu, " ")
    .replace(/<script\b[\s\S]*?<\/script>/giu, " ")
    .replace(/<style\b[\s\S]*?<\/style>/giu, " ");
  const attributeCopy = [...withoutTechnicalBlocks.matchAll(
    /\b(?:aria-label|alt|placeholder|title)\s*=\s*["']([^"']*)["']/giu,
  )].map((match) => match[1]);
  const textCopy = withoutTechnicalBlocks
    .replace(/<[^>]*>/gu, "\n")
    .split(/\r?\n/gu)
    .map((line) => line.trim())
    .filter(Boolean);
  return [...attributeCopy, ...textCopy];
}

function stripJsComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//gu, " ")
    .replace(/^\s*\/\/.*$/gmu, " ");
}

function runtimeJsCopy(source) {
  const clean = stripJsComments(source);
  const candidates = [];
  const sinkPatterns = [
    /(?:textContent|innerHTML|outerHTML|ariaLabel|title|placeholder)\s*=\s*(["'`])([\s\S]*?)\1\s*;?/gu,
    /(?:showToast|onToast|setToast|addToast|insertAdjacentHTML)\s*\(\s*(["'`])([\s\S]*?)\1/gu,
    /setAttribute\s*\(\s*["'](?:aria-label|title|placeholder)["']\s*,\s*(["'`])([\s\S]*?)\1/gu,
  ];
  for (const pattern of sinkPatterns) {
    for (const match of clean.matchAll(pattern)) candidates.push(match[2]);
  }
  return candidates;
}

const htmlPath = path.join(rootDir, "index.html");
const html = fs.readFileSync(htmlPath, "utf8");
const violations = visibleHtmlCopy(html).flatMap((copy) => findForbidden(copy, "index.html"));

const srcDir = path.join(rootDir, "src");
const pending = [srcDir];
while (pending.length) {
  const current = pending.pop();
  for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
    const absolute = path.join(current, entry.name);
    if (entry.isDirectory()) {
      pending.push(absolute);
      continue;
    }
    if (!entry.isFile() || !/\.(?:js|mjs)$/iu.test(entry.name)) continue;
    const relative = path.relative(rootDir, absolute).replaceAll("\\", "/");
    const source = fs.readFileSync(absolute, "utf8");
    for (const copy of runtimeJsCopy(source)) {
      violations.push(...findForbidden(copy, relative));
    }
  }
}

assert.deepEqual(
  violations,
  [],
  `В пользовательском интерфейсе найдены технические упоминания:\n${violations
    .map(({ origin, token, copy }) => `- ${origin}: ${token} — ${copy}`)
    .join("\n")}`,
);

assert.match(html, /data-question-level=["']A1["']/u);
assert.match(html, /data-question-level=["']A2["']/u);
assert.match(html, /data-question-level=["']B1["']/u);
assert.match(html, /data-question-level=["']B2["']/u);
assert.match(html, /data-question-mode=["']recognition["'][^>]*>[\s\S]{0,120}<b>Узнавание<\/b>/u);
assert.match(html, /data-question-mode=["']recall["'][^>]*>[\s\S]{0,120}<b>Воспроизведение<\/b>/u);
assert.doesNotMatch(html, /data-question-mode=["'](?:expedition|mixed|grammar|production)["']/u);

console.log("Runtime copy audit passed: UI contains no internal generation terminology.");
