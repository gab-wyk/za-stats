/**
 * The one rating scale the site uses, and the rules that decide whether an area is rated at all.
 * Pure: shared by the build (scores, report, rankings, compare cards) and the browser (search,
 * finder, compare). Change a threshold here and every surface follows. Unit-tested.
 */
import { num } from "./format";
import type { DataStatus, Nonresidential, Station } from "./types";

export type Tone = "good" | "fair" | "poor" | "neutral";

/** No rating, verdict or per-resident word below this many residents (Census 2022). */
export const MIN_RATED_RESIDENTS = 2000;
/** Rankings and the finder need more: small places swing too much from year to year. */
export const MIN_RANKED_RESIDENTS = 5000;
/** A schools rating needs this many schools that wrote matric. */
export const MIN_RATED_SCHOOLS = 3;

/** 0-4: which fifth of areas a 0-100 percentile falls in. */
export const fifth = (pct: number) => Math.min(4, Math.max(0, Math.floor(pct / 20)));
const clamp = (x: number) => Math.max(1, Math.min(99, Math.round(x)));

/**
 * The old crime words, from the national fifth an area falls in. No longer shown: they put 40% of areas
 * in red by construction, whatever crime does. Kept only so tests can prove the ×SA words below never
 * move an area from one side of the scale to the other.
 */
export const quintileWord = (p: number) =>
  p < 20 ? "Very low" : p < 40 ? "Low" : p < 60 ? "Average" : p < 80 ? "High" : "Very high";
export const quintileTone = (p: number): Tone => (p < 40 ? "good" : p < 60 ? "fair" : "poor");

// ---- crime against the SA rate -----------------------------------------------------------------
//
// The crime words compare an area's recorded rate per resident with South Africa's, crime by crime.
// The reading behind the word is the harm-weighted mean of (area rate / SA rate) over the crimes in it
// (lib/scores.ts rateIndex): 1.0 is the SA rate. That mean is never shown as a number, because one crime
// can dominate it (Sea Point: theft from cars 35x, home burglary 1.9x). Only per-crime ratios are shown.

/** Band edges on the x-SA scale: under 0.5, 0.5-0.8, 0.8-1.25, 1.25-2, 2 and over. */
export const XSA_EDGES = [0.5, 0.8, 1.25, 2] as const;
export const XSA_WORDS = [
  "Well below the SA rate",
  "Below the SA rate",
  "About the SA rate",
  "Above the SA rate",
  "Well above the SA rate",
] as const;
/** Band 0-4 (well below ... well above). 2 is "About the SA rate". */
export type Band = 0 | 1 | 2 | 3 | 4;

/**
 * The band for a x-SA reading. The murder guard: when the area's smoothed (eb) murder rate is above the
 * national rate, violent crime never reads below "About the SA rate", whatever the other crimes do.
 */
export function xsaBand(index: number, murderAboveSA = false): Band {
  let b = XSA_EDGES.findIndex((e) => index < e);
  if (b === -1) b = 4;
  if (murderAboveSA && b < 2) b = 2;
  return b as Band;
}
/** A ratio at or above this, printed beside a crime word, means the word may not say "below". */
export const SHOWN_HIGH = 1.25;

/**
 * Word and number never contradict: a crime word reads "Below" or "Well below the SA rate" only when no
 * crime it shows (10 or more cases) is at 1.25× the SA rate or more, and, for break-ins, only when home
 * burglary reads under the SA rate (below 1,0× as printed). Otherwise it reads "About the SA rate". Only lifts a band, never lowers it.
 */
export function consistentBand(b: Band, ratios: CrimeRatio[], kind: "violent" | "property"): Band {
  if (b >= 2) return b;
  const high = ratios.some((r) => !few(r) && r.ratio >= SHOWN_HIGH);
  // As printed: 0.96 reads "1,0×", which is not below the SA rate.
  const burglary =
    kind === "property" &&
    ratios.some((r) => r.key === "burglary-residential" && Math.round(r.ratio * 10) >= 10);
  return high || burglary ? 2 : b;
}

export const bandWord = (b: Band | number): string => XSA_WORDS[Math.max(0, Math.min(4, b))]!;
export const bandTone = (b: Band | number): Tone => (b <= 1 ? "good" : b === 2 ? "fair" : "poor");
/** Meter level, 0-4, further right is better: well below the SA rate fills all five. */
export const bandLevel = (b: Band | number): number => 4 - Math.max(0, Math.min(4, b));

/** "1,9×", "35×": one crime's rate per resident over the SA rate (decimal comma, like every number on the site). */
export function ratioText(r: number): string {
  return r >= 10 ? `${num(r)}×` : `${num(r, 1)}×`;
}

export interface CrimeRatio {
  key: string;
  /** "murder", "theft from cars": lower case, to sit in a sentence. */
  label: string;
  /** Smoothed rate per resident over the national rate. */
  ratio: number;
  /** Cases recorded in the latest year. */
  count: number | null;
}

/** Below this many cases a crime's ratio is noise: the line gives the count instead. */
export const MIN_CASES_FOR_RATIO = 10;

const few = (c: CrimeRatio) => c.count !== null && c.count < MIN_CASES_FOR_RATIO;
/** "1 case", "3 cases". */
export const cases = (n: number) => `${n} ${n === 1 ? "case" : "cases"}`;

/**
 * Below this many murders in the year, the murder ratio is mostly the province's (judge Sprint 2, F9): the
 * smoothed rate (analysis.py `smoothed_rates`, a Poisson-lognormal model with a provincial prior) leans on
 * the province when an area has few cases, so "murder 0 cases (1,0×)" read as "no murders, at the SA rate".
 * Below it, every murder figure on every page is the count with plain words (Red Team round 3, S2): no ratio,
 * rate, bar or rank stands alone. Tiles: "murder 0 cases (too few cases to compare reliably; the province's
 * rate suggests about 1,0×)"; charts, key figures and tables: the count and "too few cases to compare reliably".
 */
export const MURDER_EST_BELOW = 5;
/** The plain words beside a murder count below MURDER_EST_BELOW, wherever a ratio, rate or rank would go. */
export const FEW_CASES_NOTE = "too few cases to compare reliably";
/** What the smoothed ratio is, in plain words, where a tile still gives it. */
export const MURDER_EST_LABEL = "the province's rate suggests about";
/** Is this a murder figure from fewer than MURDER_EST_BELOW cases? */
export const fewMurders = (key: string, count: number | null | undefined): boolean =>
  key === "murder" && typeof count === "number" && count < MURDER_EST_BELOW;
/** Is this crime's printed ratio mostly the province's rather than the area's own measure? */
export const estimated = (c: CrimeRatio) => fewMurders(c.key, c.count);
/**
 * "murder 1,2×", or "home burglary 3 cases" when too few for a ratio. Murder always carries its ratio, so every
 * murder line on every tile is in the same unit and two areas can be set side by side (Red Team Sprint 2, S3:
 * Beacon Bay read "murder 8 cases" beside Punzana's "murder 1,8×"); with few cases it leads with the count, as
 * the ruling's A1 asks, "murder 8 cases (0,6×)". It is the smoothed ratio the murder guard uses. Below
 * MURDER_EST_BELOW cases it says so in plain words: "murder 0 cases (too few cases to compare reliably; the
 * province's rate suggests about 1,0×)".
 */
const one = (c: CrimeRatio) =>
  !few(c)
    ? `${c.label} ${ratioText(c.ratio)}`
    : c.key === "murder"
      ? estimated(c)
        ? `${c.label} ${cases(c.count!)} (${FEW_CASES_NOTE}; ${MURDER_EST_LABEL} ${ratioText(c.ratio)})`
        : `${c.label} ${cases(c.count!)} (${ratioText(c.ratio)})`
      : `${c.label} ${cases(c.count!)}`;
/** Whether a tile note prints this crime's ratio (murder always; others only on enough cases). */
const ratioShown = (c: CrimeRatio) => !few(c) || c.key === "murder";
/** "Recorded: a, b the SA rate"; "the SA rate" only follows a ratio. */
function note(list: CrimeRatio[]): string {
  if (!list.length) return "";
  return `Recorded: ${list.map(one).join(", ")}${/×$/.test(one(list.at(-1)!)) ? " the SA rate" : ""}`;
}

/** The crimes the violent tile names: the murder line always, then the one that drives the reading most. */
export function violentShown(ratios: CrimeRatio[]): CrimeRatio[] {
  const murder = ratios.find((r) => r.key === "murder");
  const driver = ratios
    .filter((r) => r.key !== "murder" && (r.count === null || r.count >= MIN_CASES_FOR_RATIO))
    .sort((a, b) => b.ratio - a.ratio)[0];
  return [murder, driver].filter((x): x is CrimeRatio => Boolean(x));
}

/** The crimes the break-ins tile names: home burglary, then theft from cars. */
export function propertyShown(ratios: CrimeRatio[]): CrimeRatio[] {
  const order = ["burglary-residential", "theft-from-motor-vehicle"];
  return order.map((k) => ratios.find((r) => r.key === k)).filter((x): x is CrimeRatio => Boolean(x));
}

/**
 * The tile note for violent crime: the murder line always, then the crime that drives the reading most
 * (the largest ratio among the others): "Recorded: murder 0.7×, carjacking 8.3× the SA rate".
 */
export function violentNote(ratios: CrimeRatio[]): string {
  return note(violentShown(ratios));
}

/** The tile note for break-ins: each crime on its own, "Recorded: home burglary 1.9×, theft from cars 35× the SA rate". */
export function propertyNote(ratios: CrimeRatio[]): string {
  return note(propertyShown(ratios));
}

/** "About the SA rate" may not stand alone beside murder at this many times the SA rate ... */
export const ABOUT_MURDER = 1.5;
/** ... or beside any crime it shows at this many times. */
export const ABOUT_ANY = 2;

/**
 * What an "About the SA rate" reading must lead with (Red Team Sprint 2, S3: Steenberg read "About the SA rate"
 * beside murder 2,1×). Murder at ABOUT_MURDER× or more, else the highest shown crime at ABOUT_ANY× or more;
 * null for any other band or when neither holds. The word then reads "About the SA rate, but murder 2,1×".
 */
export function aboutHeadline(band: Band, shown: CrimeRatio[]): CrimeRatio | null {
  if (band !== 2) return null;
  // Judged on the figure as printed ("1,5×" from 1.46), so the word and the note a reader sees agree.
  const printed = (r: CrimeRatio) => (r.ratio >= 10 ? Math.round(r.ratio) : Math.round(r.ratio * 10) / 10);
  const withRatio = shown.filter(ratioShown);
  const murder = withRatio.find((r) => r.key === "murder" && printed(r) >= ABOUT_MURDER);
  if (murder) return murder;
  const top = [...withRatio].sort((a, b) => b.ratio - a.ratio)[0];
  return top && printed(top) >= ABOUT_ANY ? top : null;
}

/**
 * "About the SA rate, but murder 2,1×": the band word with the figure it may not hide. A murder ratio from
 * fewer than MURDER_EST_BELOW cases says it is rough: "About the SA rate, but murder roughly 2,1× (few cases)".
 */
export const headlineWord = (word: string, h: CrimeRatio | null | undefined): string =>
  h
    ? estimated(h)
      ? `${word}, but ${h.label} roughly ${ratioText(h.ratio)} (few cases)`
      : `${word}, but ${h.label} ${ratioText(h.ratio)}`
    : word;

// ---- the visitor caveat -----------------------------------------------------------------------

/** A visitor crime at this many times the SA rate per resident or more can trigger the visitor caveat. */
export const VISITOR_RATIO = 5;
/**
 * Crimes that fall on whoever is passing through: cars parked by visitors, street and shop robberies,
 * hijackings on busy roads. Murder, rape, serious assault and home burglary fall mostly on residents, so
 * they can never trigger the caveat: a high murder rate is residents' risk, not an artefact of visitors.
 */
export const VISITOR_CRIMES = ["theft-from-motor-vehicle", "robbery-aggravating", "carjacking"] as const;
/** Crimes against the person that residents bear at home: the contrast the visitor crime must clear. */
export const RESIDENT_CRIMES = ["murder", "rape", "assault-gbh"] as const;
/**
 * The visitor crime must be at least this many times the area's highest resident-crime ratio. A township
 * where carjacking is 9.7× and murder 2.9× (Lingelethu West) fails it: crime there is high across the board,
 * and residents bear it. A beachfront where theft from cars is 35× and murder 0.4× (Sea Point) passes it.
 */
export const VISITOR_CONTRAST = 4;

export interface VisitorFacts {
  nonres: Nonresidential | null;
  /** The seven rated crimes' ratios to the SA rate (violent and break-ins). */
  ratios: CrimeRatio[];
  /** Night light percentile within 5 km, 0-100. */
  lightPct: number | null;
  /** Residential density percentile, 0-100. */
  densityPct: number | null;
}

export type VisitorReason =
  | { kind: "nonres"; nonres: Nonresidential }
  | {
      kind: "ratio";
      crime: CrimeRatio;
      /** The highest of murder, rape and serious assault against the SA rate. */
      resident: number;
    }
  | { kind: "light" };

/**
 * The visitor caveat, mechanically. An area's crime per resident overstates residents' own risk when far
 * more people pass through than live there. The caveat shows when any of these holds, checked in order:
 * 1. the area is a business district, harbour, airport or busy commercial area (pipeline flags.py);
 * 2. a visitor crime (theft from cars, armed robbery, carjacking) is recorded at 5× the SA rate per
 *    resident or more, on at least 10 cases, AND at least 4× the area's highest ratio for murder, rape and
 *    serious assault, so the excess is not crime residents themselves bear;
 * 3. it is in the brightest fifth of areas at night but below the 60th percentile for residential density,
 *    and murder, rape and serious assault are each below twice the SA rate.
 * Published on the about page. Pure; unit-tested.
 */
export function visitorReason(f: VisitorFacts): VisitorReason | null {
  if (f.nonres) return { kind: "nonres", nonres: f.nonres };
  const resident = Math.max(
    0,
    ...f.ratios.filter((r) => (RESIDENT_CRIMES as readonly string[]).includes(r.key)).map((r) => r.ratio),
  );
  const top = f.ratios
    .filter(
      (r) =>
        (VISITOR_CRIMES as readonly string[]).includes(r.key) &&
        r.ratio >= VISITOR_RATIO &&
        r.ratio >= VISITOR_CONTRAST * resident &&
        (r.count === null || r.count >= MIN_CASES_FOR_RATIO),
    )
    .sort((a, b) => b.ratio - a.ratio)[0];
  if (top) return { kind: "ratio", crime: top, resident };
  if ((f.lightPct ?? 0) >= 80 && (f.densityPct ?? 100) < 60 && resident < 2) return { kind: "light" };
  return null;
}

/**
 * F2 (Sprint 1 judge): the theft-from-cars note, for town centres that miss the visitor caveat. Where theft
 * from cars is recorded at 5x the SA rate per resident or more (10+ cases) and is the area's highest ratio of
 * the seven rated crimes, but the visitor caveat does not apply (usually because murder, rape or assault is
 * too high for the 4x contrast: Point, Durban: theft from cars 9.9x, murder 2.5x), one note says that cars
 * parked by people who do not live there are counted too. It is about theft from cars only: it never touches
 * the ratings, never names another crime as overstated, and says the other crimes are not discounted.
 * Pure; unit-tested; published on the about page.
 */
export interface CarNote {
  ratio: number;
  /** The highest of murder, rape and serious assault against the SA rate. */
  resident: number;
}
export function carNote(f: VisitorFacts): CarNote | null {
  if (visitorReason(f)) return null;
  const car = f.ratios.find((r) => r.key === "theft-from-motor-vehicle");
  if (!car || car.ratio < VISITOR_RATIO || (car.count !== null && car.count < MIN_CASES_FOR_RATIO))
    return null;
  if (f.ratios.some((r) => r.key !== car.key && r.ratio > car.ratio)) return null;
  const resident = Math.max(
    0,
    ...f.ratios.filter((r) => (RESIDENT_CRIMES as readonly string[]).includes(r.key)).map((r) => r.ratio),
  );
  return { ratio: car.ratio, resident };
}

// ---- schools ----------------------------------------------------------------------------------

export interface SchoolCounts {
  /** Secondary and combined schools: those that could write matric. */
  high: number;
  /** Of those, how many have a published NSC result. */
  rated: number;
}

/**
 * The schools gate: an area's schools are rated only when more than half of its high schools have a
 * published NSC (DBE) result. Independent schools mostly write the IEB, which publishes no school-level
 * results, so an area where most high schools are independent would be rated on a few public schools.
 */
export const schoolsGate = (c: SchoolCounts): boolean => c.high > 0 && c.rated * 2 > c.high;

/**
 * Where a crime percentile sits, in the same words as every other reading: a bad result reads
 * "Worse than 94% of areas", a good one "Better than 82% of areas". Never 0% or 100%.
 */
export const crimeShare = (p: number, of = "areas") =>
  p >= 50 ? `Worse than ${clamp(p)}% of ${of}` : `Better than ${clamp(100 - p)}% of ${of}`;

/** A "goodness" percentile (higher is better) placed among areas or councils. */
export const betterShare = (g: number, of = "areas") =>
  g >= 50 ? `Better than ${clamp(g)}% of ${of}` : `Worse than ${clamp(100 - g)}% of ${of}`;

export const amenityWord = (p: number) =>
  p < 20 ? "Sparse" : p < 40 ? "Limited" : p < 60 ? "Fair" : p < 80 ? "Good" : "Excellent";
// Every reading is toned by fifth: the two best fifths good, the middle fair, the two worst poor.
export const amenityTone = (p: number): Tone => (p >= 60 ? "good" : p >= 40 ? "fair" : "poor");

export const schoolWord = (rank: number) =>
  rank >= 80
    ? "Very good"
    : rank >= 60
      ? "Good"
      : rank >= 40
        ? "Average"
        : rank >= 20
          ? "Below average"
          : "Low";
export const schoolTone = (rank: number): Tone => (rank >= 60 ? "good" : rank < 40 ? "poor" : "fair");

/** Night light in words. It says how lit an area is, not how lively or safe. */
export const lightWord = (p: number) =>
  p < 20
    ? "Very dark"
    : p < 40
      ? "Dark"
      : p < 60
        ? "Moderately lit"
        : p < 80
          ? "Brightly lit"
          : "Very brightly lit";

// ---- whether an area is rated ----------------------------------------------------------------

export interface StatusInput {
  data_status?: DataStatus | undefined;
  nonresidential?: Nonresidential | null | undefined;
  neighbour?: string | null | undefined;
  total?: number | null;
  series?: (number | null)[];
  population?: number | null | undefined;
}

export interface AreaStatus {
  status: DataStatus;
  nonres: Nonresidential | null;
  neighbour: string | null;
}

/**
 * The data contract with the pipeline: data_status, nonresidential and neighbour. Older data
 * without the fields falls back to the same rules: no figures at all is "no_data" (never zero
 * crime), fewer than 2,000 residents is "too_small".
 */
export function statusOf(x: StatusInput): AreaStatus {
  let status = x.data_status;
  if (!status) {
    const any = (x.series ?? []).some((v) => typeof v === "number" && v > 0) || (x.total ?? 0) > 0;
    status = !any
      ? "no_data"
      : x.population !== null && x.population !== undefined && x.population < MIN_RATED_RESIDENTS
        ? "too_small"
        : "ok";
  }
  return { status, nonres: x.nonresidential ?? null, neighbour: x.neighbour ?? null };
}

/** Crimes residents bear at home or among themselves, which visitors do not add to (cf. VISITOR_CRIMES). */
export const HOME_CRIMES = ["murder", "rape", "assault-gbh", "burglary-residential"] as const;
/** A business district with any HOME_CRIMES at this many times the SA rate or more is in no preset list. */
export const HOME_CRIME_MAX = 2;

/**
 * The highest crime residents bear at home at HOME_CRIME_MAX× the SA rate or more, on enough cases to measure
 * (10, or 5 for murder): "home burglary 3,9×" in Brooklyn. Null when there is none. The visitor caveat never
 * discounts these, so a business district with one is left out of every preset ("Best for" and the finder's
 * presets): its shops and night lights serve visitors, and the caveat beside it must not read as reassurance
 * (Red Team round 3, S3).
 */
export function homeCrimeHigh(ratios: CrimeRatio[]): CrimeRatio | null {
  const measured = (c: CrimeRatio) =>
    c.count === null || (c.key === "murder" ? c.count >= MURDER_EST_BELOW : c.count >= MIN_CASES_FOR_RATIO);
  return (
    ratios
      .filter(
        (c) => (HOME_CRIMES as readonly string[]).includes(c.key) && measured(c) && c.ratio >= HOME_CRIME_MAX,
      )
      .sort((a, b) => b.ratio - a.ratio)[0] ?? null
  );
}

/** May this area appear in the crime and everyday-places rankings? Rated, residential, 5,000+ residents. */
export function rankable(st: AreaStatus, population: number | null | undefined): boolean {
  return st.status === "ok" && st.nonres === null && (population ?? 0) >= MIN_RANKED_RESIDENTS;
}

/** Non-residential kinds that can also be where people live: a city centre, a business district. */
export const LIVED_IN_KINDS: readonly Nonresidential[] = ["cbd", "commercial"];
/** ... when residential density is at least this percentile nationally (the national median). */
export const LIVED_IN_DENSITY_PCT = 50;

/**
 * May this area appear in the area finder and the "Best for" (persona) rankings? Every rankable area, and
 * also a business district or commercial precinct (pipeline flags.py) that is lived in: rated, at least
 * MIN_RANKED_RESIDENTS residents (the same floor as every other area), and residential density at or above
 * the national median (LIVED_IN_DENSITY_PCT). Harbours and airports never: almost nobody lives there. Such an
 * area always carries its visitor caveat beside its result (judge Sprint 2, "next step": Sandton, Bramley,
 * Randburg and Brooklyn were hidden from the finder, though the suburb pages send people to them).
 *
 * Crime per resident there reads higher than residents' own risk, so a preset's crime floors can only leave
 * such an area out wrongly, never let it in wrongly: every blurb still holds for every area listed.
 */
export function findable(
  st: AreaStatus,
  population: number | null | undefined,
  densityPct: number | null | undefined,
): boolean {
  if (st.status !== "ok" || (population ?? 0) < MIN_RANKED_RESIDENTS) return false;
  if (st.nonres === null) return true;
  return LIVED_IN_KINDS.includes(st.nonres) && (densityPct ?? -1) >= LIVED_IN_DENSITY_PCT;
}

export const NONRES_NOTE: Record<Nonresidential, string> = {
  cbd: "a business district",
  commercial: "a busy commercial and shopping area",
  port: "a harbour",
  airport: "an airport",
};

/**
 * The visitor caveat in words (lib/scale.ts visitorReason), the same on the area page, report, embed and
 * compare, and beside the area in finder results and "Best for" rankings.
 */
export function visitorText(name: string, v: VisitorReason): string {
  // Only crimes that fall on whoever passes through are said to read high (Red Team round 3, S3): never the
  // crimes residents bear at home, which visitors do not add to.
  const tail =
    "Crime is counted per resident, so street crimes that fall on visitors (armed robbery, theft from cars, carjacking) read higher than the risk to residents. Home burglary, murder, rape and assault are not discounted.";
  if (v.kind === "nonres")
    return `${name} is ${NONRES_NOTE[v.nonres]}: far more people work, shop or travel through it than live in it. ${tail}`;
  if (v.kind === "ratio")
    // Only the visitor crime is said to overstate residents' risk: never murder, rape or assault.
    return `Recorded ${v.crime.label} is ${ratioText(v.crime.ratio)} the SA rate per resident, while murder, rape and serious assault are at most ${ratioText(v.resident)}: visitors, workers and shoppers add to ${v.crime.label}. It is counted per resident, so ${v.crime.label} reads higher than the risk to residents.`;
  return `${name} is among the brightest fifth of areas at night but not densely lived in: it draws many visitors, workers and shoppers. ${tail}`;
}

// ---- names -----------------------------------------------------------------------------------

/** SAPS station names that read badly as place names. */
const DISPLAY: Record<string, string> = {
  "int-airp-king-shaka": "King Shaka International Airport",
  "or-tambo-intern-airp": "OR Tambo International Airport",
  "jhb-central": "Johannesburg Central",
  "balfour-tvl": "Balfour (Mpumalanga)",
  "heidelberg-c": "Heidelberg (Western Cape)",
  "heidelberg-gp": "Heidelberg (Gauteng)",
  "middelburg-ec": "Middelburg (Eastern Cape)",
  "richmond-c": "Richmond (Northern Cape)",
  "mpumalanga-kzn": "Mpumalanga (KwaZulu-Natal)",
  "gans-bay": "Gansbaai",
  mcgregor: "McGregor",
  "maydon-wharf": "Maydon Wharf (Durban harbour)",
  "middelburg-mpumalang": "Middelburg (Mpumalanga)",
  "mayville-kzn": "Mayville (Durban)",
  "hilton-kzn": "Hilton (KwaZulu-Natal)",
  "richmond-kzn": "Richmond (KwaZulu-Natal)",
  "kwamashu-e": "KwaMashu East",
  "lingelethu-west": "Lingelethu West",
  "thaba-nchu": "Thaba Nchu",
  kwazakele: "KwaZakhele",
  kwadabeka: "KwaDabeka",
  kwadukuza: "KwaDukuza",
  kwadwesi: "KwaDwesi",
  kwamakhutha: "KwaMakhutha",
  kwambonambi: "KwaMbonambi",
  kwamhlanga: "KwaMhlanga",
  kwamsane: "KwaMsane",
  kwandengane: "KwaNdengane",
  kwandengezi: "KwaNdengezi",
  kwanobuhle: "KwaNobuhle",
  kwanojoli: "KwaNojoli",
  kwanokuthula: "KwaNokuthula",
  kwanonqaba: "KwaNonqaba",
};
const CODES: Record<string, string> = {
  C: "Western Cape",
  WC: "Western Cape",
  EC: "Eastern Cape",
  NC: "Northern Cape",
  GP: "Gauteng",
  Gp: "Gauteng",
  KZN: "KwaZulu-Natal",
  MP: "Mpumalanga",
  NW: "North West",
  FS: "Free State",
  LP: "Limpopo",
  TVL: "Mpumalanga",
};

/** The name to show for an area: curated fixes, then "Name(EC)" style suffixes spelled out. */
export function displayName(id: string, name: string): string {
  const fixed = DISPLAY[id];
  if (fixed) return fixed;
  return name.replace(/\s*\((C|WC|EC|NC|GP|Gp|KZN|MP|NW|FS|LP)\)$/, (_, c: string) => ` (${CODES[c]})`);
}

/** Readable names on a station document: its own, its neighbours' and its peers'. */
export function named(s: Station): Station {
  s.name = displayName(s.id, s.name);
  for (const n of s.neighbours ?? []) n.name = displayName(n.id, n.name);
  for (const p of s.analysis?.peers?.areas ?? []) p.name = displayName(p.id, p.name);
  return s;
}

const METRO_LABEL: Record<string, string> = {
  "City of Cape Town District": "City of Cape Town",
  "Johannesburg District": "City of Johannesburg",
  "eThekwini District": "eThekwini (Durban)",
  "Tshwane District": "City of Tshwane",
  "Ekurhuleni District": "City of Ekurhuleni",
  "Nelson Mandela District": "Nelson Mandela Bay",
  "Buffalo City District": "Buffalo City",
  "Mangaung District": "Mangaung",
};

/** "Johannesburg District" -> "City of Johannesburg"; port-of-entry groups in plain words. */
export function districtLabel(district: string): string {
  const metro = METRO_LABEL[district];
  if (metro) return metro;
  const port = /^(.+): ports of entry: (Air|Sea)$/i.exec(district);
  if (port) return `${port[2] === "Air" ? "Airports" : "Harbours"}, ${provinceLabel(port[1]!)}`;
  return district;
}

export const provinceLabel = (p: string) => p.replace(/^Kwazulu-Natal$/i, "KwaZulu-Natal");
