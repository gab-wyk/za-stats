/**
 * Lights at night drawn as a glow over the ordinary map: where there is no light the map shows
 * through untouched, and light builds from a faint yellow through orange to deep brown at the
 * brightest city centres.
 *
 * The tiles (pipeline: nightlight-tiles) carry their own colour ramp, dark blue for faint light,
 * made for a dark backdrop. Rather than rebuild them, each tile is read in the browser, every
 * pixel's place on the old ramp is worked out (the ramp's colours are listed in meta.json), and it
 * is painted again on the new one. That is a few thousand distinct colours per tile at most.
 */
import type { Map as MlMap } from "maplibre-gl";
import { url } from "../lib/paths";
import type { LightMeta } from "./areamap";

type ML = typeof import("maplibre-gl");
type RGBA = [number, number, number, number];

/** Below this point on the ramp (about the light of a farmstead) nothing is drawn. */
const CLEAR_BELOW = 0.14;
/** The new ramp: position 0-1 -> colour, alpha rising with the light. */
const GLOW: [number, RGBA][] = [
  [CLEAR_BELOW, [255, 214, 110, 0]],
  [0.3, [254, 196, 79, 90]],
  [0.5, [254, 153, 41, 165]],
  [0.7, [236, 112, 20, 215]],
  [0.85, [204, 76, 2, 238]],
  [1, [140, 45, 4, 250]],
];

function rampAt(stops: [number, RGBA][], t: number): RGBA {
  if (t <= stops[0]![0]) return stops[0]![1];
  for (let i = 1; i < stops.length; i++) {
    const [t1, c1] = stops[i]!;
    const [t0, c0] = stops[i - 1]!;
    if (t <= t1) {
      const f = (t - t0) / (t1 - t0 || 1);
      return c0.map((v, k) => v + (c1[k]! - v) * f) as RGBA;
    }
  }
  return stops[stops.length - 1]![1];
}

/** Where a colour sits on the tiles' own ramp, by the nearest of 256 samples along it. */
function inverter(meta: LightMeta) {
  const old = meta.stops.map(([t, r, g, b, a]) => [t, [r, g, b, a]] as [number, RGBA]);
  const samples: RGBA[] = [];
  for (let i = 0; i < 256; i++) samples.push(rampAt(old, i / 255));
  const cache = new Map<number, number>();
  return (r: number, g: number, b: number, a: number): number => {
    const key = ((r << 24) | (g << 16) | (b << 8) | a) >>> 0;
    let t = cache.get(key);
    if (t !== undefined) return t;
    let best = Infinity;
    t = 0;
    for (let i = 0; i < 256; i++) {
      const s = samples[i]!;
      const d = (s[0] - r) ** 2 + (s[1] - g) ** 2 + (s[2] - b) ** 2 + 2 * (s[3] - a) ** 2;
      if (d < best) {
        best = d;
        t = i / 255;
      }
    }
    cache.set(key, t);
    return t;
  };
}

let registered = false;
/** Adds the hidden "ntl" raster layer, recoloured as a glow, under the map's lines and labels. */
export function addNightGlow(ml: ML, map: MlMap, meta: LightMeta, before?: string) {
  if (!registered) {
    registered = true;
    const toT = inverter(meta);
    // Precomputed new colours, one per ramp step.
    const glow: RGBA[] = [];
    for (let i = 0; i < 256; i++) glow.push(rampAt(GLOW, i / 255));
    ml.addProtocol("ntlglow", async (params, abort) => {
      const path = params.url.slice("ntlglow://".length);
      const r = await fetch(url(`tiles/ntl/${path}.png`), { signal: abort.signal });
      if (!r.ok) return { data: new ArrayBuffer(0) };
      const bmp = await createImageBitmap(await r.blob());
      const c = new OffscreenCanvas(bmp.width, bmp.height);
      const ctx = c.getContext("2d")!;
      ctx.drawImage(bmp, 0, 0);
      const img = ctx.getImageData(0, 0, bmp.width, bmp.height);
      const px = img.data;
      for (let i = 0; i < px.length; i += 4) {
        if (px[i + 3] === 0) continue;
        const t = toT(px[i]!, px[i + 1]!, px[i + 2]!, px[i + 3]!);
        const n = glow[Math.round(t * 255)]!;
        px[i] = n[0];
        px[i + 1] = n[1];
        px[i + 2] = n[2];
        px[i + 3] = t < CLEAR_BELOW ? 0 : n[3];
      }
      ctx.putImageData(img, 0, 0);
      const out = await c.convertToBlob({ type: "image/png" });
      return { data: await out.arrayBuffer() };
    });
  }
  map.addSource("ntl", {
    type: "raster",
    tiles: ["ntlglow://{z}/{x}/{y}"],
    tileSize: 256,
    minzoom: meta.minzoom,
    maxzoom: meta.maxzoom,
    bounds: meta.bounds,
    attribution: "Night light: MindEarth SUPR-NTL (CC BY 4.0)",
  });
  map.addLayer(
    {
      id: "ntl",
      type: "raster",
      source: "ntl",
      layout: { visibility: "none" },
      paint: { "raster-resampling": "linear", "raster-fade-duration": 0, "raster-opacity": 0.95 },
    },
    before,
  );
}

/** The legend's colours, from the same ramp. */
export const GLOW_LEGEND: number[][] = [
  [0, 255, 196, 80, 0],
  ...GLOW.map(([t, [r, g, b, a]]) => [t, r, g, b, a]),
];
