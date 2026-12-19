/**
 * Routes worked out live, on OpenStreetMap roads, by the public OSRM servers that FOSSGIS runs for
 * openstreetmap.org (https://routing.openstreetmap.de, fair use, no key). Nothing is precomputed:
 * the route starts at the exact spot the reader picked.
 *
 * Walking falls back to a route over the streets in the map's own tiles (walkroute.ts) when the
 * server can't be reached, so a short walk still shows.
 */
import type { Map as MlMap } from "maplibre-gl";
import { walkRoute } from "./walkroute";

export type LngLat = [number, number];
export interface Route {
  line: LngLat[];
  metres: number;
  seconds: number;
  /** Where it came from: the routing server, or the map's own streets. */
  how: "osrm" | "tiles";
}

const HOST = "https://routing.openstreetmap.de";
const PROFILE = { car: "routed-car", foot: "routed-foot" } as const;

export async function osrmRoute(
  mode: keyof typeof PROFILE,
  from: LngLat,
  to: LngLat,
  signal?: AbortSignal,
): Promise<Route | null> {
  const path = `${from[0].toFixed(6)},${from[1].toFixed(6)};${to[0].toFixed(6)},${to[1].toFixed(6)}`;
  try {
    const r = await fetch(
      `${HOST}/${PROFILE[mode]}/route/v1/driving/${path}?overview=full&geometries=geojson`,
      signal ? { signal } : {},
    );
    if (!r.ok) return null;
    const j = (await r.json()) as {
      code?: string;
      routes?: { distance: number; duration: number; geometry: { coordinates: LngLat[] } }[];
    };
    const best = j.code === "Ok" ? j.routes?.[0] : undefined;
    if (!best) return null;
    return { line: best.geometry.coordinates, metres: best.distance, seconds: best.duration, how: "osrm" };
  } catch {
    return null;
  }
}

/** On foot: the routing server first, the map's own streets if it can't be reached. */
export async function walkTo(
  map: MlMap,
  from: LngLat,
  to: LngLat,
  signal?: AbortSignal,
): Promise<Route | null> {
  const r = await osrmRoute("foot", from, to, signal);
  if (r) return r;
  const t = walkRoute(map, from, to);
  // About 5 km/h.
  return t ? { line: t.line, metres: t.metres, seconds: t.metres / 1.35, how: "tiles" } : null;
}

export interface Hub {
  name: string;
  lat: number;
  lon: number;
}
/**
 * The drive to the nearest job centre by road. The three closest as the crow flies are routed and
 * the quickest kept, since the nearest in a straight line isn't always the nearest by road.
 */
export async function driveToHub(
  from: LngLat,
  hubs: Hub[],
  signal?: AbortSignal,
): Promise<(Route & { hub: Hub }) | null> {
  const crow = (h: Hub) =>
    Math.hypot((h.lon - from[0]) * Math.cos((from[1] * Math.PI) / 180), h.lat - from[1]);
  const near = [...hubs].sort((a, b) => crow(a) - crow(b)).slice(0, 3);
  const routes = await Promise.all(
    near.map(async (h) => {
      const r = await osrmRoute("car", from, [h.lon, h.lat], signal);
      return r ? { ...r, hub: h } : null;
    }),
  );
  return (
    routes.filter((r): r is Route & { hub: Hub } => Boolean(r)).sort((a, b) => a.seconds - b.seconds)[0] ??
    null
  );
}
