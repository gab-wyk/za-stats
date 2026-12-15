// Sprint 1 release gates over the built site (phase-1 judge ruling, "merge gates" and kill list).
// Run after `astro build`:  node scripts/check-release.mjs dist
//
// Always enforced (CI on every pull request, and deploy):
//   - no workflow sets ZASTATS_NONCOMMERCIAL to "1" (Ookla speed tests are CC BY-NC-SA: off);
//   - no "is it safe" in any <title> or <h1>, nor in the agents page headline;
//   - no GDELT protests, no Ookla credit, no R249 / Pro plan / "coming soon" branded links;
//   - the home page carries no national map (it lives at /map/), and /analysis/ is in no navigation;
//   - the finder has no "All of South Africa" option and the rankings no national lowest-crime list;
//   - Mmametlake shows no "Peak 1 379"; Honeydew no fall measured from before Cosmo City opened;
//     Bramley's report no "clinics close at hand"; every partial-year change names both windows;
//   - no "from ;" and no "up 0%" / "down 0%" sentence on any page;
//   - F9: a murder figure from 0 to 4 cases is the count with "too few cases to compare reliably": no bare
//     ratio in a note ("murder 0 cases (1,0×)"), no percentile on the key figure ("Worse than 70% of areas"),
//     no ratio bar or title ("Murder: 0 cases, 1,01× the national rate"), no dot on the report's row;
//     J2 (judge round 3): in "What the numbers say" too: no peer rank "6 of 11 on murder", no "0,00×" in
//     actual against expected, no smoothed murder rate for this area or a similar area with 0 to 4 murders;
//   - J1 (judge round 3): no business-district page says "left out of rankings and the finder"; the finder
//     page carries the "why isn't it here?" line.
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
let placements = 0;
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
  if (/murder [0-4] cases? \(too few cases to compare reliably\)/.test(body)) estimates++;
  // The key figure: "0 / Murders in 2025/26" must not sit above "Worse than 70% of areas".
  for (const m of html.matchAll(
    /<b class="num"[^>]*>([0-4])<\/b><span class="kf-label"[^>]*>Murders in [^<]*<\/span>([\s\S]*?)<\/li>/g,
  )) {
    const rest = text(m[2]);
    if (/(Worse|Better) than \d+%|per 100 000 residents/.test(rest))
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
  // The report's crime table: no rate and no position dot on a murder row of 0 to 4 cases.
  for (const m of html.matchAll(
    /<th scope="row">Murder<\/th><td class="r num">([0-4])<\/td>([\s\S]*?)<\/tr>/g,
  )) {
    if (/rp-pos|Better than|Worse than/.test(m[2])) fail(`${p}: report places ${m[1]} murders among areas`);
    // The narrow column says "too few cases"; the page's note under the tiles gives the whole sentence.
    else if (/too few cases/.test(text(m[2]))) fewRows++;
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
  // J1: business-district pages say what the finder does with them.
  if (/\/area\//.test(p) && /left out of rankings and the finder/.test(body))
    fail(`${p}: "left out of rankings and the finder"`);
  if (/data-placement/.test(html)) placements++;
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
if (pages > 100 && (fewPeerCells < 100 || fewExpected < 50 || fewNoRank < 50))
  fail(
    `J2: only ${fewPeerCells} peer cells, ${fewExpected} actual-against-expected rows and ${fewNoRank} unranked pages give 0 to 4 murders in plain words: is the check reading the text?`,
  );
else
  console.log(
    `J2: ${fewPeerCells} peer murder cells, ${fewExpected} actual-against-expected rows and ${fewNoRank} peer sentences give 0 to 4 murders as a count`,
  );
if (pages > 100 && placements < 10)
  fail(`J1: only ${placements} business-district pages say where the finder puts them`);
const finderPage = read("finder/index.html");
if (finderPage !== null && !/id="finder-why"/.test(finderPage)) fail('finder: no "why isn\'t it here?" line');
if (invalid) fail(`${invalid} pages carry a ".invalid" address (a placeholder that reaches no one)`);

// ---- area pages: words a reader sees agree with the numbers beside them ---------------------------------
const ratiosIn = (t) =>
  [...t.matchAll(/([\d ]+(?:,\d)?)×/g)].map((m) => Number(m[1].replace(/ /g, "").replace(",", ".")));
const BELOW = /^(Well below|Below) the SA rate$/;
/** Each rating tile on a page (area page `rating`, embed `score`): its label, word and note text. */
function tiles(html) {
  const out = [];
  for (const m of html.matchAll(/<li class="(?:rating|score)\b[^"]*"[^>]*>([\s\S]*?)<\/li>/g)) {
    const word = text(
      /class="(?:rating|score)-word"[^>]*>([\s\S]*?)<\/(?:span|div)>/.exec(m[1])?.[1] ?? "",
    ).trim();
    const label = text(
      /class="(?:rating|score)-label"[^>]*>([\s\S]*?)<\/(?:span|div)>/.exec(m[1])?.[1] ?? "",
    ).trim();
    out.push({ label, word, body: text(m[1]) });
  }
  return out;
}
const areaDir = join(root, "area");
let areas = 0;
let clinicNotes = 0;
const metaYears = JSON.parse(read("data/meta.json") ?? "{}").years ?? [];
if (existsSync(areaDir)) {
  for (const id of readdirSync(areaDir)) {
    const page = read(`area/${id}/index.html`);
    if (!page) continue;
    areas++;
    const embed = read(`area/${id}/embed/index.html`) ?? "";
    const report = read(`area/${id}/report/index.html`) ?? "";
    for (const [where, html] of [
      ["page", page],
      ["embed", embed],
    ]) {
      for (const t of tiles(html)) {
        if (!BELOW.test(t.word)) continue;
        if (ratiosIn(t.body).some((r) => r >= 1.25))
          fail(`area/${id} ${where}: "${t.word}" beside a ratio of 1,25× or more: ${t.body.slice(0, 160)}`);
        const b = /home burglary ([\d ]+(?:,\d)?)×/.exec(t.body);
        if (b && Number(b[1].replace(/ /g, "").replace(",", ".")) >= 1)
          fail(`area/${id} ${where}: break-ins "${t.word}" beside home burglary at or above the SA rate`);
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
    if (embed && /score-word/.test(embed) && /Nationally:/.test(page) && !/Nationally:/.test(text(embed)))
      fail(`area/${id}/embed: no "Nationally:" line beside the crime ratings`);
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
    `area/${id}/card.json`,
  ]) {
    const raw = read(rel);
    if (raw && /risk to residents|visitors, workers and shoppers/.test(raw))
      fail(`${rel}: carries the visitor caveat`);
  }
}

// ---- particular pages --------------------------------------------------------------------------------
const home = read("index.html") ?? "";
if (/zmap-explore/.test(home))
  fail("index.html: the national map is still on the home page (it belongs on /map/)");
if (!read("map/index.html")) fail("map/index.html: the national map page is missing");
for (const m of home.matchAll(/<nav[\s\S]*?<\/nav>/g))
  if (/analysis\//.test(m[0])) fail("index.html: /analysis/ is linked from a navigation bar");

const agents = read("agents/index.html") ?? "";
if (/is it safe/i.test(text(agents))) fail('agents/index.html: still says "is it safe"');

const finder = read("finder/index.html") ?? "";
if (/value="all"|All of South Africa/.test(finder))
  fail('finder: the "All of South Africa" option is still offered');
const rankings = read("rankings/index.html") ?? "";
if (/All of South Africa/.test(rankings))
  fail("rankings: the national lowest-crime lists are still published");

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
  if (r && (/, change<\/th>/.test(r) || !/<th class="r">[^<]*\d{4} vs [^<]*\d{4}\s*<\/th>/.test(r)))
    fail(`${id} report: a partial-year change column without its comparison window`);
}

// ---- Sprint 2: the suburb pilot ----------------------------------------------------------------------
// At most 50 pages, at most one per precinct; H1 "[Suburb]: crime for the [Precinct] police area"; the first
// sentence names the precinct and says the figures are the whole police area's; no "safe" in title or H1;
// self-canonical (indexable), and in the sitemap.
const pilotData = JSON.parse(read("data/pilots.json") ?? "[]");
const suburbDir = join(root, "suburb");
const suburbPages = existsSync(suburbDir) ? readdirSync(suburbDir) : [];
if (suburbPages.length > 50) fail(`suburb pilot: ${suburbPages.length} pages (at most 50)`);
if (suburbPages.length !== pilotData.length)
  fail(`suburb pilot: ${suburbPages.length} pages built for ${pilotData.length} in pilots.json`);
const perPrecinct = new Set();
const sitemap = read("sitemap.xml") ?? "";
for (const p of pilotData) {
  if (perPrecinct.has(p.station_id)) fail(`suburb pilot: two pages in ${p.station_id}`);
  perPrecinct.add(p.station_id);
  const html = read(`suburb/${p.slug}/index.html`);
  if (!html) {
    fail(`suburb/${p.slug}: not built`);
    continue;
  }
  const title = /<title>([\s\S]*?)<\/title>/.exec(html)?.[1] ?? "";
  const h1 = text(/<h1[^>]*>([\s\S]*?)<\/h1>/.exec(html)?.[1] ?? "").trim();
  // The precinct as its own area page names it (display names: "Johannesburg Central", not "JHB Central").
  const precinct = text(
    /<h1[^>]*>([\s\S]*?)<\/h1>/.exec(read(`area/${p.station_id}/index.html`) ?? "")?.[1] ?? "",
  ).trim();
  if (/\bsafe/i.test(title) || /\bsafe/i.test(h1)) fail(`suburb/${p.slug}: "safe" in the title or H1`);
  if (h1 !== `${p.name}: crime for the ${precinct} police area`)
    fail(`suburb/${p.slug}: H1 "${h1}" is not "${p.name}: crime for the ${precinct} police area"`);
  const lead = text(/<p[^>]*data-pilot-lead[^>]*>([\s\S]*?)<\/p>/.exec(html)?.[1] ?? "").trim();
  const first = lead.split(/(?<=\.) /)[0] ?? "";
  if (!first.includes(`${precinct} police area`) || !/whole .* police area/.test(first))
    fail(
      `suburb/${p.slug}: the first sentence does not name ${precinct} and the whole police area: ${first}`,
    );
  // Every police area the suburb spans is named, the page's own first (Red Team Sprint 2, minor 1).
  for (const sp of (p.spans ?? []).slice(1)) {
    const other = text(
      /<h1[^>]*>([\s\S]*?)<\/h1>/.exec(read(`area/${sp.id}/index.html`) ?? "")?.[1] ?? "",
    ).trim();
    if (!lead.includes(`${other} (${Math.round(sp.share * 100)}%)`))
      fail(`suburb/${p.slug}: spans ${other} but the lead does not name it with its share`);
  }
  if (
    !/<link rel="canonical" href="[^"]*\/suburb\/[^"]+\/"/.test(html) ||
    /name="robots" content="noindex"/.test(html)
  )
    fail(`suburb/${p.slug}: not self-canonical and indexable`);
  if (!sitemap.includes(`/suburb/${p.slug}/`)) fail(`suburb/${p.slug}: missing from the sitemap`);
  // Something specific to the suburb, or no page (the Red Team's doorway objection).
  if (!/data-pilot-schools/.test(html) || (html.match(/<dt[\s>]/g) ?? []).length < 3)
    fail(`suburb/${p.slug}: no suburb-specific schools and places`);
}

// ---- Sprint 2: the agent pack -------------------------------------------------------------------------
// Branding only while every truth gate passes (lib/branding.ts publishes branding.json); the agent's fields
// can never be submitted (no name, in no form); every WhatsApp link is wa.me with only a page address.
const brandingState = JSON.parse(read("branding.json") ?? "null");
if (!brandingState && agents) fail("branding.json: missing (lib/branding.ts did not run)");
let brandedPages = 0;
let whatsapp = 0;
function checkAgent(rel, html) {
  if (/data-agent-panel/.test(html)) {
    brandedPages++;
    if (!brandingState?.on || brandingState.gates.some((g) => !g.ok))
      fail(`${rel}: carries the agent panel while a truth gate fails (${brandingState?.reason})`);
    for (const m of html.matchAll(/<input[^>]*data-agent-field[^>]*>/g))
      if (/\sname=/.test(m[0])) fail(`${rel}: an agent field has a name, so a form could submit it`);
    for (const f of html.matchAll(/<form[\s\S]*?<\/form>/g))
      if (/data-agent-field/.test(f[0])) fail(`${rel}: an agent field sits inside a <form>`);
    if (!/data-agent-line/.test(html)) fail(`${rel}: the agent panel without the locked line`);
    for (const m of html.matchAll(/<p class="rp-agent-line"[\s\S]*?<\/p>/g)) {
      if (!/Issued /.test(text(m[0])))
        fail(`${rel}: the agent line lacks the za-stats address and issue date`);
      // The agent's words sit under the "unverified" label; za-stats' sentence is on its own row (S2).
      if (!/Agent(&#39;|'|’)s details \(unverified\):/.test(m[0]) || !/class="rp-agent-za"/.test(m[0]))
        fail(`${rel}: the agent's details are not set apart as unverified`);
    }
  }
  for (const m of html.matchAll(/href="(https:\/\/wa\.me\/[^"]*)"/g)) {
    whatsapp++;
    const href = m[1].replace(/&amp;/g, "&");
    if (!/^https:\/\/wa\.me\/(\?text=[^&]*)?$/.test(href))
      fail(`${rel}: WhatsApp link carries more than a text: ${href}`);
  }
}
for (const rel of [
  "pack/index.html",
  "agents/index.html",
  "area/douglasdale/report/index.html",
  "area/douglasdale/index.html",
])
  checkAgent(rel, read(rel) ?? "");
if (existsSync(areaDir))
  for (const id of readdirSync(areaDir)) {
    const r = read(`area/${id}/report/index.html`);
    if (r) checkAgent(`area/${id}/report`, r);
  }
if (/R249|per month|\/month|Pro plan/i.test(text(agents))) fail("agents: pricing is still shown");
if (agents && !/Free to use .*no paid plan/.test(text(agents)))
  fail('agents: no "Free to use ... no paid plan"');
if (/what would you pay|in beta/i.test(text(agents))) fail("agents: still asks what people would pay");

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
  `check-release: ${pages} pages (${areas} areas, ${clinicNotes} clinic notes, ${pilotData.length} suburb pages, branding ${brandingState?.on ? `on in ${brandedPages} pages` : "off"}, ${whatsapp} WhatsApp links) pass; sign-up ${signups ? `on (${signups} pages), responsible party named` : "off: no page collects email"}`,
);
