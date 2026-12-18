/**
 * Live figures for the area around one spot, read straight from Overture Maps in the browser.
 *
 * Nothing is downloaded or stored by za-stats. Overture publishes its places, buildings and
 * transportation themes as PMTiles archives on Amazon S3, with CORS and HTTP range requests, so
 * the page asks for only the few zoom-14 tiles (about 2 km across) that cover the circle around
 * the pin, decodes them and counts what lies inside. Each archive is roughly 20 GB; a lookup reads
 * a few megabytes at most.
 *
 * The newest release is found by listing the bucket (also CORS-enabled). Overture keeps only its
 * last few releases, so a hard-coded release would break within months; FALLBACK_RELEASE is used
 * only if the listing fails.
 *
 * The summaries are pure functions over decoded features, unit-tested in tests/live.test.ts.
 * Sources and licences: places CDLA-Permissive-2.0; buildings and transportation ODbL (they include
 * OpenStreetMap, Microsoft and Google footprints). See /licences/.
 */

import { VectorTile } from "@mapbox/vector-tile";
import { PbfReader } from "pbf";
import { PMTiles } from "pmtiles";
import { categoryLabel, GROUP_ORDER, placeGroup, type PlaceGroup } from "./categories";
import { readOsmPlaces } from "./osmplaces";
import {
  circleKm2,
  distanceM,
  lineLengthM,
  ringAreaM2,
  ringCentre,
  tilesCovering,
  tileToLonLat,
  type LonLat,
  type TileId,
} from "./geo";

export const BUCKET = "https://overturemaps-extras-us-west-2.s3.us-west-2.amazonaws.com";
export const FALLBACK_RELEASE = "2026-12-16.0";
export const ZOOM = 14;
/** Overture's own existence score runs 0-1; at 0.5 about half of SA listings drop out. */
export const MIN_CONFIDENCE = 0.5;

export type Theme = "places" | "buildings" | "transportation";

/* ------------------------------------------------------------------ release discovery */

/** Release folders from an S3 ListObjectsV2 reply, newest first ("2026-12-16.0" sorts as text). */
export function parseReleases(xml: string): string[] {
  const out = new Set<string>();
  for (const m of xml.matchAll(/<Prefix>tiles\/(\d{4}-\d{2}-\d{2}\.\d+)\/<\/Prefix>/g)) out.add(m[1]!);
  return [...out].sort().reverse();
}

/** "2026-12-16.0" -> "Dec 2026". */
export function releaseLabel(release: string): string {
  const [y, m] = release.split("-");
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const i = Number(m) - 1;
  return months[i] ? `${months[i]} ${y}` : release;
}

const RELEASE_KEY = "zastats:overture-release";

export async function latestRelease(fetchFn: typeof fetch = fetch): Promise<string> {
  try {
    const cached = sessionStorage.getItem(RELEASE_KEY);
    if (cached) return cached;
  } catch {
    /* storage blocked: just ask */
  }
  try {
    const res = await fetchFn(`${BUCKET}/?list-type=2&prefix=tiles/&delimiter=/`);
    if (!res.ok) return FALLBACK_RELEASE;
    const latest = parseReleases(await res.text())[0] ?? FALLBACK_RELEASE;
    try {
      sessionStorage.setItem(RELEASE_KEY, latest);
    } catch {
      /* ignore */
    }
    return latest;
  } catch {
    return FALLBACK_RELEASE;
  }
}

/* ------------------------------------------------------------------ decoded features */

export interface PlaceFeature {
  id: string;
  name: string;
  category: string | null;
  /** Set by sources that group places themselves (OpenStreetMap, see osmplaces.ts). */
  group?: PlaceGroup;
  label?: string;
  confidence: number | null;
  status: string | null;
  at: LonLat;
}

export interface BuildingFeature {
  id: string;
  /** Footprint area of the piece in this tile, m². */
  areaM2: number;
  centre: LonLat;
  source: string | null;
  underground: boolean;
}

export interface SegmentPiece {
  id: string;
  subtype: string | null;
  cls: string | null;
  /** Connector ids with their position along the whole segment (0 = start, 1 = end). */
  connectors: { id: string; at: number }[];
  /** The part of the line inside this tile, lon/lat. */
  line: LonLat[];
  tile: TileId;
}

export interface ConnectorFeature {
  id: string;
  at: LonLat;
}

export interface DecodedTile {
  tile: TileId;
  places: PlaceFeature[];
  buildings: BuildingFeature[];
  segments: SegmentPiece[];
  connectors: ConnectorFeature[];
}

const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

function parseConnectors(v: unknown): { id: string; at: number }[] {
  if (typeof v !== "string") return [];
  try {
    const arr = JSON.parse(v) as { connector_id?: unknown; at?: unknown }[];
    return arr
      .filter((c) => typeof c.connector_id === "string")
      .map((c) => ({ id: c.connector_id as string, at: typeof c.at === "number" ? c.at : 0.5 }));
  } catch {
    return [];
  }
}

const toLL = (c: number[]): LonLat => ({ lon: c[0]!, lat: c[1]! });

/** Decode one Overture MVT tile into the few fields the summaries need. */
export function decodeTile(data: ArrayBuffer | Uint8Array, tile: TileId): DecodedTile {
  const vt = new VectorTile(new PbfReader(data instanceof Uint8Array ? data : new Uint8Array(data)));
  const out: DecodedTile = { tile, places: [], buildings: [], segments: [], connectors: [] };
  const place = vt.layers["place"];
  if (place)
    for (let i = 0; i < place.length; i++) {
      const f = place.feature(i);
      const g = f.toGeoJSON(tile.x, tile.y, tile.z).geometry;
      if (g.type !== "Point") continue;
      const p = f.properties;
      out.places.push({
        id: str(p["id"]) ?? `${tile.x}/${tile.y}/${i}`,
        name: str(p["@name"]) ?? "",
        category: str(p["basic_category"]),
        confidence: typeof p["confidence"] === "number" ? p["confidence"] : null,
        status: str(p["operating_status"]),
        at: toLL(g.coordinates),
      });
    }
  const building = vt.layers["building"];
  if (building)
    for (let i = 0; i < building.length; i++) {
      const f = building.feature(i);
      const g = f.toGeoJSON(tile.x, tile.y, tile.z).geometry;
      const polys = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
      let area = 0;
      let outer: LonLat[] | null = null;
      for (const poly of polys)
        poly.forEach((ring, k) => {
          const ll = ring.map(toLL);
          const a = Math.abs(ringAreaM2(ll));
          area += k === 0 ? a : -a;
          if (k === 0 && !outer) outer = ll;
        });
      if (!outer) continue;
      const p = f.properties;
      out.buildings.push({
        id: str(p["id"]) ?? `${tile.x}/${tile.y}/${i}`,
        areaM2: Math.max(0, area),
        centre: ringCentre(outer),
        source: str(p["@geometry_source"]),
        underground: p["is_underground"] === true,
      });
    }
  const segment = vt.layers["segment"];
  if (segment)
    for (let i = 0; i < segment.length; i++) {
      const f = segment.feature(i);
      const g = f.toGeoJSON(tile.x, tile.y, tile.z).geometry;
      const lines =
        g.type === "LineString" ? [g.coordinates] : g.type === "MultiLineString" ? g.coordinates : [];
      const p = f.properties;
      for (const line of lines)
        out.segments.push({
          id: str(p["id"]) ?? `${tile.x}/${tile.y}/${i}`,
          subtype: str(p["subtype"]),
          cls: str(p["class"]),
          connectors: parseConnectors(p["connectors"]),
          line: line.map(toLL),
          tile,
        });
    }
  const connector = vt.layers["connector"];
  if (connector)
    for (let i = 0; i < connector.length; i++) {
      const f = connector.feature(i);
      const g = f.toGeoJSON(tile.x, tile.y, tile.z).geometry;
      if (g.type !== "Point") continue;
      const id = str(f.properties["id"]);
      if (id) out.connectors.push({ id, at: toLL(g.coordinates) });
    }
  return out;
}

/* ------------------------------------------------------------------ summaries */

export interface NearbyPlace {
  name: string;
  category: string;
  group: PlaceGroup;
  distanceM: number;
  at: LonLat;
}

export interface PlacesSummary {
  total: number;
  groups: { group: PlaceGroup; count: number }[];
  nearest: NearbyPlace[];
  /** Every counted listing, for a map that shows what the figures count. */
  all: NearbyPlace[];
  /** Listings left out for a low existence score or because they are marked closed. */
  dropped: number;
}

const CLOSED = new Set(["permanently_closed", "temporarily_closed", "closed"]);

export function summarisePlaces(
  places: PlaceFeature[],
  centre: LonLat,
  radiusM: number,
  nearestN = 8,
): PlacesSummary {
  const seen = new Set<string>();
  const kept: NearbyPlace[] = [];
  let dropped = 0;
  for (const p of places) {
    if (seen.has(p.id)) continue;
    seen.add(p.id);
    const d = distanceM(centre, p.at);
    if (d > radiusM) continue;
    if ((p.confidence ?? 0) < MIN_CONFIDENCE || (p.status && CLOSED.has(p.status))) {
      dropped++;
      continue;
    }
    kept.push({
      name: p.name,
      category: p.label ?? categoryLabel(p.category),
      group: p.group ?? placeGroup(p.category),
      distanceM: d,
      at: p.at,
    });
  }
  const counts = new Map<PlaceGroup, number>();
  for (const k of kept) counts.set(k.group, (counts.get(k.group) ?? 0) + 1);
  const groups = GROUP_ORDER.filter((g) => counts.has(g)).map((g) => ({ group: g, count: counts.get(g)! }));
  const nearest = kept
    .filter((k) => k.name)
    .sort((a, b) => a.distanceM - b.distanceM)
    .slice(0, nearestN);
  return { total: kept.length, groups, nearest, all: kept, dropped };
}

export const SIZE_BANDS: { label: string; max: number }[] = [
  { label: "Under 40 m²", max: 40 },
  { label: "40–150 m²", max: 150 },
  { label: "150–400 m²", max: 400 },
  { label: "Over 400 m²", max: Infinity },
];

export interface BuildingsSummary {
  count: number;
  perHectare: number;
  medianM2: number | null;
  /** Share of the circle's land under a roof, 0-1. */
  coveredShare: number;
  bands: { label: string; count: number }[];
  /** Who traced the footprints, share 0-1, largest first. */
  sources: { source: string; share: number }[];
}

function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

export function summariseBuildings(
  buildings: BuildingFeature[],
  centre: LonLat,
  radiusM: number,
): BuildingsSummary {
  // A building cut by a tile edge appears once per tile; keep its largest piece.
  const best = new Map<string, BuildingFeature>();
  for (const b of buildings) {
    if (b.underground) continue;
    const prev = best.get(b.id);
    if (!prev || b.areaM2 > prev.areaM2) best.set(b.id, b);
  }
  const inside = [...best.values()].filter((b) => distanceM(centre, b.centre) <= radiusM && b.areaM2 > 0);
  const areas = inside.map((b) => b.areaM2);
  const km2 = circleKm2(radiusM);
  const bands = SIZE_BANDS.map((band, i) => ({
    label: band.label,
    count: areas.filter((a) => a < band.max && a >= (SIZE_BANDS[i - 1]?.max ?? 0)).length,
  }));
  const bySource = new Map<string, number>();
  for (const b of inside) bySource.set(b.source ?? "Other", (bySource.get(b.source ?? "Other") ?? 0) + 1);
  const sources = [...bySource.entries()]
    .map(([source, n]) => ({ source, share: n / (inside.length || 1) }))
    .sort((a, b) => b.share - a.share);
  return {
    count: inside.length,
    perHectare: inside.length / (km2 * 100),
    medianM2: median(areas),
    coveredShare: Math.min(1, areas.reduce((s, a) => s + a, 0) / (km2 * 1e6)),
    bands,
    sources,
  };
}

const FOOT = new Set([
  "footway",
  "pedestrian",
  "path",
  "steps",
  "cycleway",
  "bridleway",
  "sidewalk",
  "crosswalk",
]);
const FAST = new Set(["motorway", "trunk"]);

export interface StreetsSummary {
  /** Streets a car can use, excluding motorways and trunk roads, km. */
  streetKm: number;
  streetKmPerKm2: number;
  /** Footpaths, pedestrian streets, steps and cycle paths, km. */
  footKm: number;
  /** Places where three or more street ends meet. */
  junctions: number;
  junctionsPerKm2: number;
}

function insideTile(p: LonLat, t: TileId): boolean {
  const nw = tileToLonLat(t.z, t.x, t.y);
  const se = tileToLonLat(t.z, t.x + 1, t.y + 1);
  return p.lon >= nw.lon && p.lon < se.lon && p.lat <= nw.lat && p.lat > se.lat;
}

export function summariseStreets(
  segments: SegmentPiece[],
  connectors: ConnectorFeature[],
  centre: LonLat,
  radiusM: number,
): StreetsSummary {
  let streetM = 0;
  let footM = 0;
  const degree = new Map<string, number>();
  const counted = new Set<string>();
  for (const s of segments) {
    if (s.subtype !== "road") continue;
    const foot = FOOT.has(s.cls ?? "");
    if (!foot && FAST.has(s.cls ?? "")) continue;
    // Length: only the stretches inside the circle, and only within this piece's own tile, so the
    // buffer that tiles share is not counted twice.
    for (let i = 1; i < s.line.length; i++) {
      const a = s.line[i - 1]!;
      const b = s.line[i]!;
      const mid = { lon: (a.lon + b.lon) / 2, lat: (a.lat + b.lat) / 2 };
      if (!insideTile(mid, s.tile) || distanceM(centre, mid) > radiusM) continue;
      const m = lineLengthM([a, b]);
      if (foot) footM += m;
      else streetM += m;
    }
    if (foot || counted.has(s.id)) continue;
    counted.add(s.id);
    for (const c of s.connectors) {
      const ends = c.at <= 0 || c.at >= 1 ? 1 : 2; // a street passing through a junction adds two ends
      degree.set(c.id, (degree.get(c.id) ?? 0) + ends);
    }
  }
  const seen = new Set<string>();
  let junctions = 0;
  for (const c of connectors) {
    if (seen.has(c.id)) continue;
    seen.add(c.id);
    if ((degree.get(c.id) ?? 0) >= 3 && distanceM(centre, c.at) <= radiusM) junctions++;
  }
  const km2 = circleKm2(radiusM);
  return {
    streetKm: streetM / 1000,
    streetKmPerKm2: streetM / 1000 / km2,
    footKm: footM / 1000,
    junctions,
    junctionsPerKm2: junctions / km2,
  };
}

/* ------------------------------------------------------------------ the whole lookup */

export interface NearbyResult {
  release: string;
  radiusM: number;
  centre: LonLat;
  places: PlacesSummary | null;
  buildings: BuildingsSummary | null;
  streets: StreetsSummary | null;
  /** Compressed bytes read from S3, for the "how much did this cost" note. */
  bytes: number;
}

const archives = new Map<string, PMTiles>();
function archive(release: string, theme: Theme): PMTiles {
  const url = `${BUCKET}/tiles/${release}/${theme}.pmtiles`;
  let a = archives.get(url);
  if (!a) archives.set(url, (a = new PMTiles(url)));
  return a;
}

async function readTheme(release: string, theme: Theme, tiles: TileId[], signal?: AbortSignal) {
  const a = archive(release, theme);
  const decoded: DecodedTile[] = [];
  let bytes = 0;
  await Promise.all(
    tiles.map(async (t) => {
      const r = await a.getZxy(t.z, t.x, t.y, signal);
      if (!r) return; // no tile: nothing mapped here
      bytes += r.data.byteLength;
      decoded.push(decodeTile(r.data, t));
    }),
  );
  return { decoded, bytes };
}

/**
 * Look up the circle around a spot. Each theme is read independently, so one failing (for
 * example a changed layer name in a new release) still leaves the others.
 */
export async function lookupNearby(
  centre: LonLat,
  radiusM = 500,
  opts: { signal?: AbortSignal; release?: string } = {},
): Promise<NearbyResult> {
  const release = opts.release ?? (await latestRelease());
  const tiles = tilesCovering(centre.lat, centre.lon, radiusM, ZOOM);
  // Places come from OpenStreetMap (one source per topic); Overture gives buildings and streets.
  const [pl, bu, tr] = await Promise.allSettled([
    readOsmPlaces(centre, radiusM, opts.signal).then((places) => ({ decoded: [{ places }], bytes: 0 })),
    readTheme(release, "buildings", tiles, opts.signal),
    readTheme(release, "transportation", tiles, opts.signal),
  ]);
  const ok = <T>(r: PromiseSettledResult<T>) => (r.status === "fulfilled" ? r.value : null);
  const p = ok(pl);
  const b = ok(bu);
  const t = ok(tr);
  return {
    release,
    radiusM,
    centre,
    places: p
      ? summarisePlaces(
          p.decoded.flatMap((d) => d.places),
          centre,
          radiusM,
        )
      : null,
    buildings: b
      ? summariseBuildings(
          b.decoded.flatMap((d) => d.buildings),
          centre,
          radiusM,
        )
      : null,
    streets: t
      ? summariseStreets(
          t.decoded.flatMap((d) => d.segments),
          t.decoded.flatMap((d) => d.connectors),
          centre,
          radiusM,
        )
      : null,
    bytes: (p?.bytes ?? 0) + (b?.bytes ?? 0) + (t?.bytes ?? 0),
  };
}
