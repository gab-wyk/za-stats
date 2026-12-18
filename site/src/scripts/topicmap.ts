/**
 * Small fixed maps, one per topic on an area page. Each shows one thing on the
 * same basemap as the main map and does not pan or zoom, so the page scrolls
 * past it like a figure in a report:
 *
 *   safety       the area and its neighbours by serious crime per resident
 *   schools      every school, coloured by matric pass rate
 *   living       where people live (WorldPop 100 m) and everyday amenities
 *   environment  the area and its neighbours by fine-particle air pollution
 *   services     clinics and hospitals nearby
 *   council      the municipality's areas by the party that won the ward
 *
 * Each is a static picture (lib/thumb.ts) until asked for; MapLibre loads then.
 */
import type { ExpressionSpecification, Map as MlMap, MapLayerMouseEvent } from "maplibre-gl";
import type * as GeoJSON from "geojson";
import type { AreaProps } from "../lib/types";
import { areaUrl } from "../lib/paths";
import {
  addAreaLayers,
  addRaster,
  addSchools,
  boundsOf,
  el,
  loadRegion,
  regionRows,
  type RegionAreas,
  loadPins,
  loadRasterMeta,
  loadSchools,
  maplibre,
  maskOf,
  palette,
  renderLegend,
  renderRasterLegend,
  schoolTip,
  tipContent,
  NOTHING,
  SCHOOL_LAYERS,
  Tip,
  FeatureState,
  type Legend,
} from "./areamap";
import { buildStyle, SLOT_LINES, SLOT_TOP } from "./mapstyle";
import { mapSlot } from "./mapslot";
import { cssVar } from "./theme";
import { SCHOOL_BANDS, SCHOOL_NONE } from "../lib/maplayers";

export type Topic = "safety" | "schools" | "living" | "environment" | "services" | "council";

export interface TopicOptions {
  topic: Topic;
  id: string;
  lat: number | null;
  lon: number | null;
  neighbours: string[];
  pinColors: string[];
  pinLabels: string[];
  legend: HTMLElement | null;
  tip: HTMLElement | null;
}

type Areas = GeoJSON.FeatureCollection<GeoJSON.Geometry, AreaProps>;
type Bounds = [[number, number], [number, number]];

const NO_DATA = "#d7d3ca";

/** Graduated colours on one numeric property, with fixed class edges. */
function steps(
  prop: keyof AreaProps,
  edges: number[],
  colors: string[],
  labels: string[],
  caption: string,
): { color: ExpressionSpecification; legend: Legend; colorOf: (p: AreaProps) => string } {
  const step: unknown[] = ["step", ["get", prop], colors[0]];
  edges.forEach((b, i) => step.push(b, colors[i + 1]));
  const missing = ["<", ["coalesce", ["get", prop], -1], 0];
  return {
    color: ["case", missing, NO_DATA, step] as unknown as ExpressionSpecification,
    legend: { kind: "graduated", colors, ticks: labels, ends: ["", ""], caption },
    colorOf: (p) => {
      const v = (p[prop] as number | undefined) ?? -1;
      if (v < 0) return NO_DATA;
      let i = 0;
      while (i < edges.length && v >= (edges[i] as number)) i++;
      return colors[i] ?? NO_DATA;
    },
  };
}

function ramp(name: string, fallback: string[]): string[] {
  const r = cssVar(name)
    .split(",")
    .map((c) => c.trim())
    .filter(Boolean);
  return r.length >= 5 ? r : fallback;
}

/** Party colours as voters know them, toned to sit on the paper basemap. */
const PARTY: { key: string; label: string; color: string }[] = [
  { key: "anc", label: "ANC", color: "#2e7d46" },
  { key: "da", label: "DA", color: "#1e5aa8" },
  { key: "mk", label: "MK", color: "#3d3a33" },
  { key: "ifp", label: "IFP", color: "#d4482f" },
  { key: "eff", label: "EFF", color: "#8c1c1c" },
  { key: "asa", label: "ActionSA", color: "#1fa0a0" },
  { key: "pa", label: "Patriotic Alliance", color: "#d39b16" },
  { key: "other", label: "Other party or independent", color: "#a9a191" },
];

function partyFill(fc: Areas, inView: Set<string>) {
  const expr: unknown[] = ["match", ["coalesce", ["get", "party"], "none"]];
  for (const p of PARTY) expr.push(p.key, p.color);
  expr.push(NO_DATA);
  const present = new Set(
    fc.features.filter((f) => inView.has(f.properties.id)).map((f) => f.properties.party),
  );
  const legend: Legend = {
    kind: "categorical",
    items: PARTY.filter((p) => present.has(p.key)).map((p) => ({ color: p.color, label: p.label })),
    rest: "Party that won the ward in the latest local election",
  };
  return {
    color: expr as ExpressionSpecification,
    legend,
    colorOf: (p: AreaProps) => PARTY.find((x) => x.key === p.party)?.color ?? NO_DATA,
    word: (p: AreaProps) => PARTY.find((x) => x.key === p.party)?.label ?? "No local result",
  };
}

const fmt = new Intl.NumberFormat("en-ZA", { maximumFractionDigits: 1 });
/** Each live map's resize watcher, so it can be stopped with the map. */
const observers = new WeakMap<MlMap, ResizeObserver>();

async function renderTopic(container: HTMLElement, o: TopicOptions) {
  const wantsPins = o.topic === "living" || o.topic === "services";
  const [ml, fc, pins, schools, pop] = await Promise.all([
    maplibre(),
    loadRegion(o.id) as Promise<Areas & RegionAreas>,
    loadPins(o.id, wantsPins && o.pinLabels.length > 0),
    o.topic === "schools" ? loadSchools(o.id) : Promise.resolve([]),
    o.topic === "living" ? loadRasterMeta("pop") : Promise.resolve(null),
  ]);
  const rows = regionRows(fc);
  container.replaceChildren();
  const p = palette();
  const byId = new Map(fc.features.map((f) => [f.properties.id, f]));
  const self = byId.get(o.id);
  const muni = self?.properties.muni ?? "";

  // What the map frames: the area alone, or the area with the places around it.
  const ring = [o.id, ...o.neighbours];
  const framed =
    o.topic === "council" && muni
      ? fc.features
          .filter((f) => f.properties.muni === muni || f.properties.id === o.id)
          .map((f) => f.properties.id)
      : o.topic === "safety" || o.topic === "environment" || o.topic === "services"
        ? ring
        : [o.id];
  const near: Bounds | null =
    o.lat !== null && o.lon !== null
      ? [
          [o.lon - 0.05, o.lat - 0.05],
          [o.lon + 0.05, o.lat + 0.05],
        ]
      : null;
  const own = self ? boundsOf([self.geometry]) : null;
  // "Here and next door": the area in the middle with a ring of its surroundings,
  // the same framing whatever the neighbours' size (a big rural one would swamp it).
  const ringed = (bb: Bounds, k: number): Bounds => {
    const [[x0, y0], [x1, y1]] = bb;
    const cx = (x0 + x1) / 2;
    const cy = (y0 + y1) / 2;
    const hw = Math.max((x1 - x0) / 2, 0.02) * k;
    const hh = Math.max((y1 - y0) / 2, 0.02) * k;
    return [
      [cx - hw, cy - hh],
      [cx + hw, cy + hh],
    ];
  };
  const bounds =
    o.topic === "council"
      ? boundsOf(framed.map((id) => byId.get(id)?.geometry).filter((g): g is GeoJSON.Geometry => Boolean(g)))
      : own
        ? framed.length > 1
          ? ringed(own, 2.2)
          : own
        : near;
  if (!bounds) throw new Error("No outline for this area");

  const map = new ml.Map({
    container,
    style: buildStyle(p),
    bounds,
    fitBoundsOptions: { padding: 24, maxZoom: 14 },
    // A figure, not a map to explore: no panning or zooming, so the page scrolls freely.
    dragPan: false,
    scrollZoom: false,
    boxZoom: false,
    doubleClickZoom: false,
    touchZoomRotate: false,
    keyboard: false,
    dragRotate: false,
    touchPitch: false,
    renderWorldCopies: false,
    attributionControl: {
      compact: true,
      customAttribution: "Outlines: Stats SA police districts, Census 2022",
    },
  });
  map.once("load", () => {
    const attrib = container.querySelector(".maplibregl-ctrl-attrib");
    attrib?.classList.remove("maplibregl-compact-show");
    attrib?.classList.add("zmap-attrib-ready");
  });
  // Keep the framing right when the column changes width.
  const ro = new ResizeObserver(() => {
    map.resize();
    map.fitBounds(bounds, { padding: 24, maxZoom: 14, animate: false });
  });
  ro.observe(container);
  observers.set(map as MlMap, ro);

  const tip = new Tip(o.tip, container);
  const hover = new FeatureState(map, "hover");

  map.on("load", () => {
    const choropleth = o.topic === "safety" || o.topic === "environment" || o.topic === "council";
    addAreaLayers(map, fc, p, {
      labelZoom: 0,
      opacity: choropleth ? [5, 0.82, 10, 0.68, 13, 0.55] : [5, 0, 10, 0],
    });
    map.setFilter("areas-nodata", NOTHING);
    // Name only what is framed, so the labels don't crowd the edges.
    map.setFilter("area-label", ["in", ["get", "id"], ["literal", framed.filter((id) => id !== o.id)]]);

    let colorOf: (p: AreaProps) => string = () => NO_DATA;
    let valueOf: (p: AreaProps) => string = () => "";
    if (o.topic === "safety") {
      // The same measure as the headline rating: violent crime per resident, in national fifths.
      const c = steps(
        "violent",
        [20, 40, 60, 80],
        ramp("--ramp-crime", ["#fde0d9", "#f6a493", "#e05a41", "#b42318", "#6c210d"]),
        [],
        "Violent crime per resident, in fifths of all rated areas",
      );
      map.setPaintProperty("areas-fill", "fill-color", c.color);
      renderLegend(o.legend, { ...c.legend, ends: ["Least violent crime", "Most"] } as Legend);
      colorOf = c.colorOf;
      valueOf = (a) =>
        (a.violent ?? -1) >= 0 ? `More violent crime per resident than ${a.violent}% of areas` : "Not rated";
    } else if (o.topic === "environment") {
      const c = steps(
        "pm25",
        [10, 15, 20, 30],
        ramp("--ramp-air", ["#ebe6dc", "#cfc5b1", "#a99c84", "#786c58", "#4a4236"]),
        ["10", "15", "20", "30"],
        "Fine particles (PM2.5), µg/m³ a year. WHO guideline 5, SA limit 20",
      );
      map.setPaintProperty("areas-fill", "fill-color", c.color);
      renderLegend(o.legend, c.legend);
      colorOf = c.colorOf;
      valueOf = (a) => ((a.pm25 ?? -1) >= 0 ? `PM2.5 ${fmt.format(a.pm25!)} µg/m³` : "No figure");
    } else if (o.topic === "services") {
      // Clinics and hospitals only: no shading (the GDELT protest layer was removed).
      valueOf = () => "";
    } else if (o.topic === "council") {
      // Key every party seen in the frame, not just the municipality's own.
      const [[bx0, by0], [bx1, by1]] = map.getBounds().toArray() as Bounds;
      const seen = new Set(
        fc.features
          .filter((f) => {
            const bb = boundsOf([f.geometry]);
            return bb !== null && bb[0][0] < bx1 && bb[1][0] > bx0 && bb[0][1] < by1 && bb[1][1] > by0;
          })
          .map((f) => f.properties.id),
      );
      const c = partyFill(fc, seen);
      map.setPaintProperty("areas-fill", "fill-color", c.color);
      renderLegend(o.legend, c.legend);
      colorOf = c.colorOf;
      valueOf = c.word;
      if (muni) {
        // The municipality's areas carry a firmer edge than their neighbours.
        map.addLayer(
          {
            id: "muni-line",
            type: "line",
            source: "areas",
            filter: ["==", ["get", "muni"], muni],
            paint: { "line-color": "rgba(26,26,23,0.55)", "line-width": 1 },
          },
          SLOT_TOP,
        );
      }
    } else {
      map.setPaintProperty("areas-fill", "fill-color", "rgba(0,0,0,0)");
    }

    // Single-area maps: everything outside is veiled.
    if (!choropleth && self) {
      const mask = maskOf(self.geometry);
      if (mask) {
        map.addSource("mask", { type: "geojson", data: mask });
        map.addLayer(
          {
            id: "mask",
            type: "fill",
            source: "mask",
            paint: { "fill-color": "#f6f5f1", "fill-opacity": 0.5 },
          },
          SLOT_LINES,
        );
      }
    }
    for (const [id, color, width] of [
      ["self-halo", "rgba(255,255,255,0.95)", 6],
      ["self-line", cssVar("--ink") || "#1a1a17", 2.5],
    ] as const)
      map.addLayer(
        {
          id,
          type: "line",
          source: "areas",
          filter: ["==", ["get", "id"], o.id],
          layout: { "line-join": "round" },
          paint: { "line-color": color, "line-width": width },
        },
        SLOT_TOP,
      );

    if (o.topic === "schools" && schools.length) {
      addSchools(map, schools, p);
      const items = [...SCHOOL_BANDS.map((b) => ({ color: b.color, label: b.label })), SCHOOL_NONE];
      renderLegend(o.legend, {
        kind: "categorical",
        items,
        rest: "Dots: schools. Bigger dots wrote matric.",
      });
      o.legend?.querySelectorAll(".zl-sw").forEach((e) => e.classList.add("zl-dot"));
      map.on("mousemove", "schools", (e: MapLayerMouseEvent) => {
        const props = e.features?.[0]?.properties as Record<string, unknown> | undefined;
        const s = schools.find((x) => x.name === props?.name);
        if (s) tip.show(e.point, schoolTip(s));
      });
      map.on("mouseleave", "schools", () => tip.hide());
      void SCHOOL_LAYERS;
    }

    if (o.topic === "living" && pop) {
      addRaster(map, "pop", pop, `Population: WorldPop ${pop.year} (CC BY 4.0)`, 0.75);
      map.setLayoutProperty("pop", "visibility", "visible");
    }

    // Amenity dots: every kind on the living map; clinics and hospitals on the services map.
    const health = o.pinLabels.findIndex((l) => /clinic|hospital/i.test(l));
    const pts = o.topic === "services" ? pins.filter((x) => x[2] === health) : pins;
    if (pts.length) {
      map.addSource("pins", {
        type: "geojson",
        data: {
          type: "FeatureCollection",
          features: pts.map(([x, y, c, name]) => ({
            type: "Feature",
            geometry: { type: "Point", coordinates: [x, y] },
            properties: { c, name, label: o.pinLabels[c] ?? "" },
          })),
        },
      });
      const color = ["match", ["get", "c"]] as unknown[];
      o.pinColors.forEach((col, i) => color.push(i, col));
      color.push("#666666");
      map.addLayer({
        id: "pins",
        type: "circle",
        source: "pins",
        paint: {
          "circle-radius":
            o.topic === "services" ? 5 : ["interpolate", ["linear"], ["zoom"], 9, 2.5, 14, 4.5],
          "circle-color": color as ExpressionSpecification,
          "circle-stroke-color": "#ffffff",
          "circle-stroke-width": 1.2,
        },
      });
      map.on("mousemove", "pins", (e: MapLayerMouseEvent) => {
        const props = e.features?.[0]?.properties as
          { name?: string; label?: string; c?: number } | undefined;
        if (!props) return;
        const sw = el("i", "zl-sw zl-dot");
        sw.style.background = o.pinColors[props.c ?? -1] ?? "#666";
        const v = el("span", "zt-val");
        v.append(sw, document.createTextNode(props.label ?? ""));
        tip.show(e.point, [el("strong", undefined, props.name || props.label || ""), v]);
      });
      map.on("mouseleave", "pins", () => tip.hide());
    }
    if (o.topic === "living") {
      const present = new Set(pts.map((x) => x[2]));
      const items = o.pinLabels
        .map((label, i) => ({ label, color: o.pinColors[i] ?? "#666", i }))
        .filter((x) => present.has(x.i));
      const box = el("div");
      renderLegend(box, { kind: "categorical", items, rest: "" });
      box.querySelectorAll(".zl-sw").forEach((e) => e.classList.add("zl-dot"));
      const ras = el("div");
      if (pop)
        renderRasterLegend(ras, pop, {
          caption: "Shading: people per km² (log scale)",
          ticks: [100, 1000, 10000],
          note: "",
          under: "#ffffff",
        });
      o.legend?.replaceChildren(...box.children, ...ras.children);
    }
    if (o.topic === "services" && health >= 0 && pts.length) {
      const li = el("p", "zl-rest");
      const sw = el("i", "zl-sw zl-dot");
      sw.style.background = o.pinColors[health] ?? "#666";
      li.append(sw, document.createTextNode(o.pinLabels[health] ?? "Clinics and hospitals"));
      o.legend?.append(li);
    }

    // Hover an area for its figure; click a neighbour to open it.
    map.on("mousemove", "areas-fill", (e: MapLayerMouseEvent) => {
      if (
        map.queryRenderedFeatures(e.point, { layers: ["pins", "schools"].filter((l) => map.getLayer(l)) })
          .length
      )
        return;
      const f = e.features?.[0];
      if (!f) return;
      const props = byId.get(String(f.id))?.properties;
      if (!props) {
        tip.hide();
        hover.set(undefined);
        return;
      }
      const mine = props.id === o.id;
      map.getCanvas().style.cursor = mine ? "" : "pointer";
      hover.set(mine ? undefined : f.id);
      const out = tipContent(
        props,
        rows.get(props.id),
        "none",
        undefined,
        mine ? undefined : "Click to open",
      );
      if (choropleth) {
        const v = el("span", "zt-val");
        const sw = el("i", "zl-sw");
        sw.style.background = colorOf(props);
        v.append(sw, document.createTextNode(valueOf(props)));
        out.splice(1, 0, v);
      }
      tip.show(e.point, out);
    });
    map.on("mouseleave", "areas-fill", () => {
      map.getCanvas().style.cursor = "";
      hover.set(undefined);
      tip.hide();
    });
    map.on("click", "areas-fill", (e: MapLayerMouseEvent) => {
      const id = String(e.features?.[0]?.id ?? "");
      if (id && id !== o.id) window.location.assign(areaUrl(id));
    });
  });
  return map as MlMap;
}

/**
 * A topic map is a static picture until someone asks for the live map; only one
 * topic map is live at a time (see mapslot.ts).
 */
export function lazyTopic(container: HTMLElement | null, opts: TopicOptions): void {
  mapSlot(
    container,
    async () => {
      const map = await renderTopic(container as HTMLElement, opts);
      return {
        remove() {
          observers.get(map)?.disconnect();
          map.remove();
        },
      };
    },
    {
      exclusive: true,
      fallback: "The map could not load. The figures beside it do not depend on it.",
      onStop: () => {
        opts.legend?.replaceChildren();
        if (opts.tip) opts.tip.hidden = true;
      },
    },
  );
}
