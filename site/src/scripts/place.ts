/**
 * The place page: one point (from the link, an address, a tap on the map or "my location"),
 * the police area it falls in with that area's recorded crime, and the live "within 500 m"
 * section. Moving the point rewrites the link and reloads, so every view can be shared.
 */
import { containingArea, inSouthAfrica, type Point } from "../lib/geo";
import { areaUrl, placeHref, url } from "../lib/paths";
import { geocode } from "./geocode";
import { loadAreas, maplibre, palette } from "./areamap";
import { buildStyle } from "./mapstyle";
import type { GeoJSONSource, Map as MlMap } from "maplibre-gl";
import type { NearbyResult } from "../lib/live/overture";
import type { PlaceGroup } from "../lib/live/categories";

interface PlaceRow {
  id: string;
  name: string;
  flag: string | null;
  cells: Record<string, string>;
}
interface PlaceData {
  columns: { key: string; head: string; unit: string }[];
  rows: PlaceRow[];
}

function readPoint(): (Point & { label: string | null }) | null {
  const q = new URLSearchParams(location.search);
  const lat = Number(q.get("lat"));
  const lon = Number(q.get("lon"));
  if (!q.has("lat") || !q.has("lon") || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const p = { lat, lon };
  return inSouthAfrica(p) ? { ...p, label: q.get("label") } : null;
}

const deg = (x: number) => Math.abs(x).toFixed(5).replace(".", ",");
const fmtCoord = (p: Point) => `${deg(p.lat)}° ${p.lat < 0 ? "S" : "N"}, ${deg(p.lon)}° E`;

export async function initPlace(): Promise<void> {
  const status = document.getElementById("place-status");
  const say = (t: string) => {
    if (status) status.textContent = t;
  };
  const go = (p: Point, label?: string) => location.assign(placeHref(p, label));

  // Search: an address, looked up only when the reader presses Find.
  const form = document.getElementById("place-search") as HTMLFormElement | null;
  const input = document.getElementById("place-q") as HTMLInputElement | null;
  form?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const q = input?.value.trim() ?? "";
    if (q.length < 3) return say("Type a street address, suburb or town.");
    say("Looking up the address with OpenStreetMap…");
    try {
      const hit = await geocode(q);
      if (!hit) return say(`OpenStreetMap found nothing matching "${q}" in South Africa.`);
      go(hit, hit.label.split(",").slice(0, 3).join(","));
    } catch {
      say("We couldn't look up that address right now (OpenStreetMap isn't answering).");
    }
  });
  document.getElementById("place-locate")?.addEventListener("click", () => {
    if (!("geolocation" in navigator)) return say("Your browser can't share its location.");
    say("Finding your location…");
    navigator.geolocation.getCurrentPosition(
      (pos) => go({ lat: pos.coords.latitude, lon: pos.coords.longitude }, "Your location"),
      (err) =>
        say(
          err.code === err.PERMISSION_DENIED
            ? "Location permission was denied."
            : "Couldn't get your location.",
        ),
      { timeout: 10_000, maximumAge: 300_000 },
    );
  });

  const point = readPoint();
  const mapReady = drawMap(point, (p) => go(p));
  if (!point) return;

  const title = document.getElementById("place-title");
  const sub = document.getElementById("place-sub");
  if (title) title.textContent = point.label ?? "A dropped pin";
  if (sub) sub.textContent = fmtCoord(point);
  document.title = `${point.label ?? "A dropped pin"}: facts at this spot | za-stats`;
  if (input && point.label && point.label !== "Your location") input.value = point.label;

  const live = document.getElementById("place-live");
  if (live) live.hidden = false;
  // Start the nearby lookup at once: the map above draws what it counts.
  live?.querySelector<HTMLButtonElement>('[data-r="500"]')?.click();

  // The nearby lookup may finish before the map: keep its latest result for the map to draw.
  let lastNearby: NearbyResult | null = null;
  document.addEventListener(
    "zastats:nearby",
    (ev) => (lastNearby = (ev as CustomEvent<NearbyResult>).detail),
  );
  let policeShape: GeoJSON.Geometry | null = null;
  const police = document.getElementById("place-police");
  const outside = document.getElementById("place-outside");
  try {
    const [areas, data] = await Promise.all([
      loadAreas(),
      fetch(url("place-data.json")).then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json() as Promise<PlaceData>;
      }),
    ]);
    const inside = containingArea(point, areas.features);
    policeShape = (inside?.geometry as GeoJSON.Geometry | undefined) ?? null;
    const row = inside ? data.rows.find((r) => r.id === inside.properties.id) : undefined;
    if (!row || !police) {
      if (outside) outside.hidden = false;
      return;
    }
    const set = (k: string) => [...police.querySelectorAll<HTMLElement>(`[data-p="${k}"]`)];
    for (const n of set("name")) n.textContent = row.name;
    for (const n of set("residents")) n.textContent = row.cells["residents"] ?? "–";
    for (const n of set("link")) (n as HTMLAnchorElement).href = areaUrl(row.id);
    for (const n of set("flag")) {
      n.textContent = row.flag ?? "";
      n.hidden = !row.flag;
    }
    const dl = set("figs")[0];
    if (dl) {
      dl.replaceChildren();
      for (const c of data.columns) {
        if (c.key === "residents") continue;
        const wrap = document.createElement("div");
        const dt = document.createElement("dt");
        dt.textContent = c.head;
        const unit = document.createElement("span");
        unit.className = "small muted";
        unit.textContent = ` ${c.unit}`;
        dt.append(unit);
        const dd = document.createElement("dd");
        dd.className = "num";
        dd.textContent = row.cells[c.key] ?? "–";
        wrap.append(dt, dd);
        dl.append(wrap);
      }
    }
    police.hidden = false;
  } catch (err) {
    console.warn("Police area lookup failed", err);
    if (outside) outside.hidden = false;
  }
  const map = await mapReady;
  if (map) showContext(map, await maplibre(), point, policeShape, lastNearby);
}

async function drawMap(point: Point | null, onPick: (p: Point) => void): Promise<MlMap | null> {
  const box = document.getElementById("place-map");
  if (!box) return null;
  try {
    const ml = await maplibre();
    const map = new ml.Map({
      container: box,
      style: buildStyle(palette()),
      center: point ? [point.lon, point.lat] : [24.7, -28.8],
      zoom: point ? 14.5 : 4.2,
      attributionControl: false,
      cooperativeGestures: true,
    });
    map.addControl(new ml.NavigationControl({ showCompass: false }), "top-right");
    if (point) {
      const pin = document.createElement("div");
      pin.className = "place-pin";
      pin.setAttribute("aria-hidden", "true");
      new ml.Marker({ element: pin, anchor: "bottom" }).setLngLat([point.lon, point.lat]).addTo(map);
    }
    map.on("click", (e) => {
      const p = { lat: e.lngLat.lat, lon: e.lngLat.lng };
      // A tap on a counted place shows what it is; anywhere else moves the pin.
      if (map.getLayer("place-dots") && map.queryRenderedFeatures(e.point, { layers: ["place-dots"] }).length)
        return;
      if (inSouthAfrica(p)) onPick(p);
    });
    await new Promise<void>((r) => (map.loaded() ? r() : map.once("load", () => r())));
    return map;
  } catch (err) {
    console.warn("Map failed", err);
    box.textContent = "The map didn't load. You can still type an address above.";
    return null;
  }
}

/** A circle of radius m around p as a 96-point polygon (equirectangular: fine at 1 km). */
function circle(p: Point, m: number): GeoJSON.Feature<GeoJSON.Polygon> {
  const dLat = m / 111_320;
  const dLon = m / (111_320 * Math.cos((p.lat * Math.PI) / 180));
  const ring: [number, number][] = [];
  for (let i = 0; i <= 96; i++) {
    const a = (i / 96) * 2 * Math.PI;
    ring.push([p.lon + dLon * Math.cos(a), p.lat + dLat * Math.sin(a)]);
  }
  return { type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [ring] } };
}

/** Six families of place for the map, so a dozen colours don't blur together. */
const FAMILY: Record<PlaceGroup, { key: string; label: string; colour: string }> = (() => {
  const f = {
    food: { key: "food", label: "Food, groceries and drink", colour: "#c2410c" },
    shop: { key: "shop", label: "Shops, banks and services", colour: "#1d4ed8" },
    health: { key: "health", label: "Health care", colour: "#be123c" },
    learn: { key: "learn", label: "Schools and colleges", colour: "#7c3aed" },
    comm: { key: "comm", label: "Parks, sport, worship and community", colour: "#15803d" },
    other: { key: "other", label: "Transport, lodging and other", colour: "#57534e" },
  };
  return {
    food: f.food,
    groceries: f.food,
    shops: f.shop,
    money: f.shop,
    cars: f.shop,
    beauty: f.shop,
    health: f.health,
    learning: f.learn,
    leisure: f.comm,
    worship: f.comm,
    public: f.comm,
    stay: f.other,
    transport: f.other,
    other: f.other,
  };
})();

/**
 * Draw what the figures count: the circle they cover, every counted place, and the police area
 * whose crime figures the page shows. Follows the 500 m / 1 km switch.
 */
function showContext(
  map: MlMap,
  ml: typeof import("maplibre-gl"),
  point: Point,
  police: GeoJSON.Geometry | null,
  already: NearbyResult | null,
) {
  const empty: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };
  if (police) {
    map.addSource("police", { type: "geojson", data: { type: "Feature", properties: {}, geometry: police } });
    map.addLayer({
      id: "police-line",
      type: "line",
      source: "police",
      paint: { "line-color": "#1c1c1a", "line-width": 1.5, "line-dasharray": [3, 2], "line-opacity": 0.7 },
    });
  }
  map.addSource("buffer", { type: "geojson", data: circle(point, 500) });
  map.addLayer({
    id: "buffer-fill",
    type: "fill",
    source: "buffer",
    paint: { "fill-color": "#1c1c1a", "fill-opacity": 0.05 },
  });
  map.addLayer({
    id: "buffer-line",
    type: "line",
    source: "buffer",
    paint: { "line-color": "#1c1c1a", "line-width": 2 },
  });
  map.addSource("places", { type: "geojson", data: empty });
  map.addLayer({
    id: "place-dots",
    type: "circle",
    source: "places",
    paint: {
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 13, 3.5, 17, 7],
      "circle-color": ["get", "colour"],
      "circle-stroke-color": "#fff",
      "circle-stroke-width": 1.2,
    },
  });
  const fit = (m: number) => {
    const c = circle(point, m).geometry.coordinates[0]!;
    const xs = c.map((q) => q[0] ?? point.lon);
    const ys = c.map((q) => q[1] ?? point.lat);
    map.fitBounds(
      [
        [Math.min(...xs), Math.min(...ys)],
        [Math.max(...xs), Math.max(...ys)],
      ],
      { padding: 24, duration: 0 },
    );
  };
  fit(500);

  const legend = document.getElementById("place-legend");
  const popup = new ml.Popup({ closeButton: false, offset: 8 });
  map.on("mouseenter", "place-dots", () => (map.getCanvas().style.cursor = "pointer"));
  map.on("mouseleave", "place-dots", () => (map.getCanvas().style.cursor = ""));
  map.on("click", "place-dots", (e) => {
    const f = e.features?.[0];
    if (!f || f.geometry.type !== "Point") return;
    const box = document.createElement("div");
    const b = document.createElement("strong");
    b.textContent = String(f.properties?.["name"] || "Unnamed listing");
    const sm = document.createElement("div");
    sm.className = "small";
    sm.textContent = `${f.properties?.["category"]} · ${f.properties?.["dist"]} m`;
    box.append(b, sm);
    popup
      .setLngLat(f.geometry.coordinates as [number, number])
      .setDOMContent(box)
      .addTo(map);
  });

  const apply = (r: NearbyResult) => {
    (map.getSource("buffer") as GeoJSONSource).setData(circle(point, r.radiusM));
    fit(r.radiusM);
    const list = r.places?.all ?? r.places?.nearest ?? [];
    (map.getSource("places") as GeoJSONSource).setData({
      type: "FeatureCollection",
      features: list.map((p) => ({
        type: "Feature",
        properties: {
          name: p.name,
          category: p.category,
          dist: Math.round(p.distanceM / 10) * 10,
          colour: FAMILY[p.group].colour,
          family: FAMILY[p.group].key,
        },
        geometry: { type: "Point", coordinates: [p.at.lon, p.at.lat] },
      })),
    });
    if (legend) {
      const counts = new Map<string, { label: string; colour: string; n: number }>();
      for (const p of list) {
        const fam = FAMILY[p.group];
        const c = counts.get(fam.key) ?? { label: fam.label, colour: fam.colour, n: 0 };
        c.n++;
        counts.set(fam.key, c);
      }
      legend.replaceChildren();
      const head = document.createElement("li");
      head.className = "pl-buffer";
      head.textContent = `Circle: ${r.radiusM >= 1000 ? "1 km" : `${r.radiusM} m`} around the pin`;
      legend.append(head);
      if (police) {
        const li = document.createElement("li");
        li.className = "pl-police";
        li.textContent = "Dashed line: the police area";
        legend.append(li);
      }
      const order = ["food", "shop", "health", "learn", "comm", "other"];
      const sorted = [...counts.entries()].sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]));
      for (const [, c] of sorted) {
        const li = document.createElement("li");
        const dot = document.createElement("span");
        dot.className = "pl-dot";
        dot.style.background = c.colour;
        li.append(dot, document.createTextNode(`${c.label} (${c.n})`));
        legend.append(li);
      }
      if (!list.length) {
        const li = document.createElement("li");
        li.textContent = "No listed places in the circle";
        legend.append(li);
      }
    }
  };
  document.addEventListener("zastats:nearby", (ev) => apply((ev as CustomEvent<NearbyResult>).detail));
  if (already) apply(already);
}
