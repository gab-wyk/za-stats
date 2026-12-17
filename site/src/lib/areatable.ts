/**
 * "Every area in X": one row of official figures per area in a metro or province, for a table the
 * reader sorts. No ranking, no score and no "best": the site shows figures and leaves the choice to the
 * reader (credibility audit, Dec 2026). Build-time only.
 */
import { allStations, getScorecards, schoolCounts, shownTrend } from "./scores";
import { MIN_CASES_FOR_RATIO, schoolsGate } from "./scale";
import type { Station } from "./types";

export interface Cell {
  /** What the cell shows. */
  text: string;
  /** What it sorts by; null sorts last whichever way. */
  sort: number | null;
}

export interface AreaRow {
  id: string;
  name: string;
  /** Why the area's figures need care, in a few words, or null. */
  flag: string | null;
  cells: Record<ColumnKey, Cell>;
}

export type ColumnKey =
  | "residents"
  | "murders"
  | "murderRate"
  | "robbery"
  | "burglary"
  | "carTheft"
  | "matric"
  | "places"
  | "trend";

export const COLUMNS: { key: ColumnKey; head: string; unit: string }[] = [
  { key: "residents", head: "Residents", unit: "Census 2022" },
  { key: "murders", head: "Murders", unit: "recorded, latest year" },
  { key: "murderRate", head: "Murder rate", unit: "per 100 000 residents" },
  { key: "robbery", head: "Armed robbery", unit: "× the SA rate per resident" },
  { key: "burglary", head: "Home burglary", unit: "reported, × the SA rate" },
  { key: "carTheft", head: "Theft from cars", unit: "× the SA rate per resident" },
  { key: "matric", head: "Matric pass", unit: "% of candidates" },
  { key: "places", head: "Places mapped", unit: "OpenStreetMap" },
  { key: "trend", head: "Serious crime trend", unit: "% a year, ten years" },
];

const fmt = (v: number, dp = 0) =>
  v.toLocaleString("en-ZA", { minimumFractionDigits: dp, maximumFractionDigits: dp });
const none = (text = "–"): Cell => ({ text, sort: null });

function rate(s: Station, key: string) {
  const r = s.analysis?.rates.find((x) => x.key === key);
  const v = r?.eb ?? r?.rate ?? null;
  const count = s.categories.find((c) => c.key === key)?.count ?? r?.count ?? null;
  return { v, national: r?.national ?? null, count };
}

function ratio(s: Station, key: string, rated: boolean): Cell {
  if (!rated) return none();
  const { v, national, count } = rate(s, key);
  if (v === null || !national) return none();
  if (count !== null && count < MIN_CASES_FOR_RATIO) return { text: `${fmt(count)} cases`, sort: null };
  const x = v / national;
  return { text: `${x >= 10 ? fmt(x) : fmt(x, 1)}×`, sort: x };
}

export function areaRows(ids: string[]): AreaRow[] {
  const stations = allStations();
  const cards = getScorecards();
  return ids
    .map((id) => stations.get(id))
    .filter((s): s is Station => Boolean(s))
    .map((s) => {
      const card = cards.get(s.id);
      const st = card?.status;
      const rated = st?.status === "ok";
      const pop = s.area?.population ?? null;
      const murder = rate(s, "murder");
      const m = s.schools?.matric ?? null;
      const comparable = s.schools ? schoolsGate(schoolCounts(s)) : false;
      const places = s.amenities
        ? s.amenities.counts.filter((c) => c.key !== "schools").reduce((a, c) => a + c.in_area, 0)
        : null;
      // Next to a new station or after a boundary change, a fall can be territory handed over: no trend.
      const t = rated && !s.analysis?.boundary_change ? shownTrend(s) : undefined;
      const flag =
        st?.status === "no_data"
          ? "No SAPS figures"
          : st?.status === "too_small"
            ? "Too few residents to compare"
            : st?.nonres
              ? "Business, harbour or airport area: rates per resident read high"
              : card?.visitorCaveat
                ? "Many visitors: street crime per resident reads high"
                : null;
      const cells: Record<ColumnKey, Cell> = {
        residents: pop ? { text: fmt(Math.round(pop / 100) * 100), sort: pop } : none(),
        murders:
          st?.status === "no_data" || murder.count === null
            ? none()
            : { text: fmt(murder.count), sort: murder.count },
        murderRate:
          !rated || murder.v === null
            ? none()
            : murder.count !== null && murder.count < 5
              ? { text: "too few", sort: null }
              : { text: fmt(murder.v, murder.v < 10 ? 1 : 0), sort: murder.v },
        robbery: ratio(s, "robbery-aggravating", rated),
        burglary: ratio(s, "burglary-residential", rated),
        carTheft: ratio(s, "theft-from-motor-vehicle", rated),
        matric:
          m?.pct !== null && m?.pct !== undefined && comparable && m.schools >= 3
            ? { text: `${fmt(m.pct)}%`, sort: m.pct }
            : none(),
        places: places !== null ? { text: fmt(places), sort: places } : none(),
        trend:
          t && t.slope_pct !== null && (t.label === "falling" || t.label === "rising")
            ? { text: `${t.slope_pct > 0 ? "+" : "−"}${fmt(Math.abs(t.slope_pct), 1)}%`, sort: t.slope_pct }
            : t
              ? { text: "no clear trend", sort: 0 }
              : none(),
      };
      return { id: s.id, name: s.name, flag, cells };
    })
    .sort((a, b) => a.name.localeCompare(b.name, "en-ZA"));
}

/** Filters on the table: a reader's own thresholds on the figures, not presets or a score. */
export const FILTERS: {
  key: string;
  col: ColumnKey;
  op: "max" | "min";
  label: string;
  options: { value: number; text: string }[];
}[] = [
  {
    key: "murder",
    col: "murderRate",
    op: "max",
    label: "Murder rate at most",
    options: [10, 20, 40, 80].map((v) => ({ value: v, text: `${v} per 100 000` })),
  },
  {
    key: "burglary",
    col: "burglary",
    op: "max",
    label: "Reported home burglary at most",
    options: [0.5, 1, 1.5, 2].map((v) => ({ value: v, text: `${fmt(v, 1)}× the SA rate` })),
  },
  {
    key: "matric",
    col: "matric",
    op: "min",
    label: "Matric pass at least",
    options: [70, 80, 90].map((v) => ({ value: v, text: `${v}%` })),
  },
  {
    key: "places",
    col: "places",
    op: "min",
    label: "Places mapped at least",
    options: [25, 50, 100, 250].map((v) => ({ value: v, text: String(v) })),
  },
];
