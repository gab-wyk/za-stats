// Fails when anything on the site steps outside its design system: a text size, weight, font, corner,
// shadow or colour that is not one of the tokens in src/styles/system.css, or a map colour that is not in
// src/lib/palette.ts. Add a token there (and mean it), or use one that exists.
//   node scripts/check-design.mjs
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const src = fileURLToPath(new URL("../src", import.meta.url));
const SYSTEM = "styles/system.css";
const PALETTE = "lib/palette.ts";
// The logo is the flag's own colours.
const COLOUR_HOMES = new Set([SYSTEM, PALETTE, "components/Logo.astro"]);

const files = [];
(function walk(dir) {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(css|astro|ts|mjs)$/.test(f)) files.push(p);
  }
})(src);

const hits = [];
const blank = (s) => s.replace(/[^\n]/g, " ");
/** The text with its comments blanked out, so line numbers still hold. */
const bare = (s, css) => {
  const t = s.replace(/\/\*[\s\S]*?\*\//g, blank);
  return css ? t : t.replace(/(^|\s)\/\/[^\n]*/g, blank);
};
const say = (file, text, at, why) => hits.push(`src/${file}:${text.slice(0, at).split("\n").length}: ${why}`);

const COLOUR = /#[0-9a-f]{3,8}\b(?=["'`;,)\s])|\b(?:rgba?|hsla?)\(\s*[\d.]/gi;
const NAMED = /\b(?:white|black|gr[ae]y|red|blue|green|orange|yellow|purple|brown|pink)\b/i;

/** What each property may be set to in the style files. */
const ALLOWED = {
  "font-size": /^var\(--(?:t[1-5]|chart|chart-name)\)$/,
  "font-weight": /^var\(--(?:regular|bold)\)$/,
  "border-radius": /^(?:(?:0|var\(--radius\))(?: |$))+$|^var\(--circle\)$/,
  "box-shadow": /^(?:none|var\(--shadow\))$/,
  "text-shadow": /^none$/,
};
const NEVER = {
  "font-family": "one typeface, set in system.css",
  font: "set the size and weight with tokens",
  "text-transform": "no capitals for labels",
  "letter-spacing": "set in system.css",
  "backdrop-filter": "no glass",
};

/** Every token used, and every one set, to find those that are gone but still asked for. */
const used = new Map();
const set = new Set();

for (const path of files) {
  const file = relative(src, path).replaceAll("\\", "/");
  const css = file.endsWith(".css");
  const text = bare(readFileSync(path, "utf8"), css);

  if (!COLOUR_HOMES.has(file))
    for (const m of text.matchAll(COLOUR)) say(file, text, m.index, `colour ${m[0]} is not a token`);

  if (file.endsWith(".astro"))
    for (const m of text.matchAll(/<style\b|style="[^"]*(?:font|color|radius|shadow)[^"]*"/g))
      say(file, text, m.index, "styles belong in src/styles");

  for (const m of text.matchAll(/var\((--[\w-]+)/g))
    used.set(m[1], () => say(file, text, m.index, `${m[1]} is not a token`));
  for (const m of text.matchAll(/(--[\w-]+)["'`]?\s*[:,]/g)) set.add(m[1]);

  // Buttons and fields are grey fills: no outline, except the transparent one high-contrast modes draw.
  if (css)
    for (const m of text.matchAll(/([^{}]*\.(?:btn|field)\b[^{}]*)\{([^{}]*)\}/g))
      for (const b of m[2].matchAll(/\bborder(?:-color|-width|-style)?\s*:\s*([^;]+)/g))
        if (!/^0$|\btransparent$/.test(b[1].trim()))
          say(
            file,
            text,
            m.index + m[0].indexOf(m[2]) + b.index,
            `border: ${b[1].trim()} outlines a control`,
          );

  if (!css || file === SYSTEM) continue;
  for (const m of text.matchAll(/([\w-]+)\s*:\s*([^;{}]+);/g)) {
    const [, prop, raw] = m;
    const value = raw.replace(/\s+/g, " ").trim();
    if (NEVER[prop]) say(file, text, m.index, `${prop}: ${NEVER[prop]}`);
    else if (ALLOWED[prop] && !ALLOWED[prop].test(value))
      say(file, text, m.index, `${prop}: ${value} is not in the system`);
    else if (
      /color|background|border|fill|stroke/.test(prop) &&
      NAMED.test(value.replace(/var\([^)]*\)/g, ""))
    )
      say(file, text, m.index, `${prop}: ${value} names a colour`);
  }
}

for (const [name, report] of used) if (!set.has(name)) report();

// The two homes of colour hold some of the same ones: they must agree.
const system = readFileSync(join(src, SYSTEM), "utf8");
const palette = readFileSync(join(src, PALETTE), "utf8");
const token = (name) => system.match(new RegExp(`--${name}:\\s*([^;]+);`))?.[1].trim();
const constant = (name) => {
  const v = palette.match(new RegExp(`export const ${name} = ([^;]+);`))?.[1] ?? "";
  return [...v.matchAll(/"([^"]+)"/g)].map((x) => x[1]).join(", ");
};
for (const [a, b] of [
  ["ink", "INK"],
  ["ink-2", "INK_2"],
  ["white", "WHITE"],
  ["line", "NO_FIGURE"],
  ["ramp-crime", "CRIME_FILLS"],
])
  if (token(a) !== constant(b)) hits.push(`--${a} (${token(a)}) and ${b} (${constant(b)}) differ`);

if (hits.length) {
  console.error(`${hits.length} thing(s) outside the design system:\n  ${hits.join("\n  ")}`);
  process.exit(1);
}
console.log(`Design system: ${files.length} files, nothing outside it.`);
