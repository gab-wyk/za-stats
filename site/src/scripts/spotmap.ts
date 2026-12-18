/**
 * The map of one spot: its pin, the circle the counts cover, the police area its crime figures are
 * for, and every counted place as an icon (lib/placeicons.ts). Used by the place and spots pages.
 */
import type { GeoJSONSource, Map as MlMap } from "maplibre-gl";
import type { Point } from "../lib/geo";
import type { NearbyPlace } from "../lib/live/overture";
import { FAMILIES, family, glyphFor, iconId, markerSvg } from "../lib/placeicons";
import { addSvgImage, maplibre, palette } from "./areamap";
import { buildStyle, FONT_BOLD } from "./mapstyle";

type ML = typeof import("maplibre-gl");

export interface SpotMapOptions {
  /** "A" or "B" on the spots page; none on the place page. */
  letter?: string;
  /** A tap anywhere but on a place: move the spot. */
  onPick?: (p: Point) => void;
  /** Phones scroll past the map: two fingers to pan it. */
  cooperative?: boolean;
}

export interface SpotMap {
  map: MlMap;
  ml: ML;
  /** The police area outline, once known. */
  setPolice(geom: GeoJSON.Geometry | null): void;
  /** Every counted place, and the circle they were counted in. */
  setPlaces(list: NearbyPlace[], radiusM: number): Promise<void>;
}

/** A circle of radius m around p as a 96-point polygon (equirectangular: fine at 1 km). */
export function circle(p: Point, m: number): GeoJSON.Feature<GeoJSON.Polygon> {
  const dLat = m / 111_320;
  const dLon = m / (111_320 * Math.cos((p.lat * Math.PI) / 180));
  const ring: [number, number][] = [];
  for (let i = 0; i <= 96; i++) {
    const a = (i / 96) * 2 * Math.PI;
    ring.push([p.lon + dLon * Math.cos(a), p.lat + dLat * Math.sin(a)]);
  }
  return { type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [ring] } };
}

export function pinElement(letter?: string): HTMLElement {
  const pin = document.createElement("div");
  pin.className = letter ? "spot-pin spot-pin-letter" : "spot-pin";
  pin.setAttribute("aria-hidden", "true");
  if (letter) pin.textContent = letter;
  return pin;
}

const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

export async function createSpotMap(
  box: HTMLElement,
  point: Point | null,
  opts: SpotMapOptions = {},
): Promise<SpotMap | null> {
  try {
    const ml = await maplibre();
    const map = new ml.Map({
      container: box,
      style: buildStyle(palette()),
      center: point ? [point.lon, point.lat] : [24.7, -28.8],
      zoom: point ? 15 : 4.2,
      attributionControl: false,
      cooperativeGestures: opts.cooperative ?? false,
      dragRotate: false,
      pitchWithRotate: false,
    });
    map.touchZoomRotate.disableRotation();
    const small = box.clientWidth < 260;
    if (!small) map.addControl(new ml.NavigationControl({ showCompass: false }), "top-right");
    if (point)
      new ml.Marker({ element: pinElement(opts.letter), anchor: "bottom" })
        .setLngLat([point.lon, point.lat])
        .addTo(map);
    await new Promise<void>((r) => (map.loaded() ? r() : map.once("load", () => r())));
    addLayers(map, point);
    wireClicks(map, ml, opts.onPick);
    let fitted = false;
    const fit = (m: number) => {
      if (!point) return;
      const c = circle(point, m).geometry.coordinates[0]!;
      const xs = c.map((q) => q[0] ?? point.lon);
      const ys = c.map((q) => q[1] ?? point.lat);
      map.fitBounds(
        [
          [Math.min(...xs), Math.min(...ys)],
          [Math.max(...xs), Math.max(...ys)],
        ],
        { padding: small ? 8 : 28, duration: fitted ? 300 : 0 },
      );
      fitted = true;
    };
    fit(500);
    return {
      map,
      ml,
      setPolice(geom) {
        (map.getSource("police") as GeoJSONSource | undefined)?.setData(
          geom ? { type: "Feature", properties: {}, geometry: geom } : EMPTY,
        );
      },
      async setPlaces(list, radiusM) {
        if (point) (map.getSource("buffer") as GeoJSONSource).setData(circle(point, radiusM));
        fit(radiusM);
        const features: GeoJSON.Feature[] = [];
        const needed = new Map<string, string>();
        for (const p of list) {
          const fam = family(p.group);
          const glyph = glyphFor(p.group, p.category);
          const id = iconId(fam.key, glyph);
          if (!needed.has(id)) needed.set(id, markerSvg(glyph, fam.colour, 30));
          features.push({
            type: "Feature",
            properties: {
              name: p.name,
              category: p.category,
              dist: Math.round(p.distanceM / 10) * 10,
              icon: id,
              family: fam.key,
            },
            geometry: { type: "Point", coordinates: [p.at.lon, p.at.lat] },
          });
        }
        await Promise.all(
          [...needed].map(([id, svg]) => (map.hasImage(id) ? null : addSvgImage(map, id, svg, 30))),
        );
        (map.getSource("places") as GeoJSONSource).setData({ type: "FeatureCollection", features });
      },
    };
  } catch (err) {
    console.warn("Map failed", err);
    box.classList.add("spot-map-failed");
    box.textContent = "The map didn't load. The figures still work.";
    return null;
  }
}

function addLayers(map: MlMap, point: Point | null) {
  map.addSource("police", { type: "geojson", data: EMPTY });
  map.addLayer({
    id: "police-line",
    type: "line",
    source: "police",
    paint: { "line-color": "#1a1a17", "line-width": 2, "line-dasharray": [3, 1.6], "line-opacity": 0.75 },
  });
  map.addSource("buffer", { type: "geojson", data: point ? circle(point, 500) : EMPTY });
  map.addLayer({
    id: "buffer-fill",
    type: "fill",
    source: "buffer",
    paint: { "fill-color": "#1a1a17", "fill-opacity": 0.045 },
  });
  map.addLayer({
    id: "buffer-line",
    type: "line",
    source: "buffer",
    paint: { "line-color": "#1a1a17", "line-width": 1.8 },
  });
  // Places too close to tell apart merge into one marker with a count; a tap zooms in.
  map.addSource("places", {
    type: "geojson",
    data: EMPTY,
    cluster: true,
    clusterRadius: 30,
    clusterMaxZoom: 17,
    // How many of each group a cluster holds, so it takes the colour of its biggest group.
    clusterProperties: Object.fromEntries(
      FAMILIES.map((f) => [f.key, ["+", ["case", ["==", ["get", "family"], f.key], 1, 0]]]),
    ),
  });
  map.addLayer({
    id: "place-clusters",
    type: "circle",
    source: "places",
    filter: ["has", "point_count"],
    paint: {
      "circle-color": clusterColour() as never,
      "circle-radius": ["step", ["get", "point_count"], 13, 10, 15.5, 50, 18.5],
      "circle-stroke-color": "#ffffff",
      "circle-stroke-width": 2.5,
    },
  });
  map.addLayer({
    id: "place-cluster-count",
    type: "symbol",
    source: "places",
    filter: ["has", "point_count"],
    layout: {
      "text-field": ["get", "point_count_abbreviated"],
      "text-font": FONT_BOLD,
      "text-size": 13,
      "text-allow-overlap": true,
    },
    paint: { "text-color": "#ffffff" },
  });
  map.addLayer({
    id: "place-icons",
    type: "symbol",
    source: "places",
    filter: ["!", ["has", "point_count"]],
    layout: {
      "icon-image": ["get", "icon"],
      "icon-size": ["interpolate", ["linear"], ["zoom"], 12, 0.6, 15, 0.9, 17, 1],
      "icon-allow-overlap": true,
    },
  });
}

/** The colour of a cluster's biggest group (ties go to the first in the list). */
function clusterColour(): unknown[] {
  const most = ["max", ...FAMILIES.map((f) => ["get", f.key])];
  const out: unknown[] = ["case"];
  for (const f of FAMILIES) out.push(["==", ["get", f.key], most], f.colour);
  out.push("#57534e");
  return out;
}

function wireClicks(map: MlMap, ml: ML, onPick?: (p: Point) => void) {
  const popup = new ml.Popup({ closeButton: false, offset: 16, className: "spot-popup" });
  for (const layer of ["place-icons", "place-clusters"]) {
    map.on("mouseenter", layer, () => (map.getCanvas().style.cursor = "pointer"));
    map.on("mouseleave", layer, () => (map.getCanvas().style.cursor = ""));
  }
  map.on("click", "place-icons", (e) => {
    const f = e.features?.[0];
    if (!f || f.geometry.type !== "Point") return;
    const box = document.createElement("div");
    const b = document.createElement("strong");
    b.textContent = String(f.properties?.["name"] || "Unnamed listing");
    const sm = document.createElement("span");
    sm.textContent = `${f.properties?.["category"]} · ${f.properties?.["dist"]} m from the pin`;
    box.append(b, sm);
    popup
      .setLngLat(f.geometry.coordinates as [number, number])
      .setDOMContent(box)
      .addTo(map);
  });
  map.on("click", "place-clusters", async (e) => {
    const f = e.features?.[0];
    if (!f || f.geometry.type !== "Point") return;
    const src = map.getSource("places") as GeoJSONSource;
    const zoom = await src.getClusterExpansionZoom(Number(f.properties?.["cluster_id"]));
    map.easeTo({ center: f.geometry.coordinates as [number, number], zoom: Math.min(zoom, 19) });
  });
  if (onPick)
    map.on("click", (e) => {
      if (map.queryRenderedFeatures(e.point, { layers: ["place-icons", "place-clusters"] }).length) return;
      onPick({ lat: e.lngLat.lat, lon: e.lngLat.lng });
    });
}
