/** Ranked lists of areas per metro and province, from the scorecard. Build-time only. */
import { lowerText, num, slug } from "./format";
import { rankable } from "./scale";
import { allStations, finderRows, getScorecards, shownTrend, type Scorecard } from "./scores";
import { METROS, MIN_RESIDENTS, rank } from "./finder";
import { shownPresets } from "./presets";

export { METROS, MIN_RESIDENTS };
import type { Station } from "./types";

export interface Group {
  slug: string;
  name: string;
  kind: "metro" | "province";
  ids: string[];
}

export function groups(): Group[] {
  const st = [...allStations().values()];
  const metros: Group[] = METROS.map((m) => ({
    slug: m.slug,
    name: m.name,
    kind: "metro",
    ids: st.filter((s) => s.district === m.district).map((s) => s.id),
  }));
  const provinces: Group[] = [...new Set(st.map((s) => s.province))].sort().map((p) => ({
    slug: slug(p),
    name: p,
    kind: "province",
    ids: st.filter((s) => s.province === p).map((s) => s.id),
  }));
  return [...metros, ...provinces];
}

const lowerThan = (pct: number) => `better than ${Math.max(1, Math.min(99, 100 - pct))}% of SA areas`;
const xsa = (c: Scorecard, key: "violent" | "property") => `${c[key]!.word}; ${lowerThan(c[key]!.pct)}`;

export interface Ranked {
  s: Station;
  c: Scorecard;
  value: string;
  /** The visitor caveat (lib/scale.ts visitorText), printed under the row; absent when the area has none. */
  caveat?: string;
}

export interface RankList {
  key: string;
  /** The short name on the list's tab. */
  tab: string;
  title: string;
  blurb: string;
  /** A caveat shown under the list. */
  note?: string;
  rows: Ranked[];
}

/**
 * Areas the crime and everyday-places lists rank: rated, residential (no business districts, ports or
 * airports), 5,000+ residents. The "Best for" lists also take lived-in business districts (findable).
 */
export function rankPool(ids: string[]): { s: Station; c: Scorecard }[] {
  const stations = allStations();
  const cards = getScorecards();
  return ids
    .map((id) => ({ s: stations.get(id)!, c: cards.get(id)! }))
    .filter((x) => x.s && x.c && rankable(x.c.status, x.s.area?.population));
}

export function rankLists(ids: string[], n = 10): RankList[] {
  const stations = allStations();
  const cards = getScorecards();
  const pool = rankPool(ids);
  const take = (
    filter: (x: { s: Station; c: Scorecard }) => boolean,
    sort: (x: { s: Station; c: Scorecard }) => number,
    value: (x: { s: Station; c: Scorecard }) => string,
  ) =>
    pool
      .filter(filter)
      .sort((a, b) => sort(a) - sort(b))
      .slice(0, n)
      .map((x) => {
        const cv = caveat(x.s.id);
        return { ...x, value: value(x), ...(cv ? { caveat: cv } : {}) };
      });
  // Areas whose boundaries changed, or next to a station that opened inside the trend window, are left out of
  // the trend lists: a fall there can be territory handed to the new station.
  const trend = (s: Station) => (s.analysis?.boundary_change ? undefined : shownTrend(s));

  // "Best for" lists rank what the finder ranks (lib/scale.ts findable): residential areas and lived-in
  // business districts, each of the latter with its visitor caveat under it. The crime and everyday-places
  // lists below stay residential only (rankPool): per resident, a business district's crime and places
  // describe its visitors as much as its residents.
  const wanted = new Set(ids);
  const poolRows = finderRows().filter((r) => wanted.has(r.id) && r.ok);
  const caveat = (id: string) => finderRows().find((r) => r.id === id)?.caveat ?? undefined;
  const persona = shownPresets()
    .filter((p) => p.key !== "safety")
    .map((p) => ({
      key: p.key,
      tab: p.label,
      title: `Best for ${lowerText(p.label)}`,
      blurb: `${p.blurb} Ranked by the area finder's ${lowerText(p.label)} preset.`,
      rows: rank(poolRows, p.weights, MIN_RESIDENTS, p.floors)
        .slice(0, n)
        .map((x) => ({
          s: stations.get(x.r.id)!,
          c: cards.get(x.r.id)!,
          value: `${x.m}% match`,
          ...(x.r.caveat ? { caveat: x.r.caveat } : {}),
        })),
    }));

  return [
    ...persona,
    {
      key: "violent",
      tab: "Violent crime",
      title: "Lowest recorded violent crime",
      blurb:
        "Recorded murder, rape, armed robbery, serious assault and carjacking per resident, murder weighted most. Recorded crime is lowest where little is reported, often quiet rural places: read it with the area's own page.",
      rows: take(
        (x) => x.c.violent !== null,
        (x) => x.c.violent!.pct,
        (x) => xsa(x.c, "violent"),
      ),
    },
    {
      key: "property",
      tab: "Break-ins",
      title: "Fewest burglaries and car break-ins reported to police",
      blurb:
        "Often under-reported: people without insurance seldom report a break-in, so a low figure can mean fewer reports, not safer homes. Read it with the violent-crime list. Home burglary and theft from cars per resident.",
      rows: take(
        (x) => x.c.property !== null,
        (x) => x.c.property!.pct,
        (x) => xsa(x.c, "property"),
      ),
    },
    {
      key: "improving",
      tab: "Falling crime",
      title: "Clearest fall in recorded crime",
      blurb: "Clearest ten-year fall in recorded serious crime (a tested trend, not one good year).",
      note: 'Areas next to a police station that opened in the last ten years are left out: a fall there can be territory handed to the new station. "Borderline test": the trend only just passes, so it could change with the next year of figures.',
      rows: take(
        (x) => trend(x.s)?.label === "falling",
        (x) => trend(x.s)?.slope_pct ?? 0,
        // F4: a fall whose test only just passes is marked, so a flip next release is not news.
        (x) =>
          `${num(Math.abs(trend(x.s)?.slope_pct ?? 0), 1)}% a year${trend(x.s)?.fragile ? " (borderline test)" : ""}`,
      ),
    },
    {
      key: "amenities",
      tab: "Everyday places",
      title: "Most everyday places nearby",
      blurb: "Most clinics, shops, transport stops, parks and libraries mapped in and around the area.",
      rows: take(
        (x) => x.c.convenience !== null,
        (x) => -x.c.convenience!.pct,
        (x) =>
          `${x.c.convenience!.word}, better served than ${Math.max(1, Math.min(99, x.c.convenience!.pct))}%`,
      ),
    },
  ];
}
