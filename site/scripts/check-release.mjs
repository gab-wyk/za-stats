// Sprint 1 release gates over the built site (phase-1 judge ruling, "merge gates" and kill list).
// Run after `astro build`:  node scripts/check-release.mjs dist
//
// Always enforced (CI on every pull request, and deploy):
//   - no workflow sets ZASTATS_NONCOMMERCIAL to "1" (Ookla speed tests are CC BY-NC-SA: off);
//   - no "is it safe" in any <title> or <h1>;
//   - no GDELT protests, no Ookla credit, no R249 / Pro plan / "coming soon" branded links;
//   - one website: every area page is the map screen, the old pages (rankings, province, suburb, compare,
//     finder, map, place, spots) only forward to it, and every page has the same menu;
//   - Mmametlake shows no "Peak 1 379"; Honeydew no fall measured from before Cosmo City opened;
//     Bramley's report no "clinics close at hand"; every partial-year change names both windows;
//   - no "from ;" and no "up 0%" / "down 0%" sentence on any page;
//   - F9: a murder figure from 0 to 4 cases is the count with "too few cases to compare reliably": no bare
//     ratio in a note ("murder 0 cases (1,0×)"), no percentile on the key figure ("Worse than 70% of areas"),
//     no ratio bar or title ("Murder: 0 cases, 1,01× the national rate"), no dot on the report's row;
//     J2 (judge round 3): in "What the numbers say" too: no peer rank "6 of 11 on murder", no "0,00×" in
//     actual against expected, no smoothed murder rate for this area or a similar area with 0 to 4 murders;
//   - no ".invalid" address anywhere in the built site (there is no placeholder inbox any more);
//   - collection only with a named party: if any page carries a sign-up box (data-signup), or the
//     environment sets PUBLIC_SIGNUP_URL / PUBLIC_SIGNUP_EMAIL, the privacy page must name the
//     responsible party (PUBLIC_RESPONSIBLE_PARTY and _CONTACT) and list each list's purpose.
//     With no sign-up target the site collects nothing, so it releases without an owner.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const root = process.argv[2] ?? "dist";
const workflows = join(process.cwd(), "..", ".github", "workflows");
const fails = [];
const fail = (m) => fails.push(m);

const read = (rel) => {
  const p = join(root, rel);
  return existsSync(p) ? readFileSync(p, "utf8") : null;
};
const text = (html) =>
  html
    .replace(/<script[\s\S]*?<\/script>/g, "")
    .replace(/<style[\s\S]*?<\/style>/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/g, " ")
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/[  ]/g, " ")
    .replace(/\s+/g, " ");

// ---- workflows: Ookla off everywhere --------------------------------------------------------------
if (existsSync(workflows)) {
  for (const f of readdirSync(workflows)) {
    const y = readFileSync(join(workflows, f), "utf8");
    if (/ZASTATS_NONCOMMERCIAL\s*:\s*["']?(1|true|yes)["']?/i.test(y))
      fail(`${f}: sets ZASTATS_NONCOMMERCIAL to on (Ookla speed tests are non-commercial only)`);
    // Every deploy path runs the truth gates (Red Team Sprint 2, B1): a workflow that publishes the site
    // runs the site tests (tests/gates.test.ts) before it builds, on push and on a manual run alike.
    if (/upload-pages-artifact/.test(y)) {
      const tests = y.search(/run:\s*(npm ci && )?npm test\b/);
      const build = y.search(/run:\s*(npm ci && )?npm run build\b/);
      if (tests < 0 || build < 0 || tests > build)
        fail(`${f}: deploys the site without running the truth gates (npm test) before the build`);
    }
  }
}

// ---- every page ------------------------------------------------------------------------------------
let pages = 0;
let invalid = 0;
let signups = 0;
let estimates = 0;
let fewFigures = 0;
let fewBars = 0;
let fewRows = 0;
let fewPeerCells = 0;
let fewExpected = 0;
let fewNoRank = 0;
let judged = 0;
function walk(dir) {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (f.endsWith(".html")) check(p, readFileSync(p, "utf8"));
  }
}
function check(p, html) {
  pages++;
  const title = /<title>([\s\S]*?)<\/title>/.exec(html)?.[1] ?? "";
  if (/is it safe/i.test(title)) fail(`${p}: <title> asks "is it safe": ${title}`);
  for (const m of html.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/g))
    if (/is it safe/i.test(text(m[1]))) fail(`${p}: <h1> asks "is it safe"`);
  const body = text(html);
  if (/\bGDELT\b|Protests in the news|protest days?\b/i.test(body))
    fail(`${p}: GDELT protests are still shown`);
  if (/\bOokla\b|Speedtest/i.test(body) && /\/report\//.test(p)) fail(`${p}: the report credits Ookla`);
  if (/R249|Pro waitlist|Pro plan|coming soon/i.test(body)) fail(`${p}: R249 / Pro / "coming soon" wording`);
  if (/\bfrom ;|\b(up|down) 0%/.test(body)) fail(`${p}: a broken change sentence ("from ;" or "down 0%")`);
  if (/\.invalid\b/.test(html)) invalid++;
  if (/data-signup=/.test(html)) signups++;
  // F9 (judge Sprint 2; Red Team round 3, S2): a murder figure from 0 to 4 cases is mostly the province's, so
  // every place it is rendered shows the count and "too few cases to compare reliably", never a bare ratio,
  // a smoothed rate or a rank among areas.
  if (/murder [0-4] cases? \([\d ,]+×\)/.test(body)) fail(`${p}: a bare murder ratio beside 0 to 4 cases`);
  if (/murder [0-4] cases?(?: \(too few cases to compare reliably\)|, too few to compare)/i.test(body))
    estimates++;
  // The key figure: "0 / Murders in 2025/26" must not sit above "Higher than 70% of precincts".
  for (const m of html.matchAll(
    /<b class="num"[^>]*>([0-4])<\/b><span class="kf-label"[^>]*>Murders in [^<]*<\/span>([\s\S]*?)<\/li>/g,
  )) {
    const rest = text(m[2]);
    if (/(Higher|Lower) than \d+%|per 100 000 residents/.test(rest))
      fail(`${p}: ${m[1]} murders beside a rank or rate: "${rest.slice(0, 80)}"`);
    else if (/Too few cases to compare reliably/.test(rest)) fewFigures++;
    // A rated page (it has the ratio chart) must say why there is no rank; an unrated one shows counts only.
    else if (/class="rb"/.test(html)) fail(`${p}: ${m[1]} murders with no plain words`);
  }
  // The ratio chart: no bar, multiple or title ratio for 0 to 4 murders.
  for (const m of html.matchAll(/title="Murder: ([0-4]) cases?, ([^"]*)"/g)) {
    if (/×/.test(m[2])) fail(`${p}: ratio chart draws ${m[1]} murders as "${m[2]}"`);
    else fewBars++;
  }
  // The report's crime table: under 10 cases of any crime, no rate, no rank and no % change.
  if (/\/report\//.test(p))
    for (const m of html.matchAll(
      /<th scope="row">([^<]*)<\/th>\s*<td class="r">(\d)<\/td>([\s\S]*?)<\/tr>/g,
    )) {
      const rest = text(m[3]);
      if (/Higher than|Lower than|\d%|[\d ]+ per 100 000 residents/.test(rest))
        fail(`${p}: a rank, rate or % on ${m[2]} cases of ${m[1]}: "${rest.slice(0, 80)}"`);
      else if (/Too few to compare/.test(rest)) fewRows++;
    }
  // J2: the analysis section. Each murder cell of the peer table carries its area's count (data-murders).
  let ownFew = false;
  for (const m of html.matchAll(/<td class="r num" data-murders="(\d+)"([^>]*)>([\s\S]*?)<\/td>/g)) {
    if (Number(m[1]) >= 5) continue;
    if (!/too few cases to compare reliably/.test(text(m[3])) || /\d,\d/.test(text(m[3])))
      fail(`${p}: a smoothed murder rate beside ${m[1]} murders: "${text(m[3]).trim()}"`);
    else if (/data-own/.test(m[2])) ownFew = true;
    else fewPeerCells++;
  }
  for (const m of html.matchAll(/<div class="exp-row[^"]*"[^>]*><span>Murder<\/span>([\s\S]*?)<\/div>/g)) {
    const t = text(m[1]);
    const actual = /\((\d+) vs /.exec(t);
    if (/×/.test(t) && actual && Number(actual[1]) < 5)
      fail(`${p}: actual against expected gives ${actual[1]} murders a ratio: "${t.trim()}"`);
    else if (/too few cases to compare reliably/.test(t)) fewExpected++;
  }
  if (ownFew) {
    if (/\d+ of \d+ on murder/.test(body)) fail(`${p}: a peer murder rank from 0 to 4 murders`);
    else fewNoRank++;
  }
  // Credibility audit (Dec 2026): area pages carry no peer table, actual-against-expected panel or
  // "Like X, with less crime" suggestions.
  if (
    /\/area\//.test(p) &&
    /Actual against expected|Compared with the most similar areas|with less crime/.test(html)
  )
    judged++;
  // Mis-decoded Afrikaans school names ("PrimﾊRe Skool"; Red Team Sprint 2, minor 3).
  if (/[\uff61-\uff9f]/.test(body)) fail(`${p}: mojibake (half-width katakana) in the text`);
}
if (!existsSync(root)) {
  console.error(`check-release: no built site at ${root}`);
  process.exit(1);
}
walk(root);
if (pages > 100 && (estimates < 50 || fewFigures < 50 || fewBars < 50 || fewRows < 50))
  fail(
    `only ${estimates} notes, ${fewFigures} key figures, ${fewBars} ratio charts and ${fewRows} report rows give 0 to 4 murders in plain words: is the F9 check reading the text?`,
  );
else
  console.log(
    `F9: ${estimates} notes, ${fewFigures} key figures, ${fewBars} ratio charts and ${fewRows} report rows say "too few cases to compare reliably"`,
  );
if (judged)
  fail(
    `credibility: ${judged} area pages still compare with peers, a model's expectation or "less crime" areas`,
  );
else
  console.log(
    "credibility: no area page compares with peers, a model's expectation or areas with less crime",
  );
if (invalid) fail(`${invalid} pages carry a ".invalid" address (a placeholder that reaches no one)`);

// ---- area pages: words a reader sees agree with the numbers beside them ---------------------------------
const ratiosIn = (t) =>
  [...t.matchAll(/([\d ]+(?:,\d)?)×/g)].map((m) => Number(m[1].replace(/ /g, "").replace(",", ".")));
const BELOW = /^(Well below|Below) (?:the )?SA rate$/;
/** Each fact line of the embed and the report (components/Facts.astro): its label, figure and whole text. */
function tiles(html) {
  const out = [];
  for (const m of html.matchAll(/<li class="rp-fact"[^>]*>([\s\S]*?)<\/li>/g)) {
    const part = (name) =>
      text(new RegExp(`class="rp-fact-${name}"[^>]*>([\\s\\S]*?)</(?:span|b)>`).exec(m[1])?.[1] ?? "").trim();
    out.push({ label: part("label"), word: part("value"), body: text(m[1]) });
  }
  return out;
}
const forwardPage = /http-equiv="refresh"/;
const areaDir = join(root, "area");
let areas = 0;
let clinicNotes = 0;
const metaYears = JSON.parse(read("data/meta.json") ?? "{}").years ?? [];
if (existsSync(areaDir)) {
  for (const id of readdirSync(areaDir)) {
    const page = read(`area/${id}/index.html`);
    if (!page) continue;
    if (forwardPage.test(page)) continue; // a renamed area's old address
    areas++;
    if (!/id="mx-map"/.test(page) || !/id="mx-area"/.test(page)) fail(`area/${id}: is not the map screen`);
    if (/class="site-header"/.test(page)) fail(`area/${id}: carries the old header`);
    if (!/<h1[\s>]/.test(page) || text(page).length < 800)
      fail(`area/${id}: too little text without JavaScript`);
    const embed = read(`area/${id}/embed/index.html`) ?? "";
    const report = read(`area/${id}/report/index.html`) ?? "";
    for (const [where, html] of [
      ["embed", embed],
      ["report", report],
    ]) {
      const lines = tiles(html);
      if (html && !forwardPage.test(html) && !lines.length) fail(`area/${id} ${where}: no fact lines found`);
      for (const t of lines) {
        // Home burglary and theft from cars are two figures, never one line.
        if (/burglary and theft/i.test(t.label)) fail(`area/${id} ${where}: one line for two crimes`);
        if (/^\d cases?$/.test(t.word) && /×|(Higher|Lower|higher|lower) than/.test(t.body))
          fail(`area/${id} ${where}: a multiple or rank on ${t.word}: ${t.body.slice(0, 160)}`);
        if (!BELOW.test(t.word)) continue;
        if (ratiosIn(t.body).some((r) => r >= 1.25))
          fail(`area/${id} ${where}: "${t.word}" beside a ratio of 1,25× or more: ${t.body.slice(0, 160)}`);
      }
    }
    // Sprint 2, F1: "Clinics and hospitals 0" never stands alone beside a clinic mapped nearby.
    const st = JSON.parse(read(`data/stations/${id}.json`) ?? "null");
    const health = st?.amenities?.counts?.find((c) => c.key === "health");
    const near = st?.living?.clinics?.nearest_km;
    if (report && health && health.in_area === 0 && st.living.clinics.nearest && near !== null && near <= 5) {
      clinicNotes++;
      if (!/data-clinic-outside/.test(report))
        fail(
          `area/${id}/report: "Clinics and hospitals 0" beside a clinic mapped ${near} km away, unexplained`,
        );
    }
    // F3: the trend chart's caption starts at the first year it draws, never over empty years.
    const cap = /Serious crime (?:per 100 000 residents|cases) a year, (\d{4}\/\d{2}) to/.exec(text(page));
    if (cap && st?.series) {
      const first = metaYears[st.series.findIndex((v) => v !== null)];
      if (first && cap[1] !== first)
        fail(`area/${id}: trend caption starts ${cap[1]}, the first figure is ${first}`);
    }
    // The visitor caveat travels with the area: the embed carries it wherever the page does.
    if (/data-visitor/.test(page) && !/data-visitor/.test(embed))
      fail(`area/${id}/embed: the page carries the visitor caveat but the embed does not`);
    for (const t of [...tiles(embed), ...tiles(report)])
      if (
        t.label === "Violent crime" &&
        /SA rate/.test(t.word) &&
        !/(fifth|half|middle) of precincts/.test(t.body)
      )
        fail(`area/${id}: violent crime "${t.word}" without where it falls among precincts`);
    // The schools gate: a withheld schools rating is never undercut by a pass-rate comparison.
    const all = text(page) + text(report);
    if (
      /high schools have public matric \(NSC\) results/.test(all) &&
      /(above|below|about the same as) the national \d+%/.test(all)
    )
      fail(`area/${id}: schools are not rated, yet a sentence compares the pass rate with the national one`);
  }
}
// Red Team round 1, B1: dense townships were told their murder or carjacking rate was inflated by visitors.
for (const id of ["philippi-east", "philippi", "new-brighton", "kwazakele", "lingelethu-west"]) {
  for (const rel of [
    `area/${id}/index.html`,
    `area/${id}/report/index.html`,
    `area/${id}/embed/index.html`,
    `profile/${id}.json`,
  ]) {
    const raw = read(rel);
    if (raw && /risk to residents|visitors, workers and shoppers/.test(raw))
      fail(`${rel}: carries the visitor caveat`);
  }
}

// ---- particular pages --------------------------------------------------------------------------------
const home = read("index.html") ?? "";
// One website: the old pages forward to the map, which carries every search result and list of areas.
const forwards = (rel) => {
  const html = read(rel);
  return html !== null && /http-equiv="refresh"/.test(html) && html.length < 6000;
};
const old = ["map", "compare", "finder", "place", "spots", "rankings", "province"].map(
  (p) => `${p}/index.html`,
);
for (const dir of ["rankings", "province", "suburb"])
  if (existsSync(join(root, dir)))
    for (const f of readdirSync(join(root, dir), { withFileTypes: true }))
      if (f.isDirectory()) old.push(`${dir}/${f.name}/index.html`);
// tests/signup.test.ts runs this file on sites of two pages: these gates are for a whole build.
const whole = pages > 100;
if (whole) {
  if (old.length < 40)
    fail(`only ${old.length} old addresses forward: are the lists and suburbs still built?`);
  for (const rel of old) if (!forwards(rel)) fail(`${rel}: does not forward to the map`);
  const sitemapText = read("sitemap.xml") ?? "";
  if (/\/(rankings|province|suburb|compare|finder|map|place|spots)\//.test(sitemapText))
    fail("sitemap.xml: lists a page that only forwards");
  for (const p of JSON.parse(read("data/pilots.json") ?? "[]"))
    if (!read(`suburb/${p.slug}/index.html`)) fail(`suburb/${p.slug}: a published address is gone`);
  const menuOf = (html, id) =>
    [
      ...(new RegExp(`<nav[^>]*id="${id}"[\\s\\S]*?</nav>`).exec(html)?.[0] ?? "").matchAll(
        /<a[^>]*>([\s\S]*?)<\/a>/g,
      ),
    ]
      .map((m) => text(m[1]).trim())
      .join(" | ");
  const menu = menuOf(home, "mx-menu");
  if (menu.split(" | ").length < 4) fail(`index.html: the menu is "${menu}"`);
  for (const rel of ["about", "analysis", "licences", "privacy"])
    if (menuOf(read(`${rel}/index.html`) ?? "", "main-nav") !== menu)
      fail(`${rel}/index.html: its menu is not the map's ("${menu}")`);
}

// The agents page, the area pack and agent branding were removed (Dec 2026): nothing may link to them.
for (const gone of ["agents/index.html", "pack/index.html", "branding.json"])
  if (read(gone)) fail(`${gone}: still built`);

const mm =
  text(read("area/mmametlake/index.html") ?? "") + text(read("area/mmametlake/report/index.html") ?? "");
if (/Peak:? [^.]{0,30}1 ?379/.test(mm)) fail('mmametlake: still shows "Peak 1 379"');

const hd = text(read("area/honeydew/index.html") ?? "");
if (/fell about [\d,]+% a year from 2016\/17|Improving: fell/.test(hd))
  fail("honeydew: still shows a fall measured from before Cosmo City opened");

const bramley = text(read("area/bramley/report/index.html") ?? "");
if (/Clinics, shops and transport stops are close at hand/.test(bramley))
  fail('bramley report: "clinics close at hand" beside no mapped clinics');
// F1, the judge's case: Bramley's report reconciles "Clinics and hospitals 0" with Masakhane Clinic 0,8 km.
const bramleyReport = read("area/bramley/report/index.html");
if (bramleyReport && !/data-clinic-outside/.test(bramleyReport))
  fail("bramley report: no line reconciling 0 mapped clinics with the nearest clinic (F1)");
for (const id of ["bramley", "sea-point", "sandton"]) {
  const r = read(`area/${id}/report/index.html`);
  if (r && (/, change<\/th>/.test(r) || !/<th[^>]* class="r"[^>]*>[^<]*\d{4} vs [^<]*\d{4}\s*<\/th>/.test(r)))
    fail(`${id} report: a partial-year change column without its comparison window`);
}

// ---- share links: every WhatsApp link is wa.me with only a page address --------------------------------
let whatsapp = 0;
function checkShare(rel, html) {
  if (/data-agent-|\/pack\/\?ids=|href="[^"]*\/agents\/"/.test(html))
    fail(`${rel}: still links to agent tools`);
  for (const m of html.matchAll(/href="(https:\/\/wa\.me\/[^"]*)"/g)) {
    whatsapp++;
    const href = m[1].replace(/&amp;/g, "&");
    if (!/^https:\/\/wa\.me\/(\?text=[^&]*)?$/.test(href))
      fail(`${rel}: WhatsApp link carries more than a text: ${href}`);
  }
}
checkShare("index.html", home);
if (existsSync(areaDir))
  for (const id of readdirSync(areaDir)) {
    for (const rel of [`area/${id}/index.html`, `area/${id}/report/index.html`]) {
      const r = read(rel);
      if (r) checkShare(rel, r);
    }
  }

const privacy = read("privacy/index.html") ?? "";
const envTarget = Boolean(process.env.PUBLIC_SIGNUP_URL?.trim() || process.env.PUBLIC_SIGNUP_EMAIL?.trim());
const named = /data-responsible-party(?!-)/.test(privacy);
if ((signups || envTarget) && !named)
  fail(
    `sign-up is on (${signups} pages with a sign-up box${envTarget ? ", a target in the environment" : ""}) but the privacy page names no responsible party (set PUBLIC_RESPONSIBLE_PARTY and PUBLIC_RESPONSIBLE_CONTACT)`,
  );
if (signups && !/data-lists/.test(privacy))
  fail("privacy/index.html: sign-up is on but the lists' purposes are missing");
if (!signups && /data-lists/.test(privacy))
  fail("privacy/index.html: lists email purposes but no page collects email");

if (fails.length) {
  console.error(
    `check-release: ${fails.length} failures in ${pages} pages:\n${fails.slice(0, 40).join("\n")}`,
  );
  process.exit(1);
}
console.log(
  `check-release: ${pages} pages (${areas} areas, ${clinicNotes} clinic notes, ${old.length} old addresses forwarded, ${whatsapp} WhatsApp links) pass; sign-up ${signups ? `on (${signups} pages), responsible party named` : "off: no page collects email"}`,
);
