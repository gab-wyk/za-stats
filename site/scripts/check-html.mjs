// Fails the build when a page prints a value the data did not have: "NaN", "undefined", "null" as text,
// a percentage with no number ("% of precincts"), or an acronym lower-cased by a sentence helper ("of sa precincts",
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
  />\s*%\s*of precincts/,
  /\bsa (precincts|rate)\b/,
  /\bsaps\b(?![-./_"])/,
  />[^<]*\| Freedom Front/,
  // One name for each thing (Dec 2026): a police precinct is never also an "area", and nothing is "better".
  /\bpolice areas?\b/i,
  /% of (SA )?areas\b/,
  /\b(Better|Worse) than \d+%/,
  /\b(this|other|all|similar|rated) areas?\b(?=[^<>]*<)/i,
  // Words the site gave up (docs/DESIGN.md, "Words"): one term for each thing.
  />[^<]*\b(break-ins?|Economic node|Night-time lights?|Everyday places|Printable report|national rate)\b/i,
  // Apostrophes are curly in the site's own words. A name from the data may hold a straight one.
  /\b(?:[Dd]idn|[Dd]oesn|[Dd]on|[Ii]sn|[Aa]ren|[Cc]an|[Ww]on)'t\b|\b(?:SA|council|precinct|municipality|country|site|Africa)'s\b/,
  // A line break in the source is not a space on the page: "to{" "}" before a link, or the words run into it.
  /[\p{L}\d,;:]<a[\s>]/u,
  /<\/a>[\p{L}\d]/u,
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
