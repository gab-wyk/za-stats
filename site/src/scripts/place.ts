/**
 * The place page: one point (from the link, an address, a tap on the map or "my location"),
 * the police area it falls in with that area's recorded crime, what is around it, and the live
 * "within 500 m" section. Moving the point rewrites the link and reloads, so every view can be
 * shared. "Add another spot" picks a second point and opens the two side by side on /spots/.
 */
import { containingArea, inSouthAfrica, type Point } from "../lib/geo";
import { areaUrl, placeHref, spotsHref, url } from "../lib/paths";
import { geocode } from "./geocode";
import { loadAreas } from "./areamap";
import { createSpotMap, type SpotMap } from "./spotmap";
import type { NearbyResult } from "../lib/live/overture";
import { FAMILY_OF } from "../lib/placeicons";

interface PlaceRow {
  id: string;
  name: string;
  flag: string | null;
  cells: Record<string, string>;
}
export interface PlaceData {
  columns: { key: string; head: string; unit: string }[];
  rows: PlaceRow[];
}

export function readPoint(
  q = new URLSearchParams(location.search),
  suffix = "",
): (Point & { label: string | null }) | null {
  const lat = Number(q.get(`lat${suffix}`));
  const lon = Number(q.get(`lon${suffix}`));
  if (!q.has(`lat${suffix}`) || !q.has(`lon${suffix}`) || !Number.isFinite(lat) || !Number.isFinite(lon))
    return null;
  const p = { lat, lon };
  return inSouthAfrica(p) ? { ...p, label: q.get(`label${suffix}`) } : null;
}

const deg = (x: number) => Math.abs(x).toFixed(5).replace(".", ",");
export const fmtCoord = (p: Point) => `${deg(p.lat)}° ${p.lat < 0 ? "S" : "N"}, ${deg(p.lon)}° E`;

let placeData: Promise<PlaceData> | undefined;
export function loadPlaceData(): Promise<PlaceData> {
  placeData ??= fetch(url("place-data.json")).then((r) => {
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json() as Promise<PlaceData>;
  });
  return placeData;
}

export async function initPlace(): Promise<void> {
  const status = document.getElementById("place-status");
  const say = (t: string) => {
    if (status) status.textContent = t;
  };
  const point = readPoint();
  // Picking a second spot: the next tap, address or location opens the two side by side.
  let picking = false;
  const go = (p: Point, label?: string) =>
    location.assign(
      picking && point ? spotsHref(point, point.label ?? undefined, p, label) : placeHref(p, label),
    );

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

  const box = document.getElementById("place-map");
  const mapReady: Promise<SpotMap | null> = box
    ? createSpotMap(box, point, {
        onPick: (p) => {
          if (inSouthAfrica(p)) go(p);
        },
        cooperative: window.matchMedia("(max-width: 50rem)").matches,
      })
    : Promise.resolve(null);
  if (!point) return;

  const title = document.getElementById("place-title");
  const sub = document.getElementById("place-sub");
  if (title) title.textContent = point.label ?? "A dropped pin";
  if (sub) sub.textContent = fmtCoord(point);
  document.title = `${point.label ?? "A dropped pin"}: facts at this spot | za-stats`;
  if (input && point.label && point.label !== "Your location") input.value = point.label;
  const qLabel = document.getElementById("place-q-label");
  if (qLabel) qLabel.textContent = "Search another address";

  // Copy the link; add a second spot.
  const actions = document.getElementById("place-actions");
  if (actions) actions.hidden = false;
  const copy = document.getElementById("copy-link") as HTMLButtonElement | null;
  copy?.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(location.href);
      copy.textContent = "Link copied";
    } catch {
      copy.textContent = "Copy the address bar";
    }
  });
  const add = document.getElementById("compare-add") as HTMLButtonElement | null;
  const hint = document.getElementById("compare-hint");
  add?.addEventListener("click", () => {
    picking = !picking;
    add.setAttribute("aria-pressed", String(picking));
    if (hint) {
      hint.hidden = !picking;
      hint.textContent = picking ? "Now tap the map, or search an address below, for the second spot." : "";
    }
    document.body.classList.toggle("spot-picking-on", picking);
    if (picking) {
      if (qLabel) qLabel.textContent = "Second spot: address or place";
      input?.focus();
      input?.select();
    } else if (qLabel) qLabel.textContent = "Search another address";
  });

  const live = document.getElementById("place-live");
  if (live) live.hidden = false;
  const around = document.getElementById("spot-around");
  if (around) around.hidden = false;
  // Start the nearby lookup at once: the map and the counts draw what it finds.
  live?.querySelector<HTMLButtonElement>('[data-r="500"]')?.click();

  const showNearby = async (r: NearbyResult) => {
    const list = r.places?.all ?? r.places?.nearest ?? [];
    showCounts(r, list.length);
    const m = await mapReady;
    await m?.setPlaces(list, r.radiusM);
  };
  document.addEventListener(
    "zastats:nearby",
    (ev) => void showNearby((ev as CustomEvent<NearbyResult>).detail),
  );

  const police = document.getElementById("place-police");
  const outside = document.getElementById("place-outside");
  try {
    const [areas, data] = await Promise.all([loadAreas(), loadPlaceData()]);
    const inside = containingArea(point, areas.features);
    const shape = (inside?.geometry as GeoJSON.Geometry | undefined) ?? null;
    void mapReady.then((m) => m?.setPolice(shape));
    const row = inside ? data.rows.find((r) => r.id === inside.properties.id) : undefined;
    if (!row || !police) {
      if (outside) outside.hidden = false;
      return;
    }
    if (sub) sub.textContent = `${row.name} police area · ${fmtCoord(point)}`;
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
        if (c.key === "residents" || c.key === "places") continue;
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

/** The six groups' counts beside the map, the same groups as the icons' colours. */
function showCounts(r: NearbyResult, total: number) {
  const sub = document.getElementById("spot-around-sub");
  const list = document.getElementById("spot-counts");
  if (!list) return;
  const radius = r.radiusM >= 1000 ? "1 km" : `${r.radiusM} m`;
  if (!r.places) {
    if (sub) sub.textContent = "The places around this spot couldn't be read just now.";
    return;
  }
  const counts = new Map<string, number>();
  for (const g of r.places.groups) {
    const fam = FAMILY_OF[g.group] ?? "other";
    counts.set(fam, (counts.get(fam) ?? 0) + g.count);
  }
  for (const li of list.querySelectorAll<HTMLElement>("li[data-family]")) {
    const n = li.querySelector("[data-n]");
    if (n) n.textContent = String(counts.get(li.dataset["family"] ?? "") ?? 0);
  }
  if (sub)
    sub.textContent = `${total.toLocaleString("en-ZA")} ${total === 1 ? "place" : "places"} listed within ${radius}, each shown on the map. Places mapped on OpenStreetMap; schools from the Department of Basic Education.`;
}
