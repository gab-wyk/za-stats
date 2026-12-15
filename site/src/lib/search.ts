/**
 * Client-side area search: no network. Ranks exact and prefix matches first, knows the names
 * people actually type for big places (Soweto, Joburg, PE), and breaks ties by population.
 * Unit-tested.
 */

import { slug } from "./format";

export interface Searchable {
  id: string;
  name: string;
  district: string;
  province: string;
  aliases: string[];
  /** Towns and suburbs inside the area. */
  places?: string[];
  /** Residents, to put big places first among equal matches. */
  population?: number | null;
}

/** A name that covers many areas: a township, a metro and its nicknames. */
export interface Umbrella {
  label: string;
  names: string[];
  /** The areas it covers, by id... */
  ids?: string[];
  /** ...or every area in a SAPS district (the metros). */
  district?: string;
  /** Rankings page for the metro, if there is one. */
  rankings?: string;
}

export const UMBRELLAS: Umbrella[] = [
  {
    label: "Soweto",
    names: ["soweto"],
    ids: [
      "moroka",
      "orlando",
      "meadowlands",
      "jabulani",
      "dobsonville",
      "protea",
      "diepkloof",
      "kliptown",
      "naledi",
      "doornkop",
    ],
  },
  {
    label: "Johannesburg",
    names: ["johannesburg", "joburg", "jozi", "jhb", "joeys", "egoli"],
    district: "Johannesburg District",
    rankings: "johannesburg",
  },
  {
    label: "Cape Town",
    names: ["cape town", "kaapstad", "ct"],
    district: "City of Cape Town District",
    rankings: "cape-town",
  },
  {
    label: "Durban",
    names: ["durban", "ethekwini", "dbn"],
    district: "eThekwini District",
    rankings: "durban",
  },
  {
    label: "Pretoria",
    names: ["pretoria", "tshwane", "pta"],
    district: "Tshwane District",
    rankings: "pretoria",
  },
  {
    label: "Gqeberha",
    names: ["gqeberha", "port elizabeth", "pe", "nelson mandela bay", "nmb"],
    district: "Nelson Mandela District",
    rankings: "gqeberha",
  },
  {
    label: "East London",
    names: ["east london", "buffalo city", "el", "emonti"],
    district: "Buffalo City District",
    rankings: "east-london",
  },
  {
    label: "Ekurhuleni",
    names: ["ekurhuleni", "east rand"],
    district: "Ekurhuleni District",
    rankings: "ekurhuleni",
  },
  {
    label: "Bloemfontein",
    names: ["bloemfontein", "bloem", "mangaung"],
    district: "Mangaung District",
    rankings: "bloemfontein",
  },
  { label: "Pietermaritzburg", names: ["maritzburg", "pmb"], ids: ["pietermaritzburg"] },
];

function norm(s: string): string {
  return slug(s).replace(/-/g, " ");
}

/** The umbrella a query names exactly ("Soweto", "jozi", "PE"), if any. */
export function umbrellaFor(query: string): Umbrella | undefined {
  const q = norm(query);
  return q.length < 2 ? undefined : UMBRELLAS.find((u) => u.names.includes(q));
}

export function inUmbrella(u: Umbrella, row: Searchable): boolean {
  return u.ids ? u.ids.includes(row.id) : row.district === u.district;
}

/** The town or suburb of `row` that `query` matched, if the match was on a place rather than the area's name. */
export function matchedPlace(row: Searchable, query: string): string | undefined {
  const q = norm(query);
  if (q.length < 2 || norm(row.name).startsWith(q)) return undefined;
  const places = row.places ?? [];
  return (
    places.find((p) => norm(p) === q) ??
    places.find((p) => norm(p).startsWith(q)) ??
    places.find((p) => norm(p).includes(q))
  );
}

/** Metro districts: where most people searching for a suburb name mean, when several areas share it. */
const METROS = new Set(UMBRELLAS.filter((u) => u.district && u.rankings).map((u) => u.district));

function score(row: Searchable, q: string): number {
  const name = norm(row.name);
  const old = row.aliases.map((a) => a.replace(/-/g, " "));
  const places = (row.places ?? []).map(norm);
  if (name === q) return 100;
  if (places.includes(q)) return 90; // a suburb or town inside the area (Fresnaye -> Sea Point)
  if (name.startsWith(q)) return 80;
  if (old.some((a) => a.startsWith(q))) return 70; // former names (Grahamstown -> Makhanda)
  if (places.some((p) => p.startsWith(q))) return 65;
  if (name.includes(q)) return 60;
  if (places.some((p) => p.includes(q))) return 40;
  if (norm(row.district).includes(q)) return 30;
  if (norm(row.province).startsWith(q)) return 20;
  return -1;
}

export function searchAreas<T extends Searchable>(rows: readonly T[], query: string, limit = 8): T[] {
  const q = norm(query);
  if (q.length < 2) return [];
  const u = umbrellaFor(q);
  // An umbrella name ranks every area it covers above loose matches; an area that also matches
  // the name itself (Meadowlands takes in "Soweto", Cape Town Central) comes first.
  const U = q.length <= 3 ? 95 : 85;
  const scored: { row: T; score: number }[] = [];
  for (const row of rows) {
    let sc = score(row, q);
    if (u && inUmbrella(u, row)) sc = sc >= 0 ? Math.max(sc + 10, U) : U;
    if (sc >= 0) scored.push({ row, score: sc });
  }
  return scored
    .sort(
      (a, b) =>
        b.score - a.score ||
        Number(METROS.has(b.row.district)) - Number(METROS.has(a.row.district)) ||
        (b.row.population ?? 0) - (a.row.population ?? 0) ||
        a.row.name.localeCompare(b.row.name),
    )
    .slice(0, limit)
    .map((s) => s.row);
}

/** A suburb pilot page (lib/pilots.ts PilotLink), as the search box sees it. */
export interface SuburbPage {
  slug: string;
  name: string;
  precinct: string;
}

/**
 * The suburb pilot page a query names: an exact name first ("Bryanston"), else a name it starts (4+ letters).
 * Search shows it above the areas, and Enter on an exact name goes there (A2: "Bryanston" lands on its page).
 */
export function suburbPageFor(
  pages: readonly SuburbPage[],
  query: string,
): { page: SuburbPage; exact: boolean } | undefined {
  const q = norm(query);
  if (q.length < 2) return undefined;
  const exact = pages.find((p) => norm(p.name) === q);
  if (exact) return { page: exact, exact: true };
  const start = q.length >= 4 ? pages.find((p) => norm(p.name).startsWith(q)) : undefined;
  return start ? { page: start, exact: false } : undefined;
}
