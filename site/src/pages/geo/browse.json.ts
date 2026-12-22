import type { APIRoute } from "astro";
import { groups } from "../../lib/rankings";
import { allStations, getScorecard } from "../../lib/scores";
import { districtLabel, MIN_CASES_FOR_RATIO, ratioText } from "../../lib/scale";

/**
 * Every police precinct, by metro and by province, for the map's "All precincts" panel, in the same words
 * as the precinct's own pages.
 */
export const GET: APIRoute = () => {
  const st = allStations();
  const violent = (id: string) => {
    const c = getScorecard(id);
    return (
      c.violent?.word ??
      (c.status.status === "no_data"
        ? "No SAPS figures"
        : c.status.status === "too_small"
          ? "Not rated"
          : null)
    );
  };
  /** Home burglary and theft from cars, each on its own: never one reading for the two. */
  const property = (id: string) => {
    const r = (getScorecard(id).property?.ratios ?? []).filter(
      (x) => x.count === null || x.count >= MIN_CASES_FOR_RATIO,
    );
    const text = r.map((x) => `${x.label} ${ratioText(x.ratio)}`).join(", ");
    return text ? `${text[0]!.toUpperCase()}${text.slice(1)} the SA rate` : null;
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
      v: violent(s.id),
      p: property(s.id),
    };
  const body = {
    groups: groups().map((g) => ({ slug: g.slug, name: g.name, kind: g.kind, ids: g.ids })),
    areas,
  };
  return new Response(JSON.stringify(body), {
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
};
