/**
 * Who lives around a spot and what covers the ground there, read in the browser by HTTP range
 * request from two cloud-optimised GeoTIFFs that this site serves (public/grid/, written by
 * `python -m zastats grid`). A lookup fetches the file headers once, then only the 128 x 128-cell
 * blocks the circle touches: a few kilobytes.
 *
 * Why our own files: Meta's population layer and ESA WorldCover sit in buckets that browsers may
 * not read (no CORS), so the pipeline range-reads them once onto a 0.0025-degree grid. See
 * pipeline/zastats/grid.py for the sources and the exact cell definitions.
 *
 * The summaries are pure functions, unit-tested in tests/live.test.ts.
 */

import { fromUrl, type GeoTIFF } from "geotiff";
import { distanceM, type LonLat } from "./geo";

export const CELL = 0.0025;
export const BOUNDS = { west: 16, south: -35, east: 33, north: -22 };
export const PEOPLE_BANDS = ["people", "under_5", "age_15_24", "age_60_plus"] as const;
export const LAND_BANDS = ["trees", "shrubs_grass", "cropland", "built", "water_wetland", "bare"] as const;
export type LandBand = (typeof LAND_BANDS)[number];

export const LAND_LABELS: Record<LandBand, string> = {
  trees: "Trees",
  shrubs_grass: "Shrubs and grass",
  cropland: "Cropland",
  built: "Built-up",
  water_wetland: "Water and wetland",
  bare: "Bare ground",
};

/** A window of cells: column/row of its top-left cell, its size, and the band values row by row. */
export interface CellWindow {
  col0: number;
  row0: number;
  width: number;
  height: number;
  bands: ArrayLike<number>[];
}

/** Grid column/row range covering a circle, clipped to the grid. Null when the circle is off the grid. */
export function windowFor(centre: LonLat, radiusM: number): [number, number, number, number] | null {
  const dLat = radiusM / 111_195;
  const dLon = dLat / Math.cos((centre.lat * Math.PI) / 180);
  const cols = Math.round((BOUNDS.east - BOUNDS.west) / CELL);
  const rows = Math.round((BOUNDS.north - BOUNDS.south) / CELL);
  const c0 = Math.max(0, Math.floor((centre.lon - dLon - BOUNDS.west) / CELL));
  const c1 = Math.min(cols, Math.ceil((centre.lon + dLon - BOUNDS.west) / CELL));
  const r0 = Math.max(0, Math.floor((BOUNDS.north - (centre.lat + dLat)) / CELL));
  const r1 = Math.min(rows, Math.ceil((BOUNDS.north - (centre.lat - dLat)) / CELL));
  return c1 > c0 && r1 > r0 ? [c0, r0, c1, r1] : null;
}

/** Centre of a grid cell. */
export function cellCentre(col: number, row: number): LonLat {
  return { lon: BOUNDS.west + (col + 0.5) * CELL, lat: BOUNDS.north - (row + 0.5) * CELL };
}

/** Indexes (into the window's row-major arrays) of the cells whose centre lies inside the circle. */
export function cellsInCircle(w: Omit<CellWindow, "bands">, centre: LonLat, radiusM: number): number[] {
  const out: number[] = [];
  for (let r = 0; r < w.height; r++)
    for (let c = 0; c < w.width; c++)
      if (distanceM(centre, cellCentre(w.col0 + c, w.row0 + r)) <= radiusM) out.push(r * w.width + c);
  return out;
}

export interface PeopleSummary {
  people: number;
  /** Shares of the people counted, 0-1; null when nobody is mapped here. */
  under5: number | null;
  age15to24: number | null;
  age60plus: number | null;
  perKm2: number;
}

export function summarisePeople(w: CellWindow, centre: LonLat, radiusM: number): PeopleSummary {
  const idx = cellsInCircle(w, centre, radiusM);
  const sum = (b: number) => idx.reduce((s, i) => s + (Number(w.bands[b]![i]) || 0), 0);
  const people = sum(0);
  const share = (b: number) => (people >= 1 ? sum(b) / people : null);
  // The cells inside stand in for the circle: use their own area so the density is not skewed.
  const cellKm2 = (CELL * 111.195) ** 2 * Math.cos((centre.lat * Math.PI) / 180);
  return {
    people,
    under5: share(1),
    age15to24: share(2),
    age60plus: share(3),
    perKm2: idx.length ? people / (idx.length * cellKm2) : 0,
  };
}

export interface LandSummary {
  /** Average share of each cover type over the cells inside, 0-1, in LAND_BANDS order. */
  shares: { band: LandBand; share: number }[];
  /** Share of the circle with land-cover data (sea and gaps have none), 0-1. */
  covered: number;
}

export function summariseLand(w: CellWindow, centre: LonLat, radiusM: number): LandSummary {
  const idx = cellsInCircle(w, centre, radiusM);
  const n = idx.length || 1;
  const shares = LAND_BANDS.map((band, b) => ({
    band,
    share: idx.reduce((s, i) => s + (Number(w.bands[b]![i]) || 0), 0) / 100 / n,
  }));
  const covered = Math.min(
    1,
    shares.reduce((s, x) => s + x.share, 0),
  );
  return { shares, covered };
}

const files = new Map<string, Promise<GeoTIFF>>();
function open(url: string): Promise<GeoTIFF> {
  let f = files.get(url);
  if (!f) {
    f = fromUrl(url, { allowFullFile: false });
    files.set(url, f);
    f.catch(() => files.delete(url));
  }
  return f;
}

async function readWindow(url: string, win: [number, number, number, number], signal?: AbortSignal) {
  const tiff = await open(url);
  const image = await tiff.getImage();
  const rasters = await image.readRasters({ window: win, interleave: false, signal });
  const bands = Array.isArray(rasters) ? (rasters as ArrayLike<number>[]) : [rasters as ArrayLike<number>];
  return { col0: win[0], row0: win[1], width: win[2] - win[0], height: win[3] - win[1], bands } as CellWindow;
}

export interface GrowthSummary {
  /** Buildings Google's model detects in the circle, mid-2016 and mid-2023 (fractional counts summed). */
  y2016: number;
  y2023: number;
  /** 2023 over 2016, minus 1; null when fewer than MIN_GROWTH_BASE buildings stood in 2016. */
  change: number | null;
}

/** Below this many 2016 buildings a percentage change says more about noise than growth. */
export const MIN_GROWTH_BASE = 25;

export function summariseGrowth(w: CellWindow, centre: LonLat, radiusM: number): GrowthSummary {
  const idx = cellsInCircle(w, centre, radiusM);
  const sum = (b: number) => idx.reduce((s, i) => s + (Number(w.bands[b]![i]) || 0), 0);
  const y2016 = sum(0);
  const y2023 = sum(1);
  return { y2016, y2023, change: y2016 >= MIN_GROWTH_BASE ? y2023 / y2016 - 1 : null };
}

export interface GridResult {
  people: PeopleSummary | null;
  land: LandSummary | null;
  growth?: GrowthSummary | null;
}

/** Read both grids around a spot. `base` is the site's base URL ("/za-stats/"). */
export async function lookupGrid(
  centre: LonLat,
  radiusM: number,
  base: string,
  signal?: AbortSignal,
): Promise<GridResult> {
  const win = windowFor(centre, radiusM);
  if (!win) return { people: null, land: null, growth: null };
  const root = new URL(`${base.replace(/\/?$/, "/")}grid/`, location.href).href;
  const [p, l, b] = await Promise.allSettled([
    readWindow(`${root}people.tif`, win, signal),
    readWindow(`${root}land.tif`, win, signal),
    readWindow(`${root}buildings.tif`, win, signal),
  ]);
  return {
    people: p.status === "fulfilled" ? summarisePeople(p.value, centre, radiusM) : null,
    land: l.status === "fulfilled" ? summariseLand(l.value, centre, radiusM) : null,
    growth: b.status === "fulfilled" ? summariseGrowth(b.value, centre, radiusM) : null,
  };
}
