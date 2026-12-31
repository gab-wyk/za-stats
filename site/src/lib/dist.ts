/**
 * Where one area sits among all of them, for the strip charts on an area page.
 * Each measure reads one figure from a station document; the build gathers that
 * figure for every area once, so a chart can draw the national spread, the
 * median and this area's mark without any client-side code.
 */
import { num, ordinal } from "./format";
import { validCollection } from "./living";
import { MIN_RATED_RESIDENTS, shareText } from "./scale";
import { allStations } from "./scores";
import type { Station } from "./types";

export type Better = "high" | "low" | null;

export interface DistMeasure {
  /** What the number on the strip is, short, with its unit. */
  unit: string;
  get: (s: Station) => number | null | undefined;
  /** Which end is better for residents; null when neither is. */
  better: Better;
  /** Draw on a log scale (counts and distances that span orders of magnitude). */
  log?: boolean;
  /** Decimal places for labels. */
  dp?: number;
  /** Reference lines, e.g. a health guideline. */
  refs?: { at: number; label: string }[];
  /**
   * Figures that describe a whole council (or metro or province), not the area: the spread is
   * taken over councils, one value each, and readings say "of councils". Returns the council's key.
   */
  by?: (s: Station) => string | null | undefined;
  /** What the spread is made of: "precincts" by default, "councils" for council figures. */
  of?: string;
  /** How to say the figure is above or below others, when "Higher than" and "Lower than" don't fit. */
  words?: readonly [string, string];
}

/** Smoothed (empirical Bayes) rate; areas too small to rate are left out of the spread. */
const rate = (key: string) => (s: Station) =>
  (s.area?.population ?? 0) >= MIN_RATED_RESIDENTS
    ? (s.analysis?.rates.find((r) => r.key === key)?.eb ?? null)
    : null;
const service = (key: string) => (s: Station) =>
  s.municipality?.services?.find((v) => v.key === key)?.pct ?? null;
const muni = (s: Station) => s.municipality?.code;
const access = (key: string) => (s: Station) => s.access?.find((a) => a.key === key)?.km ?? null;

/** The figure beside these is a count of cases; what is compared is the rate per resident. */
const PER_RESIDENT = ["Per resident, higher than", "Per resident, lower than"] as const;
const FAR = ["Further than", "Nearer than"] as const;
const MANY = ["More than", "Fewer than"] as const;
/** A spread of fewer members than this is given as a place in it: a percentage would claim too much. */
export const MIN_FOR_SHARE = 50;

export const DIST = {
  "rate-total": {
    unit: "serious crimes per 100 000 residents, smoothed",
    get: rate("total"),
    words: PER_RESIDENT,
    better: "low",
    log: true,
  },
  "rate-murder": {
    unit: "murders per 100 000 residents, smoothed",
    get: rate("murder"),
    words: PER_RESIDENT,
    better: "low",
    log: true,
    dp: 1,
  },
  "rate-burglary": {
    unit: "home burglaries per 100 000 residents, smoothed",
    get: rate("burglary-residential"),
    words: PER_RESIDENT,
    better: "low",
    log: true,
  },
  "rate-carjacking": {
    unit: "carjackings per 100 000 residents, smoothed",
    get: rate("carjacking"),
    words: PER_RESIDENT,
    better: "low",
    log: true,
    dp: 1,
  },
  "rate-robbery": {
    unit: "armed robberies per 100 000 residents, smoothed",
    get: rate("robbery-aggravating"),
    words: PER_RESIDENT,
    better: "low",
    log: true,
  },
  "rate-assault": {
    unit: "serious assaults per 100 000 residents, smoothed",
    get: rate("assault-gbh"),
    words: PER_RESIDENT,
    better: "low",
    log: true,
  },
  "rate-car-theft": {
    unit: "thefts from cars per 100 000 residents, smoothed",
    get: rate("theft-from-motor-vehicle"),
    words: PER_RESIDENT,
    better: "low",
    log: true,
  },
  "rate-rape": {
    unit: "rapes per 100 000 residents, smoothed",
    get: rate("rape"),
    words: PER_RESIDENT,
    better: "low",
    log: true,
    dp: 1,
  },
  residents: {
    unit: "residents",
    get: (s) => s.area?.population,
    words: MANY,
    better: null,
    log: true,
  },
  density: { unit: "people per km²", get: (s) => s.area?.density, better: null, log: true },
  commute: {
    unit: "minutes’ drive to the nearest business centre",
    get: (s) => s.living?.commute?.min,
    words: ["Longer than", "Shorter than"],
    better: "low",
    log: true,
  },
  internet: {
    unit: "Mbps, home internet download",
    get: (s) => s.living?.internet?.fixed_down,
    better: "high",
    log: true,
  },
  hospital: {
    unit: "km to the nearest hospital",
    get: access("hospital"),
    words: FAR,
    better: "low",
    log: true,
    dp: 1,
  },
  rail: {
    unit: "km to a passenger train station",
    get: access("rail"),
    words: FAR,
    better: "low",
    log: true,
    dp: 1,
  },
  mall: { unit: "km to a shopping centre", get: access("mall"), words: FAR, better: "low", log: true, dp: 1 },
  clinic: {
    unit: "km to the nearest clinic",
    get: (s) => s.living?.clinics?.nearest_km,
    words: FAR,
    better: "low",
    log: true,
    dp: 1,
  },
  schools: { unit: "schools in the precinct", get: (s) => s.schools?.count, better: null, log: true },
  matric: { unit: "% matric pass", get: (s) => s.schools?.matric?.pct, better: "high" },
  learners: {
    unit: "learners",
    get: (s) => s.schools?.learners,
    words: MANY,
    better: null,
    log: true,
  },
  pm25: {
    unit: "µg/m³ of fine particles (PM2.5), yearly average",
    get: (s) => s.living?.air?.pm25,
    better: "low",
    dp: 1,
    refs: [
      { at: 5, label: "WHO" },
      { at: 20, label: "SA limit" },
    ],
  },
  flood: {
    unit: "% of land in a 100-year flood zone",
    get: (s) => s.living?.flood?.share,
    better: "low",
    dp: 1,
  },
  heat: {
    unit: "°C, hottest-month average high",
    get: (s) => s.living?.climate?.summer_high,
    better: null,
    dp: 1,
  },
  cold: {
    unit: "°C, coldest-month average low",
    get: (s) => s.living?.climate?.winter_low,
    better: null,
    dp: 1,
  },
  rain: { unit: "mm of rain a year", get: (s) => s.living?.climate?.rain_mm, better: null },
  blue: {
    unit: "% Blue Drop drinking-water score",
    get: (s) => s.municipality?.water_quality?.blue,
    better: "high",
    by: (s) => s.municipality?.water_quality?.wsa,
    of: "water authorities",
  },
  green: {
    unit: "% Green Drop sewage treatment score",
    get: (s) => s.municipality?.sewage_quality?.green,
    better: "high",
    by: (s) => s.municipality?.sewage_quality?.wsa,
    of: "water authorities",
  },
  "water-cuts": {
    unit: "% of homes without water for 2 days or more",
    get: (s) => s.municipality?.residents?.water_cut_48h,
    better: "low",
    by: (s) => s.municipality?.residents?.name,
    of: "metros and provinces",
  },
  "piped-water": {
    unit: "% of homes with piped water",
    get: service("piped_water"),
    better: "high",
    by: muni,
    of: "councils",
  },
  toilet: {
    unit: "% of homes with a flush toilet",
    get: service("flush_toilet"),
    better: "high",
    by: muni,
    of: "councils",
  },
  refuse: {
    unit: "% of homes with weekly refuse removal",
    get: service("refuse_weekly"),
    better: "high",
    by: muni,
    of: "councils",
  },
  collection: {
    unit: "% of billed revenue collected",
    get: (s) => validCollection(s.municipality?.finance),
    better: "high",
    by: muni,
    of: "councils",
  },
  cash: {
    unit: "months of cash in hand",
    get: (s) => s.municipality?.finance?.cash_months,
    better: "high",
    dp: 1,
    by: muni,
    of: "councils",
  },
  turnout: {
    unit: "% voter turnout, latest ward vote",
    get: (s) => s.electoral?.results.at(-1)?.turnout_pct,
    better: "high",
  },
} satisfies Record<string, DistMeasure>;

export type DistKey = keyof typeof DIST;

export interface Spread {
  /** Every area's figure, ascending. */
  sorted: number[];
  q: { p5: number; p25: number; p50: number; p75: number; p95: number };
  min: number;
  max: number;
}

const spreads = new Map<DistKey, Spread | null>();

function quantile(xs: number[], p: number): number {
  const i = (xs.length - 1) * p;
  const lo = Math.floor(i);
  const hi = Math.ceil(i);
  return (xs[lo] as number) + ((xs[hi] as number) - (xs[lo] as number)) * (i - lo);
}

/** The national spread of one measure (null when fewer than 20 areas have it). */
export function spreadOf(key: DistKey): Spread | null {
  if (spreads.has(key)) return spreads.get(key) ?? null;
  const m: DistMeasure = DIST[key];
  const xs: number[] = [];
  const seen = new Set<string>();
  for (const s of allStations().values()) {
    const v = m.get(s);
    if (v === null || v === undefined || !Number.isFinite(v)) continue;
    if (m.by) {
      // One value per council, so big metros with many areas don't count many times.
      const k = m.by(s);
      if (!k || seen.has(k)) continue;
      seen.add(k);
    }
    xs.push(v);
  }
  xs.sort((a, b) => a - b);
  const out =
    xs.length < (m.by ? 8 : 20)
      ? null
      : {
          sorted: xs,
          q: {
            p5: quantile(xs, 0.05),
            p25: quantile(xs, 0.25),
            p50: quantile(xs, 0.5),
            p75: quantile(xs, 0.75),
            p95: quantile(xs, 0.95),
          },
          min: xs[0] as number,
          max: xs.at(-1) as number,
        };
  spreads.set(key, out);
  return out;
}

/** Share of areas (0-100) with a lower figure; ties count half. */
export function shareBelow(sp: Spread, v: number): number {
  let lo = 0;
  let eq = 0;
  for (const x of sp.sorted) {
    if (x < v) lo++;
    else if (x === v) eq++;
  }
  return ((lo + eq / 2) / sp.sorted.length) * 100;
}

/** "2nd lowest of 17 metros and provinces": the place counted from whichever end is nearer. */
export function placeText(sp: Spread, v: number, of: string): string {
  const low = sp.sorted.filter((x) => x < v).length + 1;
  const high = sp.sorted.filter((x) => x > v).length + 1;
  const n = Math.min(low, high);
  const end = low <= high ? "lowest" : "highest";
  const place = n === 1 ? `${end[0]!.toUpperCase()}${end.slice(1)}` : `${ordinal(n)} ${end}`;
  return `${place} of ${num(sp.sorted.length)} ${of}`;
}

/** "Higher than 72% of precincts", "Nearer than 60% of precincts": a position, never a verdict. */
export function standing(key: DistKey, v: number): { text: string; tone: "good" | "poor" | "fair" } | null {
  const sp = spreadOf(key);
  if (!sp) return null;
  const m: DistMeasure = DIST[key];
  // Never "better than 100%": the area itself is one of them.
  const below = Math.max(1, Math.min(99, shareBelow(sp, v)));
  const of = m.of ?? "precincts";
  // Many areas share the value (most have no flood zone, say): a rank would be made up.
  const tied = (sp.sorted.filter((x) => x === v).length / sp.sorted.length) * 100;
  if (tied > 20) {
    const t = Math.max(1, Math.min(99, Math.round(tied)));
    return { text: v === 0 ? `None, like ${t}% of ${of}` : `The same as ${t}% of ${of}`, tone: "fair" };
  }
  const text = sp.sorted.length < MIN_FOR_SHARE ? placeText(sp, v, of) : shareText(below, of, m.words);
  if (m.better === null) return { text, tone: "fair" };
  const better = m.better === "high" ? below : 100 - below;
  return { text, tone: better >= 60 ? "good" : better <= 40 ? "poor" : "fair" };
}

export function measureOf(key: DistKey): DistMeasure {
  return DIST[key];
}
