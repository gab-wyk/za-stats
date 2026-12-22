/**
 * A static picture of an area's map, drawn at build time: its outline over the
 * outlines around it. Shown in place of a live MapLibre map until someone asks
 * for one, so a phone never runs several WebGL maps at once, the page works
 * without JavaScript and the frame has its final size before any script runs.
 * Pure: unit-tested in tests/region.test.ts.
 */
import type * as GeoJSON from "geojson";
import { CRIME_FILLS, INK, NO_FIGURE, SWATCH, WHITE } from "./palette";
import { boxOf, grow, overlaps, type Box } from "./region";

export const THUMB = { w: 800, h: 500 };

const COLORS = { paper: WHITE, line: SWATCH.grey, fill: NO_FIGURE, self: INK, selfFill: NO_FIGURE };

type Feature = GeoJSON.Feature<GeoJSON.Geometry, { id: string }>;

/** Rings of a Polygon or MultiPolygon. */
function rings(g: GeoJSON.Geometry | null): GeoJSON.Position[][] {
  if (!g) return [];
  if (g.type === "Polygon") return g.coordinates;
  if (g.type === "MultiPolygon") return g.coordinates.flat();
  return [];
}

/**
 * The SVG path for some rings in a projection, dropping points within 1.5 pixels
 * from the last one kept (the outlines carry far more detail than a thumbnail shows).
 */
export function pathOf(rs: GeoJSON.Position[][], project: (p: GeoJSON.Position) => [number, number]): string {
  const out: string[] = [];
  for (const ring of rs) {
    let last: [number, number] | null = null;
    const pts: string[] = [];
    for (const pos of ring) {
      const [x, y] = project(pos);
      if (last && Math.abs(x - last[0]) < 1.5 && Math.abs(y - last[1]) < 1.5) continue;
      pts.push(`${Math.round(x)} ${Math.round(y)}`);
      last = [x, y];
    }
    if (pts.length > 2) out.push(`M${pts.join("L")}Z`);
  }
  return out.join("");
}

/** The frame a thumbnail shows: the area and a ring of what is around it, in the canvas's shape. */
export function frameOf(self: Box, w = THUMB.w, h = THUMB.h): Box {
  const [x0, y0, x1, y1] = grow(self, 1.6, 0.02);
  const midLat = ((y0 + y1) / 2) * (Math.PI / 180);
  const kx = Math.cos(midLat);
  // Widen whichever side is short so the frame matches the canvas's aspect ratio.
  const gw = (x1 - x0) * kx;
  const gh = y1 - y0;
  const want = w / h;
  if (gw / gh < want) {
    const extra = (gh * want) / kx - (x1 - x0);
    return [x0 - extra / 2, y0, x1 + extra / 2, y1];
  }
  const extra = gw / want - gh;
  return [x0, y0 - extra / 2, x1, y1 + extra / 2];
}

/** The class of a 0-100 percentile, or null for none. */
export const fifthFill = (pct: number | null | undefined): string | null =>
  pct === null || pct === undefined || pct < 0
    ? null
    : (CRIME_FILLS[Math.min(4, Math.floor(pct / 20))] ?? null);

/**
 * The thumbnail SVG for one area, or null when it has no outline. With `fillOf`, every area is
 * shaded by its own value (a choropleth) instead of the plain paper fill.
 */
export function thumbSvg(
  id: string,
  features: Feature[],
  w = THUMB.w,
  h = THUMB.h,
  fillOf?: (id: string) => string | null,
): string | null {
  const self = features.find((f) => f.properties.id === id);
  const box = self ? boxOf(self.geometry) : null;
  if (!self || !box) return null;
  const [x0, y0, x1, y1] = frameOf(box, w, h);
  const project = ([x, y]: GeoJSON.Position): [number, number] => [
    (((x as number) - x0) / (x1 - x0)) * w,
    ((y1 - (y as number)) / (y1 - y0)) * h,
  ];
  const frame: Box = [x0, y0, x1, y1];
  const near = features.filter((f) => {
    const b = f !== self ? boxOf(f.geometry) : null;
    return b !== null && overlaps(b, frame);
  });
  const own = pathOf(rings(self.geometry), project);
  const head =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">` +
    `<rect width="${w}" height="${h}" fill="${COLORS.paper}"/>`;
  const outline =
    `<path d="${own}" fill="none" stroke="${WHITE}" stroke-width="7" stroke-linejoin="round"/>` +
    `<path d="${own}" fill="none" stroke="${COLORS.self}" stroke-width="3" stroke-linejoin="round"/>` +
    `</svg>`;
  if (fillOf) {
    const shapes = [...near, self]
      .map((f) => {
        const d = pathOf(rings(f.geometry), project);
        return d
          ? `<path d="${d}" fill="${fillOf(f.properties.id) ?? COLORS.fill}" stroke="${COLORS.paper}" stroke-width="1.5" stroke-linejoin="round"/>`
          : "";
      })
      .join("");
    return head + shapes + outline;
  }
  const others = near
    .map((f) => pathOf(rings(f.geometry), project))
    .filter(Boolean)
    .join("");
  return (
    head +
    `<path d="${others}" fill="${COLORS.fill}" stroke="${COLORS.line}" stroke-width="1.2" stroke-linejoin="round"/>` +
    `<path d="${own}" fill="${COLORS.selfFill}" stroke="none"/>` +
    outline
  );
}
