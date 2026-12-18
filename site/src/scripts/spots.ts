/**
 * Two spots side by side (pages/spots.astro): both maps, what is within 500 m of each and the
 * recorded crime of each spot's police area. A tap on either map moves that spot.
 */
import { containingArea, inSouthAfrica, type Point } from "../lib/geo";
import { lookupNearby } from "../lib/live/overture";
import { areaUrl, placeHref, spotsHref } from "../lib/paths";
import { FAMILY_OF } from "../lib/placeicons";
import { loadAreas } from "./areamap";
import { fmtCoord, loadPlaceData, readPoint } from "./place";
import { createSpotMap } from "./spotmap";

type Spot = Point & { label: string | null };

export async function initSpots(): Promise<void> {
  const q = new URLSearchParams(location.search);
  const a = readPoint(q);
  const b = readPoint(q, "2");
  if (!a || !b) {
    const missing = document.getElementById("spots-missing");
    if (missing) missing.hidden = false;
    return;
  }
  const cell = (k: string) => document.querySelector<HTMLElement>(`[data-cell="${k}"]`);
  const set = (k: string, t: string) => {
    const c = cell(k);
    if (c) c.textContent = t;
  };
  const name = (s: Spot, letter: string) => s.label ?? `Pin ${letter}`;
  document.title = `${name(a, "A")} and ${name(b, "B")}, side by side | za-stats`;
  const back = document.getElementById("spots-back") as HTMLAnchorElement | null;
  if (back) {
    back.href = placeHref(a, a.label ?? undefined);
    back.textContent = `Back to ${name(a, "A")}`;
  }
  const swap = document.getElementById("spots-swap") as HTMLAnchorElement | null;
  if (swap) swap.href = spotsHref(b, b.label ?? undefined, a, a.label ?? undefined);
  const remove = document.getElementById("spots-remove") as HTMLAnchorElement | null;
  if (remove) remove.href = placeHref(a, a.label ?? undefined);

  const spots: [string, string, Spot][] = [
    ["a", "A", a],
    ["b", "B", b],
  ];
  const narrow = window.matchMedia("(max-width: 50rem)").matches;
  const maps = spots.map(([key, letter, s]) => {
    const card = document.querySelector<HTMLElement>(`[data-spot="${key}"]`);
    const title = card?.querySelector("[data-s=title]");
    if (title) title.textContent = name(s, letter);
    const sub = card?.querySelector("[data-s=sub]");
    if (sub) sub.textContent = fmtCoord(s);
    const open = card?.querySelector<HTMLAnchorElement>("[data-s=open]");
    if (open) open.href = placeHref(s, s.label ?? undefined);
    const short = document.querySelector(`[data-s-col="${key}"] [data-s=short]`);
    if (short) short.textContent = name(s, letter);
    const box = document.getElementById(`spots-map-${key}`);
    return box
      ? createSpotMap(box, s, {
          letter,
          cooperative: narrow,
          onPick: (p) => {
            if (!inSouthAfrica(p)) return;
            location.assign(
              key === "a"
                ? spotsHref(p, undefined, b, b.label ?? undefined)
                : spotsHref(a, a.label ?? undefined, p, undefined),
            );
          },
        })
      : Promise.resolve(null);
  });

  // Police areas and their figures.
  const police = (async () => {
    try {
      const [areas, data] = await Promise.all([loadAreas(), loadPlaceData()]);
      spots.forEach(([key, , s], i) => {
        const inside = containingArea(s, areas.features);
        void maps[i]!.then((m) => m?.setPolice((inside?.geometry as GeoJSON.Geometry | undefined) ?? null));
        const row = inside ? data.rows.find((r) => r.id === inside.properties.id) : undefined;
        const pc = cell(`${key}-police`);
        if (pc) {
          pc.replaceChildren();
          if (row) {
            const link = document.createElement("a");
            link.href = areaUrl(row.id);
            link.textContent = row.name;
            pc.append(link);
          } else pc.textContent = "Outside every mapped police area";
        }
        const sub = document.querySelector(`[data-spot="${key}"] [data-s=sub]`);
        if (sub && row) sub.textContent = `${row.name} police area`;
        for (const c of data.columns) set(`${key}-${c.key}`, row?.cells[c.key] ?? "–");
      });
    } catch (err) {
      console.warn("Police area lookup failed", err);
    }
  })();

  // What is within 500 m of each: places from our OpenStreetMap file, read live.
  const nearby = Promise.all(
    spots.map(async ([key, , s], i) => {
      try {
        const r = await lookupNearby({ lat: s.lat, lon: s.lon }, 500);
        const list = r.places?.all ?? [];
        set(`${key}-total`, r.places ? r.places.total.toLocaleString("en-ZA") : "–");
        const counts = new Map<string, number>();
        for (const g of r.places?.groups ?? []) {
          const fam = FAMILY_OF[g.group] ?? "other";
          counts.set(fam, (counts.get(fam) ?? 0) + g.count);
        }
        for (const fam of ["food", "shop", "health", "learn", "comm", "other"])
          set(`${key}-fam-${fam}`, r.places ? String(counts.get(fam) ?? 0) : "–");
        const m = await maps[i]!;
        await m?.setPlaces(list, 500);
      } catch (err) {
        console.warn("Nearby lookup failed", err);
        set(`${key}-total`, "Couldn't be read just now");
      }
    }),
  );
  await Promise.all([police, nearby]);
}
