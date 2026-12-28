/**
 * Area maps: the national explore map (home page) and the map on each area
 * profile. Both colour the official area outlines (geo/areas.json, or one area's
 * region in geo/<id>.json, see lib/region.ts) by one
 * measure at a time, layered inside our own basemap (see mapstyle.ts) so that
 * roads, water, relief and place names stay readable on top of the colours.
 *
 * MapLibre (~800 kB) only downloads when a live map is wanted (see mapslot.ts).
 */
import type { ExpressionSpecification, FilterSpecification, Map as MlMap } from "maplibre-gl";
import type * as GeoJSON from "geojson";
import type { AreaProps } from "../lib/types";
import { url } from "../lib/paths";
import { REVIEW_COPY, registerReviewProtocols } from "../lib/review";
import {
  CLUSTERS,
  CLUSTER_NAMES,
  METRICS,
  RATIO_BREAKS,
  RATIO_LABELS,
  hasValue,
  niceBreak,
  quintileBreaks,
  type MetricKey,
} from "../lib/metrics";
import { BASEMAP, NO_FIGURE } from "../lib/palette";
import { byZoom, SLOT_FILL, type Palette } from "./mapstyle";
import { cssVar } from "./theme";

export { quintileBreaks };
export type { MetricKey };

type Areas = GeoJSON.FeatureCollection<GeoJSON.Geometry, AreaProps>;

// ---------------------------------------------------------------------------
// Data
// ---------------------------------------------------------------------------

let areasPromise: Promise<Areas> | undefined;
/** Every area in the country (home page only: about 3.4 MB before compression). */
export function loadAreas(): Promise<Areas> {
  areasPromise ??= getJson<Areas>(url("geo/areas.json"), "areas");
  return areasPromise;
}

/** Fetch JSON once per page, however many maps ask for it. */
const jsonCache = new Map<string, Promise<unknown>>();
function getJson<T>(href: string, what: string): Promise<T> {
  let p = jsonCache.get(href);
  if (!p) {
    p = fetch(href).then((r) => {
      if (!r.ok) throw new Error(`Could not load ${what} (HTTP ${r.status})`);
      return r.json();
    });
    // A failed request may be retried by the next map that asks.
    p.catch(() => jsonCache.delete(href));
    jsonCache.set(href, p);
  }
  return p as Promise<T>;
}

export function hasData(fc: Areas, key: MetricKey): boolean {
  return fc.features.some((f) => hasValue(f.properties, key));
}

// ---------------------------------------------------------------------------
// Classification and legend
// ---------------------------------------------------------------------------

/** A filter that matches no area. */
export const NOTHING: FilterSpecification = ["==", ["get", "id"], "__none__"];

export type Legend =
  | {
      kind: "graduated";
      colors: string[];
      /** Labels for the four class edges; empty for percentile measures. */
      ticks: string[];
      ends: [string, string];
      caption: string;
    }
  | { kind: "categorical"; items: { color: string; label: string }[]; none: string };

export interface Classified {
  color: ExpressionSpecification;
  /** Features with no figure for this measure. */
  missing: FilterSpecification;
  legend: Legend;
  /** Class (0-based) of one area, for the legend marker; -1 when it has none. */
  classOf: (p: AreaProps) => number;
  /** Colour of one area, for tooltips. */
  colorOf: (p: AreaProps) => string;
}

function ramp(name: string): string[] {
  return cssVar(name)
    .split(",")
    .map((c) => c.trim())
    .filter(Boolean);
}

const fmt = new Intl.NumberFormat("en-ZA");
function tick(x: number, unit?: string): string {
  if (unit === "%") return `${x}%`;
  return x >= 10_000 ? `${fmt.format(Math.round(x / 1000))}k` : fmt.format(x);
}

export function classify(key: MetricKey, fc: Areas, noData: string): Classified {
  const m = METRICS[key];
  if (key === "cluster") {
    const colors = ramp(m.ramp);
    const none = NO_FIGURE;
    const expr = ["match", ["get", "cluster"]] as unknown[];
    CLUSTERS.forEach((t, i) => expr.push(t, colors[i] ?? noData));
    expr.push(none);
    return {
      color: expr as ExpressionSpecification,
      // "No cluster" is a real answer here, not a gap: nothing is hatched.
      missing: NOTHING,
      legend: {
        kind: "categorical",
        items: CLUSTERS.map((c, i) => ({ color: colors[i] ?? noData, label: CLUSTER_NAMES[c] as string })),
        none: "No significant cluster",
      },
      classOf: (p) => CLUSTERS.indexOf(p.cluster as (typeof CLUSTERS)[number]),
      colorOf: (p) => colors[CLUSTERS.indexOf(p.cluster as (typeof CLUSTERS)[number])] ?? none,
    };
  }

  const colors = ramp(m.ramp);
  let breaks: number[];
  let ticks: string[];
  let ends: [string, string];
  if (m.scale === "ratio") {
    breaks = RATIO_BREAKS;
    ticks = RATIO_LABELS;
    ends = ["Below expected", "Above expected"];
  } else if (m.scale === "percentile") {
    breaks = [20, 40, 60, 80];
    ticks = [];
    ends = ["Lowest fifth", "Highest fifth"];
  } else {
    breaks = quintileBreaks(fc.features.map((f) => f.properties[key] as number)).map(niceBreak);
    // Rounding can merge two edges in a skewed measure; keep them strictly rising.
    for (let i = 1; i < breaks.length; i++)
      if ((breaks[i] as number) <= (breaks[i - 1] as number)) breaks[i] = (breaks[i - 1] as number) + 1e-9;
    ticks = breaks.map((b) => tick(niceBreak(b), m.unit));
    ends = ["", ""];
  }
  const step: unknown[] = ["step", ["get", key], colors[0]];
  breaks.forEach((b, i) => step.push(b, colors[i + 1]));
  const missing: FilterSpecification =
    key === "excess" ? ["<", ["get", "excess"], -50] : ["<", ["get", key], 0];
  const classOf = (p: AreaProps) => {
    if (!hasValue(p, key)) return -1;
    const v = p[key] as number;
    let i = 0;
    while (i < breaks.length && v >= (breaks[i] as number)) i++;
    return i;
  };
  return {
    color: ["case", missing, noData, step] as unknown as ExpressionSpecification,
    missing,
    legend: {
      kind: "graduated",
      colors,
      ticks,
      ends,
      caption: m.scale === "quintile" && m.unit !== "%" ? (m.unit ?? "") : "",
    },
    classOf,
    colorOf: (p) => {
      const c = classOf(p);
      return c < 0 ? noData : (colors[c] ?? noData);
    },
  };
}

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** The swatch for precincts without a figure, in the colour the map gives them. */
function noFigure(words: string): HTMLElement {
  const box = el("div", "mx-key-none");
  const sw = el("i", "mx-key-sw");
  sw.style.background = NO_FIGURE;
  box.append(sw, el("span", undefined, words));
  return box;
}

/**
 * One key for every layer: a colour bar with words under it, placed where they belong along the bar
 * (0 to 1), and beside it the swatch for no figure. The bar stands on the map's own land colour, and
 * its strength follows the layer's (see keyStrength), so the key shows the colours the map does.
 */
export function keyBar(background: string, words: [number, string][], none?: string): HTMLElement {
  const box = el("div", "mx-key-row");
  const scale = el("div", "mx-key-scale");
  const land = el("div", "mx-key-bar");
  land.style.background = BASEMAP.paper;
  land.setAttribute("aria-hidden", "true");
  const bar = el("div");
  bar.style.background = background;
  land.append(bar);
  const line = el("div", "mx-key-words");
  for (const [at, word] of words) {
    const w = el("span", undefined, word);
    // The ends stand flush with the bar, the rest under their own point on it.
    if (at > 0 && at < 1) {
      w.style.left = `${at * 100}%`;
      w.className = "mx-key-mid";
    }
    line.append(w);
  }
  scale.append(land, line);
  box.append(scale);
  if (none) box.append(noFigure(none));
  return box;
}

/** Draw the key's colours as strongly as the map draws the layer now. */
export function keyStrength(root: HTMLElement, opacity: number): void {
  for (const c of root.querySelectorAll<HTMLElement>(".mx-key-bar > div, .mx-key-cats i"))
    c.style.opacity = opacity.toFixed(2);
}

export function renderLegend(root: HTMLElement, legend: Legend): void {
  if (legend.kind === "categorical") {
    const ul = el("ul", "mx-key-cats");
    for (const it of legend.items) {
      const li = el("li");
      const sw = el("i", "mx-key-sw");
      sw.style.background = it.color;
      li.append(sw, el("span", undefined, it.label));
      ul.append(li);
    }
    root.replaceChildren(ul, noFigure(legend.none));
    return;
  }
  const n = legend.colors.length;
  const blocks = legend.colors.map((c, i) => `${c} ${(i * 100) / n}% ${((i + 1) * 100) / n}%`);
  const words: [number, string][] = legend.ticks.length
    ? legend.ticks.map((t, i) => [(i + 1) / n, t])
    : [
        [0, legend.ends[0]],
        [1, legend.ends[1]],
      ];
  root.replaceChildren(keyBar(`linear-gradient(90deg, ${blocks.join(", ")})`, words, "No figure"));
  if (legend.caption) root.prepend(el("p", "mx-key-unit", legend.caption));
}

// ---------------------------------------------------------------------------
// Map setup shared by both maps
// ---------------------------------------------------------------------------

let cssLoaded: Promise<void> | undefined;
/**
 * MapLibre's stylesheet, added only when a map is about to draw. Imported as a URL, not
 * as CSS: a CSS import is hoisted into every page's <head>, where it blocks rendering.
 */
function maplibreCss(): Promise<void> {
  cssLoaded ??= import("maplibre-gl/dist/maplibre-gl.css?url").then(
    ({ default: href }) =>
      new Promise<void>((done) => {
        const link = document.createElement("link");
        link.rel = "stylesheet";
        link.href = href;
        link.onload = link.onerror = () => done();
        document.head.append(link);
      }),
  );
  return cssLoaded;
}

export async function maplibre() {
  const [ml, worker] = await Promise.all([
    import("maplibre-gl"),
    import("maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url"),
    maplibreCss(),
  ]);
  ml.setWorkerUrl(worker.default);
  if (REVIEW_COPY) await registerReviewProtocols(ml);
  return ml;
}

// The site is light only, so the map is too.
export function palette(): Palette {
  return BASEMAP;
}

// ---------------------------------------------------------------------------
// Night-time light: the SUPR-NTL raster itself (pipeline: nightlight-tiles)
// ---------------------------------------------------------------------------

export interface LightMeta {
  year: number;
  low: number;
  high: number;
  minzoom: number;
  maxzoom: number;
  bounds: [number, number, number, number];
  stops: [number, number, number, number, number][];
}

const rasterMetas = new Map<string, Promise<LightMeta | null>>();
/** A raster tile set's meta.json (pipeline: nightlight-tiles, population-tiles), or null. */
export function loadRasterMeta(name: string): Promise<LightMeta | null> {
  let p = rasterMetas.get(name);
  if (!p) {
    p = fetch(url(`tiles/${name}/meta.json`))
      .then((r) => (r.ok ? (r.json() as Promise<LightMeta>) : null))
      .catch(() => null);
    rasterMetas.set(name, p);
  }
  return p;
}

/**
 * A hidden raster layer from one of our tile sets, under the relief, water, roads and names. Zoomed
 * out past the point where a 256 px layer asks for tiles the set does not have, a second layer
 * (`<name>-far`) draws its first tiles smaller, so a phone shows the whole country too.
 */
export function addRaster(map: MlMap, name: string, meta: LightMeta, attribution: string, opacity: number[]) {
  const tiles = new URL(url(`tiles/${name}/{z}/{x}/{y}.png`), window.location.href).href.replace(
    /%7B(\w)%7D/g,
    "{$1}",
  );
  // MapLibre asks for tiles of the zoom rounded up by one for 256 px tiles, by two for 128 px.
  const from = meta.minzoom - 1.5;
  for (const far of [false, true]) {
    const id = far ? `${name}-far` : name;
    map.addSource(id, {
      type: "raster",
      tiles: [tiles],
      tileSize: far ? 128 : 256,
      minzoom: meta.minzoom,
      maxzoom: far ? meta.minzoom : meta.maxzoom,
      bounds: meta.bounds,
      attribution,
    });
    map.addLayer(
      {
        id,
        type: "raster",
        source: id,
        ...(far ? { maxzoom: from } : { minzoom: from }),
        layout: { visibility: "none" },
        paint: {
          "raster-resampling": "linear",
          "raster-fade-duration": 0,
          "raster-opacity": byZoom(opacity),
        },
      },
      SLOT_FILL,
    );
  }
}

/** Draw an SVG symbol into the map's sprite at 2x. */
export async function addSvgImage(map: MlMap, id: string, svg: string, px: number): Promise<void> {
  const img = new Image(px * 2, px * 2);
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode();
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = px * 2;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.drawImage(img, 0, 0, px * 2, px * 2);
  if (!map.hasImage(id)) map.addImage(id, ctx.getImageData(0, 0, px * 2, px * 2), { pixelRatio: 2 });
}
