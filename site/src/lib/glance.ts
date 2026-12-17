/**
 * The five ratings at the top of every area page, in one place so the area page, the embed, the
 * report and compare show exactly the same words. Pure: takes a station and its scorecard.
 */
import { getMeta } from "./data";
import { finYear, num } from "./format";
import type { Scorecard } from "./scores";
import {
  bandLevel,
  fifth,
  MIN_RATED_RESIDENTS,
  MIN_RATED_SCHOOLS,
  ratioText,
  schoolsGate,
  type Tone,
  type CarNote,
} from "./scale";
import { schoolCounts } from "./scores";
import type { Station } from "./types";

export interface Tile {
  key: "violent" | "property" | "schools" | "convenience" | "gov";
  label: string;
  word: string;
  tone: Tone | "none";
  /** 0-4: which fifth of areas (crime: which band against the SA rate), worst to best. Absent for categories and unrated tiles. */
  level?: number | undefined;
  note?: string | undefined;
  /** Secondary lines under the note: for crime, the national percentile and the metro or province position. */
  lines?: string[] | undefined;
  /** What the meter says to a screen reader, when not "... fifth of areas". */
  meter?: string | undefined;
}

/** What a meter says to a screen reader, the same words on every page. */
export const meterLabel = (level: number): string =>
  `${["Worst", "Second-worst", "Middle", "Second-best", "Best"][Math.max(0, Math.min(4, Math.round(level)))]} fifth of areas`;

/** The area-page section each rating is explained in. */
export const TILE_SECTION: Record<Tile["key"], string> = {
  violent: "h-safety",
  property: "h-safety",
  schools: "h-schools",
  convenience: "h-around",
  gov: "h-council",
};

/** Why a schools tile is withheld: most high schools have no public matric result. */
export const SCHOOLS_GATED_NOTE = (rated: number, high: number) =>
  `Only ${rated} of ${high} high schools have public matric (NSC) results; independent schools mostly write the IEB, which publishes no school-level results`;

/** The visitor caveat in words: lives in lib/scale.ts so the finder rows can carry it too. */
export { visitorText } from "./scale";

/**
 * The theft-from-cars note in words (lib/scale.ts carNote): theft from cars only, and it says so. Deliberately
 * free of the caveat's phrases ("risk to residents", "visitors, workers and shoppers"), which belong to the rule.
 */
export function carNoteText(name: string, c: CarNote): string {
  return `Theft from cars in ${name} is recorded at ${ratioText(c.ratio)} the SA rate per resident. It is counted where a car is broken into, not where its owner lives: if many cars parked here belong to people who come to work or shop, this one figure overstates what happens to residents' own cars. The figures do not show how many do. Nothing else is discounted: the highest of murder, rape and serious assault here is ${ratioText(c.resident)} the SA rate.`;
}

/** The Auditor-General's outcome in its own terms, never a verdict of ours. */
export const AG_WORDS: Record<string, string> = {
  unqualified: "Clean audit",
  unqualified_emphasis_of_matter: "Unqualified, with findings",
  qualified: "Qualified audit",
  adverse: "Adverse audit",
  disclaimer: "Disclaimer of opinion",
  outstanding: "Accounts not submitted",
};

/** Where a crime percentile falls, in fifths: two exact percentiles from noisy rates claim too much. */
export function crimeFifth(pct: number): string {
  const f = fifth(Math.max(0, Math.min(99.9, pct)));
  return [
    "among the 20% of SA areas with the least",
    "below the middle of SA areas",
    "around the middle of SA areas",
    "above the middle of SA areas",
    "among the 20% of SA areas with the most",
  ][f]!;
}

export function glanceTiles(s: Station, card: Scorecard): Tile[] {
  const st = card.status.status;
  const unrated =
    st === "no_data"
      ? { word: "No SAPS figures", note: "SAPS publishes none for this station" }
      : st === "too_small"
        ? { word: "Not rated", note: `Fewer than ${num(MIN_RATED_RESIDENTS)} residents` }
        : { word: "No figure", note: undefined };
  const crime = (key: "violent" | "property", label: string): Tile => {
    const r = card[key];
    return r
      ? {
          key,
          label,
          word: r.word,
          // A low recorded break-in rate is not a sign of safety: many break-ins are never reported.
          tone: key === "property" && r.tone === "good" ? "neutral" : r.tone,
          level: bandLevel(r.band ?? 2),
          note: r.note,
          lines: [
            r.pct !== undefined ? `Nationally: ${crimeFifth(r.pct)}` : "",
            key === "property" ? "Counts only what is reported to police; many break-ins are not" : "",
          ].filter(Boolean),
          meter: `${r.word}, recorded crime per resident`,
        }
      : { key, label, word: unrated.word, tone: "none", note: unrated.note };
  };
  const m = s.schools?.matric ?? null;
  const unplaced = !s.schools && (getMeta().area?.schools?.unplaced_provinces ?? []).includes(s.province);
  const counts = schoolCounts(s);
  // Enough matric schools, but most high schools have no public result: withheld, never rated on the few.
  const gated = Boolean(s.schools && counts.high > 0 && !schoolsGate(counts));
  const sm = getMeta().area?.schools;
  const pass = sm?.national_pass ?? null;
  const schools: Tile = card.schools
    ? {
        key: "schools",
        label: "Schools",
        word: `${num(m!.pct!, 0)}% passed matric`,
        tone: "none",
        note: `${m!.schools} schools${sm?.nsc_year ? `, ${sm.nsc_year}` : ""}${pass ? ` · South Africa: ${num(pass, 0)}%` : ""}. A pass rate says who passed, not how well`,
      }
    : {
        key: "schools",
        label: "Schools",
        word: gated
          ? "Too few results published"
          : s.schools
            ? "Too few wrote matric"
            : unplaced
              ? "Not mapped"
              : "No schools",
        tone: "none",
        note: gated
          ? SCHOOLS_GATED_NOTE(counts.rated, counts.high)
          : s.schools
            ? `${m?.schools ?? 0} of ${num(s.schools.count)} schools wrote matric; a pass rate needs ${MIN_RATED_SCHOOLS}`
            : unplaced
              ? `The DBE list gives no locations for ${s.province} schools`
              : undefined,
      };
  const hospital = s.access?.find((a) => a.key === "hospital");
  // Clinics, pharmacies, food shops, transport stops, parks and libraries mapped inside the area.
  const places = s.amenities
    ? s.amenities.counts.filter((c) => c.key !== "schools").reduce((a, c) => a + c.in_area, 0)
    : null;
  const audit = s.municipality?.audit.at(-1);
  return [
    crime("violent", "Violent crime"),
    crime("property", "Break-ins and car crime"),
    schools,
    {
      key: "convenience",
      label: "Shops and services",
      word:
        card.convenience && places !== null
          ? `${num(places)} places mapped`
          : st === "too_small"
            ? "Not rated"
            : "No figure",
      tone: "none",
      note: [
        hospital ? `Nearest hospital ${num(hospital.km, hospital.km < 10 ? 1 : 0)} km` : "",
        card.convenience ? "OpenStreetMap: coverage varies, so a low count can mean not mapped yet" : "",
      ]
        .filter(Boolean)
        .join(". "),
    },
    {
      key: "gov",
      label: "Council",
      word: audit ? (AG_WORDS[audit.code] ?? audit.label) : st === "too_small" ? "Not rated" : "No figure",
      tone: "none",
      // A category, not a percentile: no meter.
      note: audit ? `${s.municipality?.name ?? "Municipality"}, audit ${finYear(audit.year)}` : undefined,
    },
  ];
}

/** One area as the compare page sees it (pages/area/[id]/card.json.ts). */
export interface AreaCard {
  id: string;
  name: string;
  where: string;
  status: string;
  nonres: string | null;
  population: number | null;
  verdict: string;
  caveat: boolean;
  /** The visitor caveat in words (visitorText), when it applies. */
  caveatText: string | null;
  /** The theft-from-cars note (carNoteText), when it applies. */
  carNote?: string | null;
  mixed: boolean;
  tiles: Tile[];
  trend: { word: string; tone: string; detail: string } | null;
  rates: { key: string; label: string; rate: number | null; national: number | null; count: number | null }[];
  total: number | null;
  yoy: number | null;
  series: (number | null)[];
}
