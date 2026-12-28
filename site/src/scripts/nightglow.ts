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
import { byZoom, SLOT_FILL } from "./mapstyle";

type ML = typeof import("maplibre-gl");
type RGBA = [number, number, number, number];

/** Below this point on the ramp (about the light of a farmstead) nothing is drawn. */
const CLEAR_BELOW = 0.14;
/** The new ramp: position 0-1 -> colour, alpha rising with the light. */
const GLOW: [number, RGBA][] = [
  [CLEAR_BELOW, [255, 214, 110, 0]],
  [0.2, [254, 206, 92, 120]],
  [0.3, [254, 190, 70, 185]],
  [0.45, [252, 150, 40, 225]],
  [0.65, [230, 105, 16, 240]],
  [0.82, [196, 70, 2, 248]],
  [1, [130, 38, 4, 255]],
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

/** Up to this tile zoom a town is a pixel or two: each light is drawn one pixel wider all round. */
const SPREAD_TO = 7;
/** Every pixel takes the brightest light of itself and the eight around it. */
function spread(light: Float32Array, w: number): Float32Array<ArrayBuffer> {
  const out = new Float32Array(light.length);
  const h = light.length / w;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let max = 0;
      for (let v = Math.max(0, y - 1); v <= Math.min(h - 1, y + 1); v++)
        for (let u = Math.max(0, x - 1); u <= Math.min(w - 1, x + 1); u++)
          max = Math.max(max, light[v * w + u]!);
      out[y * w + x] = max;
    }
  return out;
}

let registered = false;
/** Adds the hidden "ntl" raster layer, recoloured as a glow, under the relief, water, roads and names. */
export function addNightGlow(ml: ML, map: MlMap, meta: LightMeta, opacity: number[]) {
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
      let light = new Float32Array(px.length / 4);
      for (let i = 0; i < px.length; i += 4)
        if (px[i + 3]) light[i / 4] = toT(px[i]!, px[i + 1]!, px[i + 2]!, px[i + 3]!);
      if (Number(path.split("/")[0]) <= SPREAD_TO) light = spread(light, bmp.width);
      for (let i = 0; i < px.length; i += 4) {
        const t = light[i / 4]!;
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
      paint: { "raster-resampling": "linear", "raster-fade-duration": 0, "raster-opacity": byZoom(opacity) },
    },
    SLOT_FILL,
  );
}

/** The key's colours, from the same ramp: it starts where light starts being drawn. */
export const GLOW_LEGEND: number[][] = GLOW.map(([t, [r, g, b, a]]) => [
  (t - CLEAR_BELOW) / (1 - CLEAR_BELOW),
  r,
  g,
  b,
  a,
]);
