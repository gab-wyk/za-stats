/**
 * Permanent area URLs. Area ids are slugs of SAPS station names, so a renamed station
 * gets a new id; its old id is kept as an alias (data/canonical/aliases.csv, carried into
 * index.json). Every alias gets a forwarding page at each URL the area ever had, so old
 * links, search results and embedded iframes keep working. Unit-tested.
 */

import { METRO_SLUGS } from "./metros";
import { slug } from "./format";

export interface AliasRow {
  id: string;
  aliases?: string[];
}

/** Old id -> current id, for every alias that is not itself a current id. */
export function aliasTargets(index: readonly AliasRow[]): Map<string, string> {
  const live = new Set(index.map((r) => r.id));
  const out = new Map<string, string>();
  for (const r of index)
    for (const a of r.aliases ?? []) if (a && a !== r.id && !live.has(a) && !out.has(a)) out.set(a, r.id);
  return out;
}

/** The pages each area has, relative to area/<id>/. */
export const AREA_SUBPAGES = ["", "embed/", "report/"] as const;

/** Where a once-published id lives now, or null if it no longer resolves. */
export function resolveId(id: string, index: readonly AliasRow[]): string | null {
  if (index.some((r) => r.id === id)) return id;
  return aliasTargets(index).get(id) ?? null;
}

/** The old pages whose query is carried over: /compare/, /finder/, and /place/ with /spots/. */
export type Forward = "compare" | "finder" | "spot";

/** Where an old page's address opens on the map, as a query for the home page ("" is the start). */
export function forwardUrl(kind: Forward, search: string): string {
  const q = new URLSearchParams(search);
  if (kind === "spot") return search;
  if (kind === "compare") {
    const [a, b] = (q.get("ids") ?? "").split(",").filter((id) => /^[a-z0-9-]+$/.test(id));
    if (!a) return "?layer=compare";
    return `?${new URLSearchParams(b ? { area: a, area2: b } : { area: a })}`;
  }
  const [, where, name] = /^(metro|prov):(.+)$/.exec(q.get("in") ?? "") ?? [];
  const to = where === "metro" ? METRO_SLUGS[name!] : name && slug(name);
  return to ? `?g=${to}` : "?all=1";
}
