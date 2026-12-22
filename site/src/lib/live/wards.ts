/**
 * The ward under a pin in each election, read in the browser from our own FlatGeobuf files
 * (site/public/wards, made by `python -m zastats wards` from the IEC's per-voting-district results).
 *
 * FlatGeobuf starts with a packed Hilbert R-tree, so asking for a tiny box around the pin reads the
 * file header, a few index nodes and the one or two wards whose boxes cover the pin, with HTTP range
 * requests: a few kilobytes out of a several-megabyte file. The exact point-in-polygon test then
 * runs here.
 *
 * Each election keeps its own ward outlines: wards are redrawn before every local election, so the
 * same pin can sit in differently numbered wards with different neighbours from one year to the next.
 */
import { deserialize } from "flatgeobuf/geojson";

export type ElectionKey = "2026-local" | "2024-national" | "2021-local";

export interface ElectionInfo {
  key: ElectionKey;
  year: number;
  kind: "local" | "national";
  /** The year of the ward outlines the results are counted in. */
  outlines: number;
  title: string;
  ballot: string;
}

/** Newest first. */
export const ELECTIONS: readonly ElectionInfo[] = [
  {
    key: "2026-local",
    year: 2026,
    kind: "local",
    outlines: 2026,
    title: "2026 local election",
    ballot: "party list (PR) ballot",
  },
  {
    key: "2024-national",
    year: 2024,
    kind: "national",
    outlines: 2021,
    title: "2024 national election",
    ballot: "national ballot",
  },
  {
    key: "2021-local",
    year: 2021,
    kind: "local",
    outlines: 2021,
    title: "2021 local election",
    ballot: "party list (PR) ballot",
  },
];

export interface PartyVotes {
  party: string;
  votes: number;
  share: number;
}

export interface WardResult {
  election: ElectionInfo;
  wardId: number;
  municipality: string;
  registered: number;
  cast: number;
  valid: number;
  turnoutPct: number;
  parties: PartyVotes[];
  /** Local elections only: who won the ward councillor seat, and their share of the ward ballot. */
  winner: string | null;
  winnerPct: number | null;
  /** The ward's outline, for the map. */
  geometry?: Geometry;
}

type Ring = number[][];
type Geometry = { type: "Polygon"; coordinates: Ring[] } | { type: "MultiPolygon"; coordinates: Ring[][] };

function inRing(x: number, y: number, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i] as [number, number];
    const [xj, yj] = ring[j] as [number, number];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function inPolygon(x: number, y: number, rings: Ring[]): boolean {
  const [outer, ...holes] = rings;
  if (!outer || !inRing(x, y, outer)) return false;
  return !holes.some((h) => inRing(x, y, h));
}

/** Whether a lon/lat point falls inside a GeoJSON Polygon or MultiPolygon. */
export function contains(geom: Geometry | null | undefined, lon: number, lat: number): boolean {
  if (!geom) return false;
  if (geom.type === "Polygon") return inPolygon(lon, lat, geom.coordinates);
  return geom.coordinates.some((p) => inPolygon(lon, lat, p));
}

/** Parse the "parties" property: [[name, votes], ...], largest first, "Other" last. */
export function parseParties(raw: unknown, valid: number): PartyVotes[] {
  let list: unknown;
  try {
    list = typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch {
    return [];
  }
  if (!Array.isArray(list) || valid <= 0) return [];
  const out: PartyVotes[] = [];
  for (const item of list) {
    if (!Array.isArray(item) || typeof item[0] !== "string" || typeof item[1] !== "number") continue;
    out.push({ party: item[0], votes: item[1], share: item[1] / valid });
  }
  return out;
}

const SMALL = new Set(["of", "the", "for", "and", "in", "to", "a"]);
/** Parties whose own styling title case would get wrong. */
const STYLED: Record<string, string> = {
  ACTIONSA: "ActionSA",
  GOOD: "GOOD",
  "UMKHONTO WESIZWE": "uMkhonto weSizwe Party",
  "UMKHONTO WESIZWE PARTY": "uMkhonto weSizwe Party",
  "FREEDOM FRONT PLUS": "Freedom Front Plus",
  "VRYHEIDSFRONT PLUS": "Freedom Front Plus",
};

/**
 * IEC party names are upper case ("AFRICAN NATIONAL CONGRESS"). Shown in title case, keeping words
 * that are not plain words (with digits or symbols, or without vowels, like "SA") as written.
 */
export function partyLabel(name: string): string {
  if (name === "Other") return "Other parties";
  const styled = STYLED[name.trim()];
  if (styled) return styled;
  return name
    .trim()
    .split(/\s+/)
    .map((w, i) => {
      if (!/^[A-Z'-]+$/.test(w) || !/[AEIOUY]/.test(w)) return w;
      const lower = w.toLowerCase();
      if (i > 0 && SMALL.has(lower)) return lower;
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(" ");
}

function num(v: unknown): number {
  return typeof v === "number" ? v : Number(v ?? NaN);
}

export function toResult(election: ElectionInfo, props: Record<string, unknown>): WardResult {
  const valid = num(props["valid"]);
  const winner = typeof props["winner"] === "string" && props["winner"] ? props["winner"] : null;
  const wp = num(props["winner_pct"]);
  return {
    election,
    wardId: num(props["ward_id"]),
    // The IEC writes "CPT - City of Cape Town": the name without the code.
    municipality:
      typeof props["municipality"] === "string" ? props["municipality"].replace(/^[A-Z0-9]+ - /, "") : "",
    registered: num(props["registered"]),
    cast: num(props["cast"]),
    valid,
    turnoutPct: num(props["turnout_pct"]),
    parties: parseParties(props["parties"], valid),
    winner,
    winnerPct: winner && wp >= 0 ? wp : null,
  };
}

/** About 1 m: enough for the index to return only the wards whose boxes cover the pin. */
const EPS = 0.00001;

async function lookupOne(
  election: ElectionInfo,
  lat: number,
  lon: number,
  base: string,
  signal?: AbortSignal,
): Promise<WardResult | null> {
  const url = new URL(`${election.key}.fgb`, base).href;
  const rect = { minX: lon - EPS, minY: lat - EPS, maxX: lon + EPS, maxY: lat + EPS };
  const opts = signal ? { rect, signal } : { rect };
  for await (const f of deserialize(url, opts)) {
    if (contains(f.geometry as Geometry, lon, lat)) {
      return {
        ...toResult(election, (f.properties ?? {}) as Record<string, unknown>),
        geometry: f.geometry as Geometry,
      };
    }
  }
  return null;
}

export interface WardLookup {
  results: { election: ElectionInfo; ward: WardResult | null; error?: string }[];
}

/** The ward under the pin in every election, newest first. One failing file keeps the others. */
export async function lookupWards(
  lat: number,
  lon: number,
  base: string,
  signal?: AbortSignal,
): Promise<WardLookup> {
  const settled = await Promise.allSettled(ELECTIONS.map((e) => lookupOne(e, lat, lon, base, signal)));
  return {
    results: settled.map((s, i) => {
      const election = ELECTIONS[i] as ElectionInfo;
      return s.status === "fulfilled"
        ? { election, ward: s.value }
        : { election, ward: null, error: String((s.reason as Error)?.message ?? s.reason) };
    }),
  };
}
