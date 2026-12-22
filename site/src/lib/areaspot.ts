/**
 * Where a police precinct opens on the map, decided once at build time: at the place it is named after
 * when that place lies inside it ("Sea Point"), else in the middle of its outline. The search box, the
 * lists of areas and the area addresses all read it, so they open the same spot. Never imported by
 * client scripts.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getIndex, getStation } from "./data";
import { getAreas } from "./geodata";
import { labelPoint } from "./polylabel";
import { groups } from "./rankings";
import { norm, type SearchData, type SearchPlace } from "./search";

/** name, kind, lat, lon, area id or null, residents or null (pipeline zastats/build.py place_index) */
type PlaceRow = [string, string, number, number, string | null, number | null];

let data: SearchData | undefined;

/** Everything the search box matches against (pages/geo/search.json.ts). */
export function searchData(): SearchData {
  if (data) return data;
  const rows = JSON.parse(
    readFileSync(join(process.cwd(), "public", "data", "places.json"), "utf-8"),
  ) as PlaceRow[];
  const index = getIndex();
  const at = new Map(index.map((r, i) => [r.id, i]));
  const outline = new Map(getAreas().features.map((f) => [f.properties.id, f.geometry]));
  const named = new Map<string, PlaceRow>();
  for (const p of rows) {
    const key = `${p[4]}|${norm(p[0])}`;
    if (p[4] && !named.has(key)) named.set(key, p);
  }
  const round = (x: number) => Math.round(x * 1e5) / 1e5;
  data = {
    areas: index.map((r) => {
      const place = named.get(`${r.id}|${norm(r.name)}`);
      const g = outline.get(r.id);
      const middle = g ? labelPoint(g as { type: string; coordinates?: unknown }) : null;
      return {
        id: r.id,
        name: r.name,
        district: r.district,
        province: r.province,
        aliases: r.aliases,
        lat: place?.[2] ?? (middle ? round(middle.at[1]) : r.lat),
        lon: place?.[3] ?? (middle ? round(middle.at[0]) : r.lon),
        kind: place?.[1] ?? null,
        population: getStation(r.id).area?.population ?? null,
      };
    }),
    places: rows.map(([name, kind, lat, lon, id, pop]): SearchPlace => [
      name,
      kind,
      lat,
      lon,
      id === null ? -1 : (at.get(id) ?? -1),
      pop ?? 0,
    ]),
    groups: groups().map((g) => ({ slug: g.slug, name: g.name, kind: g.kind, count: g.ids.length })),
  };
  return data;
}

/** An area's name and where it opens. */
export function areaSpot(id: string) {
  const a = searchData().areas.find((x) => x.id === id);
  if (!a) throw new Error(`No area ${id}`);
  return { id: a.id, name: a.name, lat: a.lat, lon: a.lon };
}
