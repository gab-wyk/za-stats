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
  void drawMap(point, (p) => go(p));
  if (!point) return;

  const title = document.getElementById("place-title");
  const sub = document.getElementById("place-sub");
  if (title) title.textContent = point.label ?? "A dropped pin";
  if (sub) sub.textContent = fmtCoord(point);
  document.title = `${point.label ?? "A dropped pin"}: facts at this spot | za-stats`;
  if (input && point.label && point.label !== "Your location") input.value = point.label;

  const live = document.getElementById("place-live");
  if (live) live.hidden = false;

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
}

async function drawMap(point: Point | null, onPick: (p: Point) => void): Promise<void> {
  const box = document.getElementById("place-map");
  if (!box) return;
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
      if (inSouthAfrica(p)) onPick(p);
    });
  } catch (err) {
    console.warn("Map failed", err);
    box.textContent = "The map didn't load. You can still type an address above.";
  }
}
