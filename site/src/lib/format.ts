/** Pure formatting helpers, shared by pages and client scripts. Unit-tested. */

const nf = new Intl.NumberFormat("en-ZA");
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function num(value: number | null | undefined, digits = 0): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "–";
  return digits
    ? new Intl.NumberFormat("en-ZA", { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(
        value,
      )
    : nf.format(Math.round(value));
}

/** 0.1234 -> "+12,3%" (South African decimal comma, like every other number on the site); null -> "–". */
export function pct(change: number | null | undefined, digits = 1): string {
  if (change === null || change === undefined || !Number.isFinite(change)) return "–";
  const v = num(Math.abs(change * 100), digits);
  return `${change > 0 ? "+" : change < 0 ? "−" : ""}${v}%`;
}

export type Direction = "up" | "down" | "flat" | "none";

/** Direction of a change, with a dead band so tiny moves read as "flat". */
export function direction(change: number | null | undefined, deadBand = 0.02): Direction {
  if (change === null || change === undefined || !Number.isFinite(change)) return "none";
  if (Math.abs(change) < deadBand) return "flat";
  return change > 0 ? "up" : "down";
}

/** "2025-04" -> "Apr 2025". */
export function monthLabel(period: string): string {
  const [y, m] = period.split("-");
  return `${MONTHS[Number(m) - 1]} ${y}`;
}

/** "2025-04".."2025-09" -> "Apr–Sep 2025"; spans years when needed. */
export function monthRange(first: string, last: string): string {
  const [fy, fm] = first.split("-");
  const [ly, lm] = last.split("-");
  const a = MONTHS[Number(fm) - 1];
  const b = MONTHS[Number(lm) - 1];
  return fy === ly ? `${a}–${b} ${ly}` : `${a} ${fy}–${b} ${ly}`;
}

export function ordinal(n: number): string {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] ?? s[v] ?? s[0]}`;
}

export function slug(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

/** "king-william-s-town" -> "King William S Town"; used for former station names. */
export function titleCase(id: string): string {
  return id
    .split("-")
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

/** p-value in words a reader can scan: "p < 0.001", "p = 0.03". */
export function pValue(p: number | null | undefined): string {
  if (p === null || p === undefined || !Number.isFinite(p)) return "–";
  if (p <= 0.001) return `p ≤ ${num(0.001, 3)}`;
  return `p = ${num(p, p < 0.01 ? 3 : 2)}`;
}

/** 2.345 -> "2.3×"; small ratios keep two decimals. */
export function times(ratio: number | null | undefined): string {
  if (ratio === null || ratio === undefined || !Number.isFinite(ratio)) return "–";
  return `${num(ratio, ratio < 0.1 ? 2 : 1)}×`;
}

/** Position (0-100) of a ratio on a log2 axis from 1/limit to limit. */
export function logPosition(ratio: number | null | undefined, limit = 4): number {
  if (ratio === null || ratio === undefined || !(ratio > 0)) return 0;
  const span = Math.log2(limit);
  return Math.max(0, Math.min(100, ((Math.log2(ratio) + span) / (2 * span)) * 100));
}

/**
 * Index of the first year with a figure in any of the series (0 when all are empty). Charts and their
 * captions start there, not at the first year of the table: the headline total leaves out commercial crime,
 * which SAPS split out only from 2015/16, so "2008/09 to 2025/26" over seven empty years misstates the span.
 */
export function firstWithData(...series: (number | null | undefined)[][]): number {
  const firsts = series.map((xs) => xs.findIndex((v) => v !== null && v !== undefined)).filter((i) => i >= 0);
  return firsts.length ? Math.min(...firsts) : 0;
}

/** A party as IEC files name it: "Vryheidsfront Plus | Freedom Front Plus" reads as its English name. */
export const partyName = (p: string) => (p.includes("|") ? p.split("|").at(-1)!.trim() : p.trim());

/**
 * Lower-cases a phrase for use mid-sentence but keeps acronyms: "Better than 61% of SA areas" becomes
 * "better than 61% of SA areas", never "sa areas".
 */
export const lowerText = (s: string) =>
  s.replace(/[A-Za-zÀ-ÿ]+/g, (w) => (/^[A-Z]{2,}$/.test(w) ? w : w.toLowerCase()));

/** A municipal financial year from the year it ends in: 2024 -> "2023-24" (July 2023 to June 2024). */
export const finYear = (end: number | string) => {
  const y = Number(end);
  return Number.isFinite(y) ? `${y - 1}-${String(y).slice(-2)}` : String(end);
};
