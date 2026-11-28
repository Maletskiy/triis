// Аудит CSS-токенов: ловит обращения к переменным, которых нет в дизайн-системе.
// Реальный случай: --radius-18 не существует, border-radius молча игнорировался,
// и карточки сравнения в ПДС остались с прямыми углами.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const SOURCES = ["src/styles.css", "src/design/primitives.css"];
const SKIP = new Set(["node_modules", ".git", "dist", ".shots", ".prerender"]);

function walk(dir, files = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const full = join(dir, name);
    const stat = statSync(full);
    if (stat.isDirectory()) walk(full, files);
    else if (/\.(css|tsx?)$/.test(name)) files.push(full);
  }
  return files;
}

const declared = new Set();
for (const file of SOURCES) {
  const css = readFileSync(resolve(ROOT, file), "utf8");
  for (const match of css.matchAll(/(--[a-z0-9-]+)\s*:/g)) declared.add(match[1]);
}

// переменные, которые компоненты задают инлайном: ["--dx" as string]: …
for (const file of walk(resolve(ROOT, "src"))) {
  if (!/\.tsx?$/.test(file)) continue;
  const text = readFileSync(file, "utf8");
  for (const match of text.matchAll(/[\["'](--[a-z0-9-]+)["']\s*(?:as string)?\]?\s*:/g)) {
    declared.add(match[1]);
  }
}

const failures = [];
for (const file of walk(resolve(ROOT, "src"))) {
  const text = readFileSync(file, "utf8");
  const lines = text.split("\n");
  lines.forEach((line, index) => {
    for (const match of line.matchAll(/var\((--[a-z0-9-]+)/g)) {
      if (!declared.has(match[1])) {
        failures.push(`${file.replace(ROOT + "/", "")}:${index + 1} — нет токена ${match[1]}`);
      }
    }
  });
}

if (failures.length > 0) {
  console.error(`Неизвестные CSS-токены (${failures.length}):`);
  for (const failure of failures) console.error(`  ${failure}`);
  process.exit(1);
}
console.log(`CSS-токены в порядке: ${declared.size} объявлено, все обращения известны`);
