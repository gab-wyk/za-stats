/**
 * za-stats basemap: our own MapLibre style on OpenFreeMap's free OpenMapTiles
 * vector tiles, with relief from the free Mapzen/AWS terrain tiles.
 *
 * It is built as a "sandwich" around the data, the way thematic cartographers
 * layer a choropleth:
 *
 *   paper, land cover
 *   aerial photo               the other base map, in place of all but the sea
 *   ── slot "data-fill"        one colouring: crime, people or lights
 *   relief (hillshade)         terrain shows through the colours
 *   water                      clips the colours to the coast, dams and rivers
 *   buildings (z14+)
 *   roads, railways            reference on top of the colours, white with a dark casing
 *   ── slot "data-top"         official borders, the veil, the outline a figure covers, the route
 *   labels                     places, roads, water, all with halos
 *   our own places and pins    on top of everything
 *
 * Layer ids that start with "slot-" are invisible markers: insert data layers
 * with map.addLayer(layer, "slot-…").
 */
import type { ExpressionSpecification, LayerSpecification, StyleSpecification } from "maplibre-gl";
import { BASEMAP } from "../lib/palette";
import { REVIEW_COPY, reviewMap } from "../lib/review";

export const SLOT_FILL = "slot-data-fill";
export const SLOT_TOP = "slot-data-top";

const TILES = "https://tiles.openfreemap.org/planet";
const GLYPHS = "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf";
/**
 * South Africa's official aerial photos, 25 cm a pixel (Chief Directorate: National Geo-spatial Information),
 * served by OpenStreetMap South Africa. They cover the country only: past its edge the pictures are black.
 */
const PHOTO = "https://aerial.openstreetmap.org.za/ngi-aerial/{z}/{x}/{y}.jpg";
const TERRAIN = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png";

export const FONT = ["Noto Sans Regular"];
export const FONT_BOLD = ["Noto Sans Bold"];
export const FONT_ITALIC = ["Noto Sans Italic"];

export type Palette = typeof BASEMAP;

const NAME: ExpressionSpecification = [
  "coalesce",
  ["get", "name:en"],
  ["get", "name:latin"],
  ["get", "name"],
];

/** A straight ramp over zoom, [zoom, value, zoom, value, ...], and its value at one zoom (for a key). */
export function byZoom(stops: number[]): ExpressionSpecification {
  return ["interpolate", ["linear"], ["zoom"], ...stops] as ExpressionSpecification;
}
export function atZoom(stops: number[], z: number): number {
  for (let i = 0; i < stops.length; i += 2) {
    if (z > stops[i]!) continue;
    if (!i) return stops[1]!;
    const f = (z - stops[i - 2]!) / (stops[i]! - stops[i - 2]!);
    return stops[i - 1]! + (stops[i + 1]! - stops[i - 1]!) * f;
  }
  return stops[stops.length - 1]!;
}

/** Exponential zoom ramp for line widths: [zoom, px, zoom, px, ...]. */
function zw(...stops: number[]): ExpressionSpecification {
  return ["interpolate", ["exponential", 1.5], ["zoom"], ...stops] as ExpressionSpecification;
}

function classIs(...classes: string[]): ExpressionSpecification {
  return ["match", ["get", "class"], classes, true, false] as ExpressionSpecification;
}

function slot(id: string): LayerSpecification {
  // An empty, invisible layer: a fixed point in the stack to insert data under.
  return { id, type: "background", layout: { visibility: "none" }, paint: {} };
}

/** Road classes in drawing order, with their widths and the zoom they appear at. */
const ROADS: { cls: string[]; min: number; width: number[] }[] = [
  { cls: ["minor", "service"], min: 12, width: [12, 0.6, 14, 2.6, 18, 14] },
  { cls: ["tertiary"], min: 10, width: [10, 0.5, 13, 1.8, 18, 18] },
  { cls: ["secondary"], min: 8.5, width: [8.5, 0.5, 12, 1.8, 18, 20] },
  { cls: ["primary"], min: 7, width: [7, 0.45, 12, 2.4, 18, 24] },
  { cls: ["trunk", "motorway"], min: 4.5, width: [4.5, 0.35, 8, 1.1, 12, 3, 18, 28] },
];

function roadLayers(p: Palette): LayerSpecification[] {
  const out: LayerSpecification[] = [];
  const notTunnel: ExpressionSpecification = ["!=", ["get", "brunnel"], "tunnel"];
  ROADS.forEach((r, i) => {
    const filter = ["all", classIs(...r.cls), notTunnel] as ExpressionSpecification;
    const casing = zw(...r.width.map((v, n) => (n % 2 ? v + (v < 1 ? 0.6 : 1.6) : v)));
    out.push({
      id: `road-casing-${i}`,
      type: "line",
      source: "omt",
      "source-layer": "transportation",
      minzoom: r.min,
      filter,
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": p.roadCasing,
        "line-width": casing,
        "line-opacity": ["interpolate", ["linear"], ["zoom"], r.min, 0, r.min + 0.6, 1],
      },
    });
  });
  ROADS.forEach((r, i) => {
    out.push({
      id: `road-${i}`,
      type: "line",
      source: "omt",
      "source-layer": "transportation",
      minzoom: r.min,
      filter: ["all", classIs(...r.cls), ["!=", ["get", "brunnel"], "tunnel"]],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": p.road,
        "line-width": zw(...r.width),
        "line-opacity": ["interpolate", ["linear"], ["zoom"], r.min, 0, r.min + 0.6, r.min < 6 ? 0.85 : 0.95],
      },
    });
  });
  return out;
}

export function buildStyle(p: Palette): StyleSpecification {
  const labelText = {
    "text-color": p.text,
    "text-halo-color": p.halo,
    "text-halo-width": 1.6,
    "text-halo-blur": 0.4,
  };
  const layers: LayerSpecification[] = [
    { id: "paper", type: "background", paint: { "background-color": p.paper } },
    {
      id: "landcover",
      type: "fill",
      source: "omt",
      "source-layer": "landcover",
      filter: classIs("wood", "grass", "sand", "ice", "wetland"),
      paint: {
        "fill-color": [
          "match",
          ["get", "class"],
          "wood",
          p.wood,
          "sand",
          p.sand,
          p.grass,
        ] as ExpressionSpecification,
        "fill-opacity": 0.8,
      },
    },
    {
      id: "park",
      type: "fill",
      source: "omt",
      "source-layer": "park",
      paint: { "fill-color": p.wood, "fill-opacity": 0.6 },
    },
    // The other base map, off until it is asked for. Over the land, under the sea and the wash outside the country.
    { id: "photo", type: "raster", source: "photo", layout: { visibility: "none" } },
    slot(SLOT_FILL),
    {
      id: "relief",
      type: "hillshade",
      source: "terrain",
      maxzoom: 15,
      paint: {
        "hillshade-shadow-color": p.shadow,
        "hillshade-highlight-color": p.highlight,
        "hillshade-accent-color": p.shadow,
        "hillshade-illumination-direction": 315,
        "hillshade-exaggeration": ["interpolate", ["linear"], ["zoom"], 4, 0.42, 8, 0.26, 11, 0.18, 14, 0.12],
      },
    },
    {
      id: "water",
      type: "fill",
      source: "omt",
      "source-layer": "water",
      filter: ["!=", ["get", "brunnel"], "tunnel"],
      paint: { "fill-color": p.water },
    },
    {
      id: "water-edge",
      type: "line",
      source: "omt",
      "source-layer": "water",
      minzoom: 6,
      filter: ["!=", ["get", "brunnel"], "tunnel"],
      paint: { "line-color": p.waterLine, "line-width": zw(6, 0.3, 14, 1) },
    },
    {
      id: "waterway",
      type: "line",
      source: "omt",
      "source-layer": "waterway",
      minzoom: 7,
      filter: ["all", classIs("river", "canal", "stream"), ["!=", ["get", "brunnel"], "tunnel"]],
      layout: { "line-cap": "round" },
      paint: {
        "line-color": p.water,
        "line-width": [
          "interpolate",
          ["exponential", 1.4],
          ["zoom"],
          7,
          ["match", ["get", "class"], "river", 0.8, 0],
          12,
          ["match", ["get", "class"], "river", 2.2, 0.8],
          18,
          ["match", ["get", "class"], "river", 10, 3],
        ] as ExpressionSpecification,
      },
    },
    {
      id: "building",
      type: "fill",
      source: "omt",
      "source-layer": "building",
      minzoom: 14,
      paint: {
        "fill-color": p.building,
        "fill-outline-color": p.buildingEdge,
        "fill-opacity": ["interpolate", ["linear"], ["zoom"], 14, 0, 15, 1],
      },
    },
    ...roadLayers(p),
    {
      id: "rail",
      type: "line",
      source: "omt",
      "source-layer": "transportation",
      minzoom: 10,
      // Through lines only: the tracks of a yard, one by one, make a dark mass.
      filter: [
        "all",
        classIs("rail"),
        ["!=", ["get", "brunnel"], "tunnel"],
        ["!", ["in", ["coalesce", ["get", "service"], ""], ["literal", ["yard", "siding", "crossover"]]]],
      ],
      paint: {
        "line-color": p.rail,
        "line-width": zw(10, 0.6, 16, 1.8),
        "line-dasharray": [3, 2],
      },
    },
    {
      id: "border-province",
      type: "line",
      source: "omt",
      "source-layer": "boundary",
      filter: ["all", ["==", ["get", "admin_level"], 4], ["!=", ["get", "maritime"], 1]],
      layout: { "line-join": "round" },
      paint: {
        "line-color": p.border,
        "line-width": zw(4, 0.6, 10, 1.6, 14, 2.4),
        "line-dasharray": [4, 2, 1, 2],
        "line-opacity": 0.75,
      },
    },
    {
      id: "border-country",
      type: "line",
      source: "omt",
      "source-layer": "boundary",
      filter: ["all", ["==", ["get", "admin_level"], 2], ["!=", ["get", "maritime"], 1]],
      layout: { "line-join": "round" },
      paint: { "line-color": p.border, "line-width": zw(3, 0.8, 10, 2.2) },
    },
    slot(SLOT_TOP),
    {
      id: "label-waterway",
      type: "symbol",
      source: "omt",
      "source-layer": "waterway",
      minzoom: 12,
      filter: classIs("river", "canal"),
      layout: {
        "symbol-placement": "line",
        "text-field": NAME,
        "text-font": FONT_ITALIC,
        "text-size": 11,
        "text-letter-spacing": 0.1,
      },
      paint: { "text-color": p.waterText, "text-halo-color": p.halo, "text-halo-width": 1.2 },
    },
    {
      id: "label-water",
      type: "symbol",
      source: "omt",
      "source-layer": "water_name",
      filter: ["==", ["geometry-type"], "Point"],
      layout: {
        "text-field": NAME,
        "text-font": FONT_ITALIC,
        "text-size": ["match", ["get", "class"], "ocean", 15, "sea", 13, 11] as ExpressionSpecification,
        "text-letter-spacing": 0.2,
        "text-max-width": 6,
      },
      paint: { "text-color": p.waterText, "text-halo-color": p.halo, "text-halo-width": 1 },
    },
    {
      id: "label-water-line",
      type: "symbol",
      source: "omt",
      "source-layer": "water_name",
      filter: ["==", ["geometry-type"], "LineString"],
      layout: {
        "symbol-placement": "line",
        "text-field": NAME,
        "text-font": FONT_ITALIC,
        "text-size": 11,
        "text-letter-spacing": 0.1,
      },
      paint: { "text-color": p.waterText, "text-halo-color": p.halo, "text-halo-width": 1 },
    },
    {
      id: "label-road",
      type: "symbol",
      source: "omt",
      "source-layer": "transportation_name",
      minzoom: 13,
      filter: classIs("motorway", "trunk", "primary", "secondary", "tertiary", "minor"),
      layout: {
        "symbol-placement": "line",
        "text-field": NAME,
        "text-font": FONT,
        "text-size": ["interpolate", ["linear"], ["zoom"], 13, 10, 17, 13],
        "text-rotation-alignment": "map",
        "text-pitch-alignment": "viewport",
      },
      paint: { "text-color": p.text2, "text-halo-color": p.halo, "text-halo-width": 1.6 },
    },
    {
      id: "label-road-shield",
      type: "symbol",
      source: "omt",
      "source-layer": "transportation_name",
      minzoom: 7,
      maxzoom: 13,
      filter: ["all", classIs("motorway", "trunk", "primary"), ["has", "ref"]],
      layout: {
        "symbol-placement": "line",
        "symbol-spacing": 400,
        "text-field": ["get", "ref"],
        "text-font": FONT_BOLD,
        "text-size": 10,
        "text-rotation-alignment": "viewport",
        "text-padding": 20,
      },
      paint: { "text-color": p.text2, "text-halo-color": p.halo, "text-halo-width": 2 },
    },
    {
      id: "label-suburb",
      type: "symbol",
      source: "omt",
      "source-layer": "place",
      minzoom: 11,
      filter: classIs("suburb", "quarter", "neighbourhood"),
      layout: {
        "text-field": NAME,
        "text-font": FONT_BOLD,
        "text-size": ["interpolate", ["linear"], ["zoom"], 11, 10, 15, 12],
        "text-transform": "uppercase",
        "text-letter-spacing": 0.12,
        "text-max-width": 7,
        "text-padding": 4,
      },
      paint: { ...labelText, "text-color": p.text2 },
    },
    {
      id: "label-village",
      type: "symbol",
      source: "omt",
      "source-layer": "place",
      minzoom: 10,
      filter: classIs("village", "hamlet"),
      layout: {
        "text-field": NAME,
        "text-font": FONT,
        "text-size": ["interpolate", ["linear"], ["zoom"], 10, 10, 15, 13],
        "text-max-width": 7,
      },
      paint: labelText,
    },
    {
      id: "label-town",
      type: "symbol",
      source: "omt",
      "source-layer": "place",
      minzoom: 6.5,
      filter: classIs("town"),
      layout: {
        "text-field": NAME,
        "text-font": FONT,
        "text-size": ["interpolate", ["linear"], ["zoom"], 7, 10.5, 11, 13, 15, 16],
        "text-max-width": 7,
        "symbol-sort-key": ["coalesce", ["get", "rank"], 99],
      },
      paint: labelText,
    },
    {
      id: "label-state",
      type: "symbol",
      source: "omt",
      "source-layer": "place",
      minzoom: 5,
      maxzoom: 7.5,
      filter: classIs("state", "province"),
      layout: {
        "text-field": NAME,
        "text-font": FONT_BOLD,
        "text-size": 10.5,
        "text-transform": "uppercase",
        "text-letter-spacing": 0.25,
        "text-max-width": 8,
      },
      paint: { ...labelText, "text-color": p.text2, "text-opacity": 0.85 },
    },
    {
      id: "label-city",
      type: "symbol",
      source: "omt",
      "source-layer": "place",
      minzoom: 4,
      filter: classIs("city"),
      layout: {
        "text-field": NAME,
        "text-font": FONT_BOLD,
        "text-size": ["interpolate", ["linear"], ["zoom"], 4, 10.5, 7, 13, 11, 17, 14, 20],
        "text-max-width": 8,
        "symbol-sort-key": ["coalesce", ["get", "rank"], 99],
      },
      paint: labelText,
    },
    {
      id: "label-country",
      type: "symbol",
      source: "omt",
      "source-layer": "place",
      maxzoom: 8,
      filter: classIs("country"),
      layout: {
        "text-field": NAME,
        "text-font": FONT_BOLD,
        "text-size": ["interpolate", ["linear"], ["zoom"], 3, 10, 7, 14],
        "text-transform": "uppercase",
        "text-letter-spacing": 0.3,
        "text-max-width": 8,
      },
      paint: { ...labelText, "text-color": p.text2 },
    },
  ];
  // The copy's basemap stops at the edge of its South Africa extract: open sea beyond it comes
  // from a small Natural Earth ocean file, drawn under the basemap's own water.
  if (REVIEW_COPY)
    layers.splice(
      layers.findIndex((l) => l.id === "water"),
      0,
      {
        id: "rc-ocean",
        type: "fill",
        source: "rcocean",
        paint: { "fill-color": p.water },
      },
    );
  return {
    version: 8,
    glyphs: REVIEW_COPY ? reviewMap.glyphs : GLYPHS,
    sources: {
      omt: {
        type: "vector",
        ...(REVIEW_COPY ? reviewMap.vector() : { url: TILES }),
        attribution:
          '<a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> © <a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">OpenMapTiles</a> Data from <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>',
      },
      terrain: {
        type: "raster-dem",
        ...(REVIEW_COPY ? { url: reviewMap.terrain() } : { tiles: [TERRAIN] }),
        encoding: "terrarium",
        tileSize: 256,
        maxzoom: REVIEW_COPY ? 8 : 12,
        attribution:
          'Relief: <a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md" target="_blank" rel="noopener">Mapzen, AWS</a>',
      },
      photo: {
        type: "raster",
        tiles: [REVIEW_COPY ? reviewMap.photo : PHOTO],
        tileSize: 256,
        maxzoom: 20,
        bounds: [16.3, -34.95, 33, -22.05],
      },
      ...(REVIEW_COPY ? { rcocean: { type: "geojson", data: reviewMap.ocean() } } : {}),
    },
    layers,
  };
}
