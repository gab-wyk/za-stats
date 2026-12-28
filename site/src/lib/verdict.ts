/**
 * The short verdict under an area's name. It is written from the area's own standout facts, not
 * from a fixed template: the safety sentence names the area, then the most unusual crime figure
 * (with its numbers), then at most two of the area's strongest other facts. Pure; unit-tested.
 */
import { finYear, num } from "./format";
import { MIN_CASES_FOR_RATIO, NONRES_NOTE, ratioText, type CrimeRatio, type Tone } from "./scale";
import type { DataStatus, Nonresidential } from "./types";

interface Word {
  word: string;
  tone: Tone;
  /** Each crime in the reading against the SA rate (lib/scale.ts); the property sentence names each one. */
  ratios?: CrimeRatio[] | undefined;
  /** The figure an "About the SA rate" word leads with (lib/scale.ts aboutHeadline); `word` already ends with it. */
  headline?: CrimeRatio | null | undefined;
}

export interface VerdictFacts {
  name: string;
  status: DataStatus;
  nonres: Nonresidential | null;
  population: number | null;
  /** Serious crimes in the latest year, and that year. */
  total?: number | null;
  year?: string;
  /** For areas without figures: the neighbouring station that probably records their crime. */
  neighbourName?: string | null;
  violent?: Word | null;
  property?: Word | null;
  /**
   * The crime furthest from the national rate per resident, if any is far from it. Low car crime is
   * never the standout: it mostly means few cars.
   */
  standout?: { crime: string; rate: number; national: number; count?: number; year?: string } | null;
  /** Several suburbs and a centre under one set of figures. */
  mixedSuburbs?: number | null;
  /** E.g. "fell about 2,1% a year from 2016/17 to 2025/26" (only for a tested trend). */
  trend?: { text: string; strong: boolean } | null;
  schools?: { rank: number; pass: number; n: number; year: number | string } | null;
  amenities?: { pct: number; total: number; hospitalKm: number | null; kinds?: string[] } | null;
  commute?: { hub: string; text: string; min: number } | null;
  council?: { muni: string; code: string; year: number } | null;
}

const lc = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * The parts a page may leave out because a line beside the text already gives them: the visitors (a note says it in
 * full), the rates against the SA rate, the trend, and the figures on schools, places, the drive and the council.
 */
export type VerdictPart = "visitors" | "rates" | "trend" | "schools" | "places" | "drive" | "council";

/** "1.9× the SA rate", or "3 cases" when too few for a rate. */
function against(c: CrimeRatio): string {
  if (c.count !== null && c.count < MIN_CASES_FOR_RATIO)
    return `${num(c.count)} ${c.count === 1 ? "case" : "cases"}`;
  return `${ratioText(c.ratio)} the SA rate`;
}

/**
 * The safety sentence: violent crime in the x-SA word, then home burglary and theft from cars each on its
 * own. Never one "break-ins" word: theft from cars can be 35× the SA rate where home burglary is half of it.
 */
function safetySentence(f: VerdictFacts): string {
  const v = f.violent;
  if (!v) return "";
  // "about the SA rate per resident, but murder is 2,1× the SA rate": the figure the word may not hide.
  const word = v.headline ? v.word.replace(/, but .*$/, "") : v.word;
  // A murder line from 0 to 4 cases never leads (lib/scale.ts aboutHeadline), so the headline is always measured.
  const but = !v.headline ? "" : `, but ${v.headline.label} is ${ratioText(v.headline.ratio)} the SA rate`;
  const head = `Recorded violent crime in ${f.name} is ${lc(word)} per resident${but}`;
  const r = f.property?.ratios ?? [];
  const b = r.find((x) => x.key === "burglary-residential");
  const c = r.find((x) => x.key === "theft-from-motor-vehicle");
  if (!b && !c) return `${head}.`;
  const parts = [
    b && `home burglary is ${against(b)}`,
    c &&
      (c.count !== null && c.ratio >= 10
        ? // Ten times the SA rate or more is mostly cars of people passing through: the count leads.
          `${num(c.count)} thefts from cars were recorded (${ratioText(c.ratio)} the SA rate per resident)`
        : `theft from cars ${b ? "" : "is "}${against(c)}`),
  ].filter(Boolean);
  return `${head}; ${parts.join(" and ")}.`;
}

function standoutSentence(f: VerdictFacts, rates: boolean): string {
  const s = f.standout;
  if (!s || !s.national) return "";
  // Already named, with its ratio, in the safety sentence.
  if (f.property?.ratios?.length && /^(home burglary|theft from cars)$/.test(s.crime)) return "";
  // The figure the safety sentence led with.
  if (f.violent?.headline?.label === s.crime) return "";
  const ratio = s.rate / s.national;
  const cases =
    s.count !== undefined
      ? ` (${num(s.count)} ${s.count === 1 ? "case" : "cases"}${s.year ? ` in ${s.year}` : ""})`
      : "";
  if (!rates && (s.count === undefined || s.count >= MIN_CASES_FOR_RATIO)) return "";
  if (ratio >= 1.5) return `${cap(s.crime)} is ${ratioText(ratio)} the SA rate${cases}.`;
  if (ratio > 0.5) return "";
  // F6: a count is set against a count, never against a rate.
  const expect = f.population ? (s.national * f.population) / 1e5 : null;
  const atNational =
    expect !== null
      ? ` At the SA rate, a precinct the size of ${f.name} would have about ${num(expect, expect < 2 ? 1 : 0)}.`
      : "";
  const when = s.year ? ` in ${s.year}` : "";
  if (s.count === 0)
    return `No ${s.crime === "murder" ? "murders were" : `cases of ${s.crime} were`} recorded in ${f.name}${when}.${atNational}`;
  if (s.count !== undefined && s.count < MIN_CASES_FOR_RATIO) {
    // Too few cases for a rate worth quoting: the count against the count the SA rate implies.
    const what =
      s.crime === "murder"
        ? `${num(s.count)} ${s.count === 1 ? "murder" : "murders"}`
        : `${num(s.count)} ${s.count === 1 ? "case" : "cases"} of ${s.crime}`;
    return `${f.name} recorded ${what}${when}.${atNational}`;
  }
  return `${cap(s.crime)} in ${f.name} is ${ratioText(ratio)} the SA rate${cases}.`;
}

/** Other facts, strongest first; only the clearly unusual ones make the verdict. */
function extras(f: VerdictFacts, skip: readonly VerdictPart[]): { text: string; strength: number }[] {
  const out: { text: string; strength: number }[] = [];
  if (f.mixedSuburbs)
    out.push({
      text: `One set of figures covers ${f.name}’s centre and its ${f.mixedSuburbs} suburbs, so streets differ far more than the figures show.`,
      strength: 100,
    });
  if (f.trend && !skip.includes("trend"))
    out.push({
      text: `Recorded serious crime in ${f.name} ${f.trend.text}.`,
      strength: f.trend.strong ? 40 : 28,
    });
  if (f.schools && !skip.includes("schools")) {
    const { rank, pass, n, year } = f.schools;
    if (rank >= 80)
      out.push({
        text: `${num(pass, 0)}% of matric candidates at ${f.name}’s ${n} schools passed in ${year}.`,
        strength: rank - 50,
      });
    else if (rank < 20)
      out.push({
        text: `${num(pass, 0)}% of matric candidates at ${f.name}’s ${n} schools passed in ${year}.`,
        strength: 50 - rank,
      });
  }
  if (f.amenities && !skip.includes("places")) {
    const { pct, total, hospitalKm } = f.amenities;
    // Only the kinds of place that are actually there: never "clinics" where none are mapped.
    const kinds = f.amenities.kinds ?? ["shops", "transport stops", "parks"];
    const what =
      kinds.length > 1 ? `${kinds.slice(0, -1).join(", ")} and ${kinds.at(-1)}` : (kinds[0] ?? "places");
    if (pct >= 85 && kinds.length)
      out.push({
        // The number is every kind together: never "185 health facilities" when most are bus stops.
        text: `${num(total)} places are mapped in ${f.name} on OpenStreetMap, among them ${what}.`,
        strength: pct - 55,
      });
    else if (pct < 15)
      out.push({
        text: `${num(total)} ${total === 1 ? "place" : "places"} (${what}) ${total === 1 ? "is" : "are"} mapped in ${f.name}${hospitalKm !== null && hospitalKm >= 15 ? `, and the nearest hospital is ${num(hospitalKm)} km away` : ""}.`,
        strength: 45 - pct,
      });
  }
  if (f.commute && !skip.includes("drive")) {
    if (f.commute.min <= 15)
      out.push({
        text: `From ${f.name}, ${f.commute.hub} is ${f.commute.text} away by car, without traffic.`,
        strength: 26,
      });
    else if (f.commute.min >= 120)
      out.push({
        text: `The nearest business centre to ${f.name}, ${f.commute.hub}, is ${f.commute.text} away by car.`,
        strength: 27,
      });
  }
  if (f.council && !skip.includes("council")) {
    const { muni, code, year } = f.council;
    if (code === "adverse" || code === "disclaimer")
      out.push({
        text: `${muni}, the council for ${f.name}, got ${code === "adverse" ? "an adverse opinion" : "a disclaimer of opinion"} from the Auditor-General for ${finYear(year)}.`,
        strength: 45,
      });
    else if (code === "outstanding")
      out.push({
        text: `${muni}, the council for ${f.name}, did not hand in its ${finYear(year)} accounts for audit on time.`,
        strength: 45,
      });
  }
  return out.sort((a, b) => b.strength - a.strength);
}

export function verdict(f: VerdictFacts, skip: readonly VerdictPart[] = []): string {
  const rates = !skip.includes("rates");
  if (f.status === "no_data")
    return [
      rates ? `SAPS publishes no crime figures for ${f.name}.` : "",
      f.neighbourName ? `Crime here is probably recorded at ${f.neighbourName}.` : "",
    ]
      .filter(Boolean)
      .join(" ");
  if (f.status === "too_small") {
    const people = f.population
      ? `about ${num(Math.max(10, Math.round(f.population / 10) * 10))}`
      : "very few";
    return f.nonres
      ? `${f.name} is ${NONRES_NOTE[f.nonres]} with ${people} residents: too few for a crime rate, so only the number of cases is given.`
      : `${cap(people)} people live in ${f.name}: too few for a fair crime rate, so only the number of cases is given.`;
  }
  const out: string[] = [];
  if (f.nonres && !skip.includes("visitors"))
    out.push(
      `${f.name} is ${NONRES_NOTE[f.nonres]}: far more people work, shop or travel through it than live in it, so street crime per resident reads high.`,
    );
  if (!f.violent && f.total)
    out.push(
      `SAPS recorded ${num(f.total)} serious crimes in ${f.name}${f.year ? ` in ${f.year}` : ""}, but there is no rate per resident yet.`,
    );
  out.push(rates ? safetySentence(f) : "", standoutSentence(f, rates));
  // Three sentences at most: the reader came for a short answer.
  const room = 3 - out.filter(Boolean).length;
  const more = extras(f, skip)
    .filter((x) => x.strength >= 25)
    .slice(0, Math.max(0, room))
    .map((x) => x.text);
  out.push(...more);
  return out.filter(Boolean).join(" ");
}
