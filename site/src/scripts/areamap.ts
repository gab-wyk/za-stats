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
  TIERS,
  TIER_NAMES,
  hasValue,
  niceBreak,
  quintileBreaks,
  type MetricKey,
} from "../lib/metrics";
import { LIGHT, SLOT_LINES, type Palette } from "./mapstyle";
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
  | { kind: "categorical"; items: { color: string; label: string }[]; rest: string };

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
  if (key === "tier") {
    const colors = TIERS.map((t) => cssVar(`--tier-${t}`) || "#999");
    const expr = ["match", ["get", "tier"]] as unknown[];
    TIERS.forEach((t, i) => expr.push(t, colors[i]));
    expr.push(noData);
    return {
      color: expr as ExpressionSpecification,
      missing: ["==", ["get", "tier"], "none"],
      legend: {
        kind: "categorical",
        items: TIERS.map((t, i) => ({ color: colors[i] as string, label: TIER_NAMES[t] as string })),
        rest: "No figure",
      },
      classOf: (p) => TIERS.indexOf(p.tier as (typeof TIERS)[number]),
      colorOf: (p) => colors[TIERS.indexOf(p.tier as (typeof TIERS)[number])] ?? noData,
    };
  }
  if (key === "cluster") {
    const colors = ramp(m.ramp);
    const none = cssVar("--cluster-none") || "#eceae4";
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
        rest: "Pale: no significant cluster",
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
      caption: m.scale === "quintile" ? `${m.label}${m.unit && m.unit !== "%" ? `, ${m.unit}` : ""}` : "",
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

export function renderLegend(root: HTMLElement | null, legend: Legend): void {
  if (!root) return;
  if (legend.kind === "categorical") {
    const ul = el("ul", "zl-cats");
    legend.items.forEach((it, i) => {
      const li = el("li");
      li.dataset.cls = String(i);
      const sw = el("i", "zl-sw");
      sw.style.background = it.color;
      li.append(sw, document.createTextNode(it.label));
      ul.append(li);
    });
    const rest = el("p", "zl-rest", legend.rest);
    if (legend.rest === "No figure") rest.prepend(el("i", "zl-sw zl-hatch"));
    root.replaceChildren(ul, rest);
    return;
  }
  const wrap = el("div", "zl-grad");
  if (legend.caption) wrap.append(el("p", "zl-caption", legend.caption));
  const bar = el("div", "zl-bar");
  bar.setAttribute("aria-hidden", "true");
  legend.colors.forEach((c, i) => {
    const s = el("span");
    s.dataset.cls = String(i);
    s.style.background = c;
    bar.append(s);
  });
  wrap.append(bar);
  if (legend.ticks.length) {
    const t = el("div", "zl-ticks");
    for (const label of legend.ticks) t.append(el("span", undefined, label));
    wrap.append(t);
  }
  if (legend.ends[0] || legend.ends[1]) {
    const e = el("div", "zl-ends");
    e.append(el("span", undefined, legend.ends[0]), el("span", undefined, legend.ends[1]));
    wrap.append(e);
  }
  const none = el("p", "zl-rest", "No figure");
  none.prepend(el("i", "zl-sw zl-hatch"));
  wrap.append(none);
  root.replaceChildren(wrap);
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
  return LIGHT;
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

/** A hidden raster layer from one of our tile sets, under the outlines and labels. */
export function addRaster(map: MlMap, name: string, meta: LightMeta, attribution: string, opacity = 1) {
  const tiles = new URL(url(`tiles/${name}/{z}/{x}/{y}.png`), window.location.href).href.replace(
    /%7B(\w)%7D/g,
    "{$1}",
  );
  map.addSource(name, {
    type: "raster",
    tiles: [tiles],
    tileSize: 256,
    minzoom: meta.minzoom,
    maxzoom: meta.maxzoom,
    bounds: meta.bounds,
    attribution,
  });
  map.addLayer(
    {
      id: name,
      type: "raster",
      source: name,
      layout: { visibility: "none" },
      paint: { "raster-resampling": "linear", "raster-fade-duration": 0, "raster-opacity": opacity },
    },
    SLOT_LINES,
  );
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
