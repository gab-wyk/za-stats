/**
 * Shops, services and amenities around a spot, read in the browser from our own FlatGeobuf file
 * (site/public/places/osm-places.fgb, made by `python -m zastats osm-places` from the Geofabrik
 * OpenStreetMap extract). One source per topic: OpenStreetMap is the only source for places and
 * amenities on the site, so the counts here match the area pages, the distances and drive times.
 *
 * FlatGeobuf starts with a packed Hilbert R-tree, so a box around the circle reads the header, a
 * few index nodes and the features inside it with HTTP range requests, not the whole file.
 */
import { deserialize } from "flatgeobuf/geojson";
import type { PlaceGroup } from "./categories";
import type { LonLat } from "./geo";
import type { PlaceFeature } from "./overture";

const GROUPS = new Set<PlaceGroup>([
  "food",
  "groceries",
  "shops",
  "health",
  "learning",
  "money",
  "cars",
  "beauty",
  "leisure",
  "worship",
  "public",
  "stay",
  "transport",
  "other",
]);

export function placesUrl(
  base = import.meta.env.BASE_URL,
  origin = globalThis.location?.origin ?? "http://x",
): string {
  return new URL(`${base.replace(/\/?$/, "/")}places/osm-places.fgb`, origin).href;
}

/** Degrees of latitude and longitude that cover `radiusM` around `lat`. */
export function boxAround(c: LonLat, radiusM: number) {
  const dLat = radiusM / 111_320;
  const dLon = radiusM / (111_320 * Math.max(0.2, Math.cos((c.lat * Math.PI) / 180)));
  return { minX: c.lon - dLon, minY: c.lat - dLat, maxX: c.lon + dLon, maxY: c.lat + dLat };
}

export function toPlace(props: Record<string, unknown>, coords: number[], i: number): PlaceFeature | null {
  const [lon, lat] = coords;
  const name = typeof props["name"] === "string" ? props["name"] : "";
  const group = props["group"] as PlaceGroup;
  if (typeof lon !== "number" || typeof lat !== "number" || !GROUPS.has(group)) return null;
  const kind = typeof props["kind"] === "string" ? props["kind"] : null;
  return {
    id: `osm-${lon.toFixed(6)},${lat.toFixed(6)},${name}#${i}`,
    name,
    category: kind,
    label: kind ?? "Place",
    group,
    confidence: 1,
    status: null,
    at: { lon, lat },
  };
}

/** Every OpenStreetMap place in the box around the circle; summarisePlaces keeps those inside it. */
export async function readOsmPlaces(centre: LonLat, radiusM: number, signal?: AbortSignal) {
  const rect = boxAround(centre, radiusM);
  const out: PlaceFeature[] = [];
  let i = 0;
  for await (const f of deserialize(placesUrl(), signal ? { rect, signal } : { rect })) {
    const g = f.geometry as { type: string; coordinates: number[] } | null;
    if (g?.type !== "Point") continue;
    const p = toPlace((f.properties ?? {}) as Record<string, unknown>, g.coordinates, i++);
    if (p) out.push(p);
  }
  return out;
}
