/**
 * Wording for the live "around this spot" figures. Figures with their source and date only: no
 * verdict words ("walkable", "lively", "green") and no scores, per the credibility rules.
 * Unit-tested in tests/live.test.ts.
 */

import { num } from "../format";

/** 43 -> "40 m", 1234 -> "1,2 km". Rounded to what the data can support. */
export function distanceLabel(m: number): string {
  if (!Number.isFinite(m)) return "–";
  if (m < 1000) return `${Math.max(10, Math.round(m / 10) * 10)} m`;
  return `${num(m / 1000, 1)} km`;
}

/** 500 -> "500 m", 1000 -> "1 km". */
export function radiusLabel(m: number): string {
  return m >= 1000 ? `${num(m / 1000, m % 1000 ? 1 : 0)} km` : `${m} m`;
}

/** 0.2384 -> "24%"; tiny but non-zero shares read "under 1%". */
export function shareLabel(s: number): string {
  if (!Number.isFinite(s) || s <= 0) return "0%";
  if (s < 0.01) return "under 1%";
  return `${num(s * 100, 0)}%`;
}

/** Bytes read from S3 -> "3,1 MB". */
export function bytesLabel(b: number): string {
  if (b < 1e6) return `${num(Math.max(1, b / 1e3), 0)} kB`;
  return `${num(b / 1e6, 1)} MB`;
}

const SOURCE_NAMES: Record<string, string> = {
  OpenStreetMap: "OpenStreetMap volunteers",
  "Google Open Buildings": "Google Open Buildings (machine-traced)",
  "Microsoft ML Buildings": "Microsoft (machine-traced)",
  "Esri Community Maps": "Esri Community Maps",
};

/** [{source: "OpenStreetMap", share: 0.97}, ...] -> "OpenStreetMap volunteers 97%, ...". */
export function sourcesLabel(sources: { source: string; share: number }[]): string {
  return sources
    .filter((s) => s.share > 0)
    .map((s) => `${SOURCE_NAMES[s.source] ?? s.source} ${shareLabel(s.share)}`)
    .join(", ");
}

/** 1 -> "1 listed place", 416 -> "416 listed places". */
export function plural(n: number, one: string, many: string): string {
  return `${num(n)} ${n === 1 ? one : many}`;
}

/** People estimates, rounded to what a modelled figure supports: 6 507 -> "6 500", 64 -> "60", 0.4 -> "0". */
export function peopleLabel(n: number): string {
  if (!Number.isFinite(n) || n < 0.5) return "0";
  const digits = Math.floor(Math.log10(n)) + 1;
  const step = 10 ** Math.max(0, digits - 2);
  return num(Math.round(n / step) * step);
}
