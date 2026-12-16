// Fails the build when a page prints a value the data did not have: "NaN", "undefined", "null" as text,
// a percentage with no number ("% of areas"), or an acronym lower-cased by a sentence helper ("of sa areas",
// "the sa rate", "Vryheidsfront Plus | Freedom Front Plus"). Run after `astro build`.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const root = process.argv[2] ?? "dist";
const BAD = [
  />\s*NaN\b/,
  /\bNaN\s*</,
  />\s*undefined\b/,
  /\bundefined\s*</,
  />\s*null\s*</,
  />\s*%\s*of areas/,
  /\bsa (areas|rate)\b/,
  /\bsaps\b(?![-./_"])/,
  />[^<]*\| Freedom Front/,
];
let pages = 0;
const hits = [];
function walk(dir) {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (f.endsWith(".html")) {
      pages++;
      const html = readFileSync(p, "utf8").replace(/<script[\s\S]*?<\/script>/g, "");
      for (const re of BAD) {
        const m = html.match(re);
        if (m) hits.push(`${p}: ${JSON.stringify(html.slice(Math.max(0, m.index - 60), m.index + 40))}`);
      }
    }
  }
}
walk(root);
if (hits.length) {
  console.error(`${hits.length} empty or broken values in ${pages} pages:\n${hits.slice(0, 30).join("\n")}`);
  process.exit(1);
}
console.log(`check-html: ${pages} pages, no empty values`);
