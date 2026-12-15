/**
 * The five ratings at the top of every area page, in one place so the area page, the embed, the
 * report and compare show exactly the same words. Pure: takes a station and its scorecard.
 */
import { getMeta } from "./data";
import { num } from "./format";
import type { Scorecard } from "./scores";
import {
  bandLevel,
  fifth,
  MIN_RATED_RESIDENTS,
  MIN_RATED_SCHOOLS,
  NONRES_NOTE,
  ratioText,
  schoolsGate,
  type Tone,
  type CarNote,
  type VisitorReason,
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
  convenience: "h-living",
  gov: "h-council",
};

/** Why a schools tile is withheld: most high schools have no public matric result. */
export const SCHOOLS_GATED_NOTE = (rated: number, high: number) =>
  `Only ${rated} of ${high} high schools have public matric (NSC) results; independent schools mostly write the IEB, which publishes no school-level results`;

/**
 * The visitor caveat in words (lib/scale.ts visitorReason), the same on the area page, report, embed and
 * compare.
 */
export function visitorText(name: string, v: VisitorReason): string {
  const tail = "Crime is counted per resident, so the ratings read higher than the risk to residents.";
  if (v.kind === "nonres")
    return `${name} is ${NONRES_NOTE[v.nonres]}: far more people work, shop or travel through it than live in it. ${tail}`;
  if (v.kind === "ratio")
    // Only the visitor crime is said to overstate residents' risk: never murder, rape or assault.
    return `Recorded ${v.crime.label} is ${ratioText(v.crime.ratio)} the SA rate per resident, while murder, rape and serious assault are at most ${ratioText(v.resident)}: visitors, workers and shoppers add to ${v.crime.label}. It is counted per resident, so ${v.crime.label} reads higher than the risk to residents.`;
  return `${name} is among the brightest fifth of areas at night but not densely lived in: it draws many visitors, workers and shoppers. ${tail}`;
}

/**
 * The theft-from-cars note in words (lib/scale.ts carNote): theft from cars only, and it says so. Deliberately
 * free of the caveat's phrases ("risk to residents", "visitors, workers and shoppers"), which belong to the rule.
 */
export function carNoteText(name: string, c: CarNote): string {
  return `Theft from cars in ${name} is recorded at ${ratioText(c.ratio)} the SA rate per resident. It is counted where a car is broken into, not where its owner lives: if many cars parked here belong to people who come to work or shop, this one figure overstates what happens to residents' own cars. The figures do not show how many do. Nothing else is discounted: the highest of murder, rape and serious assault here is ${ratioText(c.resident)} the SA rate.`;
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
          tone: r.tone,
          level: bandLevel(r.band ?? 2),
          note: r.note,
          lines: [r.share ? `Nationally: ${r.share.toLowerCase()}` : "", r.local ?? ""].filter(Boolean),
          meter: `${r.word}, recorded crime per resident`,
        }
      : { key, label, word: unrated.word, tone: "none", note: unrated.note };
  };
  const m = s.schools?.matric ?? null;
  const unplaced = !s.schools && (getMeta().area?.schools?.unplaced_provinces ?? []).includes(s.province);
  const counts = schoolCounts(s);
  // Enough matric schools, but most high schools have no public result: withheld, never rated on the few.
  const gated = Boolean(s.schools && counts.high > 0 && !schoolsGate(counts));
  const schools: Tile = card.schools
    ? {
        key: "schools",
        label: "Schools",
        word: card.schools.word,
        tone: card.schools.tone,
        level: fifth(card.schools.pct),
        note:
          m?.pct !== null && m?.pct !== undefined
            ? `Matric pass ${num(m.pct, 0)}%, ${m.schools} schools`
            : undefined,
      }
    : {
        key: "schools",
        label: "Schools",
        word: gated ? "Not rated" : s.schools ? "Too few to rate" : unplaced ? "Not mapped" : "No schools",
        tone: "none",
        note: gated
          ? SCHOOLS_GATED_NOTE(counts.rated, counts.high)
          : s.schools
            ? `${m?.schools ?? 0} of ${num(s.schools.count)} schools wrote matric; a rating needs ${MIN_RATED_SCHOOLS}`
            : unplaced
              ? `The DBE list gives no locations for ${s.province} schools`
              : undefined,
      };
  const hospital = s.access?.find((a) => a.key === "hospital");
  const audit = s.municipality?.audit.at(-1);
  return [
    crime("violent", "Violent crime"),
    crime("property", "Break-ins and car crime"),
    schools,
    {
      key: "convenience",
      label: "Shops and services",
      word: card.convenience?.word ?? (st === "too_small" ? "Not rated" : "No figure"),
      tone: card.convenience?.tone ?? "none",
      level: card.convenience ? fifth(card.convenience.pct) : undefined,
      note: hospital ? `Hospital ${num(hospital.km, hospital.km < 10 ? 1 : 0)} km` : undefined,
    },
    {
      key: "gov",
      label: "Council",
      word: card.gov?.word ?? (st === "too_small" ? "Not rated" : "No figure"),
      tone: card.gov?.tone ?? "none",
      // A category, not a percentile: no meter.
      note: audit ? `${s.municipality?.name ?? "Municipality"}, audit ${audit.year}` : undefined,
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
