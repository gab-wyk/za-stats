/**
 * The five ratings at the top of every area page, in one place so the area page, the embed, the
 * report and compare show exactly the same words. Pure: takes a station and its scorecard.
 */
import { getMeta } from "./data";
import { standing, type DistKey } from "./dist";
import { finYear, num } from "./format";
import type { Scorecard } from "./scores";
import {
  bandLevel,
  cases,
  fifth,
  MIN_CASES_FOR_RATIO,
  MIN_RATED_RESIDENTS,
  MIN_RATED_SCHOOLS,
  ratioText,
  schoolsGate,
  type Tone,
  violentShown,
  type CarNote,
  type CrimeRatio,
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
}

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
  `Only ${rated} of ${high} high schools have public matric (NSC) results. Independent schools mostly write the IEB, whose results are not published by school`;

/** The visitor caveat in words: lives in lib/scale.ts so the finder rows can carry it too. */
export { visitorText } from "./scale";

/**
 * The theft-from-cars note in words (lib/scale.ts carNote): theft from cars only, and it says so. Deliberately
 * free of the caveat's phrases ("risk to residents", "visitors, workers and shoppers"), which belong to the rule.
 */
export function carNoteText(name: string, c: CarNote): string {
  return `Theft from cars in ${name} is ${ratioText(c.ratio)} the SA rate per resident. It is counted where the car was broken into, not where its owner lives, so cars parked by people who come to work or shop push it up. Nothing else is discounted: the highest of murder, rape and serious assault is ${ratioText(c.resident)} the SA rate.`;
}

/** What each audit outcome says about the accounts, in plain words: the headline of the council's row. */
export const ACCOUNTS_WORDS: Record<string, string> = {
  unqualified: "Reliable, no findings",
  unqualified_emphasis_of_matter: "Reliable, with findings",
  qualified: "Partly reliable",
  adverse: "Not reliable",
  disclaimer: "Too little evidence",
  outstanding: "Not handed in on time",
};

/** The Auditor-General's outcome in its own terms, never a verdict of ours: in the topic and in notes. */
export const AG_WORDS: Record<string, string> = {
  unqualified: "Clean audit",
  unqualified_emphasis_of_matter: "Unqualified, with findings",
  qualified: "Qualified audit",
  adverse: "Adverse audit",
  disclaimer: "Disclaimer of opinion",
  outstanding: "Accounts not submitted",
};

/** The same opinion as it stands in a note, in the auditor's own terms. */
const AG_OPINION: Record<string, string> = {
  unqualified: "unqualified, no findings",
  unqualified_emphasis_of_matter: "unqualified, with findings",
  qualified: "qualified",
  adverse: "adverse",
  disclaimer: "disclaimer of opinion",
};

/** Where a crime percentile falls, in fifths: two exact percentiles from noisy rates claim too much. */
export function crimeFifth(pct: number): string {
  const f = fifth(Math.max(0, Math.min(99.9, pct)));
  return [
    "Among the lowest fifth of precincts",
    "In the lower half of precincts",
    "Near the middle of precincts",
    "In the upper half of precincts",
    "Among the highest fifth of precincts",
  ][f]!;
}

const NO_OUTLINE = "This precinct has no published outline";

export function glanceTiles(s: Station, card: Scorecard): Tile[] {
  const st = card.status.status;
  const unrated =
    st === "no_data"
      ? { word: "No SAPS figures", note: "SAPS publishes none for this precinct" }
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
            r.pct !== undefined ? crimeFifth(r.pct) : "",
            key === "property" ? "Many break-ins are never reported to police" : "",
          ].filter(Boolean),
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
        note: `${m!.schools} schools${sm?.nsc_year ? `, ${sm.nsc_year}` : ""}${pass ? ` · South Africa: ${num(pass, 0)}%` : ""}. A pass rate counts passes, not marks`,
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
              : s.area
                ? "No schools"
                : "Not known",
        tone: "none",
        note: gated
          ? SCHOOLS_GATED_NOTE(counts.rated, counts.high)
          : s.schools
            ? `${m?.schools ?? 0} of ${num(s.schools.count)} schools wrote matric; a pass rate needs ${MIN_RATED_SCHOOLS}`
            : unplaced
              ? `The Department of Basic Education publishes no locations for ${s.province} schools`
              : s.area
                ? undefined
                : NO_OUTLINE,
      };
  // Clinics, pharmacies, food shops, transport stops, parks and libraries mapped inside the area.
  const places = s.amenities
    ? s.amenities.counts.filter((c) => c.key !== "schools").reduce((a, c) => a + c.in_area, 0)
    : null;
  const audit = s.municipality?.audit.at(-1);
  return [
    crime("violent", "Violent crime"),
    crime("property", "Burglary and theft from cars"),
    schools,
    {
      key: "convenience",
      label: "Shops and services",
      // A count, so a precinct too small for a rating has it too.
      word: places === null ? "Not known" : places === 0 ? "None mapped" : `${num(places)} mapped`,
      tone: "none",
      note:
        places === null
          ? s.area
            ? "Mapped places are not counted for this precinct"
            : NO_OUTLINE
          : "From OpenStreetMap, where a low count can mean not mapped yet",
    },
    {
      key: "gov",
      label: "Council’s accounts",
      word: audit ? (ACCOUNTS_WORDS[audit.code] ?? audit.label) : "Not known",
      tone: "none",
      // A category, not a percentile.
      note: audit
        ? `${s.municipality?.name ?? "Municipality"}, ${finYear(audit.year)}`
        : s.area
          ? undefined
          : NO_OUTLINE,
    },
  ];
}

/** One line of a precinct on paper, in the embed and on the share card: what it is, the figure, where and when. */
export interface Fact {
  key: string;
  label: string;
  value: string;
  note?: string;
}

/** Sentences joined into one note, each with its full stop. */
export const noteOf = (...parts: (string | undefined | null | false)[]): string =>
  parts
    .filter((x): x is string => Boolean(x))
    .map((x) => x.replace(/\.?$/, "."))
    .join(" ");

const up = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const slot = (word: string) => word.replace("the SA rate", "SA rate");
const measured = (c: CrimeRatio) => c.count === null || c.count >= MIN_CASES_FOR_RATIO;

/**
 * The headline readings for paper, the embed and the share card, one line each. Home burglary and theft from cars
 * are two figures, never one word for both, and nothing from fewer than 10 cases carries a multiple or a rank.
 */
export function facts(s: Station, card: Scorecard): Fact[] {
  const st = card.status.status;
  const year = getMeta().latest_year;
  const tiles = new Map(glanceTiles(s, card).map((t) => [t.key, t]));
  const plain = (key: Tile["key"], ...more: (string | undefined)[]): Fact => {
    const t = tiles.get(key)!;
    return { key, label: t.label, value: t.word, note: noteOf(t.note, ...more) };
  };
  const out: Fact[] = [];
  const v = card.violent;
  if (v) {
    const lead = v.headline && !measured(v.headline);
    const named = violentShown(v.ratios ?? []).map((c) =>
      measured(c)
        ? `${c.label} ${ratioText(c.ratio)} SA rate`
        : `${c.label} ${cases(c.count!)}, too few to compare`,
    );
    out.push({
      key: "violent",
      label: "Violent crime",
      value: slot(lead ? v.word.replace(/, but .*$/, "") : v.word),
      note: noteOf(
        `Five crimes together, per resident, ${year}`,
        named.length ? up(named.join("; ")) : "",
        v.pct === undefined ? "" : crimeFifth(v.pct),
      ),
    });
  } else {
    const t = tiles.get("violent")!;
    out.push({
      key: "violent",
      label: st === "no_data" ? "Recorded crime" : "Violent crime",
      value: t.word,
      note: noteOf(t.note ?? "There is no rate per resident for this precinct yet"),
    });
  }
  // SAPS publishes nothing for these: the line above has said so.
  if (st !== "no_data")
    for (const [key, label, dist, more] of [
      ["burglary-residential", "Home burglary", "rate-burglary", "Many break-ins are never reported"],
      ["theft-from-motor-vehicle", "Theft from cars", "rate-car-theft", ""],
    ] as const) {
      const r = card.property?.ratios?.find((x) => x.key === key);
      const count = r?.count ?? s.categories.find((c) => c.key === key)?.count ?? null;
      if (count === null) continue;
      const few = count < MIN_CASES_FOR_RATIO;
      const eb = s.analysis?.rates.find((x) => x.key === key)?.eb ?? null;
      out.push(
        r && !few
          ? {
              key,
              label,
              value: `${ratioText(r.ratio)} SA rate`,
              note: noteOf(
                `${num(count)} cases in ${year}`,
                eb === null ? "" : standing(dist as DistKey, eb)?.text,
                more,
              ),
            }
          : {
              key,
              label,
              value: `${num(count)} ${count === 1 ? "case" : "cases"}`,
              note: noteOf(few ? `Too few to compare, ${year}` : `In ${year}, with no rate per resident`),
            },
      );
    }
  const audit = s.municipality?.audit.at(-1);
  const opinion = audit && AG_OPINION[audit.code];
  return [
    ...out,
    plain("schools"),
    plain("gov", opinion && `Auditor-General’s opinion: ${opinion}`),
    plain("convenience", card.convenience?.local),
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
