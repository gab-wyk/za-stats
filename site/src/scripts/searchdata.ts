/** The search box's list (pages/geo/search.json.ts), loaded once, and the areas in it by id or old id. */
import { url } from "../lib/paths";
import type { SearchArea, SearchData } from "../lib/search";

let cached: Promise<SearchData> | undefined;

export function loadSearchData(): Promise<SearchData> {
  const p =
    cached ??
    fetch(url("geo/search.json")).then((r) => {
      if (!r.ok) throw new Error(`Could not load the place names (HTTP ${r.status})`);
      return r.json() as Promise<SearchData>;
    });
  cached = p;
  // A failed load can be retried on the next call.
  p.catch(() => (cached = undefined));
  return p;
}

export async function findArea(id: string): Promise<SearchArea | undefined> {
  const { areas } = await loadSearchData();
  return areas.find((a) => a.id === id) ?? areas.find((a) => a.aliases.includes(id));
}
