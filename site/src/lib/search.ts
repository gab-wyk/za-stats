/**
 * The search box's matching: no network, no DOM, unit-tested. One list holds three kinds of answer:
 * a city or province (opens its list of areas), a police precinct (opens at its own address) and a
 * named place (opens as a pin). All of them open on the map.
 */

import { slug } from "./format";
import { districtLabel, provinceLabel } from "./scale";

export interface SearchArea {
  id: string;
  name: string;
  district: string;
  province: string;
  aliases: string[];
  /** Where the area opens on the map; null for the few with no outline and no location. */
  lat: number | null;
  lon: number | null;
  /** What the place it is named after is ("suburb"), when that place is inside it. */
  kind: string | null;
  population: number | null;
}
/** name, kind, lat, lon, index of its area (-1: in none), residents (0: unknown) */
export type SearchPlace = [string, string, number, number, number, number];
export interface SearchGroup {
  slug: string;
  name: string;
  kind: "metro" | "province";
  count: number;
}
export interface SearchData {
  areas: SearchArea[];
  places: SearchPlace[];
  groups: SearchGroup[];
}

export type Hit =
  | { type: "group"; name: string; sub: string; slug: string }
  | { type: "area"; name: string; sub: string; id: string; lat: number | null; lon: number | null }
  | { type: "place"; name: string; sub: string; lat: number; lon: number };

/** The names people type for the metros, by the slug of their list of areas. */
export const CITY_NAMES: Record<string, string[]> = {
  johannesburg: ["johannesburg", "joburg", "jozi", "jhb", "joeys", "egoli"],
  "cape-town": ["cape town", "kaapstad", "ct"],
  durban: ["durban", "ethekwini", "dbn"],
  pretoria: ["pretoria", "tshwane", "pta"],
  gqeberha: ["gqeberha", "port elizabeth", "pe", "nelson mandela bay", "nmb"],
  "east-london": ["east london", "buffalo city", "el", "emonti"],
  ekurhuleni: ["ekurhuleni", "east rand"],
  bloemfontein: ["bloemfontein", "bloem", "mangaung"],
};

export const norm = (s: string): string => slug(s).replace(/-/g, " ");

/** How well a name answers the query: the whole name, its start, a word in it, or part of a word. */
function match(name: string, q: string): number {
  if (name === q) return 100;
  if (name.startsWith(q)) return 80;
  if (q.length < 3) return 0;
  const at = name.indexOf(q);
  return at < 0 ? 0 : name[at - 1] === " " ? 60 : 40;
}

const KIND_RANK: Record<string, number> = {
  city: 7,
  town: 6,
  precinct: 5,
  suburb: 4,
  quarter: 3,
  neighbourhood: 3,
  village: 2,
  hamlet: 1,
};
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const METRO = /^(City of|Nelson Mandela Bay|Buffalo City|Mangaung|eThekwini)/;

/** "City of Cape Town", or "Ehlanzeni District, Mpumalanga" outside the metros. */
export function whereOf(a: Pick<SearchArea, "district" | "province">): string {
  const d = districtLabel(a.district);
  return METRO.test(d) ? d : `${d}, ${provinceLabel(a.province)}`;
}

interface Scored {
  hit: Hit;
  score: number;
  metro: boolean;
  kind: number;
  own: boolean;
  population: number;
  /** The precinct it is in, to tell two of the same name in one city apart. */
  area: SearchArea | null;
}

const km = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) =>
  Math.hypot(a.lat - b.lat, (a.lon - b.lon) * Math.cos((a.lat * Math.PI) / 180)) * 111;

export function search(data: SearchData, query: string, limit = 6): Hit[] {
  const q = norm(query);
  if (q.length < 2) return [];
  const found: Scored[] = [];

  for (const g of data.groups) {
    const names = CITY_NAMES[g.slug] ?? [norm(g.name)];
    // Two and three letter nicknames count only when typed whole: "el" is not the start of "Elandskraal".
    const score = Math.max(...names.map((n) => (n === q ? 110 : q.length > 2 && n.startsWith(q) ? 85 : 0)));
    if (score)
      found.push({
        hit: {
          type: "group",
          name: g.name,
          sub: `${g.kind === "metro" ? "City" : "Province"}, ${g.count} police precincts`,
          slug: g.slug,
        },
        score,
        metro: true,
        kind: 9,
        own: false,
        population: 0,
        area: null,
      });
  }

  for (const a of data.areas) {
    const own = match(norm(a.name), q);
    const old = a.aliases.map((x) => x.replace(/-/g, " ")).find((x) => x === q || x.startsWith(q));
    const score = own || (old ? (old === q ? 95 : 70) : 0);
    if (!score) continue;
    const kind = a.kind ? cap(a.kind) : "Police precinct";
    found.push({
      hit: {
        type: "area",
        name: a.name,
        sub: `${kind}, ${whereOf(a)}${own || !old ? "" : `. Once ${old.replace(/\b\w/g, (c) => c.toUpperCase())}`}`,
        id: a.id,
        lat: a.lat,
        lon: a.lon,
      },
      score,
      metro: METRO.test(districtLabel(a.district)),
      kind: KIND_RANK[a.kind ?? "precinct"] ?? 0,
      own: true,
      population: a.population ?? 0,
      area: a,
    });
  }

  for (const [name, kind, lat, lon, ai, population] of data.places) {
    const n = norm(name);
    const score = match(n, q);
    if (!score) continue;
    const area = data.areas[ai] ?? null;
    // The place a precinct is named after is the precinct's own answer above, not a second one.
    if (area && norm(area.name) === n) continue;
    const metro = area !== null && METRO.test(districtLabel(area.district));
    const centre = kind === "city" && Object.values(CITY_NAMES).some((x) => x[0] === n);
    found.push({
      hit: {
        type: "place",
        name,
        sub: `${centre ? "City centre" : cap(kind)}${area ? `, ${whereOf(area)}` : ""}`,
        lat,
        lon,
      },
      score,
      metro,
      kind: KIND_RANK[kind] ?? 0,
      own: false,
      population,
      area,
    });
  }

  found.sort(
    (a, b) =>
      b.score - a.score ||
      Number(b.metro) - Number(a.metro) ||
      b.kind - a.kind ||
      Number(b.own) - Number(a.own) ||
      b.population - a.population ||
      a.hit.name.localeCompare(b.hit.name),
  );

  const out: Scored[] = [];
  for (const f of found) {
    if (out.length >= limit) break;
    const h = f.hit;
    // One suburb mapped twice, on either side of a precinct border, is one suburb.
    const twin =
      h.type === "place" &&
      out.some(
        ({ hit: o }) =>
          o.type !== "group" &&
          o.lat !== null &&
          o.lon !== null &&
          norm(o.name) === norm(h.name) &&
          km({ lat: o.lat, lon: o.lon }, h) < 5,
      );
    if (!twin) out.push(f);
  }
  // Two places of one name in one city: say which precinct each is in.
  return out.map((f) => {
    const same = out.some((o) => o !== f && o.hit.name === f.hit.name && o.hit.sub === f.hit.sub);
    return same && f.area && f.hit.type === "place"
      ? { ...f.hit, sub: `${f.hit.sub} (${f.area.name} precinct)` }
      : f.hit;
  });
}

/** Whether the words look like a street address, which only an address lookup can answer. */
export const addressLike = (query: string): boolean => /\d|,/.test(query);
