/**
 * The long part of an area's profile: crime year by year and by category, its schools, what is mapped
 * in it, and the places and precincts around it. Built once for both readers of it: the text of the
 * area's page (pages/area/[id].astro) and the "Full profile" in the map's panel
 * (pages/profile/[id].json.ts), so they cannot disagree.
 */
import { getMeta, getStation } from "./data";
import { firstWithData, lowerText, monthRange, num, partyName } from "./format";
import { carNoteText, visitorText } from "./glance";
import { getScorecard } from "./scores";

/** Label, the year before, the latest year. */
export type ProfileRow = [string, number | null, number | null];

export interface AreaProfile {
  id: string;
  name: string;
  /** What to know before reading the crime rates. */
  notes: string[];
  years: { year: string; cases: number | null }[];
  /** The part-year since the last full one, in one sentence. */
  partial: string | null;
  latest: string;
  previous: string;
  categories: { group: string; rows: ProfileRow[] }[];
  schools: { name: string; what: string; learners: number | null; pass: number | null }[];
  schoolYear: string;
  mapped: [string, number][];
  votes: { election: string; turnout: number; party: string; share: number }[];
  /** Named towns and suburbs inside it. */
  places: string[];
  neighbours: { id: string; name: string }[];
}

const cap = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);

export function areaProfile(id: string): AreaProfile {
  const s = getStation(id);
  const meta = getMeta();
  const card = getScorecard(id);
  // The years before a station opened are zeros in the source: no figure, not no crime.
  const opened = s.series.findIndex((v) => v !== null && v > 0);
  const from = Math.max(opened, firstWithData(s.series));
  const p = meta.partial;
  const change = s.partial?.change;
  return {
    id,
    name: s.name,
    notes: [
      ...(card.visitor ? [visitorText(s.name, card.visitor)] : []),
      ...(card.carNote ? [carNoteText(s.name, card.carNote)] : []),
      ...(card.mixed
        ? [
            `${s.name} takes in a town or city centre and ${s.places.filter((x) => x.how === "inside" && x.kind === "suburb").length} suburbs. Its figures are one average over all of them.`,
          ]
        : []),
    ],
    years:
      card.status.status === "no_data"
        ? []
        : meta.years.map((year, i) => ({ year, cases: s.series[i] ?? null })).slice(from),
    partial:
      p && s.partial && s.partial.total !== null && card.status.status !== "no_data"
        ? `${monthRange(p.first_month, p.last_month)}: ${num(s.partial.total)} serious crimes${
            change !== null && change !== undefined && s.partial.previous !== null
              ? `, against ${num(s.partial.previous)} in ${monthRange(p.previous_first_month, p.previous_last_month)}`
              : ""
          }.`
        : null,
    latest: meta.latest_year,
    previous: meta.previous_year ?? "",
    categories: Object.entries(meta.groups)
      .map(([key, group]) => ({
        group,
        rows: meta.categories
          .filter((c) => c.group === key)
          .flatMap((c): ProfileRow[] => {
            const x = s.categories.find((y) => y.key === c.key);
            return x ? [[c.label, s.total_prev === 0 ? null : x.prev, x.count]] : [];
          }),
      }))
      .filter((g) => g.rows.length > 0 && card.status.status !== "no_data"),
    schools: (s.schools?.list ?? []).map((x) => ({
      name: x.name,
      what: `${cap(x.phase)}, ${x.sector}`,
      learners: x.learners ?? null,
      pass: x.pass_pct ?? null,
    })),
    schoolYear: meta.area?.schools?.nsc_year ? String(meta.area.schools.nsc_year) : "",
    // Schools come from the Department of Basic Education list, so OpenStreetMap's count is left out.
    mapped: (meta.area?.amenities?.categories ?? []).flatMap((c): [string, number][] => {
      const n = s.amenities?.counts.find((x) => x.key === c.key);
      return n ? [[c.label, n.in_area]] : [];
    }),
    votes: [...(s.electoral?.results ?? [])].reverse().map((r) => ({
      election: `${r.year} ${lowerText(r.election)}`,
      turnout: r.turnout_pct,
      party: partyName(r.top_party),
      share: r.top_party_share_pct,
    })),
    places: s.places
      .filter((x) => (x.how ?? "inside") === "inside" && x.name.toLowerCase() !== s.name.toLowerCase())
      .map((x) => x.name),
    neighbours: s.neighbours.map((n) => ({ id: n.id, name: n.name })),
  };
}
