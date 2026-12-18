/**
 * Area maps: the national explore map (home page) and the map on each area
 * profile. Both colour the official area outlines (geo/areas.json, or one area's
 * region in geo/<id>.json, see lib/region.ts) by one
 * measure at a time, layered inside our own basemap (see mapstyle.ts) so that
 * roads, water, relief and place names stay readable on top of the colours.
 *
 * MapLibre (~800 kB) only downloads when a live map is wanted (see mapslot.ts).
 */
import type {
  ExpressionSpecification,
  FilterSpecification,
  Map as MlMap,
  MapGeoJSONFeature,
  MapLayerMouseEvent,
  MapMouseEvent,
} from "maplibre-gl";
import type * as GeoJSON from "geojson";
import type { AreaProps, IndexRow } from "../lib/types";
import { dataUrl, areaUrl, url } from "../lib/paths";
import { REVIEW_COPY, registerReviewProtocols } from "../lib/review";
import { containingArea } from "../lib/geo";
import { labelPoint } from "../lib/polylabel";
import { amenitySvg } from "../lib/mapicons";
import { LANDUSE, POI_GROUPS, POI_OTHER, humanise, schoolColor, type LayerClass } from "../lib/maplayers";
import {
  CLUSTERS,
  CLUSTER_NAMES,
  METRICS,
  METRIC_LIST,
  RATIO_BREAKS,
  RATIO_LABELS,
  TIERS,
  TIER_NAMES,
  describe,
  hasValue,
  niceBreak,
  quintileBreaks,
  shortValue,
  type MetricKey,
} from "../lib/metrics";
import {
  buildStyle,
  FONT,
  FONT_BOLD,
  LIGHT,
  SLOT_FILL,
  SLOT_LINES,
  SLOT_TOP,
  type Palette,
} from "./mapstyle";
import { cssVar } from "./theme";
import { loadIndex } from "./stations";
import { mapSlot, type LiveMap } from "./mapslot";

export { quintileBreaks };
export type { MetricKey };
/** A measure, or "none": the plain map with no area colours. */
export type MeasureKey = MetricKey | "none";

type Areas = GeoJSON.FeatureCollection<GeoJSON.Geometry, AreaProps>;

const SA_BOUNDS: [[number, number], [number, number]] = [
  [16.4, -34.9],
  [32.9, -22.1],
];
/** Keep people from panning off to the middle of the ocean. */
const MAX_BOUNDS: [[number, number], [number, number]] = [
  [5, -42],
  [45, -15],
];
const NO_DATA = { light: "#d7d3ca", dark: "#2b333b" };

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

/** One area with its surroundings and municipality: a few KB, cut at build time (lib/region.ts). */
export type RegionAreas = Areas & { rows: Record<string, { province: string; places: string[] }> };
export function loadRegion(id: string): Promise<RegionAreas> {
  return getJson<RegionAreas>(url(`geo/${encodeURIComponent(id)}.json`), "the area outline");
}

/** The tooltip rows a region carries, in the shape indexById() returns. */
export function regionRows(fc: RegionAreas): Map<string, IndexRow> {
  return new Map(Object.entries(fc.rows ?? {}).map(([id, r]) => [id, r as unknown as IndexRow]));
}

/** The station document, shared by every map on an area page. */
export function loadStationDoc<T>(id: string): Promise<T> {
  return getJson<T>(dataUrl(`stations/${encodeURIComponent(id)}.json`), "the area");
}

/** One point per area, inside it, for its name. */
function labelPoints(fc: Areas): GeoJSON.FeatureCollection<GeoJSON.Point> {
  const features: GeoJSON.Feature<GeoJSON.Point>[] = [];
  for (const f of fc.features) {
    const lp = f.geometry ? labelPoint(f.geometry) : null;
    if (!lp) continue;
    features.push({
      type: "Feature",
      geometry: { type: "Point", coordinates: lp.at },
      properties: { id: f.properties.id, name: f.properties.name, size: lp.size },
    });
  }
  return { type: "FeatureCollection", features };
}

export async function indexById(): Promise<Map<string, IndexRow>> {
  try {
    return new Map((await loadIndex()).map((r) => [r.id, r]));
  } catch {
    return new Map();
  }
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

/** Point the legend at one class (the hovered area's), or clear it with -1. */
function markLegend(root: HTMLElement | null, cls: number): void {
  if (!root) return;
  root.querySelectorAll<HTMLElement>("[data-cls]").forEach((e) => {
    e.classList.toggle("on", Number(e.dataset.cls) === cls);
  });
  root.classList.toggle("marking", cls >= 0);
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

/** Diagonal hatching for areas with no figure, so "missing" never reads as "low". */
function hatch(p: Palette): { width: number; height: number; data: Uint8Array } {
  const n = 8;
  const data = new Uint8Array(n * n * 4);
  const bg = p.dark ? [43, 51, 59, 255] : [226, 223, 216, 255];
  const fg = p.dark ? [78, 88, 98, 255] : [176, 170, 160, 255];
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const on = (x + y) % n === 0 || (x + y) % n === 1;
      data.set(on ? fg : bg, (y * n + x) * 4);
    }
  return { width: n, height: n, data };
}

export function boundsOf(geoms: GeoJSON.Geometry[]): [[number, number], [number, number]] | null {
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  const walk = (c: unknown): void => {
    if (Array.isArray(c) && typeof c[0] === "number") {
      const [x, y] = c as [number, number];
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    } else if (Array.isArray(c)) c.forEach(walk);
  };
  for (const g of geoms) if ("coordinates" in g) walk(g.coordinates);
  return Number.isFinite(minX)
    ? [
        [minX, minY],
        [maxX, maxY],
      ]
    : null;
}

export interface Layers {
  /** Minimum zoom for area names. */
  labelZoom: number;
  /** Fill opacity by zoom: [zoom, opacity, zoom, opacity, ...]. */
  opacity: number[];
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
function loadLightMeta(): Promise<LightMeta | null> {
  return loadRasterMeta("ntl");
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

/** A dark veil and the light raster above it, hidden until "Night-time activity" is picked. */
export function addLightLayers(map: MlMap, meta: LightMeta) {
  map.addLayer(
    {
      id: "night-veil",
      type: "background",
      layout: { visibility: "none" },
      paint: { "background-color": "#070b18", "background-opacity": 0.86 },
    },
    SLOT_LINES,
  );
  addRaster(map, "ntl", meta, "Night light: MindEarth SUPR-NTL (CC BY 4.0)");
}

const ROAD_DIM = 0.28;
/** Show or hide the light view; streets are dimmed so they don't outshine the light. */
export function lightView(map: MlMap, on: boolean) {
  if (!map.getLayer("ntl")) return;
  for (const id of ["night-veil", "ntl"]) map.setLayoutProperty(id, "visibility", on ? "visible" : "none");
  for (const l of map.getStyle().layers) {
    if (!/^road-|^rail$/.test(l.id)) continue;
    const saved = (map.getLayer(l.id)?.metadata as { opacity?: unknown } | undefined)?.opacity;
    const layer = map.getLayer(l.id);
    if (!layer) continue;
    if (saved === undefined) layer.metadata = { opacity: map.getPaintProperty(l.id, "line-opacity") ?? 1 };
    const base = (layer.metadata as { opacity: unknown }).opacity;
    map.setPaintProperty(
      l.id,
      "line-opacity",
      (on ? (typeof base === "number" ? base * ROAD_DIM : ROAD_DIM) : base) as ExpressionSpecification,
    );
  }
}

interface RasterKey {
  caption: string;
  ticks: number[];
  note: string;
  /** What the colours sit on, for the bar. */
  under: string;
}

export function renderRasterLegend(root: HTMLElement | null, meta: LightMeta, k: RasterKey) {
  if (!root) return;
  const lo = Math.log10(meta.low);
  const span = Math.log10(meta.high) - lo;
  const wrap = el("div", "zl-grad");
  wrap.append(el("p", "zl-caption", k.caption));
  const bar = el("div", "zl-light");
  bar.setAttribute("aria-hidden", "true");
  const grad = meta.stops
    .map(
      ([t, r, g, b, a]) =>
        `rgba(${r},${g},${b},${(Math.max(a, 40) / 255).toFixed(2)}) ${Math.round(t * 100)}%`,
    )
    .join(", ");
  bar.style.background = `linear-gradient(90deg, ${grad}), ${k.under}`;
  wrap.append(bar);
  const ticks = el("div", "zl-lticks");
  for (const v of k.ticks) {
    const t = el("span", undefined, fmt.format(v));
    t.style.left = `${((Math.log10(v) - lo) / span) * 100}%`;
    ticks.append(t);
  }
  wrap.append(ticks);
  wrap.append(el("p", "zl-rest", k.note));
  root.replaceChildren(wrap);
}

export function lightKey(meta: LightMeta, note: string): RasterKey {
  return {
    caption: `Light at night, ${meta.year}, nW/cm²/sr (log scale)`,
    ticks: [1, 10, 100],
    note,
    under: "#070b18",
  };
}

function renderLightLegend(root: HTMLElement | null, meta: LightMeta) {
  renderRasterLegend(root, meta, lightKey(meta, "Dark: no measurable light. Hover an area for its rank."));
}

export function addAreaLayers(map: MlMap, fc: Areas, p: Palette, opts: Layers) {
  map.addImage("hatch", hatch(p));
  map.addSource("areas", { type: "geojson", data: fc, promoteId: "id" });
  map.addSource("area-labels", { type: "geojson", data: labelPoints(fc) });
  // Colours: strong at country scale, lighter in town so streets show through.
  map.addLayer(
    {
      id: "areas-fill",
      type: "fill",
      source: "areas",
      paint: {
        "fill-color": p.dark ? NO_DATA.dark : NO_DATA.light,
        "fill-opacity": ["interpolate", ["linear"], ["zoom"], ...opts.opacity] as ExpressionSpecification,
      },
    },
    SLOT_FILL,
  );
  map.addLayer(
    {
      id: "areas-nodata",
      type: "fill",
      source: "areas",
      filter: NOTHING,
      paint: { "fill-pattern": "hatch", "fill-opacity": 0.9 },
    },
    SLOT_FILL,
  );
  map.addLayer(
    {
      id: "areas-line",
      type: "line",
      source: "areas",
      layout: { "line-join": "round" },
      paint: {
        "line-color": p.dark ? "rgba(10,14,18,0.85)" : "#ffffff",
        "line-width": ["interpolate", ["linear"], ["zoom"], 4, 0.15, 6, 0.4, 9, 1, 13, 2],
        "line-opacity": 0.9,
      },
    },
    SLOT_LINES,
  );
  const ink = cssVar("--ink") || "#17202a";
  const halo = p.dark ? "rgba(0,0,0,0.75)" : "rgba(255,255,255,0.95)";
  for (const [state, color, width] of [
    ["hover", ink, 2],
    ["selected", cssVar("--accent") || "#0f5c63", 3],
  ] as const) {
    map.addLayer(
      {
        id: `areas-${state}-halo`,
        type: "line",
        source: "areas",
        layout: { "line-join": "round" },
        paint: {
          "line-color": halo,
          "line-width": ["case", ["boolean", ["feature-state", state], false], width + 4, 0],
        },
      },
      SLOT_TOP,
    );
    map.addLayer(
      {
        id: `areas-${state}`,
        type: "line",
        source: "areas",
        layout: { "line-join": "round" },
        paint: {
          "line-color": color,
          "line-width": ["case", ["boolean", ["feature-state", state], false], width, 0],
        },
      },
      SLOT_TOP,
    );
  }
  // Area names sit under the basemap's town and city names, so real places win
  // when they collide; they're coloured in the accent so they read as "our" layer.
  map.addLayer(
    {
      id: "area-label",
      type: "symbol",
      source: "area-labels",
      minzoom: opts.labelZoom,
      layout: {
        "text-field": ["get", "name"],
        "text-font": FONT_BOLD,
        "text-size": ["interpolate", ["linear"], ["zoom"], 6, 10, 10, 12, 14, 14],
        "text-max-width": 7,
        "text-padding": 6,
        "symbol-sort-key": ["-", 0, ["get", "size"]],
      },
      paint: {
        "text-color": p.dark ? "#9fe3da" : "#0a474d",
        "text-halo-color": p.halo,
        "text-halo-width": 1.8,
        "text-halo-blur": 0.3,
      },
    },
    "label-village",
  );
}

interface MeasureUi {
  select: HTMLSelectElement | null;
  blurb: HTMLElement | null;
  legend: HTMLElement | null;
}

/** Wire the measure picker: hide measures without data, repaint on change. */
function wireMeasures(
  map: MlMap,
  fc: Areas,
  ui: MeasureUi,
  initial: MeasureKey,
  noData: string,
  onChange: (key: MeasureKey, c: Classified | undefined) => void,
  light_: LightMeta | null = null,
): MeasureKey {
  const available: MeasureKey[] = METRIC_LIST.filter((m) => hasData(fc, m.key)).map((m) => m.key);
  if (ui.select?.querySelector('option[value="none"]')) available.unshift("none");
  if (ui.select) {
    for (const o of [...ui.select.options]) if (!available.includes(o.value as MeasureKey)) o.remove();
    for (const g of [...ui.select.querySelectorAll("optgroup")]) if (!g.children.length) g.remove();
  }
  const apply = (key: MeasureKey) => {
    if (ui.select) ui.select.value = key;
    if (key === "none") {
      lightView(map, false);
      map.setPaintProperty("areas-fill", "fill-color", "rgba(0,0,0,0)");
      map.setFilter("areas-nodata", NOTHING);
      ui.legend?.replaceChildren();
      if (ui.blurb) ui.blurb.textContent = NONE_BLURB;
      onChange(key, undefined);
      return;
    }
    const c = classify(key, fc, noData);
    const light = key === "lights" && light_ !== null && Boolean(map.getLayer("ntl"));
    lightView(map, light);
    map.setPaintProperty("areas-fill", "fill-color", light ? "rgba(0,0,0,0)" : c.color);
    map.setFilter("areas-nodata", light ? NOTHING : c.missing);
    if (light && light_) renderLightLegend(ui.legend, light_);
    else renderLegend(ui.legend, c.legend);
    if (ui.blurb) ui.blurb.textContent = light ? LIGHT_BLURB : METRICS[key].blurb;
    onChange(key, c);
  };
  ui.select?.addEventListener("change", () => apply(ui.select?.value as MeasureKey));
  const first = available.includes(initial) ? initial : (available[0] ?? initial);
  apply(first);
  return first;
}

const LIGHT_BLURB =
  "Light seen from space at night (SUPR-NTL, about 140 m pixels): where people live, work and have power and street lights.";

const NONE_BLURB =
  "The street map on its own. Pick a measure to colour this area and its neighbours and compare them.";

/** A small floating label that follows the pointer. */
export class Tip {
  constructor(
    private box: HTMLElement | null,
    private host: HTMLElement,
  ) {}
  show(point: { x: number; y: number }, content: Node[]) {
    if (!this.box) return;
    this.box.replaceChildren(...content);
    this.box.hidden = false;
    const w = this.box.offsetWidth;
    const h = this.box.offsetHeight;
    const W = this.host.clientWidth;
    const x = point.x + 16 + w > W ? point.x - 16 - w : point.x + 16;
    let y = point.y - h - 12;
    if (y < 8) y = point.y + 18;
    y = Math.min(y, this.host.clientHeight - h - 8);
    this.box.style.transform = `translate(${Math.max(8, x)}px, ${Math.max(8, y)}px)`;
  }
  hide() {
    if (this.box) this.box.hidden = true;
  }
}

export function tipContent(
  p: AreaProps,
  row: IndexRow | undefined,
  key: MeasureKey,
  c: Classified | undefined,
  hint?: string,
): Node[] {
  const out: Node[] = [el("strong", undefined, p.name)];
  if (row)
    out.push(el("span", "zt-sub", row.places?.length ? row.places.slice(0, 3).join(", ") : row.province));
  if (c && key !== "none") {
    const v = el("span", "zt-val");
    const sw = el("i", "zl-sw");
    if (hasValue(p, key) || key === "cluster") sw.style.background = c.colorOf(p);
    else sw.classList.add("zl-hatch");
    v.append(sw, document.createTextNode(shortValue(p, key)));
    out.push(v);
  }
  if (hint) out.push(el("span", "zt-hint", hint));
  return out;
}

export class FeatureState {
  private id: string | number | undefined;
  constructor(
    private map: MlMap,
    private key: "hover" | "selected",
  ) {}
  set(id: string | number | undefined) {
    if (id === this.id) return;
    if (this.id !== undefined)
      this.map.setFeatureState({ source: "areas", id: this.id }, { [this.key]: false });
    this.id = id;
    if (id !== undefined) this.map.setFeatureState({ source: "areas", id }, { [this.key]: true });
  }
  get current() {
    return this.id;
  }
}

function baseMap(ml: typeof import("maplibre-gl"), container: HTMLElement, p: Palette, extra: object) {
  const map = new ml.Map({
    container,
    style: buildStyle(p),
    maxBounds: MAX_BOUNDS,
    minZoom: 3.5,
    maxZoom: 17,
    renderWorldCopies: false,
    dragRotate: false,
    pitchWithRotate: false,
    touchPitch: false,
    cooperativeGestures: true,
    attributionControl: {
      compact: true,
      customAttribution: "Outlines: Stats SA police districts, Census 2022",
    },
    ...extra,
  });
  map.touchZoomRotate.disableRotation();
  map.keyboard.disableRotation();
  map.addControl(new ml.NavigationControl({ showCompass: false }), "top-right");
  map.addControl(
    new ml.FullscreenControl({ container: container.closest<HTMLElement>(".zmap") ?? container }),
    "top-right",
  );
  map.addControl(new ml.ScaleControl({ unit: "metric", maxWidth: 110 }), "bottom-left");
  // Credits start folded behind the (i) button so they never cover the map.
  map.once("load", () => {
    const attrib = container.querySelector(".maplibregl-ctrl-attrib");
    attrib?.classList.remove("maplibregl-compact-show");
    attrib?.classList.add("zmap-attrib-ready");
  });
  return map;
}

/** A plain button in MapLibre's control style, with a house icon. */
function homeControl(label: string, onClick: () => void) {
  return {
    onAdd() {
      const box = el("div", "maplibregl-ctrl maplibregl-ctrl-group");
      const b = el("button", "zmap-ctrl zmap-home");
      b.type = "button";
      b.title = label;
      b.setAttribute("aria-label", label);
      b.addEventListener("click", onClick);
      box.append(b);
      return box;
    },
    onRemove() {},
  };
}

const PIN_LAYERS = ["pins", "pins-icon"];
/** Point layers that take the pointer before the area under them. */
const POINT_LAYERS = [...PIN_LAYERS, "schools", "osm-poi"];
export function onPin(map: MlMap, point: { x: number; y: number }, among = POINT_LAYERS): boolean {
  const layers = among.filter((l) => map.getLayer(l) && map.getLayoutProperty(l, "visibility") !== "none");
  return layers.length > 0 && map.queryRenderedFeatures([point.x, point.y], { layers }).length > 0;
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

// ---------------------------------------------------------------------------
// Home page: every area in South Africa
// ---------------------------------------------------------------------------

export interface ExploreOptions extends MeasureUi {
  initial: MetricKey;
  tip: HTMLElement | null;
  /** The card for the clicked area. */
  card: HTMLElement | null;
}

function readHash(): { area: string | undefined; by: string | undefined } {
  const h = new URLSearchParams(window.location.hash.slice(1));
  return { area: h.get("area") ?? undefined, by: h.get("by") ?? undefined };
}
function writeHash(area: string | undefined, by: MetricKey) {
  const h = new URLSearchParams();
  h.set("by", by);
  if (area) h.set("area", area);
  history.replaceState(null, "", `#${h}`);
}

function fillCard(
  card: HTMLElement,
  p: AreaProps,
  row: IndexRow | undefined,
  key: MetricKey,
  close: () => void,
) {
  const head = el("div", "zc-head");
  const h = el("h3", undefined, p.name);
  const x = el("button", "zc-close", "×");
  x.type = "button";
  x.setAttribute("aria-label", "Close");
  x.addEventListener("click", close);
  head.append(h, x);
  const parts: Node[] = [head];
  if (row) parts.push(el("p", "zc-where", `${row.district}, ${row.province}`));
  if (row?.places?.length) {
    const more = row.places.length > 5 ? ` and ${row.places.length - 5} more` : "";
    parts.push(el("p", "zc-places", `Takes in ${row.places.slice(0, 5).join(", ")}${more}`));
  }
  parts.push(el("p", "zc-lead", describe(p, key)));
  const dl = el("dl", "zc-figs");
  const keys = METRIC_LIST.map((m) => m.key).filter((k) => hasValue(p, k) || k === key);
  for (const k of keys) {
    const dt = el("dt", undefined, METRICS[k].label);
    const dd = el("dd", undefined, shortValue(p, k));
    if (k === key) {
      dt.className = "on";
      dd.className = "on";
    }
    dl.append(dt, dd);
  }
  parts.push(dl);
  const a = el("a", "zc-go", `Open the ${p.name} profile →`);
  a.href = areaUrl(p.id);
  parts.push(a);
  card.replaceChildren(...parts);
  card.hidden = false;
}

async function renderExplore(container: HTMLElement, opts: ExploreOptions) {
  const [ml, fc, rows, light] = await Promise.all([maplibre(), loadAreas(), indexById(), loadLightMeta()]);
  container.replaceChildren();
  const p = palette();
  const noData = p.dark ? NO_DATA.dark : NO_DATA.light;
  const hash = readHash();
  const map = baseMap(ml, container, p, { bounds: SA_BOUNDS, fitBoundsOptions: { padding: 24 } });
  map.addControl(
    homeControl("Show all of South Africa", () => map.fitBounds(SA_BOUNDS, { padding: 24 })),
    "top-right",
  );
  const geo = new ml.GeolocateControl({
    positionOptions: { enableHighAccuracy: false },
    fitBoundsOptions: { maxZoom: 11 },
  });
  map.addControl(geo, "top-right");

  const tip = new Tip(opts.tip, container);
  const byId = new Map(fc.features.map((f) => [f.properties.id, f]));

  map.on("load", () => {
    // Colours compare areas, which only makes sense from afar: they fade out in town,
    // where streets, places and the outline matter more.
    addAreaLayers(map, fc, p, { labelZoom: 7.5, opacity: [5, 0.88, 9, 0.75, 11, 0.4, 13, 0.16] });
    if (light) addLightLayers(map, light);
    const hover = new FeatureState(map, "hover");
    const selected = new FeatureState(map, "selected");
    let key: MetricKey = opts.initial;
    let cls: Classified | undefined;

    const select = (id: string | undefined, fly = false) => {
      selected.set(id);
      const f = id ? byId.get(id) : undefined;
      if (!f || !opts.card) {
        if (opts.card) opts.card.hidden = true;
        writeHash(undefined, key);
        return;
      }
      fillCard(opts.card, f.properties, rows.get(f.properties.id), key, () => select(undefined));
      writeHash(f.properties.id, key);
      if (fly) {
        const b = boundsOf([f.geometry]);
        if (b) map.fitBounds(b, { padding: 80, maxZoom: 11, duration: 900 });
      }
    };

    const picked = (opts.select?.value as MetricKey | undefined) ?? opts.initial;
    const wanted = METRIC_LIST.some((m) => m.key === hash.by) ? (hash.by as MetricKey) : picked;
    key = wireMeasures(
      map,
      fc,
      opts,
      wanted,
      noData,
      (k, c) => {
        key = k as MetricKey;
        cls = c;
        const id = selected.current as string | undefined;
        if (id) select(id);
        else if (window.location.hash) writeHash(undefined, k as MetricKey);
      },
      light,
    ) as MetricKey;

    map.on("mousemove", "areas-fill", (e: MapLayerMouseEvent) => {
      const f = e.features?.[0] as MapGeoJSONFeature | undefined;
      if (!f || !cls) return;
      map.getCanvas().style.cursor = "pointer";
      hover.set(f.id);
      const props = byId.get(String(f.id))?.properties ?? (f.properties as AreaProps);
      tip.show(e.point, tipContent(props, rows.get(props.id), key, cls, "Click for details"));
      markLegend(opts.legend, cls.classOf(props));
    });
    map.on("mouseleave", "areas-fill", () => {
      map.getCanvas().style.cursor = "";
      hover.set(undefined);
      tip.hide();
      markLegend(opts.legend, -1);
    });
    map.on("click", (e: MapMouseEvent) => {
      const f = map.queryRenderedFeatures(e.point, { layers: ["areas-fill"] })[0];
      tip.hide();
      select(f ? String(f.id) : undefined);
    });
    container.addEventListener("keydown", (e) => {
      if (e.key === "Escape") select(undefined);
    });
    geo.on("geolocate", (pos) => {
      const hit = containingArea({ lat: pos.coords.latitude, lon: pos.coords.longitude }, fc.features);
      if (hit) select((hit.properties as AreaProps).id);
    });

    if (hash.area && byId.has(hash.area)) select(hash.area, true);
  });
}

// ---------------------------------------------------------------------------
// Area profile: one area, its neighbours and its amenities
// ---------------------------------------------------------------------------

export interface ProfileOptions extends MeasureUi {
  id: string;
  lat: number | null;
  lon: number | null;
  tip: HTMLElement | null;
  /** The key panel, which holds the layer checkboxes. */
  panel: HTMLElement | null;
  /** The amenities checkbox; its box is hidden until there are points. */
  pins: HTMLInputElement | null;
  /** Category colours and names, in the pipeline's category order. */
  pinColors: string[];
  pinLabels: string[];
}

/** The world with a hole in the shape of one area: dims everything else. */
export function maskOf(geom: GeoJSON.Geometry): GeoJSON.Feature<GeoJSON.Polygon> | null {
  const world: [number, number][] = [
    [-180, -85],
    [180, -85],
    [180, 85],
    [-180, 85],
    [-180, -85],
  ];
  let holes: [number, number][][] = [];
  if (geom.type === "Polygon") holes = [geom.coordinates[0] as [number, number][]];
  else if (geom.type === "MultiPolygon") holes = geom.coordinates.map((p) => p[0] as [number, number][]);
  else return null;
  return { type: "Feature", geometry: { type: "Polygon", coordinates: [world, ...holes] }, properties: {} };
}

export type Pin = [number, number, number, string];

export async function loadPins(id: string, wanted: boolean): Promise<Pin[]> {
  if (!wanted) return [];
  try {
    return await getJson<Pin[]>(dataUrl(`amenities/${encodeURIComponent(id)}.json`), "amenities");
  } catch {
    return [];
  }
}

type Shade = "none" | "pop" | "ntl";

const SHADE_BLURB: Record<Shade, string> = {
  none: "Streets, land use and every mapped place. Shade the map to see where people live or how bright it is at night.",
  pop: "People per km² in 100 m squares (WorldPop's newest estimate, fitted to Census counts and building footprints). Blank: no homes mapped.",
  ntl: "Light seen from space at night (SUPR-NTL, about 140 m pixels): where people live, work and have power and street lights.",
};

export interface SchoolRow {
  name: string;
  phase: string;
  sector: string;
  learners: number | null;
  pass_pct: number | null;
  wrote: number | null;
  lon: number | null;
  lat: number | null;
}

export async function loadSchools(id: string): Promise<SchoolRow[]> {
  try {
    const doc = await loadStationDoc<{ schools?: { list?: SchoolRow[] } | null }>(id);
    return (doc.schools?.list ?? []).filter((s) => s.lon !== null && s.lat !== null);
  } catch {
    return [];
  }
}

/** ["match", ["get", "class"], [...classes], colour, ..., fallback] for grouped classes. */
function classColor(groups: LayerClass[], fallback: string): ExpressionSpecification {
  const e: unknown[] = ["match", ["get", "class"]];
  const seen = new Set<string>();
  for (const g of groups) {
    const cls = g.classes.filter((c) => !seen.has(c));
    cls.forEach((c) => seen.add(c));
    if (cls.length) e.push(cls, g.color);
  }
  e.push(fallback);
  return e as ExpressionSpecification;
}

/** Land use under the relief, so hills still read through it. */
export function addLanduse(map: MlMap, p: Palette) {
  const classes = LANDUSE.flatMap((g) => g.classes);
  map.addLayer(
    {
      id: "landuse",
      type: "fill",
      source: "omt",
      "source-layer": "landuse",
      minzoom: 9,
      filter: ["in", ["get", "class"], ["literal", classes]],
      paint: {
        "fill-color": classColor(LANDUSE, "rgba(0,0,0,0)"),
        "fill-opacity": [
          "interpolate",
          ["linear"],
          ["zoom"],
          9,
          0,
          10.5,
          p.dark ? 0.3 : 0.42,
          15,
          p.dark ? 0.24 : 0.32,
        ],
        "fill-antialias": false,
      },
    },
    "relief",
  );
}

const OSM_LAYERS = ["osm-poi", "osm-poi-label"];
/** Every point of interest in the OpenMapTiles vectors, as small dots, named close in. */
function addOsmPlaces(map: MlMap, p: Palette) {
  const color = classColor(POI_GROUPS, POI_OTHER);
  map.addLayer(
    {
      id: "osm-poi",
      type: "circle",
      source: "omt",
      "source-layer": "poi",
      minzoom: 13,
      // Unnamed points are mostly private pools and gates: clutter, not places.
      filter: ["has", "name"],
      paint: {
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 13, 2.2, 16, 4.2, 18, 5.5],
        "circle-color": color,
        "circle-stroke-color": p.dark ? "#0e1318" : "#ffffff",
        "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], 13, 0.6, 16, 1.2],
        "circle-opacity": ["interpolate", ["linear"], ["zoom"], 13, 0, 13.5, 0.95],
        "circle-stroke-opacity": ["interpolate", ["linear"], ["zoom"], 13, 0, 13.5, 1],
      },
    },
    "label-waterway",
  );
  map.addLayer(
    {
      id: "osm-poi-label",
      type: "symbol",
      source: "omt",
      "source-layer": "poi",
      minzoom: 15.5,
      filter: ["has", "name"],
      layout: {
        "text-field": ["get", "name"],
        "text-font": FONT,
        "text-size": 10.5,
        "text-offset": [0, 0.7],
        "text-anchor": "top",
        "text-max-width": 8,
        "symbol-sort-key": ["coalesce", ["get", "rank"], 99],
        "text-padding": 4,
      },
      paint: {
        "text-color": color,
        "text-halo-color": p.halo,
        "text-halo-width": 1.5,
      },
    },
    "label-waterway",
  );
}

export const SCHOOL_LAYERS = ["schools", "schools-label"];
export function addSchools(map: MlMap, schools: SchoolRow[], p: Palette) {
  map.addSource("schools", {
    type: "geojson",
    data: {
      type: "FeatureCollection",
      features: schools.map((s) => ({
        type: "Feature",
        geometry: { type: "Point", coordinates: [s.lon ?? 0, s.lat ?? 0] },
        properties: { ...s, color: schoolColor(s.pass_pct), big: s.pass_pct !== null ? 1 : 0 },
      })),
    },
  });
  map.addLayer({
    id: "schools",
    type: "circle",
    source: "schools",
    paint: {
      "circle-radius": [
        "interpolate",
        ["linear"],
        ["zoom"],
        9,
        ["+", 2.5, ["*", 1.5, ["get", "big"]]],
        15,
        ["+", 6, ["*", 2, ["get", "big"]]],
      ],
      "circle-color": ["get", "color"],
      "circle-stroke-color": p.dark ? "#0e1318" : "#ffffff",
      "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], 9, 1, 15, 2],
    },
  });
  map.addLayer({
    id: "schools-label",
    type: "symbol",
    source: "schools",
    minzoom: 13.5,
    layout: {
      "text-field": ["get", "name"],
      "text-font": FONT_BOLD,
      "text-size": 11,
      "text-offset": [0, 1],
      "text-anchor": "top",
      "text-max-width": 9,
      "text-optional": true,
    },
    paint: { "text-color": p.text, "text-halo-color": p.halo, "text-halo-width": 1.6 },
  });
}

export function schoolTip(s: SchoolRow): Node[] {
  const out: Node[] = [el("strong", undefined, s.name)];
  const kind = [s.sector === "independent" ? "Independent" : "Public", s.phase].join(" ");
  out.push(
    el(
      "span",
      "zt-sub",
      s.learners ? `${kind} school, ${fmt.format(s.learners)} learners` : `${kind} school`,
    ),
  );
  if (s.pass_pct !== null) {
    const v = el("span", "zt-val");
    const sw = el("i", "zl-sw zl-dot");
    sw.style.background = schoolColor(s.pass_pct);
    v.append(
      sw,
      document.createTextNode(
        `Matric pass ${Math.round(s.pass_pct)}%${s.wrote ? ` of ${fmt.format(s.wrote)}` : ""}`,
      ),
    );
    out.push(v);
  }
  return out;
}

/** Wire one "show this layer" checkbox in the panel. */
function toggle(panel: HTMLElement | null, name: string, map: MlMap, layers: string[], signal: AbortSignal) {
  const input = panel?.querySelector<HTMLInputElement>(`input[data-toggle="${name}"]`);
  const box = panel?.querySelector<HTMLElement>(`[data-box="${name}"]`);
  if (!input) return;
  if (box) box.hidden = false;
  const apply = () => {
    for (const l of layers)
      if (map.getLayer(l)) map.setLayoutProperty(l, "visibility", input.checked ? "visible" : "none");
    box?.classList.toggle("off", !input.checked);
  };
  input.addEventListener("change", apply, { signal });
  apply();
}

async function renderProfile(container: HTMLElement, opts: ProfileOptions): Promise<LiveMap> {
  // The key's controls outlive the map (it can be put back to its picture): drop their listeners with it.
  const ac = new AbortController();
  const signal = ac.signal;
  const [ml, fc, points, light, pop, schools] = await Promise.all([
    maplibre(),
    loadRegion(opts.id),
    loadPins(opts.id, opts.pinLabels.length > 0),
    loadRasterMeta("ntl"),
    loadRasterMeta("pop"),
    loadSchools(opts.id),
  ]);
  const rows = regionRows(fc);
  container.replaceChildren();
  const p = palette();
  const self = fc.features.find((f) => f.properties.id === opts.id);
  const near: [[number, number], [number, number]] | null =
    opts.lat !== null && opts.lon !== null
      ? [
          [opts.lon - 0.05, opts.lat - 0.05],
          [opts.lon + 0.05, opts.lat + 0.05],
        ]
      : null;
  const bounds = (self && boundsOf([self.geometry])) ?? near ?? SA_BOUNDS;
  const fit = { padding: 56, maxZoom: 14 };
  const map = baseMap(ml, container, p, { bounds, fitBoundsOptions: fit });
  map.addControl(
    homeControl("Back to the whole area", () => map.fitBounds(bounds, fit)),
    "top-right",
  );
  const tip = new Tip(opts.tip, container);
  const byId = new Map(fc.features.map((f) => [f.properties.id, f]));

  map.on("load", () => {
    // Outlines only: a figure that is one number per area says nothing about
    // where things are inside it, so this map has no area colours.
    addAreaLayers(map, fc, p, { labelZoom: 0, opacity: [5, 0, 10, 0] });
    map.setPaintProperty("areas-fill", "fill-color", "rgba(0,0,0,0)");
    map.setFilter("areas-nodata", NOTHING);
    addLanduse(map, p);
    if (pop) addRaster(map, "pop", pop, `Population: WorldPop ${pop.year} (CC BY 4.0)`, p.dark ? 0.8 : 0.72);
    if (light) addLightLayers(map, light);
    // Outside the area: a veil, so the area stands out but its neighbours stay legible.
    const mask = self ? maskOf(self.geometry) : null;
    if (mask) {
      map.addSource("mask", { type: "geojson", data: mask });
      map.addLayer(
        {
          id: "mask",
          type: "fill",
          source: "mask",
          paint: { "fill-color": p.dark ? "#0e1318" : "#f6f5f1", "fill-opacity": 0.42 },
        },
        SLOT_LINES,
      );
    }
    map.addLayer(
      {
        id: "self-halo",
        type: "line",
        source: "areas",
        filter: ["==", ["get", "id"], opts.id],
        layout: { "line-join": "round" },
        paint: { "line-color": p.dark ? "rgba(0,0,0,0.8)" : "rgba(255,255,255,0.95)", "line-width": 7 },
      },
      SLOT_TOP,
    );
    map.addLayer(
      {
        id: "self-line",
        type: "line",
        source: "areas",
        filter: ["==", ["get", "id"], opts.id],
        layout: { "line-join": "round" },
        paint: { "line-color": cssVar("--accent") || "#0f5c63", "line-width": 3 },
      },
      SLOT_TOP,
    );
    // The area's own name is the page title; label only its neighbours.
    map.setFilter("area-label", ["!=", ["get", "id"], opts.id]);

    addOsmPlaces(map, p);
    toggle(opts.panel, "landuse", map, ["landuse"], signal);
    toggle(opts.panel, "osm", map, OSM_LAYERS, signal);
    if (schools.length) {
      addSchools(map, schools, p);
      toggle(opts.panel, "schools", map, SCHOOL_LAYERS, signal);
    }

    // Shading: none, population or night light.
    const shades: Shade[] = ["none"];
    if (pop) shades.push("pop");
    if (light) shades.push("ntl");
    const select = opts.select;
    if (select) for (const o of [...select.options]) if (!shades.includes(o.value as Shade)) o.remove();
    const shade = (s: Shade) => {
      if (map.getLayer("pop")) map.setLayoutProperty("pop", "visibility", s === "pop" ? "visible" : "none");
      lightView(map, s === "ntl");
      if (opts.blurb) opts.blurb.textContent = SHADE_BLURB[s];
      if (s === "pop" && pop)
        renderRasterLegend(opts.legend, pop, {
          caption: `People per km², ${pop.year} (log scale)`,
          ticks: [100, 1000, 10000],
          note: "Blank: nobody lives there (farms, veld, industry, parks).",
          under: p.dark ? "#1a2026" : "#ffffff",
        });
      else if (s === "ntl" && light)
        renderRasterLegend(opts.legend, light, lightKey(light, "Dark: no measurable light."));
      else opts.legend?.replaceChildren();
    };
    select?.addEventListener("change", () => shade(select.value as Shade), { signal });
    shade(((select?.value as Shade | undefined) ?? "none") as Shade);

    const hover = new FeatureState(map, "hover");
    map.on("mousemove", "areas-fill", (e: MapLayerMouseEvent) => {
      if (onPin(map, e.point)) return;
      const f = e.features?.[0] as MapGeoJSONFeature | undefined;
      if (!f) return;
      const props = byId.get(String(f.id))?.properties ?? (f.properties as AreaProps);
      const mine = props.id === opts.id;
      map.getCanvas().style.cursor = mine ? "" : "pointer";
      hover.set(mine ? undefined : f.id);
      if (mine) tip.hide();
      else tip.show(e.point, tipContent(props, rows.get(props.id), "none", undefined, "Click to open"));
    });
    map.on("mouseleave", "areas-fill", () => {
      map.getCanvas().style.cursor = "";
      hover.set(undefined);
      tip.hide();
    });
    map.on("click", "areas-fill", (e: MapLayerMouseEvent) => {
      if (onPin(map, e.point)) return;
      const id = String(e.features?.[0]?.id ?? "");
      if (id && id !== opts.id) window.location.assign(areaUrl(id));
    });

    // Points: schools, then OSM places; amenity icons are wired in addPins.
    map.on("mousemove", "schools", (e: MapLayerMouseEvent) => {
      const props = e.features?.[0]?.properties as Record<string, unknown> | undefined;
      if (!props) return;
      const s = schools.find(
        (x) => x.name === props.name && Math.abs((x.lon ?? 0) - Number(props.lon)) < 1e-6,
      );
      if (!s) return;
      hover.set(undefined);
      tip.show(e.point, schoolTip(s));
    });
    map.on("mouseleave", "schools", () => tip.hide());
    map.on("mousemove", "osm-poi", (e: MapLayerMouseEvent) => {
      if (onPin(map, e.point, [...PIN_LAYERS, "schools"])) return;
      const props = e.features?.[0]?.properties as
        { name?: string; class?: string; subclass?: string } | undefined;
      if (!props) return;
      hover.set(undefined);
      const what = humanise(props.subclass || props.class || "");
      const v = el("span", "zt-val");
      const sw = el("i", "zl-sw zl-dot");
      sw.style.background = POI_GROUPS.find((g) => g.classes.includes(props.class ?? ""))?.color ?? POI_OTHER;
      v.append(sw, document.createTextNode(what));
      tip.show(e.point, [el("strong", undefined, props.name || what), v]);
    });
    map.on("mouseleave", "osm-poi", () => tip.hide());

    if (points.length && opts.pins) void addPins(map, points, opts, p, tip, hover, signal);
  });
  return {
    remove() {
      ac.abort();
      tip.hide();
      map.remove();
    },
  };
}

async function addPins(
  map: MlMap,
  points: Pin[],
  opts: ProfileOptions,
  p: Palette,
  tip: Tip,
  hover: FeatureState,
  signal: AbortSignal,
) {
  const input = opts.pins;
  if (!input) return;
  const ring = p.dark ? "#0e1318" : "#ffffff";
  await Promise.all(
    opts.pinColors.map((col, i) => addSvgImage(map, `poi-${i}`, amenitySvg(i, col, 26, ring), 26)),
  );
  const pinData: GeoJSON.FeatureCollection = {
    type: "FeatureCollection",
    features: points.map(([x, y, c, name]) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [x, y] },
      properties: { c, name, label: opts.pinLabels[c] ?? "" },
    })),
  };
  map.addSource("pins", { type: "geojson", data: pinData });
  const color = ["match", ["get", "c"]] as unknown[];
  opts.pinColors.forEach((col, i) => color.push(i, col));
  color.push("#666666");
  // Far out: small dots, so a whole area's amenities read as a pattern.
  map.addLayer(
    {
      id: "pins",
      type: "circle",
      source: "pins",
      maxzoom: 11.5,
      paint: {
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 8, 2, 12, 3.6],
        "circle-color": color as ExpressionSpecification,
        "circle-stroke-color": ring,
        "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], 8, 0.6, 12, 1.2],
      },
    },
    "label-waterway",
  );
  // Close in: symbols, and their names once there is room.
  map.addLayer({
    id: "pins-icon",
    type: "symbol",
    source: "pins",
    minzoom: 11.5,
    layout: {
      "icon-image": ["concat", "poi-", ["to-string", ["get", "c"]]],
      "icon-size": ["interpolate", ["linear"], ["zoom"], 11.5, 0.65, 15, 0.95, 17, 1.1],
      "icon-allow-overlap": true,
      "icon-padding": 0,
      "text-field": ["step", ["zoom"], "", 15, ["coalesce", ["get", "name"], ""]],
      "text-font": FONT_BOLD,
      "text-size": 11,
      "text-offset": [0, 1.35],
      "text-anchor": "top",
      "text-max-width": 8,
      "text-optional": true,
    },
    paint: {
      "text-color": p.text,
      "text-halo-color": p.halo,
      "text-halo-width": 1.6,
    },
  });
  const box = input.closest<HTMLElement>("[data-pinbox]");
  if (box) box.hidden = false;
  input.checked = true;
  input.addEventListener(
    "change",
    () => {
      for (const l of PIN_LAYERS) map.setLayoutProperty(l, "visibility", input.checked ? "visible" : "none");
      box?.classList.toggle("off", !input.checked);
    },
    { signal },
  );
  for (const layer of PIN_LAYERS) {
    map.on("mousemove", layer, (e: MapLayerMouseEvent) => {
      const props = e.features?.[0]?.properties as { name?: string; label?: string; c?: number } | undefined;
      if (!props) return;
      map.getCanvas().style.cursor = "default";
      hover.set(undefined);
      const sw = el("i", "zl-sw zl-dot");
      sw.style.background = opts.pinColors[props.c ?? -1] ?? "#666";
      const v = el("span", "zt-val");
      v.append(sw, document.createTextNode(props.label ?? ""));
      tip.show(e.point, [el("strong", undefined, props.name || props.label || ""), v]);
    });
    map.on("mouseleave", layer, () => tip.hide());
  }
}

// ---------------------------------------------------------------------------

export function whenVisible(container: HTMLElement, run: () => Promise<void>, fallback: string) {
  const io = new IntersectionObserver(
    (entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        io.disconnect();
        run().catch(() => {
          container.textContent = fallback;
        });
      }
    },
    { rootMargin: "200px" },
  );
  io.observe(container);
}

export function lazyExplore(container: HTMLElement | null, opts: ExploreOptions): void {
  if (!container) return;
  whenVisible(
    container,
    () => renderExplore(container, opts),
    "The map could not load. Every area is listed on the province pages.",
  );
}

/**
 * The profile map: a static picture until it scrolls into view on a wide screen, or
 * until someone asks for it on a phone, where it would take most of the screen.
 */
export function lazyProfile(container: HTMLElement | null, opts: ProfileOptions): void {
  mapSlot(container, () => renderProfile(container as HTMLElement, opts), {
    autoWhen: "(min-width: 861px)",
    exclusive: true,
    fallback: "The map could not load. The figures below do not depend on it.",
  });
}
