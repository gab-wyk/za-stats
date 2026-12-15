/**
 * Every Sprint 1 and Sprint 2 truth gate, in one place (Red Team Sprint 2, B1). This file is the single source
 * of truth for "what must hold before za-stats prints a page under an agent's name":
 *
 * - `tests/gates.test.ts` runs each gate here as its own test, so CI fails on any of them;
 * - `lib/branding.ts` runs the very same functions at build time, so a build in which any gate fails builds
 *   reports and packs with no agent branding, whatever path the deploy took;
 * - `tests/killswitch.test.ts` proves each gate can fail and turns branding off when it does, including the
 *   Red Team's own mutation ("...; break-ins are high" in the verdict).
 *
 * Each gate reads the data and the text functions through a `GateCtx`, so a test can swap one function or one
 * area's data for a broken one and watch the gate trip. A gate returns its failures (empty when it holds); a
 * gate that checked nothing fails too, so a gate can never pass by looking at an empty set.
 */
import { getIndex, getMeta, getPilots } from "./data";
import { schoolSummary } from "./extras";
import { areaFaq } from "./faq";
import { firstWithData } from "./format";
import { carNoteText, glanceTiles, visitorText } from "./glance";
import { PILOT_BANNED, pilotH1 } from "./pilots";
import { checkPresets } from "./presets";
import {
  finderPlacement,
  homeHighText,
  METROS,
  PRESETS,
  presetRank,
  rank,
  rankableRow,
  SHOWN,
  whyLeftOut,
} from "./finder";
import { agentProblem } from "./agent";
import { analysisView } from "./analysisview";
import { groups, rankLists } from "./rankings";
import { areaTopics, FEW_MURDERS_KF } from "./topics";
import { healthOutside, highlights, HEALTH_NOTE_KM } from "./report";
import * as scale from "./scale";
import {
  allStations,
  amenityKinds,
  changeWord,
  FRAGILE_TEXT,
  finderRows,
  getScorecards,
  schoolCounts,
  verdict,
} from "./scores";

export interface GateCtx {
  stations: ReturnType<typeof allStations>;
  cards: ReturnType<typeof getScorecards>;
  meta: ReturnType<typeof getMeta>;
  pilots: ReturnType<typeof getPilots>;
  index: ReturnType<typeof getIndex>;
  verdict: typeof verdict;
  glanceTiles: typeof glanceTiles;
  areaFaq: typeof areaFaq;
  schoolSummary: typeof schoolSummary;
  highlights: typeof highlights;
  healthOutside: typeof healthOutside;
  visitorText: typeof visitorText;
  carNoteText: typeof carNoteText;
  changeWord: typeof changeWord;
  firstWithData: typeof firstWithData;
  groups: typeof groups;
  rankLists: typeof rankLists;
  finderRows: typeof finderRows;
  areaTopics: typeof areaTopics;
  analysisView: typeof analysisView;
  finderPlacement: typeof finderPlacement;
  whyLeftOut: typeof whyLeftOut;
  agentProblem: typeof agentProblem;
}

/** The real data and the real text functions. */
export function defaultCtx(): GateCtx {
  return {
    stations: allStations(),
    cards: getScorecards(),
    meta: getMeta(),
    pilots: getPilots(),
    index: getIndex(),
    verdict,
    glanceTiles,
    areaFaq,
    schoolSummary,
    highlights,
    healthOutside,
    visitorText,
    carNoteText,
    changeWord,
    firstWithData,
    groups,
    rankLists,
    finderRows,
    areaTopics,
    analysisView,
    finderPlacement,
    whyLeftOut,
    agentProblem,
  };
}

export interface TruthGate {
  id: string;
  sprint: 1 | 2 | 3;
  name: string;
  /** The failures, each naming the area and what it says; empty when the gate holds. */
  check(ctx: GateCtx): string[];
}

// ---- helpers on the text a reader sees ----------------------------------------------------------------

/** "1,9×" -> 1.9, every ratio in a text. */
export const shownRatios = (text: string) =>
  [...text.matchAll(/([\d\s]+(?:,\d)?)×/g)].map((m) => Number(m[1]!.replace(/\s/g, "").replace(",", ".")));
const BELOW = /^(Well below|Below) the SA rate$/;
const METRO_DISTRICTS = new Set([
  "City of Cape Town District",
  "Johannesburg District",
  "eThekwini District",
  "Tshwane District",
  "Ekurhuleni District",
  "Nelson Mandela District",
  "Buffalo City District",
  "Mangaung District",
]);
const BIG_METROS = [
  "Cape Town",
  "Johannesburg",
  "Durban (eThekwini)",
  "Pretoria (Tshwane)",
  "Ekurhuleni (East Rand)",
];
const RESIDENT = ["murder", "rape", "assault-gbh"];
const VISITOR = ["theft-from-motor-vehicle", "robbery-aggravating", "carjacking"];

function rateOf(ctx: GateCtx, id: string, key: string) {
  const r = ctx.stations.get(id)?.analysis?.rates.find((x) => x.key === key);
  const v = r?.eb ?? r?.rate ?? null;
  return v === null || !r?.national ? null : { ratio: v / r.national, v, national: r.national };
}
const tile = (ctx: GateCtx, id: string, key: string) =>
  ctx.glanceTiles(ctx.stations.get(id)!, ctx.cards.get(id)!).find((t) => t.key === key)!;
const faqText = (ctx: GateCtx, id: string) =>
  ctx
    .areaFaq(ctx.stations.get(id)!, ctx.cards.get(id)!, [], ctx.meta.latest_year, 0, ctx.meta.area ?? null)
    .map((q) => q.a)
    .join(" ");
const gatedSchools = (n: { high: number; rated: number }) => n.high > 0 && n.rated * 2 <= n.high;
const rated = (ctx: GateCtx) => [...ctx.cards].filter(([, c]) => c.violent);
/** A gate that looked at nothing has not shown anything. */
const atLeast = (n: number, min: number, what: string) => (n >= min ? [] : [`checked only ${n} ${what}`]);

// ---- the gates ------------------------------------------------------------------------------------------

export const TRUTH_GATES: TruthGate[] = [
  // Sprint 1 (phase-1 judge ruling) ------------------------------------------------------------------------
  {
    id: "no-down-0",
    sprint: 1,
    name: 'never "down 0%": a change that rounds to nothing reads "about level"',
    check: (ctx) =>
      [
        [0.004, "about level"],
        [-0.004, "about level"],
        [0.06, "up 6%"],
        [-0.13, "down 13%"],
      ]
        .filter(([v, w]) => ctx.changeWord(v as number) !== w)
        .map(([v, w]) => `${v} reads "${ctx.changeWord(v as number)}", not "${w}"`),
  },
  {
    id: "schools-tile",
    sprint: 1,
    name: "schools gate: no schools rating where half or fewer of the high schools are NSC-rated",
    check: (ctx) => {
      const out: string[] = [];
      let withheld = 0;
      for (const [id, s] of ctx.stations) {
        if (!gatedSchools(schoolCounts(s))) continue;
        if (ctx.cards.get(id)!.schools) out.push(`${id} has a schools rating`);
        if (s.schools && tile(ctx, id, "schools").word !== "Not rated") out.push(`${id} tile reads a rating`);
        if ((s.schools?.matric?.schools ?? 0) >= scale.MIN_RATED_SCHOOLS) withheld++;
      }
      return [...out, ...atLeast(withheld, 1, "withheld schools tiles")];
    },
  },
  {
    id: "schools-compare",
    sprint: 1,
    name: "schools gate: no gated area's pass rate compared with the national one (page, report, FAQ)",
    check: (ctx) => {
      const out: string[] = [];
      let gated = 0;
      for (const [id, s] of ctx.stations) {
        if (!s.schools || !gatedSchools(schoolCounts(s)) || s.schools.matric?.pct == null) continue;
        gated++;
        const text = `${ctx.schoolSummary(s.name, s.schools, ctx.meta.area?.schools)} ${faqText(ctx, id)}`;
        if (/the national [\d,]+%|(above|below|about the same as) the national/.test(text))
          out.push(`${id} compares its pass rate`);
      }
      return [...out, ...atLeast(gated, 1, "gated areas")];
    },
  },
  {
    id: "schools-named",
    sprint: 1,
    name: "schools gate: Sandton, Douglasdale and Randburg read 'Not rated', with the IEB note",
    check: (ctx) =>
      ["sandton", "douglasdale", "randburg"]
        .filter((id) => {
          if (!ctx.stations.has(id)) return true;
          const t = tile(ctx, id, "schools");
          return t.word !== "Not rated" || !/IEB/.test(t.note ?? "");
        })
        .map((id) => `${id} schools tile is not "Not rated" with the IEB note`),
  },
  {
    id: "one-basis",
    sprint: 1,
    name: "one basis per year: the year before a quarterly-only year is on the quarterly basis everywhere",
    check: (ctx) => {
      if (ctx.meta.basis.latest !== "quarterly") return [];
      const out: string[] = [];
      const i = ctx.meta.years.indexOf(ctx.meta.previous_year!);
      for (const [id, s] of ctx.stations) {
        if (s.total_prev !== null && s.total_prev !== undefined && s.series[i] !== s.total_prev)
          out.push(`${id} chart ${s.series[i]} vs change base ${s.total_prev}`);
        for (const c of s.categories)
          if (c.prev !== null && c.prev !== undefined && c.series[i] !== c.prev) out.push(`${id} ${c.key}`);
      }
      const h = ctx.meta.national.headline as Record<string, { latest: number; previous: number }>;
      if (h.murder!.previous !== ctx.meta.national.murder[i]) out.push("national murder");
      return out;
    },
  },
  {
    id: "commercial-out",
    sprint: 1,
    name: "commercial crime out of the headline: every peak is the drawn series' own; Mmametlake shows no 1 379",
    check: (ctx) => {
      const out: string[] = [];
      for (const [id, s] of ctx.stations) {
        const drawn = s.series.filter((v): v is number => v !== null);
        if (s.peak && drawn.length && s.peak.total !== Math.max(...drawn))
          out.push(`${id} peak ${s.peak.total} is not on its chart (max ${Math.max(...drawn)})`);
      }
      const mm = ctx.stations.get("mmametlake");
      if (!mm) out.push("mmametlake missing");
      else if (mm.peak?.total === 1379 || mm.series.includes(1379)) out.push("mmametlake peak 1 379");
      const basis = (ctx.meta as { trend_basis?: { note?: string | null } }).trend_basis?.note;
      if (!/less commercial crime/.test(basis ?? "less commercial crime"))
        out.push("trend basis no longer excludes commercial crime");
      return out;
    },
  },
  {
    id: "openings-detected",
    sprint: 1,
    name: "station openings: detected, and Honeydew restarts after Cosmo City opened",
    check: (ctx) => {
      const o = ctx.meta.openings;
      if (!o) return ["no openings in meta"];
      return [
        ...atLeast(o.stations.length, 20, "opened stations"),
        ...(o.neighbours.includes("honeydew") ? [] : ["honeydew is not an opening neighbour"]),
      ];
    },
  },
  {
    id: "openings-rankings",
    sprint: 1,
    name: "station openings: no opening neighbour in a 'clearest fall' list",
    check: (ctx) => {
      const nb = new Set(ctx.meta.openings?.neighbours ?? []);
      const out: string[] = [];
      for (const g of ctx.groups())
        for (const l of ctx.rankLists(g.ids).filter((x) => x.key === "improving"))
          for (const r of l.rows) if (nb.has(r.s.id)) out.push(`${g.slug} ${r.s.id}`);
      return out;
    },
  },
  {
    id: "honeydew",
    sprint: 1,
    name: "station openings: Honeydew gives no fall measured from before Cosmo City opened",
    check: (ctx) => {
      const s = ctx.stations.get("honeydew");
      const c = ctx.cards.get("honeydew");
      if (!s || !c) return ["honeydew missing"];
      return /2016\/17|fell about/.test(`${c.direction?.detail ?? ""} ${ctx.verdict(s, c)}`)
        ? ["honeydew trend from 2016/17"]
        : [];
    },
  },
  {
    id: "from-semicolon",
    sprint: 1,
    name: "never prints 'from ;'",
    check: (ctx) => {
      const out: string[] = [];
      for (const [id, s] of ctx.stations) {
        const c = ctx.cards.get(id)!;
        if (/from ;|from \.|from $/.test(c.direction?.detail ?? "") || /from ;/.test(ctx.verdict(s, c)))
          out.push(id);
      }
      return out;
    },
  },
  {
    id: "no-flips",
    sprint: 1,
    name: "x-SA scale: no area moves from one side to the other against the old quintile words",
    check: (ctx) => {
      const out: string[] = [];
      for (const [id, c] of rated(ctx))
        for (const r of [c.violent!, c.property].filter(Boolean)) {
          const before = scale.quintileTone(r!.pct);
          if ((before === "good" && r!.tone === "poor") || (before === "poor" && r!.tone === "good"))
            out.push(`${id} ${before} -> ${r!.tone}`);
        }
      return out;
    },
  },
  {
    id: "metro-red",
    sprint: 1,
    name: "x-SA scale: at most 65% as many metro areas in red on violent crime as the quintile words",
    check: (ctx) => {
      const ok = new Set(
        ctx
          .finderRows()
          .filter((r) => r.ok)
          .map((r) => r.id),
      );
      const pool = rated(ctx).filter(
        ([id]) => ok.has(id) && METRO_DISTRICTS.has(ctx.stations.get(id)!.district),
      );
      const red = pool.filter(([, c]) => c.violent!.tone === "poor").length;
      const before = pool.filter(([, c]) => scale.quintileTone(c.violent!.pct) === "poor").length;
      return red <= Math.round(0.65 * before) ? [] : [`metro red ${red} > 65% of ${before}`];
    },
  },
  {
    id: "no-composite",
    sprint: 1,
    name: "no composite multiplier: every 'N×' in a note is one named crime's own ratio",
    check: (ctx) => {
      const out: string[] = [];
      for (const [id, c] of rated(ctx))
        for (const r of [c.violent!, c.property].filter(Boolean)) {
          const note = r!.note ?? "";
          if (!/^Recorded: /.test(note)) out.push(`${id}: ${note}`);
          const named = new Map((r!.ratios ?? []).map((x) => [x.label, scale.ratioText(x.ratio)]));
          for (const m of note.replace(/^Recorded: /, "").split(", ")) {
            const hit =
              /^(.+) ([\d\s,]+×)( the SA rate)?$/.exec(m) ?? /^(.+?) [\d\s]+ cases? \(([\d\s,]+×)\)$/.exec(m);
            if (hit && named.get(hit[1]!) !== hit[2]) out.push(`${id}: ${m}`);
          }
        }
      return out;
    },
  },
  {
    id: "murder-line",
    sprint: 1,
    name: "the murder line always on violent crime; both crimes on break-ins",
    check: (ctx) =>
      rated(ctx)
        .filter(
          ([, c]) =>
            !/^Recorded: murder /.test(c.violent!.note ?? "") ||
            (c.property && !/home burglary .*theft from cars/.test(c.property.note ?? "")),
        )
        .map(([id]) => id),
  },
  {
    id: "murder-guard",
    sprint: 1,
    name: "murder guard: never below 'About the SA rate' when the smoothed murder rate is above the national",
    check: (ctx) =>
      rated(ctx)
        .filter(([id, c]) => {
          const m = rateOf(ctx, id, "murder");
          return m && m.v > m.national && (c.violent!.band ?? 0) < 2;
        })
        .map(([id]) => id),
  },
  {
    id: "recorded-lines",
    sprint: 1,
    name: "says 'recorded', with the national and city positions as secondary lines",
    check: (ctx) =>
      rated(ctx)
        .filter(([id]) => {
          const t = tile(ctx, id, "violent");
          return (
            !/^Recorded/.test(t.note ?? "") ||
            !/Nationally: (worse|better) than/.test((t.lines ?? []).join(" "))
          );
        })
        .map(([id]) => id),
  },
  {
    id: "word-number",
    sprint: 1,
    name: "word and number agree: never 'below the SA rate' beside a shown ratio of 1.25× (tile, verdict, FAQ)",
    check: (ctx) => {
      const out: string[] = [];
      let checked = 0;
      for (const [id, s] of ctx.stations) {
        const c = ctx.cards.get(id)!;
        for (const key of ["violent", "property"] as const) {
          const t = tile(ctx, id, key);
          if (!BELOW.test(t.word)) continue;
          checked++;
          if (shownRatios(t.note ?? "").some((r) => r >= 1.25))
            out.push(`${id} ${key}: ${t.word}. ${t.note}`);
        }
        for (const sentence of [
          ...ctx.verdict(s, c).split(/(?<=\.) /),
          ...faqText(ctx, id).split(/(?<=\.) /),
        ])
          if (
            /(well )?below the SA rate per resident\./i.test(sentence) &&
            shownRatios(sentence).some((r) => r >= 1.25)
          )
            out.push(`${id}: ${sentence}`);
      }
      return [...out, ...atLeast(checked, 100, "'below' tiles")];
    },
  },
  {
    id: "breakins-below",
    sprint: 1,
    name: "break-ins never 'below the SA rate' where home burglary is at or above it",
    check: (ctx) => {
      const out: string[] = [];
      for (const [id] of ctx.stations) {
        const t = tile(ctx, id, "property");
        if (!BELOW.test(t.word)) continue;
        const b = /home burglary ([\d\s]+(?:,\d)?)×/.exec(t.note ?? "");
        if (b && Number(b[1]!.replace(/\s/g, "").replace(",", ".")) >= 1) out.push(`${id}: ${t.note}`);
        const r = rateOf(ctx, id, "burglary-residential");
        if (r && r.ratio >= 0.95) out.push(`${id}: smoothed home burglary ${r.ratio.toFixed(2)}`);
      }
      return out;
    },
  },
  {
    id: "breakins-high",
    sprint: 1,
    name: "never calls break-ins high where the home burglary it shows is below the SA rate",
    check: (ctx) => {
      const out: string[] = [];
      let below = 0;
      for (const [id, s] of ctx.stations) {
        const c = ctx.cards.get(id)!;
        const b = rateOf(ctx, id, "burglary-residential");
        if (!b || !c.property || b.ratio >= 1) continue;
        below++;
        const v = ctx.verdict(s, c);
        if (/(high|above)[^.;]*(break-ins|burglary)|(break-ins|burglary)[^.;]*\b(high|above)\b/i.test(v))
          out.push(`${id}: ${v}`);
        if (!/home burglary is /.test(v)) out.push(`${id}: no home burglary figure in "${v}"`);
        const shown = /home burglary is ([\d\s]+(?:,\d)?)×/.exec(v);
        if (shown && Number(shown[1]!.replace(/\s/g, "").replace(",", ".")) > 1) out.push(`${id}: ${v}`);
        const t = tile(ctx, id, "property");
        if (/above/i.test(t.word)) {
          const car = /theft from cars ([\d\s]+(?:,\d)?)×/.exec(t.note ?? "");
          if (!car || Number(car[1]!.replace(/\s/g, "").replace(",", ".")) < 1.25)
            out.push(`${id}: ${t.word}. ${t.note}`);
        }
      }
      return [...out, ...atLeast(below, 1, "areas with home burglary below the SA rate")];
    },
  },
  {
    id: "visitor-rule",
    sprint: 1,
    name: "every area that meets the visitor rule has its caveat, and no other (rule re-implemented here)",
    check: (ctx) => {
      const out: string[] = [];
      for (const [id, c] of rated(ctx)) {
        const s = ctx.stations.get(id)!;
        const resident = Math.max(0, ...RESIDENT.map((k) => rateOf(ctx, id, k)?.ratio ?? 0));
        const hot = VISITOR.some((k) => {
          const r = rateOf(ctx, id, k);
          const count = s.categories.find((x) => x.key === k)?.count ?? 0;
          return r !== null && r.ratio >= 5 && count >= 10 && r.ratio >= 4 * resident;
        });
        const light =
          (s.lights?.percentile_5km ?? 0) >= 80 && (s.area?.density_pct ?? 100) < 60 && resident < 2;
        const want = Boolean(c.status.nonres || hot || light);
        if (c.visitorCaveat !== want) out.push(`${id} caveat ${c.visitorCaveat}, rule says ${want}`);
      }
      return out;
    },
  },
  {
    id: "visitor-resident",
    sprint: 1,
    name: "the visitor caveat never softens crime residents bear (murder, rape, assault, home burglary)",
    check: (ctx) => {
      const out: string[] = [];
      for (const [id, c] of ctx.cards) {
        if (c.visitor?.kind !== "ratio") continue;
        if (!VISITOR.includes(c.visitor.crime.key)) out.push(`${id} caveat on ${c.visitor.crime.key}`);
        if (c.visitor.crime.ratio < 4 * c.visitor.resident) out.push(`${id} contrast below 4`);
        if (/the ratings read higher/.test(ctx.visitorText(ctx.stations.get(id)!.name, c.visitor)))
          out.push(`${id} says the ratings read higher`);
      }
      return out;
    },
  },
  {
    id: "townships",
    sprint: 1,
    name: "dense townships with high murder carry no visitor caveat (page, report, compare, FAQ)",
    check: (ctx) =>
      ["philippi-east", "philippi", "new-brighton", "kwazakele", "lingelethu-west"].filter((id) => {
        const s = ctx.stations.get(id);
        const c = ctx.cards.get(id);
        if (!s || !c) return true;
        return (
          c.visitorCaveat ||
          /risk to residents|visitors, workers and shoppers/.test(`${ctx.verdict(s, c)} ${faqText(ctx, id)}`)
        );
      }),
  },
  {
    id: "no-clinic-at-hand",
    sprint: 1,
    name: "never says clinics are at hand where none are mapped (verdict, report)",
    check: (ctx) => {
      const out: string[] = [];
      for (const [id, s] of ctx.stations) {
        const h = s.amenities?.counts.find((x) => x.key === "health");
        if (!h || h.in_area + h.near > 0) continue;
        const c = ctx.cards.get(id)!;
        const { good } = ctx.highlights(c, [], 4, amenityKinds(s));
        if (/clinic/i.test(ctx.verdict(s, c)) || /clinic/i.test(good.map((g) => g.text).join(" ")))
          out.push(id);
      }
      return out;
    },
  },
  {
    id: "hospitals",
    sprint: 1,
    name: "names only hospitals as hospitals",
    check: (ctx) =>
      [...ctx.stations]
        .filter(([, s]) => {
          const h = s.access?.find((a) => a.key === "hospital");
          return (
            h?.name &&
            /^(?!.*(hospital|medi[- ]?clinic|netcare|^life\b|\barwyp\b|\bcarstenhof\b)).*\b(clinic|health cent(re|er)|chc)\b/i.test(
              h.name,
            )
          );
        })
        .map(([id, s]) => `${id}: ${s.access?.find((a) => a.key === "hospital")?.name}`),
  },
  {
    id: "covid",
    sprint: 1,
    name: "names no COVID-19 test site as a clinic",
    check: (ctx) =>
      [...ctx.stations]
        .filter(([, s]) => /covid|testing/i.test(s.living?.clinics?.nearest ?? ""))
        .map(([id]) => id),
  },
  {
    id: "trend-window",
    sprint: 1,
    name: "every change in the trend line gives its window",
    check: (ctx) => {
      const out: string[] = [];
      for (const [id, c] of ctx.cards) {
        const d = c.direction?.detail ?? "";
        for (const m of d.matchAll(/\b(up|down) \d+%( in| on)? ?([^,;.]*)/g))
          if (!/\d{4}/.test(m[3] ?? "")) out.push(`${id}: ${d}`);
      }
      return out;
    },
  },
  {
    id: "presets",
    sprint: 1,
    name: "every finder preset is offered, every area it lists satisfies its blurb, 3+ in each big metro",
    check: (ctx) => {
      const out: string[] = [];
      for (const c of checkPresets(PRESETS, ctx.finderRows())) {
        if (c.failures.length) out.push(`${c.preset.key} lists ${c.failures.slice(0, 3).join(", ")}`);
        for (const m of BIG_METROS) if ((c.listed.get(m) ?? 0) < 3) out.push(`${c.preset.key} in ${m}`);
      }
      return out;
    },
  },
  {
    id: "a1-sea-point",
    sprint: 1,
    name: "A1 Sea Point: violent below the SA rate, murder as cases, break-ins named separately, caveat",
    check: (ctx) => {
      const c = ctx.cards.get("sea-point");
      if (!c?.violent || !c.property) return ["sea-point not rated"];
      const r = (k: string) => scale.ratioText(rateOf(ctx, "sea-point", k)!.ratio);
      const out: string[] = [];
      if (!/^Recorded: murder /.test(c.violent.note ?? "")) out.push(`violent note ${c.violent.note}`);
      if (
        c.property.note !==
        `Recorded: home burglary ${r("burglary-residential")}, theft from cars ${r("theft-from-motor-vehicle")} the SA rate`
      )
        out.push(`property note ${c.property.note}`);
      if (!c.visitorCaveat) out.push("no caveat");
      if (ctx.meta.latest_year === "2025/26") {
        if (c.violent.word !== "Below the SA rate") out.push(`word ${c.violent.word}`);
        if (!/^Recorded: murder \d+ cases?/.test(c.violent.note ?? "")) out.push("murder not as cases");
        if (!/^Recorded: home burglary 1,9×, theft from cars 3\d× the SA rate$/.test(c.property.note ?? ""))
          out.push(`golden property note ${c.property.note}`);
      }
      return out;
    },
  },
  {
    id: "a3-bramley",
    sprint: 1,
    name: "A3 Bramley, Sandton, Randburg: different per-crime lines, each with the visitor caveat",
    check: (ctx) => {
      const ids = ["bramley", "sandton", "randburg"];
      const out: string[] = [];
      if (new Set(ids.map((id) => ctx.cards.get(id)?.violent?.note)).size !== 3)
        out.push("notes not distinct");
      for (const id of ids) if (!ctx.cards.get(id)?.visitorCaveat) out.push(`${id} no caveat`);
      if (ctx.meta.latest_year === "2025/26") {
        const want: Record<string, string> = {
          bramley: "Well above the SA rate",
          sandton: "Above the SA rate",
          randburg: "Well above the SA rate",
        };
        for (const id of ids)
          if (ctx.cards.get(id)?.violent?.word !== want[id])
            out.push(`${id} reads ${ctx.cards.get(id)?.violent?.word}`);
      }
      return out;
    },
  },
  {
    id: "b1-bramley-report",
    sprint: 1,
    name: "B1 Bramley report: no clinic or carjacking contradiction",
    check: (ctx) => {
      const s = ctx.stations.get("bramley");
      const c = ctx.cards.get("bramley");
      if (!s || !c) return ["bramley missing"];
      const { good, watch } = ctx.highlights(c, [], 4, amenityKinds(s));
      return /clinic/i.test([...good, ...watch].map((g) => g.text).join(" ")) ||
        /clinic/i.test(ctx.verdict(s, c))
        ? ["bramley report says clinic"]
        : [];
    },
  },

  // Sprint 2 (Sprint 1 judge follow-ups F1-F6, the suburb pilot) --------------------------------------------
  {
    id: "f1-clinic",
    sprint: 2,
    name: "F1: every 'Clinics and hospitals 0' beside a clinic within 5 km is reconciled (Bramley named)",
    check: (ctx) => {
      const out: string[] = [];
      let n = 0;
      for (const [id, s] of ctx.stations) {
        const h = s.amenities?.counts.find((c) => c.key === "health");
        const cl = s.living?.clinics;
        if (!h || h.in_area > 0 || !cl?.nearest || cl.nearest_km === null || cl.nearest_km > HEALTH_NOTE_KM)
          continue;
        n++;
        if (!(ctx.healthOutside(s) ?? "").includes(cl.nearest))
          out.push(`${id}: no line naming ${cl.nearest}`);
      }
      const b = ctx.stations.get("bramley");
      if (
        !b ||
        !/Masakhane Clinic, is under 1 km from the centre, outside the area/.test(ctx.healthOutside(b) ?? "")
      )
        out.push("bramley line");
      return [...out, ...atLeast(n, 3, "areas with a clinic outside")];
    },
  },
  {
    id: "f1-double-count",
    sprint: 2,
    name: "F1: no total counts an amenity twice (near is a subset of in_area)",
    check: (ctx) => {
      const out: string[] = [];
      for (const [id, s] of ctx.stations)
        for (const c of s.amenities?.counts ?? []) if (c.near > c.in_area) out.push(`${id} ${c.key}`);
      const s = ctx.stations.get("bramley");
      if (s?.amenities) {
        const total = s.amenities.counts
          .filter((c) => c.key !== "schools")
          .reduce((a, c) => a + c.in_area, 0);
        const v = ctx.verdict(s, ctx.cards.get("bramley")!);
        if (/are mapped in Bramley/.test(v) && !v.includes(`${total} are mapped in Bramley`))
          out.push(`bramley: ${v}`);
      }
      return out;
    },
  },
  {
    id: "f2-car-note",
    sprint: 2,
    name: "F2: the theft-from-cars note on the six town centres, no township, never with the caveat",
    check: (ctx) => {
      const got = [...ctx.cards].filter(([, c]) => c.carNote).map(([id]) => id);
      const out: string[] = [];
      for (const id of ["point", "brixton", "potchefstroom", "madeira", "kroonstad", "kimberley"])
        if (!got.includes(id)) out.push(`${id} has no note`);
      for (const id of ["philippi-east", "philippi", "new-brighton", "kwazakele", "lingelethu-west"])
        if (got.includes(id)) out.push(`${id} has the note`);
      for (const id of got) {
        const c = ctx.cards.get(id)!;
        if (c.visitorCaveat) out.push(`${id} note with caveat`);
        const text = ctx.carNoteText(ctx.stations.get(id)!.name, c.carNote!);
        if (
          /risk to residents|visitors, workers and shoppers|the ratings/.test(text) ||
          !/Nothing else is discounted/.test(text)
        )
          out.push(`${id}: ${text}`);
      }
      return out;
    },
  },
  {
    id: "f3-first-year",
    sprint: 2,
    name: "F3: every trend chart starts at a year with a figure",
    check: (ctx) =>
      [...ctx.stations]
        .filter(([, s]) => s.series.some((v) => v !== null) && s.series[ctx.firstWithData(s.series)] === null)
        .map(([id]) => id),
  },
  {
    id: "f4-fragile",
    sprint: 2,
    name: "F4: a trend label within 0.01 of the cut-off is marked fragile, on the tile and in 'clearest fall'",
    check: (ctx) => {
      const out: string[] = [];
      for (const [id, s] of ctx.stations) {
        const tr = s.analysis?.trends.find((x) => x.key === "total");
        const q = tr?.q ?? tr?.p;
        if (!tr || q === null || q === undefined) continue;
        if (Boolean(tr.fragile) !== Math.abs(q - 0.05) <= 0.01)
          out.push(`${id} q=${q} fragile=${tr.fragile}`);
      }
      for (const g of ctx.groups())
        for (const l of ctx.rankLists(g.ids).filter((x) => x.key === "improving"))
          for (const row of l.rows) {
            const tr = row.s.analysis?.trends.find((x) => x.key === "total");
            if (tr?.fragile && !/borderline/.test(row.value)) out.push(`${g.slug} ${row.s.id}`);
          }
      const r = ctx.cards.get("rondebosch")?.direction?.detail ?? "";
      if (!r.includes(FRAGILE_TEXT)) out.push("rondebosch");
      return out;
    },
  },
  {
    id: "f5-about",
    sprint: 2,
    name: "F5: no 'About the SA rate' beside murder at 1,5× or any shown crime at 2× unless the word leads with it",
    check: (ctx) => {
      const out: string[] = [];
      let about = 0;
      for (const [id, c] of rated(ctx))
        for (const key of ["violent", "property"] as const) {
          const r = c[key];
          if (!r || r.band !== 2) continue;
          about++;
          const t = tile(ctx, id, key);
          // Read from the note a reader sees: "murder 2,1×", "murder 6 cases (1,8×)", "assault 3,6×",
          // "murder 3 cases (too few cases to compare reliably)" carries no ratio and is skipped.
          const items = (t.note ?? "")
            .replace(/^Recorded: /, "")
            .replace(/ the SA rate$/, "")
            .split(", ")
            .map((m) => /^(.+?) (?:[\d\s]+ cases? \()?([\d\s,]+)×\)?$/.exec(m))
            .filter((m): m is RegExpExecArray => Boolean(m))
            .map((m) => ({ label: m[1]!, ratio: Number(m[2]!.replace(/\s/g, "").replace(",", ".")) }));
          const high = items.filter((x) => (x.label === "murder" && x.ratio >= 1.5) || x.ratio >= 2);
          if (!high.length) {
            if (t.word !== "About the SA rate")
              out.push(`${id} ${key}: "${t.word}" with nothing to lead with`);
            continue;
          }
          const lead = /^About the SA rate, but (.+?) ([\d\s,]+×)$/.exec(t.word);
          if (!lead || !high.some((x) => x.label === lead[1]))
            out.push(`${id} ${key}: "${t.word}" beside ${t.note}`);
          // Murder at 1,5× or more is the one an About word must lead with.
          if (lead && high.some((x) => x.label === "murder" && x.ratio >= 1.5) && lead[1] !== "murder")
            out.push(`${id} ${key}: leads with ${lead[1]}, not murder`);
        }
      // One unit for murder on every tile: a ratio, with the count first where there are few cases.
      for (const [id, c] of rated(ctx))
        if (
          !/^Recorded: murder (?:(?:[\d\s]+ cases? \()?[\d\s,]+×|[0-4] cases? \(too few cases to compare reliably\))/.test(
            c.violent!.note ?? "",
          )
        )
          out.push(`${id}: murder without a ratio, ${c.violent!.note}`);
      if (ctx.meta.latest_year === "2025/26") {
        // The Red Team's cases: Steenberg (murder 2,1×) and Punzana (1,8×) lead with murder; Beacon Bay
        // (0,6×) reads plain About; the two Buffalo City areas can be set side by side on murder.
        for (const id of ["steenberg", "punzana"])
          if (!/^About the SA rate, but murder /.test(ctx.cards.get(id)?.violent?.word ?? ""))
            out.push(`${id} reads ${ctx.cards.get(id)?.violent?.word}`);
        if (ctx.cards.get("beacon-bay")?.violent?.word !== "About the SA rate")
          out.push(`beacon-bay reads ${ctx.cards.get("beacon-bay")?.violent?.word}`);
      }
      return [...out, ...atLeast(about, 100, "About tiles")];
    },
  },
  {
    id: "f6-murder-basis",
    sprint: 2,
    name: "F6: no verdict sets a murder count against a national rate",
    check: (ctx) =>
      [...ctx.stations]
        .filter(([id, s]) => {
          const v = ctx.verdict(s, ctx.cards.get(id)!);
          return (
            /\d+ cases?( in \d{4}\/\d{2})?, against [\d,]+ per 100 000/.test(v) ||
            /recorded in [^.;]*; the national rate is/.test(v)
          );
        })
        .map(([id]) => id),
  },
  {
    id: "pilot-pages",
    sprint: 2,
    name: "suburb pilot: at most 50 pages, one per precinct, never 'safe', specific facts, rated precinct",
    check: (ctx) => {
      const out: string[] = [];
      const p = ctx.pilots;
      if (!p.length) out.push("no pilot pages");
      if (p.length > 50) out.push(`${p.length} pages`);
      if (new Set(p.map((x) => x.station_id)).size !== p.length) out.push("two pages for one precinct");
      const name = (id: string) => ctx.index.find((r) => r.id === id)?.name ?? id;
      for (const x of p) {
        if (PILOT_BANNED.test(pilotH1(x, name(x.station_id)))) out.push(`${x.slug} H1`);
        if (!x.schools.length || x.amenities.length < 3 || !x.stations.length) out.push(`${x.slug} thin`);
        if (ctx.cards.get(x.station_id)?.status.status !== "ok") out.push(`${x.slug} unrated precinct`);
        const listed = (x as { named_places?: string[][] }).named_places ?? [];
        if (listed.length !== x.named || x.named < 4) out.push(`${x.slug} counts ${x.named}`);
        if (listed.flat().some((n) => /entrance|gate/i.test(n))) out.push(`${x.slug} counts an entrance`);
        if (x.spans?.length && x.spans[0]!.id !== x.station_id) out.push(`${x.slug} mostly elsewhere`);
      }
      return out;
    },
  },
  {
    id: "pilot-bryanston",
    sprint: 2,
    name: "A2: Bryanston has a page, for Randburg, naming Sandton and Douglasdale too",
    check: (ctx) => {
      const b = ctx.pilots.find((x) => x.slug === "bryanston");
      if (!b) return ["no Bryanston page"];
      return [
        ...(b.station_id === "randburg" ? [] : [`for ${b.station_id}`]),
        ...["sandton", "douglasdale"].filter((id) => !b.also.includes(id)).map((id) => `does not name ${id}`),
      ];
    },
  },

  // Sprint 3 (Sprint 2 judge follow-ups F7-F9, the finder back-fill) -----------------------------------------
  {
    id: "f9-murder-estimate",
    sprint: 3,
    name: "F9: a murder figure from 0 to 4 cases is a count with plain words, never a ratio, rate or rank (tile, word, verdict, FAQ, key figure, ratio chart, lede)",
    check: (ctx) => {
      const out: string[] = [];
      let few = 0;
      const plain = "too few cases to compare reliably";
      for (const [id, c] of rated(ctx)) {
        const s = ctx.stations.get(id)!;
        const count = s.categories.find((x) => x.key === "murder")?.count ?? null;
        const t = tile(ctx, id, "violent");
        // Every text a reader sees on the page, the report and the embed for this area.
        const text = [t.word, t.note ?? "", ctx.verdict(s, c), faqText(ctx, id)].join(" ");
        // A small count beside a bare ratio reads "no murders, at the SA rate" (the judge's Hamburg case).
        const bare = /murder [0-4] cases? \([\d\s,]+×\)/.exec(text);
        if (bare) out.push(`${id}: "${bare[0]}"`);
        if (count === null || count >= scale.MURDER_EST_BELOW) {
          if (/too few cases to compare/.test(text)) out.push(`${id}: ${count} murders labelled too few`);
          continue;
        }
        few++;
        if (!new RegExp(`^Recorded: murder ${count} cases? \\(${plain}\\)`).test(t.note ?? ""))
          out.push(`${id}: ${count} murders, note "${t.note}"`);
        // Never a ratio from 0 to 4 cases: not in the word, the verdict or the FAQ either.
        if (/, but murder /.test(t.word)) out.push(`${id}: word "${t.word}" on ${count} murders`);
        if (/but murder is /.test(ctx.verdict(s, c)))
          out.push(`${id}: verdict leads with murder on ${count} cases`);
        // The key figure and the ratio chart (lib/topics.ts, RatioBars): the count with the plain words, no
        // percentile ("Worse than 70% of areas") and no ratio bar ("Murder ≈1×").
        const topics = ctx.areaTopics(s);
        const kf = topics.safetyNums.find((k) => /^Murders in /.test(k.label));
        if (kf && (kf.dist || kf.note !== FEW_MURDERS_KF))
          out.push(`${id}: murder key figure ${JSON.stringify(kf)}`);
        const bar = topics.ratioRows.find((r) => r.label === "Murder");
        if (bar && !bar.few) out.push(`${id}: murder drawn as a ratio bar on ${count} cases`);
        if (topics.below.some((r) => r.key === "murder")) out.push(`${id}: lede calls ${count} murders low`);
      }
      return [...out, ...atLeast(few, 50, "areas with 0 to 4 murders")];
    },
  },
  {
    id: "finder-backfill",
    sprint: 3,
    name: "finder back-fill: lived-in business districts are in the finder with their caveat; harbours and airports never (rule re-implemented here)",
    check: (ctx) => {
      const out: string[] = [];
      const rows = new Map(ctx.finderRows().map((r) => [r.id, r]));
      let back = 0;
      for (const [id, s] of ctx.stations) {
        const c = ctx.cards.get(id)!;
        const r = rows.get(id);
        if (!r) {
          out.push(`${id} has no finder row`);
          continue;
        }
        const nonres = c.status.nonres;
        const pop = s.area?.population ?? 0;
        const want =
          c.status.status === "ok" &&
          pop >= 5000 &&
          (nonres === null ||
            ((nonres === "cbd" || nonres === "commercial") && (s.area?.density_pct ?? -1) >= 50));
        if (Boolean(r.ok) !== want) out.push(`${id} ok ${r.ok}, the rule says ${want}`);
        if ((nonres === "port" || nonres === "airport") && r.ok) out.push(`${id}: a ${nonres} in the finder`);
        if (r.ok && nonres) back++;
        // Every result with a caveat carries it, in the area page's own words.
        const text = c.visitorCaveat && c.visitor ? ctx.visitorText(s.name, c.visitor) : null;
        if ((r.caveat ?? null) !== text) out.push(`${id}: finder caveat "${r.caveat}" is not the page's`);
        if (r.ok && nonres && !r.caveat) out.push(`${id}: back in the finder without its caveat`);
      }
      for (const id of ["sandton", "bramley", "randburg", "brooklyn"])
        if (!rows.get(id)?.ok) out.push(`${id} is not in the finder`);
      // Ranked lists: a business district only in a "Best for" list, and with its caveat under it.
      const persona = new Set(PRESETS.map((p) => p.key));
      for (const g of ctx.groups())
        for (const l of ctx.rankLists(g.ids))
          for (const row of l.rows) {
            const c = ctx.cards.get(row.s.id)!;
            if (c.status.nonres && !persona.has(l.key)) out.push(`${g.slug} ${l.key} lists ${row.s.id}`);
            if (c.visitorCaveat && !row.caveat) out.push(`${g.slug} ${l.key} ${row.s.id} without its caveat`);
          }
      return [...out, ...atLeast(back, 4, "business districts back in the finder")];
    },
  },
  {
    id: "visitor-scope",
    sprint: 3,
    name: "business-district caveat names only street crimes and never discounts home burglary, murder, rape or assault; no preset lists a business district with one of those at 2× the SA rate or more; finder chips carry the tile's word (rule re-implemented here)",
    check: (ctx) => {
      const out: string[] = [];
      const HOME = ["murder", "rape", "assault-gbh", "burglary-residential"];
      const homeHigh = (id: string) => {
        const c = ctx.cards.get(id)!;
        return [...(c.violent?.ratios ?? []), ...(c.property?.ratios ?? [])].filter(
          (x) =>
            HOME.includes(x.key) &&
            x.ratio >= 2 &&
            (x.count === null || x.count >= (x.key === "murder" ? 5 : 10)),
        );
      };
      let caveats = 0;
      const rows = ctx.finderRows();
      for (const r of rows) {
        const c = ctx.cards.get(r.id)!;
        if (r.caveat && c.visitor?.kind !== "ratio") {
          caveats++;
          // The Red Team's case: "the ratings read higher than the risk to residents" beside home burglary 3,9×.
          if (/the ratings read higher/.test(r.caveat)) out.push(`${r.id}: a blanket caveat, "${r.caveat}"`);
          if (!/Home burglary, murder, rape and assault are not discounted\./.test(r.caveat))
            out.push(`${r.id}: caveat does not say which crimes it does not discount`);
        }
        if ((r.vword ?? null) !== (c.violent?.word ?? null))
          out.push(`${r.id}: finder chip "${r.vword}" is not the tile's "${c.violent?.word}"`);
      }
      const persona = new Set(PRESETS.map((p) => p.key));
      for (const g of ctx.groups())
        for (const l of ctx.rankLists(g.ids)) {
          if (!persona.has(l.key)) continue;
          for (const row of l.rows)
            if (ctx.cards.get(row.s.id)!.status.nonres && homeHigh(row.s.id).length)
              out.push(
                `${g.slug} ${l.key} lists ${row.s.id} with ${homeHigh(row.s.id)[0]!.label} at 2× or more`,
              );
        }
      for (const p of PRESETS)
        for (const x of rank(rows, p.weights, 5000, p.floors))
          if (ctx.cards.get(x.r.id)!.status.nonres && homeHigh(x.r.id).length)
            out.push(`${p.key} preset ranks ${x.r.id} with ${homeHigh(x.r.id)[0]!.label} at 2× or more`);
      // Pretoria Central's chip names its armed robbery, as its tile does.
      const pc = rows.find((r) => r.id === "pretoria-central");
      if (pc && ctx.meta.latest_year === "2025/26" && !/, but /.test(pc.vword ?? ""))
        out.push(`pretoria-central chip reads "${pc.vword}"`);
      return [...out, ...atLeast(caveats, 10, "business-district and night-light caveats")];
    },
  },
  // Final pass (judge round 3 follow-ups J1, J2, the finder's "why", the rank-word nit) ------------------------
  {
    id: "j1-district-placement",
    sprint: 3,
    name: "J1: a business district's page says what the finder does with it: in the finder when it is, out of presets only when a crime residents bear at home is 2× the SA rate (matches FinderRow.ok and the presets' own rankings)",
    check: (ctx) => {
      const out: string[] = [];
      const rows = ctx.finderRows();
      const byId = new Map(rows.map((r) => [r.id, r]));
      // Where each area is listed by any preset, in its own metro or province, as the finder ranks them.
      const inPreset = new Set<string>();
      const places = [
        ...METROS.map((m) => rows.filter((r) => r.district === m.district)),
        ...[...new Set(rows.map((r) => r.province))].map((p) => rows.filter((r) => r.province === p)),
      ];
      for (const pool of places)
        for (const p of PRESETS) for (const x of presetRank(pool, p.weights, p)) inPreset.add(x.r.id);
      let checked = 0;
      for (const [id, c] of ctx.cards) {
        if (!c.status.nonres || !c.visitor) continue;
        const r = byId.get(id);
        const text = ctx.finderPlacement(r);
        checked++;
        const saysOut = /left out of the crime rankings and the area finder/.test(text);
        if (Boolean(r?.ok) === saysOut) out.push(`${id}: finder ok ${r?.ok}, page says "${text}"`);
        if (r?.ok && !/is in the area finder/.test(text))
          out.push(`${id}: in the finder, page says "${text}"`);
        const saysNoPreset = /out of the crime rankings and of the finder's presets/.test(text);
        if (r?.ok && Boolean(r.homeHigh) !== saysNoPreset)
          out.push(`${id}: home crime ${r.homeHigh}, page says "${text}"`);
        if (r?.homeHigh && saysNoPreset && !text.includes(homeHighText(r.homeHigh)))
          out.push(`${id}: page does not name ${r.homeHigh}`);
        if (saysNoPreset && inPreset.has(id)) out.push(`${id}: page says no preset, but a preset lists it`);
        if (/left out of rankings and the finder/.test(text)) out.push(`${id}: the old sentence, "${text}"`);
      }
      // Pretoria Central is in "Best for retirees"; Sandton is out of every preset for its home burglary.
      if (ctx.meta.latest_year === "2025/26") {
        if (!/can appear in its presets/.test(ctx.finderPlacement(byId.get("pretoria-central"))))
          out.push(`pretoria-central: "${ctx.finderPlacement(byId.get("pretoria-central"))}"`);
        if (!/because home burglary is 2,4× the SA rate/.test(ctx.finderPlacement(byId.get("sandton"))))
          out.push(`sandton: "${ctx.finderPlacement(byId.get("sandton"))}"`);
      }
      return [...out, ...atLeast(checked, 10, "business-district pages")];
    },
  },
  {
    id: "finder-why",
    sprint: 3,
    name: 'finder: when a preset leaves out a business district of the chosen city, a line under the results says why ("Sandton is left out of Families because home burglary is 2,4× the SA rate")',
    check: (ctx) => {
      const out: string[] = [];
      const rows = ctx.finderRows();
      let lines = 0;
      for (const m of METROS) {
        const pool = rows.filter((r) => r.district === m.district);
        for (const p of PRESETS) {
          const all = presetRank(pool, p.weights, p);
          const shown = new Set(all.slice(0, SHOWN).map((x) => x.r.id));
          const why = new Map(ctx.whyLeftOut(pool, p, all).map((l) => [l.id, l.text]));
          for (const r of pool) {
            const missing = (r.nonres ?? null) !== null && rankableRow(r) && !shown.has(r.id);
            const t = why.get(r.id);
            if (missing && !t) out.push(`${m.slug} ${p.key}: ${r.id} is left out with no reason given`);
            if (!missing && t) out.push(`${m.slug} ${p.key}: a reason for ${r.id}, which is listed: "${t}"`);
            if (!t) continue;
            lines++;
            if (!t.startsWith(r.name)) out.push(`${m.slug} ${p.key}: "${t}" does not name ${r.name}`);
            if (r.homeHigh && !all.some((x) => x.r.id === r.id) && !t.includes(homeHighText(r.homeHigh)))
              out.push(`${m.slug} ${p.key}: ${r.id} left out for ${r.homeHigh}, line says "${t}"`);
          }
        }
      }
      if (ctx.meta.latest_year === "2025/26") {
        const jhb = rows.filter((r) => r.district === "Johannesburg District");
        const fam = PRESETS.find((p) => p.key === "families")!;
        const t = ctx.whyLeftOut(jhb, fam, presetRank(jhb, fam.weights, fam)).find((l) => l.id === "sandton");
        if (t?.text !== "Sandton is left out of Families because home burglary is 2,4× the SA rate.")
          out.push(`johannesburg families sandton: "${t?.text}"`);
      }
      return [...out, ...atLeast(lines, 10, "why-not lines")];
    },
  },
  {
    id: "j2-analysis-murder",
    sprint: 3,
    name: "J2: the 'What the numbers say' section gives 0 to 4 murders as a count with plain words: no peer murder rank, no actual-vs-expected ratio, no smoothed rate for this area or a similar area with too few cases, no murder hotspot",
    check: (ctx) => {
      const out: string[] = [];
      const plain = /^\d+ cases?: too few cases to compare reliably$/;
      const murders = (id: string) =>
        ctx.stations.get(id)?.analysis?.rates.find((r) => r.key === "murder")?.count ?? null;
      let few = 0;
      let peers = 0;
      let ranked = 0;
      for (const [id, s] of ctx.stations) {
        const v = ctx.analysisView(s);
        if (!v || !s.analysis) continue;
        const count = murders(id);
        const isFew = count !== null && count < scale.MURDER_EST_BELOW;
        if (v.few !== isFew) out.push(`${id}: ${count} murders, view few ${v.few}`);
        // Each similar area by its own count, which must be the count on its own page.
        (s.analysis.peers?.areas ?? []).forEach((p, i) => {
          const cell = v.peerMurder[i]!;
          if ((p.murder_count ?? null) !== murders(p.id))
            out.push(`${id}: peer ${p.id} murder count ${p.murder_count}, its page ${murders(p.id)}`);
          if (
            p.murder_count !== null &&
            p.murder_count !== undefined &&
            p.murder_count < scale.MURDER_EST_BELOW
          ) {
            peers++;
            if (cell.rate !== null || !plain.test(cell.note ?? ""))
              out.push(`${id}: peer ${p.id} (${p.murder_count} murders) shows ${JSON.stringify(cell)}`);
          }
        });
        if (!isFew) {
          if (v.standing.murder) ranked++;
          continue;
        }
        few++;
        if (v.standing.murder)
          out.push(`${id}: ranks ${v.standing.murder.rank} of ${v.standing.murder.of} on ${count} murders`);
        const e = v.expected.find((x) => x.key === "murder");
        if (e && (!e.few || e.ratio !== null))
          out.push(`${id}: actual vs expected ratio on ${count} murders`);
        if (v.ownMurder.rate !== null || !plain.test(v.ownMurder.note ?? ""))
          out.push(`${id}: own murder cell ${JSON.stringify(v.ownMurder)}`);
        if (!plain.test(v.rateNote("murder", count) ?? "")) out.push(`${id}: rate row has no plain words`);
        if (v.clusters.some((c) => c.key === "murder"))
          out.push(`${id}: a murder hotspot from ${count} murders`);
        for (const f of s.analysis.findings)
          if (/murder rate is|^Murder: /.test(f.text)) out.push(`${id}: finding "${f.text}"`);
      }
      return [
        ...out,
        ...atLeast(few, 50, "areas with 0 to 4 murders"),
        ...atLeast(peers, 100, "similar areas with 0 to 4 murders"),
        ...atLeast(ranked, 100, "areas with a murder rank (5 or more)"),
      ];
    },
  },
  {
    id: "agent-ranks",
    sprint: 3,
    name: "agent screen: police ranks that are real surnames print (Thabo Sergeant, John Constable, Lerato Major); a rank beside a police word is refused (Sandton Station Commander)",
    check: (ctx) => {
      const out: string[] = [];
      for (const ok of [
        { name: "Thabo Sergeant" },
        { name: "John Constable" },
        { name: "Lerato Major", agency: "Major Properties" },
        { name: "Commander Botha" },
        { name: "Safeer Patel", agency: "Patel & Khan Properties" },
      ])
        if (ctx.agentProblem(ok)) out.push(`refuses ${JSON.stringify(ok)}`);
      for (const bad of [
        { name: "Sandton Station Commander" },
        { name: "Sergeant Botha", agency: "Crime Intelligence" },
        { name: "Captain Dlamini", agency: "Randburg Precinct" },
        { name: "Thandi", agency: "SAPS Sandton" },
      ])
        if (!ctx.agentProblem(bad)) out.push(`prints ${JSON.stringify(bad)}`);
      return out;
    },
  },
];

export interface GateResult {
  id: string;
  sprint: 1 | 2 | 3;
  name: string;
  ok: boolean;
  /** The first few failures, for the build log and branding.json. */
  detail: string[];
}

/** Every gate over one context. A gate that throws has failed. */
export function runGates(ctx: GateCtx = defaultCtx(), gates: TruthGate[] = TRUTH_GATES): GateResult[] {
  return gates.map((g) => {
    let failures: string[];
    try {
      failures = g.check(ctx);
    } catch (e) {
      failures = [`threw: ${(e as Error).message}`];
    }
    return {
      id: g.id,
      sprint: g.sprint,
      name: g.name,
      ok: failures.length === 0,
      detail: failures.slice(0, 5),
    };
  });
}
