/**
 * Shops, services and amenities around a spot, read in the browser from our own FlatGeobuf file
 * (site/public/places/osm-places.fgb, made by `python -m zastats osm-places` from the Geofabrik
 * OpenStreetMap extract). One source per topic: OpenStreetMap is the only source for places and
 * amenities on the site, so the counts here match the area pages, the distances and drive times.
 *
 * Schools are the exception: they come from the Department of Basic Education's list
 * (site/public/places/schools.fgb, made by `python -m zastats school-points`), the same list the
 * matric results come from, so OpenStreetMap schools are left out here.
 *
 * FlatGeobuf starts with a packed Hilbert R-tree, so a box around the circle reads the header, a
 * few index nodes and the features inside it with HTTP range requests, not the whole file.
 */
import { deserialize } from "flatgeobuf/geojson";
import { properName } from "../scale";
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
  file = "osm-places.fgb",
): string {
  return new URL(`${base.replace(/\/?$/, "/")}places/${file}`, origin).href;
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
  const note = typeof props["note"] === "string" && props["note"] ? props["note"] : null;
  return {
    id: `osm-${lon.toFixed(6)},${lat.toFixed(6)},${name}#${i}`,
    name,
    category: kind,
    label: note ? `${kind ?? "Place"}, ${note}` : (kind ?? "Place"),
    group,
    confidence: 1,
    status: null,
    at: { lon, lat },
  };
}

/** An OpenStreetMap school: left out, because schools come from the DBE list. */
export function isOsmSchool(props: Record<string, unknown>): boolean {
  return props["group"] === "learning" && props["kind"] === "School";
}

/** Every place in the box around the circle (OpenStreetMap, plus DBE schools); summarisePlaces keeps those inside it. */
export async function readOsmPlaces(centre: LonLat, radiusM: number, signal?: AbortSignal) {
  const rect = boxAround(centre, radiusM);
  const out: PlaceFeature[] = [];
  let i = 0;
  for (const file of ["osm-places.fgb", "schools.fgb"]) {
    const url = placesUrl(undefined, undefined, file);
    for await (const f of deserialize(url, signal ? { rect, signal } : { rect })) {
      const g = f.geometry as { type: string; coordinates: number[] } | null;
      if (g?.type !== "Point") continue;
      const props = (f.properties ?? {}) as Record<string, unknown>;
      if (file === "osm-places.fgb" && isOsmSchool(props)) continue;
      if (file === "schools.fgb" && typeof props["name"] === "string")
        props["name"] = properName(props["name"]);
      const p = toPlace(props, g.coordinates, i++);
      if (p) out.push(p);
    }
  }
  return out;
}

export type Essential = "hospital" | "station" | "mall";
export interface EssentialPlace {
  kind: Essential;
  name: string;
  at: LonLat;
  /** Straight-line metres from the spot. */
  distanceM: number;
}
const ESSENTIAL_KIND: Record<string, Essential> = { Hospital: "hospital", Station: "station", Mall: "mall" };

/**
 * The nearest hospital, train station and shopping centre to the spot itself, from the same
 * OpenStreetMap places file, searching ever wider boxes until each is found (or 15 km is reached).
 */
export async function nearestEssentials(centre: LonLat, signal?: AbortSignal): Promise<EssentialPlace[]> {
  const found = new Map<Essential, EssentialPlace>();
  const url = placesUrl();
  const metres = (p: LonLat) => {
    const x = (p.lon - centre.lon) * Math.cos((centre.lat * Math.PI) / 180) * 111_320;
    const y = (p.lat - centre.lat) * 111_320;
    return Math.hypot(x, y);
  };
  for (const r of [2000, 6000, 15000]) {
    const opts = signal ? { rect: boxAround(centre, r), signal } : { rect: boxAround(centre, r) };
    for await (const f of deserialize(url, opts)) {
      const g = f.geometry as { type: string; coordinates: number[] } | null;
      const props = (f.properties ?? {}) as Record<string, unknown>;
      const kind = ESSENTIAL_KIND[String(props["kind"] ?? "")];
      if (!kind || g?.type !== "Point") continue;
      // A children's railway at Mouille Point, mapped as a station: no train to catch there.
      if (kind === "station" && /blue train/i.test(String(props["name"] ?? ""))) continue;
      const at = { lon: g.coordinates[0]!, lat: g.coordinates[1]! };
      const d = metres(at);
      if (d > r) continue;
      const have = found.get(kind);
      if (!have || d < have.distanceM)
        found.set(kind, { kind, name: String(props["name"] ?? ""), at, distanceM: d });
    }
    if (found.size === 3) break;
  }
  return [...found.values()].sort((a, b) => a.distanceM - b.distanceM);
}
