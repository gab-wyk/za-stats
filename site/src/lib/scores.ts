/**
 * The area scorecard: the plain-language readings behind the five ratings on every area page, the
 * finder, rankings, compare and the report. Build-time only (reads every area once, then caches).
 * Words and thresholds come from lib/scale.ts, so every surface uses one scale.
 *
 * Crime, amenity and school readings are national percentiles among rated areas, so "Low" always
 * means "lower than most of South Africa's areas", never an absolute judgement. Trend and council
 * readings are categories.
 */
import { AUDIT_WORDS } from "./audit";
import { getAnalysis, getIndex, getMeta, getStation } from "./data";
import { nearest } from "./geo";
import type { Station } from "./types";
import { METROS, type FinderRow } from "./finder";
import { finYear, lowerText, monthRange, num } from "./format";
import {
  amenityTone,
  amenityWord,
  bandTone,
  aboutHeadline,
  bandWord,
  consistentBand,
  headlineWord,
  propertyShown,
  violentShown,
  crimeShare,
  lightWord,
  MIN_RATED_SCHOOLS,
  propertyNote,
  findable,
  homeCrimeHigh,
  ratioText,
  schoolsGate,
  schoolTone,
  schoolWord,
  statusOf,
  tooFew,
  violentNote,
  visitorReason,
  visitorText,
  carNote,
  type CarNote,
  xsaBand,
  type AreaStatus,
  type Band,
  type CrimeRatio,
  type Tone,
  type VisitorReason,
} from "./scale";
import { verdict as writeVerdict, type VerdictFacts, type VerdictPart } from "./verdict";
import { shortLabel } from "./labels";
import { driveTime } from "./living";

export type { Tone };

export interface Reading {
  /** 0-100 national percentile. For crime: share of areas with LESS crime (higher = worse). */
  pct: number;
  word: string;
  tone: Tone;
  detail: string;
  /** The same reading within the area's own metro or province: "More than in 86% of precincts in Cape Town". */
  local?: string;
  /** Crime only: the band on the x-SA scale (lib/scale.ts), 0 well below ... 4 well above. */
  band?: Band;
  /** Crime only: each crime in the reading against the SA rate. */
  ratios?: CrimeRatio[];
  /** Crime only: the per-crime line, "Recorded: murder 0.7×, carjacking 8.3× the SA rate". */
  note?: string;
  /** Crime only: the national position, "Worse than 93% of areas". */
  share?: string;
  /** Crime only: the band's own word, "About the SA rate", before any headline figure. */
  bandWord?: string;
  /** Crime only: the figure an "About" reading leads with (lib/scale.ts aboutHeadline), in `word` too. */
  headline?: CrimeRatio | null;
}

export interface Scorecard {
  /** Whether the area is rated at all, and why not (lib/scale.ts statusOf). */
  status: AreaStatus;
  violent: Reading | null;
  /** Rated, but with fewer than MIN_CASES_FOR_RATIO cases in the five violent crimes together: no reading. */
  violentFew: boolean;
  property: Reading | null;
  direction: Reading | null;
  convenience: Reading | null;
  lively: Reading | null;
  gov: Reading | null;
  schools: Reading | null;
  /** Many visitors, workers or shoppers: per-resident crime rates overstate residents' own risk. */
  visitorCaveat: boolean;
  /** Why the visitor caveat shows (lib/scale.ts visitorReason), null when it doesn't. */
  visitor: VisitorReason | null;
  /** The theft-from-cars note for town centres that miss the caveat (lib/scale.ts carNote). */
  carNote: CarNote | null;
  /** One area holding a city centre and many suburbs: one figure for very different streets. */
  mixed: boolean;
}

/** Percentile (0-100) of each value among all values; ties share the mid rank. */
function percentiles(values: Map<string, number>): Map<string, number> {
  const sorted = [...values.values()].sort((a, b) => a - b);
  const n = sorted.length;
  const out = new Map<string, number>();
  for (const [id, v] of values) {
    let lo = 0;
    let hi = n;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (sorted[m]! < v) lo = m + 1;
      else hi = m;
    }
    let eq = lo;
    while (eq < n && sorted[eq] === v) eq++;
    out.set(id, Math.round(((lo + eq) / 2 / Math.max(1, n)) * 100));
  }
  return out;
}

function amenityRaw(s: Station): number | null {
  if (!s.amenities) return null;
  // Schools have their own rating (DBE results); here only everyday places.
  return s.amenities.counts
    .filter((c) => c.key !== "schools")
    .reduce((a, c) => a + Math.log1p(c.in_area + c.near), 0);
}

let cache: Map<string, Scorecard> | undefined;
let stationsCache: Map<string, Station> | undefined;

/** Every area, read once per build. */
export function allStations(): Map<string, Station> {
  if (!stationsCache) {
    stationsCache = new Map(getIndex().map((r) => [r.id, getStation(r.id)]));
  }
  return stationsCache;
}

/**
 * Harm weights for the violent-crime reading, published on the about page: murder counts five
 * times, rape three, armed robbery twice, serious assault and carjacking once. Each crime enters as
 * its smoothed rate per resident divided by the national rate, so the reading is a weighted rate
 * ratio, ranked once against every rated area.
 */
export const VIOLENT_WEIGHTS: Record<string, number> = {
  murder: 5,
  rape: 3,
  "robbery-aggravating": 2,
  "assault-gbh": 1,
  carjacking: 1,
};
export const PROPERTY_WEIGHTS: Record<string, number> = {
  "burglary-residential": 1,
  "theft-from-motor-vehicle": 1,
};

/** Weighted mean of (area rate / national rate); null when any weighted crime lacks a rate. */
export function rateIndex(s: Station, weights: Record<string, number>): number | null {
  const rates = s.analysis?.rates;
  if (!rates) return null;
  let sum = 0;
  let total = 0;
  for (const [key, w] of Object.entries(weights)) {
    const r = rates.find((x) => x.key === key);
    const v = r?.eb ?? r?.rate ?? null;
    if (v === null || !r?.national) return null;
    sum += (v / r.national) * w;
    total += w;
  }
  return total ? sum / total : null;
}

/** Each crime of a reading against the SA rate, from the smoothed (eb) rate the reading uses. */
export function crimeRatios(s: Station, weights: Record<string, number>): CrimeRatio[] {
  const out: CrimeRatio[] = [];
  for (const key of Object.keys(weights)) {
    const r = s.analysis?.rates.find((x) => x.key === key);
    const v = r?.eb ?? r?.rate ?? null;
    if (v === null || !r?.national) continue;
    out.push({
      key,
      label: shortLabel(key, key).toLowerCase(),
      ratio: v / r.national,
      count: s.categories.find((x) => x.key === key)?.count ?? r.count ?? null,
    });
  }
  return out;
}

/** Fewer than MIN_CASES_FOR_RATIO cases in the five violent crimes together? */
const violentTooFew = (s: Station): boolean => {
  const rs = crimeRatios(s, VIOLENT_WEIGHTS);
  return rs.length > 0 && tooFew(rs.reduce((a, r) => a + (r.count ?? 0), 0));
};

/** Is the area's smoothed (eb) murder rate above the national rate? The murder guard (lib/scale.ts xsaBand). */
export function murderAboveSA(s: Station): boolean {
  const r = s.analysis?.rates.find((x) => x.key === "murder");
  const v = r?.eb ?? r?.rate ?? null;
  return v !== null && Boolean(r?.national) && v > r!.national!;
}

const statusCache = new Map<string, AreaStatus>();
/** The area's data status with the contract defaults (lib/scale.ts). */
export function areaStatus(s: Station): AreaStatus {
  let st = statusCache.get(s.id);
  if (!st) {
    st = statusOf({ ...s, population: s.area?.population });
    // Older data has no neighbour for areas without figures: the nearest station with figures.
    if (st.status === "no_data" && !st.neighbour && s.lat !== null && s.lon !== null) {
      const near = nearest(
        { lat: s.lat, lon: s.lon },
        getIndex().filter((r) => r.id !== s.id && (r.total ?? 0) > 0),
        1,
      )[0];
      st = { ...st, neighbour: near?.item.id ?? null };
    }
    statusCache.set(s.id, st);
  }
  return st;
}

/** Mega-precincts: a whole town or city centre and many suburbs behind one set of figures. */
export function isMixed(s: Station): boolean {
  const suburbs = s.places.filter((p) => (p.how ?? "inside") === "inside" && p.kind === "suburb").length;
  return suburbs >= 15 && (s.area?.population ?? 0) >= 60000;
}

export function getScorecards(): Map<string, Scorecard> {
  if (cache) return cache;
  const stations = allStations();
  const violentRaw = new Map<string, number>();
  const propertyRaw = new Map<string, number>();
  const amenRaw = new Map<string, number>();
  for (const [id, s] of stations) {
    const a = amenityRaw(s);
    // Too few residents to rate: left out of the reference spread too, so they can't distort it.
    const st = areaStatus(s).status;
    // Areas without SAPS figures still have shops and clinics to rate.
    if (st === "no_data" && a !== null) amenRaw.set(id, a);
    if (st !== "ok") continue;
    const v = rateIndex(s, VIOLENT_WEIGHTS);
    // A word, a fifth and a map colour are comparisons too: none from under 10 cases in all five crimes.
    if (v !== null && !violentTooFew(s)) violentRaw.set(id, v);
    const p = rateIndex(s, PROPERTY_WEIGHTS);
    if (p !== null) propertyRaw.set(id, p);
    if (a !== null) amenRaw.set(id, a);
  }
  const violentPct = percentiles(violentRaw);
  const propertyPct = percentiles(propertyRaw);
  const amenPct = percentiles(amenRaw);

  cache = new Map();
  for (const [id, s] of stations) {
    const st = areaStatus(s);
    const vp = violentPct.get(id);
    const pp = propertyPct.get(id);
    const ap = amenPct.get(id);
    const lights = s.lights?.percentile_5km ?? null;
    const rated = st.status === "ok";

    const vRatios = crimeRatios(s, VIOLENT_WEIGHTS);
    const pRatios = crimeRatios(s, PROPERTY_WEIGHTS);
    let violent: Reading | null = null;
    if (vp !== undefined) {
      const band = consistentBand(xsaBand(violentRaw.get(id)!, murderAboveSA(s)), vRatios, "violent");
      const note = violentNote(vRatios);
      const headline = aboutHeadline(band, violentShown(vRatios));
      violent = {
        pct: vp,
        band,
        word: headlineWord(bandWord(band), headline),
        bandWord: bandWord(band),
        headline,
        tone: bandTone(band),
        ratios: vRatios,
        note,
        share: crimeShare(vp),
        detail: `Recorded murder, rape, armed robbery, serious assault and carjacking per resident, against the SA rate (murder weighted most). ${note}. ${crimeShare(vp)}.`,
      };
    }
    let property: Reading | null = null;
    if (pp !== undefined) {
      const band = consistentBand(xsaBand(propertyRaw.get(id)!), pRatios, "property");
      const note = propertyNote(pRatios);
      const headline = aboutHeadline(band, propertyShown(pRatios));
      property = {
        pct: pp,
        band,
        word: headlineWord(bandWord(band), headline),
        bandWord: bandWord(band),
        headline,
        tone: bandTone(band),
        ratios: pRatios,
        note,
        share: crimeShare(pp),
        detail: `Recorded home burglary and theft from cars per resident, against the SA rate. ${note}. ${crimeShare(pp)}. Many burglaries go unreported where few homes are insured.`,
      };
    }
    const facts = {
      nonres: st.nonres,
      ratios: [...vRatios, ...pRatios],
      lightPct: lights,
      densityPct: s.area?.density_pct ?? null,
    };
    const visitor = rated ? visitorReason(facts) : null;
    const car = rated ? carNote(facts) : null;

    cache.set(id, {
      status: st,
      violent,
      violentFew: rated && !violent && violentTooFew(s),
      property,
      direction: rated ? directionReading(s) : null,
      convenience:
        ap === undefined
          ? null
          : {
              pct: ap,
              word: amenityWord(ap),
              tone: amenityTone(ap),
              detail: `Clinics, pharmacies, food shops, transport stops, parks and libraries mapped in and around the precinct: more than in ${Math.max(1, Math.min(99, ap))}% of precincts.`,
            },
      lively:
        lights === null || !rated
          ? null
          : {
              pct: lights,
              word: lightWord(lights),
              tone: "neutral",
              detail: `Night lights seen from space, around the centre of the precinct: brighter than ${Math.max(1, Math.min(99, lights))}% of precincts. It shows how built-up and lit a place is, not how lively or safe.`,
            },
      gov: rated || st.status === "no_data" ? govReading(s) : null,
      schools: rated || st.status === "no_data" ? schoolsReading(s) : null,
      visitorCaveat: visitor !== null,
      visitor,
      carNote: car,
      mixed: rated && isMixed(s),
    });
  }
  addLocalContext(stations, cache, amenRaw);
  return cache;
}

/** Secondary and combined schools, and how many of them have an NSC result (the schools gate, lib/scale.ts). */
export function schoolCounts(s: Station): { high: number; rated: number } {
  const sc = s.schools;
  return { high: (sc?.secondary ?? 0) + (sc?.combined ?? 0), rated: sc?.matric?.schools ?? 0 };
}

/**
 * Schools: rated only on at least three schools that wrote matric, and only when they are more than half
 * of the area's high schools (lib/scale.ts schoolsGate), from their national rank.
 */
function schoolsReading(s: Station): Reading | null {
  const m = s.schools?.matric;
  if (!m || m.pct_rank === null || m.pct === null || m.schools < MIN_RATED_SCHOOLS) return null;
  if (!schoolsGate(schoolCounts(s))) return null;
  return {
    pct: m.pct_rank,
    word: schoolWord(m.pct_rank),
    tone: schoolTone(m.pct_rank),
    detail: `${num(m.pct, 0)}% of matric candidates at the precinct’s ${m.schools} schools passed: higher than ${Math.max(1, Math.min(99, m.pct_rank))}% of precincts.`,
  };
}

/** The region an area is read against locally: its metro, else its province without its metros. */
export function regionOf(s: Station): { key: string; name: string } {
  const metro = METROS.find((m) => m.district === s.district);
  return metro
    ? { key: metro.district, name: metro.name.replace(/ \(.*\)$/, "") }
    : { key: s.province, name: s.province };
}

function addLocalContext(
  stations: Map<string, Station>,
  cards: Map<string, Scorecard>,
  amenRaw: Map<string, number>,
): void {
  const byRegion = new Map<string, string[]>();
  for (const [id, s] of stations) {
    const k = regionOf(s).key;
    byRegion.set(k, [...(byRegion.get(k) ?? []), id]);
  }
  const withMetro = new Set(
    [...stations.values()].filter((s) => regionOf(s).key !== s.province).map((s) => s.province),
  );
  for (const [key, ids] of byRegion) {
    const sub = (m: Map<string, number>) =>
      percentiles(new Map(ids.filter((i) => m.has(i)).map((i) => [i, m.get(i)!])));
    const a = sub(amenRaw);
    if (a.size < 5) continue;
    for (const id of ids) {
      const c = cards.get(id)!;
      const region = regionOf(stations.get(id)!).name;
      if (c.convenience && a.has(id))
        c.convenience.local = `More than in ${Math.max(1, Math.min(99, a.get(id)!))}% of precincts in ${region}${withMetro.has(key) ? " outside its metros" : ""}`;
    }
  }
}

/** Every area's readings in the compact shape the finder, search and rankings use. */
let rowsCache: FinderRow[] | undefined;
export function finderRows(): FinderRow[] {
  if (rowsCache) return rowsCache;
  const cards = getScorecards();
  const stations = [...allStations().values()];
  const rated = stations.filter((s) => areaStatus(s).status === "ok");
  const collect = (f: (s: Station) => number | null | undefined) =>
    percentiles(
      new Map(
        rated.flatMap((s) => {
          const v = f(s);
          return v === null || v === undefined || !Number.isFinite(v) ? [] : [[s.id, v] as [string, number]];
        }),
      ),
    );
  const SERVICE_KEYS = ["piped_water", "flush_toilet", "electricity", "refuse_weekly"];
  const services = collect((s) => {
    const v = (s.municipality?.services ?? []).filter((x) => SERVICE_KEYS.includes(x.key)).map((x) => x.pct);
    return v.length === SERVICE_KEYS.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
  });
  const rail = collect((s) => {
    const km = s.access?.find((a) => a.key === "rail")?.km;
    return km === undefined ? null : -km;
  });
  const murder = collect((s) => {
    const r = s.analysis?.rates.find((x) => x.key === "murder");
    return r?.eb ?? r?.rate ?? null;
  });
  return (rowsCache = stations.map((s) => {
    const c = cards.get(s.id)!;
    const st = c.status;
    return {
      id: s.id,
      name: s.name,
      district: s.district,
      province: s.province,
      population: s.area?.population ?? null,
      status: st.status,
      nonres: st.nonres,
      ok: findable(st, s.area?.population, s.area?.density_pct),
      caveat: c.visitorCaveat && c.visitor ? visitorText(s.name, c.visitor) : null,
      homeHigh: (() => {
        const h = st.nonres
          ? homeCrimeHigh([...(c.violent?.ratios ?? []), ...(c.property?.ratios ?? [])])
          : null;
        return h ? `${h.label} ${ratioText(h.ratio)}` : null;
      })(),
      vword: c.violent?.word ?? null,
      violent: c.violent?.pct ?? null,
      property: c.property?.pct ?? null,
      vband: c.violent?.band ?? null,
      pband: c.property?.band ?? null,
      burglary: c.property?.ratios?.find((x) => x.key === "burglary-residential")?.ratio ?? null,
      burglaryCases: c.property?.ratios?.find((x) => x.key === "burglary-residential")?.count ?? null,
      murder: st.status === "ok" ? (murder.get(s.id) ?? null) : null,
      trend: c.direction?.pct ?? null,
      amenities: c.convenience?.pct ?? null,
      lively: c.lively?.pct ?? null,
      gov: c.gov?.pct ?? null,
      schools: c.schools?.pct ?? null,
      services: services.get(s.id) ?? null,
      rail: rail.get(s.id) ?? null,
      hospital: s.access?.find((a) => a.key === "hospital")?.km ?? null,
    };
  }));
}

export function getScorecard(id: string): Scorecard {
  return (
    getScorecards().get(id) ?? {
      status: { status: "no_data", nonres: null, neighbour: null },
      violent: null,
      violentFew: false,
      property: null,
      direction: null,
      convenience: null,
      lively: null,
      gov: null,
      schools: null,
      visitorCaveat: false,
      visitor: null,
      carNote: null,
      mixed: false,
    }
  );
}

const provRate = new Map<string, (number | null)[]>();
/**
 * Serious crime per 100 000 residents each year for a whole province: every rated area's cases over
 * its Census 2022 residents. The same denominator for every year, so it shows the shape, not exact rates.
 */
export function provinceRateSeries(province: string): (number | null)[] {
  let out = provRate.get(province);
  if (!out) {
    const rows = [...allStations().values()].filter(
      (s) => s.province === province && areaStatus(s).status === "ok" && s.area?.population,
    );
    const pop = rows.reduce((a, s) => a + s.area!.population!, 0);
    const n = Math.max(0, ...rows.map((s) => s.series.length));
    out = Array.from({ length: n }, (_, i) => {
      const vals = rows.map((s) => s.series[i]);
      if (!pop || vals.every((v) => v === null || v === undefined)) return null;
      return (vals.reduce<number>((a, v) => a + (v ?? 0), 0) / pop) * 1e5;
    });
    provRate.set(province, out);
  }
  return out;
}

/** "Oct 2025–Sep 2026", the window behind "the last 12 months" everywhere on the site. */
/** "up 6%" / "down 3%", or "about level" when the change rounds to 0% (never "down 0%"). */
export function changeWord(ch: number): string {
  const pct = Math.abs(Math.round(ch * 100));
  return pct === 0 ? "about level" : `${ch > 0 ? "up" : "down"} ${pct}%`;
}

export function recentWindow(): { now: string; before: string } | null {
  const m = getAnalysis().momentum;
  return m
    ? { now: monthRange(m.recent[0], m.recent[1]), before: monthRange(m.before[0], m.before[1]) }
    : null;
}

/**
 * When an area's trend restarts after a precinct opened next door (or it was carved out), what to say:
 * "A new police station (Cosmo City) took over part of this precinct: ...", or null.
 */
export function trendRestart(s: Station): { year: string; text: string } | null {
  const b = s.analysis?.boundary_change;
  if (!b || b.kind === "closed") return null;
  const names = b.with.map((id) => getIndex().find((r) => r.id === id)?.name ?? id);
  const who = names.length ? ` (${names.join(", ")})` : "";
  const text =
    b.kind === "opened"
      ? `This police station opened recently, so it has figures only from ${b.year}`
      : b.kind === "merged"
        ? `A neighbouring station${who} closed and its ground joined this precinct: figures compare only from ${b.year}`
        : `A new police station${who} took over part of this precinct: figures compare only from ${b.year}`;
  return { year: b.year, text };
}

/**
 * The area's ten-year trend in serious crime, unless it runs across a boundary change (then the pipeline
 * restarts it after the change, and a trend that does not start there is never shown).
 */
export function shownTrend(s: Station) {
  const t = s.analysis?.trends.find((x) => x.key === "total");
  const b = s.analysis?.boundary_change;
  if (!t) return undefined;
  if (b && b.kind !== "closed" && t.from < b.year) return undefined;
  return t;
}

/** F4: said beside a rising or falling label whose test sits within 0.01 of its cut-off. */
export const FRAGILE_TEXT =
  "The test only just passes, so this label could change with the next year of figures: quote the yearly rate, not the word.";

function directionReading(s: Station): Reading | null {
  const t = shownTrend(s);
  const restart = t ? null : trendRestart(s);
  const m = s.analysis?.momentum;
  // Under 10 cases in either twelve months: no percentage and no direction from it.
  const change = m && !tooFew(m.before) && !tooFew(m.recent) ? (m.change ?? null) : null;
  if (!t?.label && !m) {
    return restart
      ? {
          pct: 50,
          word: "Too soon to tell",
          tone: "neutral",
          detail: `${restart.text}: too few comparable years to test a trend.`,
        }
      : null;
  }
  if (!t) {
    // No tested trend (too few comparable years): only the last 12 months, never "from ;".
    const w0 = recentWindow();
    const ch = change;
    const recent0 =
      ch !== null
        ? `${changeWord(ch)} in ${w0 ? `${w0.now} against ${w0.before}` : "the last 12 months against the 12 before"}`
        : "";
    const lead = restart
      ? `${restart.text}: too few comparable years to test a trend.`
      : "Too few years of figures to test a trend.";
    if (m?.notable && ch)
      return {
        pct: ch > 0 ? 65 : 35,
        word: ch > 0 ? "Rising lately" : "Falling lately",
        tone: ch > 0 ? "poor" : "good",
        detail: `${lead} Serious crime is ${recent0}, more than normal year-to-year noise.`,
      };
    return {
      pct: 50,
      word: "Too soon to tell",
      tone: "neutral",
      detail: `${lead}${recent0 ? ` Serious crime is ${recent0}, within normal ups and downs.` : ""}`,
    };
  }
  const slope = t?.slope_pct ?? null;
  const yr = slope !== null ? `${num(Math.abs(slope), 1)}% a year` : "";
  const w = recentWindow();
  const recent =
    change !== null
      ? `${changeWord(change)} in ${w ? `${w.now} against ${w.before}` : "the last 12 months against the 12 before"}`
      : "";
  const span = `${t.from} to ${t.to}${t.since_change ? ` (from ${t.since_change.year}, after a boundary change)` : ""}`;
  // F4: a label within 0.01 of the test's cut-off could flip with one more year of figures; say so.
  const fragile = t.fragile && (t.label === "falling" || t.label === "rising") ? ` ${FRAGILE_TEXT}` : "";
  const recentBad = Boolean(m?.notable && (change ?? 0) > 0);
  const recentGood = Boolean(m?.notable && (change ?? 0) < 0);
  if (t?.label === "falling") {
    return {
      pct: 25,
      word: recentBad ? "Mixed" : "Falling",
      tone: recentBad ? "fair" : "good",
      detail: `Recorded serious crime fell about ${yr} from ${span}${recent ? `; ${recent}` : ""}.${fragile}`,
    };
  }
  if (t?.label === "rising") {
    return {
      pct: 75,
      word: recentGood ? "Mixed" : "Rising",
      tone: recentGood ? "fair" : "poor",
      detail: `Recorded serious crime rose about ${yr} from ${span}${recent ? `; ${recent}` : ""}.${fragile}`,
    };
  }
  if (recentBad)
    return {
      pct: 65,
      word: "Rising lately",
      tone: "poor",
      detail: `No clear trend from ${span}, but serious crime is ${recent}, more than normal year-to-year noise.`,
    };
  if (recentGood)
    return {
      pct: 35,
      word: "Falling lately",
      tone: "good",
      detail: `No clear trend from ${span}, but serious crime is ${recent}, more than normal year-to-year noise.`,
    };
  return {
    pct: 50,
    word: "Steady",
    tone: "fair",
    detail: `No clear rise or fall from ${span}${recent ? `; ${recent}, within normal ups and downs` : ""}.`,
  };
}

function govReading(s: Station): Reading | null {
  const a = s.municipality?.audit.at(-1);
  if (!a) return null;
  const muni = s.municipality?.name ?? "The municipality";
  const map: Record<string, [Tone, number]> = {
    unqualified: ["good", 90],
    unqualified_emphasis_of_matter: ["fair", 65],
    qualified: ["fair", 40],
    adverse: ["poor", 10],
    disclaimer: ["poor", 10],
    outstanding: ["poor", 5],
  };
  let word = AUDIT_WORDS[a.code]?.plain ?? a.label;
  let [tone, pct] = map[a.code] ?? ["neutral" as Tone, 50];
  // Service failures count too: a sound audit with frequent water cuts is not a well-run council.
  const r = s.municipality?.residents;
  const cuts = r?.level === "metro" ? (r.water_cut_48h ?? null) : null;
  let water = "";
  if (cuts !== null && cuts >= 20 && tone !== "poor") {
    tone = tone === "good" ? "fair" : "poor";
    pct = Math.min(pct, tone === "fair" ? 50 : 20);
    word = `${word}, water cuts`;
    water = ` But ${num(cuts, 0)} in 100 households in ${r!.name} had their water cut for two days or more in a year (Stats SA household survey ${getMeta().area?.residents?.year ?? ""}).`;
  }
  return {
    pct,
    word,
    tone,
    detail: `${muni}, Auditor-General ${finYear(a.year)}: ${lowerText(a.label)}.${water}`,
  };
}

/** Is the commute hub inside the area itself (Kugompo is East London)? Then there is no commute to show. */
export function hubInside(s: Station): boolean {
  const c = s.living?.commute;
  if (!c?.hub) return false;
  const hub = c.hub.replace(/\s+CBD$/i, "").toLowerCase();
  return (
    (c.km !== null && c.km <= 3) ||
    s.name.toLowerCase() === hub ||
    s.aliases.some((a) => a.replace(/-/g, " ") === hub) ||
    s.places.some((p) => (p.how ?? "inside") === "inside" && p.name.toLowerCase() === hub)
  );
}

// Home burglary and theft from cars are named in the safety sentence already: the standout is violent.
const STANDOUT_KEYS = Object.keys(VIOLENT_WEIGHTS);

/** The facts the verdict is written from (lib/verdict.ts). */
export function verdictFacts(s: Station, c: Scorecard): VerdictFacts {
  const st = c.status;
  const index = getIndex();
  const rows = (s.analysis?.rates ?? [])
    .filter((r) => STANDOUT_KEYS.includes(r.key) && r.national)
    .map((r) => {
      const rate = r.eb ?? r.rate;
      const count = s.categories.find((x) => x.key === r.key)?.count ?? r.count;
      return rate === null
        ? null
        : { key: r.key, rate, national: r.national!, count, ratio: rate / r.national! };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);
  const high = rows.filter((r) => r.ratio >= 1.5 && r.count >= 10).sort((a, b) => b.ratio - a.ratio)[0];
  const low = rows
    .filter((r) => r.ratio <= 0.5 && !["carjacking", "theft-from-motor-vehicle"].includes(r.key))
    .sort((a, b) => a.ratio - b.ratio)[0];
  // Lead with what matters most to the reader: a high crime when the area is rated poorly, a rare one when it does well.
  const pick = c.violent?.tone === "good" && low ? low : (high ?? low);
  const standout = pick
    ? {
        crime: shortLabel(pick.key, pick.key)
          .toLowerCase()
          .replace(/^home burglary$/, "home burglary"),
        rate: pick.rate,
        national: pick.national,
        count: pick.count,
        year: getMeta().latest_year,
      }
    : null;
  const t = shownTrend(s);
  const trend =
    t && (t.label === "falling" || t.label === "rising") && t.slope_pct !== null
      ? {
          text: `${t.label === "falling" ? "fell" : "rose"} about ${num(Math.abs(t.slope_pct), 1)}% a year from ${t.from} to ${t.to}`,
          strong: Math.abs(t.slope_pct) >= 3,
        }
      : null;
  const m = s.schools?.matric;
  const commute = s.living?.commute;
  const audit = s.municipality?.audit.at(-1);
  const suburbs = s.places.filter((p) => (p.how ?? "inside") === "inside" && p.kind === "suburb").length;
  return {
    name: s.name,
    status: st.status,
    nonres: st.nonres,
    population: s.area?.population ?? null,
    total: s.total,
    year: getMeta().latest_year,
    neighbourName: st.neighbour ? (index.find((r) => r.id === st.neighbour)?.name ?? null) : null,
    violent: c.violent,
    violentFew: c.violentFew,
    property: c.property,
    standout,
    mixedSuburbs: c.mixed ? suburbs : null,
    trend,
    schools:
      c.schools && m?.pct !== null && m?.pct !== undefined
        ? { rank: c.schools.pct, pass: m.pct, n: m.schools, year: getMeta().area?.schools?.nsc_year ?? "" }
        : null,
    amenities: c.convenience
      ? {
          pct: c.convenience.pct,
          total: (s.amenities?.counts ?? [])
            .filter((x) => x.key !== "schools")
            // "near" counts a subset of in_area (those within 1 km of the station): adding it counted them twice.
            .reduce((a, x) => a + x.in_area, 0),
          hospitalKm: s.access?.find((a) => a.key === "hospital")?.km ?? null,
          kinds: amenityKinds(s),
        }
      : null,
    commute:
      commute?.hub && !hubInside(s)
        ? { hub: commute.hub, text: driveTime(commute.min), min: commute.min }
        : null,
    council:
      audit && s.municipality?.name
        ? { muni: s.municipality.name, code: audit.code, year: audit.year }
        : null,
  };
}

const KIND_NAME: Record<string, string> = {
  food: "food shops",
  health: "health facilities",
  pharmacies: "pharmacies",
  transport: "transport stops",
  parks: "parks",
  libraries: "libraries",
};
/** The kinds of everyday place mapped in or near an area (never "clinics" when there are none). */
export function amenityKinds(s: Station): string[] {
  return (s.amenities?.counts ?? [])
    .filter((c) => KIND_NAME[c.key] && c.in_area + c.near > 0)
    .map((c) => KIND_NAME[c.key]!);
}

/** The verdict for a precinct: what someone deciding whether to live there should hear first (lib/verdict.ts). */
export function verdict(
  s: Station,
  c: Scorecard = getScorecard(s.id),
  skip: readonly VerdictPart[] = [],
): string {
  return writeVerdict(verdictFacts(s, c), skip);
}
