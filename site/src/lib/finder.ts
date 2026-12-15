/**
 * Area finder: rank areas by what a person cares about. Pure functions, shared by the
 * build (persona rankings) and the browser (the finder page).
 */

import { MIN_RANKED_RESIDENTS, ratioText } from "./scale";
import type { DataStatus, Nonresidential } from "./types";

/** One area as the finder sees it. Readings are 0-100 percentiles; null = no figure. */
export interface FinderRow {
  id: string;
  name: string;
  district: string;
  province: string;
  population: number | null;
  /** Data status and non-residential flag (lib/scale.ts); absent in old rows means "ok", residential. */
  status?: DataStatus;
  nonres?: Nonresidential | null;
  /**
   * May appear in finder results and "Best for" rankings (lib/scale.ts findable): rated, at least 5,000
   * residents, and residential or a lived-in business district (with `caveat`).
   */
  ok?: boolean;
  /** The visitor caveat (lib/scale.ts visitorText), shown beside the area's result; null when it has none. */
  caveat?: string | null;
  /**
   * A business district's highest crime residents bear at home at 2× the SA rate or more ("home burglary
   * 3,9×", lib/scale.ts homeCrimeHigh); null otherwise. Such a district is in no preset (meetsFloors).
   */
  homeHigh?: string | null;
  /** The violent-crime word as the area's tile prints it, "About the SA rate, but armed robbery 2,5×". */
  vword?: string | null;
  /** Share of rated areas with less violent crime (higher = worse), murder weighted most. */
  violent: number | null;
  property: number | null;
  /** Band against the SA rate (lib/scale.ts xsaBand): 0 well below ... 2 about ... 4 well above. */
  vband?: number | null;
  pband?: number | null;
  /** Recorded home burglary per resident over the SA rate (a per-crime ratio, never the composite). */
  burglary?: number | null;
  /** Home burglaries recorded in the latest year: below 10 the finder gives the count, not the ratio. */
  burglaryCases?: number | null;
  /** Share of rated areas with a lower murder rate (higher = worse). */
  murder?: number | null;
  /** Category, not a percentile: 25 improving ... 75 worsening. */
  trend: number | null;
  amenities: number | null;
  lively: number | null;
  /** Category, not a percentile: from the Auditor-General outcome. */
  gov: number | null;
  /** National rank of the matric pass rate; only for areas with at least three matric schools. */
  schools?: number | null;
  /** Percentile of the municipality's household services, Census 2022 (higher = better). */
  services?: number | null;
  /** Percentile of closeness to a train station (higher = closer). */
  rail?: number | null;
  /** Straight-line km to the nearest hospital. */
  hospital?: number | null;
}

export type Factor =
  | "violent"
  | "murder"
  | "property"
  | "trend"
  | "amenities"
  | "schools"
  | "services"
  | "rail"
  | "gov"
  | "quiet"
  | "lively";

export type Weights = Partial<Record<Factor, number>>;

/** Minimums an area must meet before a preset ranks it at all. */
export interface Floors {
  /** Highest violent-crime band allowed (lib/scale.ts): 2 = no worse than "About the SA rate". */
  violentBandMax?: number;
  /** Highest home-burglary ratio to the SA rate allowed (0.8 = below the SA rate). */
  burglaryMax?: number;
  amenitiesMin?: number;
  servicesMin?: number;
  hospitalKmMax?: number;
}

export const FACTORS: { key: Factor; label: string; help: string }[] = [
  {
    key: "violent",
    label: "Low violent crime",
    help: "Murder, rape, armed robbery, serious assault and carjacking, murder weighted most",
  },
  { key: "murder", label: "Low murder rate", help: "Murders per resident" },
  {
    key: "property",
    label: "Low recorded burglary and car crime",
    help: "Home burglary and theft from cars; often under-reported when few homes are insured",
  },
  { key: "trend", label: "Crime falling", help: "Ten-year trend and the last 12 months" },
  {
    key: "amenities",
    label: "Everyday places close by",
    help: "Clinics, shops, transport stops, parks and libraries",
  },
  {
    key: "schools",
    label: "Good matric results",
    help: "Combined pass rate; needs at least three schools that wrote matric",
  },
  {
    key: "services",
    label: "Reliable basic services",
    help: "Water, toilets, power and refuse in the municipality (Census 2022)",
  },
  { key: "rail", label: "Train station nearby", help: "Distance to the nearest passenger station" },
  { key: "gov", label: "Well-run municipality", help: "Auditor-General outcome and water cuts" },
  { key: "quiet", label: "Dark and quiet at night", help: "Less light after dark, seen from space" },
  { key: "lively", label: "Brightly lit at night", help: "More light after dark, seen from space" },
];

export interface Preset {
  key: string;
  label: string;
  /** What the list promises. Every word of it must hold for every area listed: `holds` checks it. */
  blurb: string;
  weights: Weights;
  floors: Floors;
  /** The blurb as a test, written apart from the floors so a wrong floor is caught (tests/presets.test.ts). */
  holds: (r: FinderRow) => boolean;
}

const known = (v: number | null | undefined): v is number => v !== null && v !== undefined;

export const PRESETS: Preset[] = [
  {
    key: "families",
    label: "Families",
    blurb:
      "Weighted to low violent crime (murder most), schools and everyday places. Leaves out areas where recorded violent crime is above the SA rate, with few everyday places, with poor basic services where measured, or with no hospital within 30 km.",
    weights: { violent: 3, murder: 2, property: 1, trend: 1, amenities: 2, schools: 2, services: 1, gov: 1 },
    floors: { violentBandMax: 2, amenitiesMin: 30, servicesMin: 30, hospitalKmMax: 30 },
    holds: (r) =>
      known(r.vband) &&
      r.vband <= 2 &&
      known(r.amenities) &&
      r.amenities >= 30 &&
      (!known(r.services) || r.services >= 30) &&
      known(r.hospital) &&
      r.hospital <= 30,
  },
  {
    key: "young-professionals",
    label: "Young professionals",
    blurb:
      "Weighted to everyday places, light at night and trains nearby. Leaves out areas where recorded violent crime is above the SA rate, or with fewer everyday places than half of all areas.",
    weights: { violent: 2, murder: 1, property: 1, trend: 1, amenities: 3, lively: 2, rail: 1 },
    floors: { violentBandMax: 2, amenitiesMin: 50, servicesMin: 30 },
    holds: (r) =>
      known(r.vband) &&
      r.vband <= 2 &&
      known(r.amenities) &&
      r.amenities >= 50 &&
      (!known(r.services) || r.services >= 30),
  },
  {
    key: "retirees",
    label: "Retirees",
    blurb:
      "Recorded violent crime no higher than about the SA rate, recorded home burglary below it, a hospital within 25 km, and everyday places nearby.",
    weights: { violent: 3, murder: 2, property: 2, trend: 1, amenities: 2, services: 1, gov: 1 },
    floors: { violentBandMax: 2, burglaryMax: 1, amenitiesMin: 30, servicesMin: 30, hospitalKmMax: 25 },
    holds: (r) =>
      known(r.vband) &&
      r.vband <= 2 &&
      known(r.burglary) &&
      r.burglary < 1 &&
      known(r.hospital) &&
      r.hospital <= 25 &&
      known(r.amenities) &&
      r.amenities >= 30,
  },
  {
    key: "safety",
    label: "Safety first",
    blurb:
      "Ranked mostly on recorded crime, murder weighted most, among areas with at least some everyday places and, where measured, not the poorest basic services.",
    weights: { violent: 3, murder: 3, property: 1, trend: 2 },
    floors: { amenitiesMin: 20, servicesMin: 20 },
    holds: (r) => known(r.amenities) && r.amenities >= 20 && (!known(r.services) || r.services >= 20),
  },
];

/** "Goodness" (0-100, higher = better for the person) of one factor for one area. */
function good(r: FinderRow, f: Factor): number | null {
  switch (f) {
    case "violent":
      return r.violent === null ? null : 100 - r.violent;
    case "murder":
      return r.murder === null || r.murder === undefined ? null : 100 - r.murder;
    case "property":
      return r.property === null ? null : 100 - r.property;
    case "trend":
      return r.trend === null ? null : 100 - r.trend;
    case "amenities":
      return r.amenities;
    case "gov":
      return r.gov;
    case "schools":
      return r.schools ?? null;
    case "services":
      return r.services ?? null;
    case "rail":
      return r.rail ?? null;
    case "quiet":
      return r.lively === null ? null : 100 - r.lively;
    case "lively":
      return r.lively;
  }
}

export interface Match {
  /** 0-100 over the factors that have a figure. */
  m: number;
  /** Weighted factors that had no figure for this area and were left out of its match. */
  missing: Factor[];
  /** How many weighted factors there were. */
  of: number;
}

/**
 * Match (0-100) of an area to a set of weights. Missing figures are left out, not scored as the
 * worst: the match is over the factors the area has, and `missing` says which were absent. An
 * area with no violent-crime figure is never matched when safety is weighted.
 */
export function matchDetail(r: FinderRow, w: Weights): Match | null {
  let sum = 0;
  let total = 0;
  let of = 0;
  const missing: Factor[] = [];
  for (const [f, weight] of Object.entries(w) as [Factor, number][]) {
    if (!weight) continue;
    of++;
    const g = good(r, f);
    if (g === null) {
      if (f === "violent" || f === "property" || f === "murder") return null;
      missing.push(f);
      continue;
    }
    sum += g * weight;
    total += weight;
  }
  return total ? { m: Math.round(sum / total), missing, of } : null;
}

export function match(r: FinderRow, w: Weights): number | null {
  return matchDetail(r, w)?.m ?? null;
}

/** Does an area meet a preset's minimums? A missing figure fails a floor: we can't vouch for it. */
export function meetsFloors(r: FinderRow, f: Floors | undefined): boolean {
  if (!f) return true;
  // A business district where a crime residents bear at home is 2× the SA rate or more is in no preset: its
  // visitor caveat does not discount that crime (lib/scale.ts homeCrimeHigh; Red Team round 3, S3).
  if ((r.nonres ?? null) !== null && r.homeHigh) return false;
  if (
    f.violentBandMax !== undefined &&
    (r.vband === null || r.vband === undefined || r.vband > f.violentBandMax)
  )
    return false;
  if (
    f.burglaryMax !== undefined &&
    (r.burglary === null || r.burglary === undefined || r.burglary >= f.burglaryMax)
  )
    return false;
  if (f.amenitiesMin !== undefined && (r.amenities === null || r.amenities < f.amenitiesMin)) return false;
  if (f.servicesMin !== undefined && (r.services ?? null) !== null && r.services! < f.servicesMin)
    return false;
  if (
    f.hospitalKmMax !== undefined &&
    (r.hospital === null || r.hospital === undefined || r.hospital > f.hospitalKmMax)
  )
    return false;
  return true;
}

export const MIN_RESIDENTS = MIN_RANKED_RESIDENTS;

export const METROS: { district: string; name: string; slug: string }[] = [
  { district: "City of Cape Town District", name: "Cape Town", slug: "cape-town" },
  { district: "Johannesburg District", name: "Johannesburg", slug: "johannesburg" },
  { district: "eThekwini District", name: "Durban (eThekwini)", slug: "durban" },
  { district: "Tshwane District", name: "Pretoria (Tshwane)", slug: "pretoria" },
  { district: "Ekurhuleni District", name: "Ekurhuleni (East Rand)", slug: "ekurhuleni" },
  { district: "Nelson Mandela District", name: "Gqeberha (Nelson Mandela Bay)", slug: "gqeberha" },
  { district: "Buffalo City District", name: "East London (Buffalo City)", slug: "east-london" },
  { district: "Mangaung District", name: "Bloemfontein (Mangaung)", slug: "bloemfontein" },
];

/**
 * May the row be ranked: `ok` (lib/scale.ts findable) and big enough. Old rows without `ok` fall back to
 * rated, residential and big enough.
 */
export function rankableRow(r: FinderRow, minResidents = MIN_RESIDENTS): boolean {
  if (r.ok === false) return false;
  if (r.ok === undefined && ((r.status ?? "ok") !== "ok" || (r.nonres ?? null) !== null)) return false;
  return (r.population ?? 0) >= minResidents;
}

/**
 * Rank areas for a set of weights. Factors that are the same for every area in the pool (a metro's
 * council and services, say) are dropped: they can't tell its areas apart.
 */
export function rank(rows: FinderRow[], w: Weights, minResidents = MIN_RESIDENTS, floors?: Floors) {
  const pool = rows.filter((r) => rankableRow(r, minResidents));
  const used: Weights = {};
  for (const [f, weight] of Object.entries(w) as [Factor, number][]) {
    if (!weight) continue;
    const vals = new Set(pool.map((r) => good(r, f)).filter((v) => v !== null));
    if (vals.size > 1 || f === "violent" || f === "property" || f === "murder") used[f] = weight;
  }
  return pool
    .filter((r) => meetsFloors(r, floors))
    .map((r) => ({ r, d: matchDetail(r, used) }))
    .filter((x): x is { r: FinderRow; d: Match } => x.d !== null)
    .map((x) => ({ r: x.r, m: x.d.m, missing: x.d.missing, of: x.d.of }))
    .sort((a, b) => b.m - a.m || (b.r.population ?? 0) - (a.r.population ?? 0));
}

/**
 * A preset's ranking as the finder shows it: when schools matter to the preset, an area with no school rating
 * can't top the list on the other figures, so it follows the areas whose schools are rated.
 */
export function presetRank(pool: FinderRow[], w: Weights, preset?: Preset) {
  const ranked = rank(pool, w, undefined, preset?.floors);
  if (!preset || !(preset.weights.schools ?? 0)) return ranked;
  const has = (x: (typeof ranked)[number]) => x.r.schools !== null && x.r.schools !== undefined;
  return [...ranked.filter(has), ...ranked.filter((x) => !has(x))];
}

/** How many results the finder lists. */
export const SHOWN = 20;

const lc = (t: string) => t.charAt(0).toLowerCase() + t.slice(1);

/** "Home burglary 2,4×" -> "home burglary is 2,4× the SA rate". */
export const homeHighText = (h: string) => {
  const m = /^(.*) ([\d\s,]+×)$/.exec(h);
  return m ? `${lc(m[1]!)} is ${m[2]} the SA rate` : lc(h);
};

/** The first minimum of a preset an area fails, in words a home seeker can check; null when it meets them all. */
export function floorMiss(r: FinderRow, f: Floors | undefined): string | null {
  if (!f) return null;
  if ((r.nonres ?? null) !== null && r.homeHigh) return homeHighText(r.homeHigh);
  if (f.violentBandMax !== undefined) {
    if (r.vband === null || r.vband === undefined) return "it has no violent-crime rating";
    if (r.vband > f.violentBandMax) return `recorded violent crime is ${lc(r.vword ?? "above the SA rate")}`;
  }
  if (f.burglaryMax !== undefined) {
    if (r.burglary === null || r.burglary === undefined) return "it has no home-burglary figure";
    if (r.burglary >= f.burglaryMax)
      return `home burglary is ${ratioText(r.burglary)} the SA rate, not below it`;
  }
  if (f.amenitiesMin !== undefined && (r.amenities === null || r.amenities < f.amenitiesMin))
    return "few everyday places are mapped in it";
  if (f.servicesMin !== undefined && (r.services ?? null) !== null && r.services! < f.servicesMin)
    return "basic services in its municipality are among the poorest measured";
  if (f.hospitalKmMax !== undefined) {
    if (r.hospital === null || r.hospital === undefined) return "no hospital is mapped near it";
    if (r.hospital > f.hospitalKmMax) return `the nearest hospital is ${Math.round(r.hospital)} km away`;
  }
  return null;
}

/**
 * "Why isn't Sandton here?" (judge round 3, A4): each business district of the chosen place that a preset's
 * shown results leave out, with the reason. Business districts are the well-known names a home seeker looks
 * for; every other area left out is covered by the preset's own description.
 */
export function whyLeftOut(
  pool: FinderRow[],
  preset: Preset,
  all: { r: FinderRow }[],
  shown = SHOWN,
): { id: string; text: string }[] {
  const at = new Map(all.map((x, i) => [x.r.id, i]));
  return pool
    .filter((r) => (r.nonres ?? null) !== null && rankableRow(r))
    .flatMap((r) => {
      const i = at.get(r.id);
      if (i !== undefined && i < shown) return [];
      const miss = floorMiss(r, preset.floors);
      const text =
        i !== undefined
          ? `${r.name} meets the ${preset.label} minimums but is number ${i + 1} of ${all.length}; only the top ${shown} are listed.`
          : miss
            ? `${r.name} is left out of ${preset.label} because ${miss}.`
            : `${r.name} is left out of ${preset.label} because it has no recorded-crime figure to match on.`;
      return [{ id: r.id, text }];
    });
}

/**
 * The area page's sentence under a business district's visitor note (judge round 3, J1): what the finder does
 * with it, from its own finder row.
 */
export function finderPlacement(r: FinderRow | undefined): string {
  if (!r?.ok) return "The area is left out of the crime rankings and the area finder.";
  if (r.homeHigh)
    return `It is in the area finder with this note, but out of the crime rankings and of the finder's presets and "Best for" lists, because ${homeHighText(r.homeHigh)}: a crime residents bear at home, which this note does not discount.`;
  return `It is in the area finder with this note, and can appear in its presets and "Best for" lists; it is out of the crime rankings.`;
}
