import type { APIRoute } from "astro";
import { groups } from "../../lib/rankings";
import { allStations, getScorecard } from "../../lib/scores";
import { districtLabel } from "../../lib/scale";

/**
 * Every area, by metro and by province, for the map's "All areas" panel: the same groups and
 * readings as the province and area-table pages, so the map and those pages never disagree.
 */
export const GET: APIRoute = () => {
  const st = allStations();
  const word = (id: string, key: "violent" | "property") => {
    const c = getScorecard(id);
    return (
      c[key]?.word ??
      (c.status.status === "no_data"
        ? "No SAPS figures"
        : c.status.status === "too_small"
          ? "Not rated"
          : null)
    );
  };
  const areas: Record<
    string,
    { n: string; d: string; pop: number | null; v: string | null; p: string | null }
  > = {};
  for (const s of st.values())
    areas[s.id] = {
      n: s.name,
      d: districtLabel(s.district),
      pop: s.area?.population ?? null,
      v: word(s.id, "violent"),
      p: word(s.id, "property"),
    };
  const body = {
    groups: groups().map((g) => ({ slug: g.slug, name: g.name, kind: g.kind, ids: g.ids })),
    areas,
  };
  return new Response(JSON.stringify(body), {
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
};
