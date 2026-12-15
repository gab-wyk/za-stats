/**
 * What the collapsed "What the numbers say" section (components/AreaAnalysis.astro) may print about murder.
 * Below MURDER_EST_BELOW murders a figure is mostly the province's, so the section gives the count with
 * "too few cases to compare reliably", never a ratio, a smoothed rate or a rank among areas, as the about page
 * promises (judge round 3, J2). The same rule covers each similar area in the peer table, by its own count.
 *
 * Pure: the component renders this, and the truth gate `j2-analysis-murder` checks it.
 */
import { FEW_CASES_NOTE, fewMurders } from "./scale";
import type { Station, StationAnalysis } from "./types";

const cases = (n: number) => `${n} ${n === 1 ? "case" : "cases"}`;
/** "0 cases: too few cases to compare reliably". */
export const fewCasesText = (n: number) => `${cases(n)}: ${FEW_CASES_NOTE}`;

/** A murder cell: the smoothed rate, or (note set, rate null) the count with the plain words. */
export interface MurderCell {
  rate: number | null;
  note: string | null;
}

export interface AnalysisView {
  /** This area's murders in the latest year are fewer than MURDER_EST_BELOW. */
  few: boolean;
  /** The murder row of the per-resident table: rate and range blanked, the count with plain words. */
  rateNote: (key: string, count: number | null) => string | null;
  /** The peer ranks the section prints: never murder when this area has too few. */
  standing: {
    total?: { rank: number; of: number; ratio: number | null };
    murder?: { rank: number; of: number };
  };
  /** Actual against expected: `few` rows give the count with plain words and no ratio or dot. */
  expected: { key: string; few: boolean; actual: number; expected: number | null; ratio: number | null }[];
  /** This area's murder cell in the peer table, then each peer's: a smoothed rate, or the count and the words. */
  ownMurder: MurderCell;
  peerMurder: MurderCell[];
  /** Spatial clusters shown: no murder hotspot from too few cases. */
  clusters: StationAnalysis["clusters"];
}

export function analysisView(s: Station): AnalysisView | null {
  const a = s.analysis;
  if (!a) return null;
  const mRow = a.rates.find((r) => r.key === "murder");
  const few = fewMurders("murder", mRow?.count);
  const st = a.peers?.standing ?? {};
  return {
    few,
    rateNote: (key, count) => (fewMurders(key, count) ? fewCasesText(count!) : null),
    standing: {
      ...(st["total"] ? { total: st["total"] } : {}),
      ...(st["murder"] && !few ? { murder: st["murder"] } : {}),
    },
    expected: a.expected.map((e) => {
      const f = fewMurders(e.key, e.actual);
      return { key: e.key, few: f, actual: e.actual, expected: e.expected, ratio: f ? null : e.ratio };
    }),
    ownMurder:
      few && mRow ? { rate: null, note: fewCasesText(mRow.count) } : { rate: mRow?.eb ?? null, note: null },
    peerMurder: (a.peers?.areas ?? []).map((p) =>
      // A peer without a count never shows a smoothed rate it cannot vouch for.
      p.murder_count === undefined || p.murder_count === null
        ? { rate: null, note: null }
        : fewMurders("murder", p.murder_count)
          ? { rate: null, note: fewCasesText(p.murder_count) }
          : { rate: p.murder_rate, note: null },
    ),
    clusters: a.clusters.filter((c) => !(few && c.key === "murder")),
  };
}
