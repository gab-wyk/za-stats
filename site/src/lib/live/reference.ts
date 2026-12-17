/**
 * The middle value (median) of each live figure around a typical spot where South Africans live,
 * written by scripts/live-reference.mjs. Shown next to a figure as "SA middle", never as a rank.
 */
import data from "./reference.json";

export interface Quartiles {
  p25: number | null;
  p50: number | null;
  p75: number | null;
  n: number;
}

const metrics = (data as { metrics: Record<string, Quartiles> }).metrics;

export const REFERENCE = {
  spots: (data as { spots: number }).spots,
  radiusM: (data as { radiusM: number }).radiusM,
  built: (data as { built: string | null }).built,
};

/** Median of a figure over the reference spots, only for the radius it was computed at (500 m). */
export function middle(key: string, radiusM: number): number | null {
  if (radiusM !== REFERENCE.radiusM) return null;
  const q = metrics[key];
  return q && q.n >= 50 && q.p50 !== null ? q.p50 : null;
}
