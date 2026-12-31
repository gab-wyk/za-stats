/** Pure formatting helpers, shared by pages and client scripts. Unit-tested. */

const formats = new Map<number, Intl.NumberFormat>();
const formatOf = (digits: number) => {
  let f = formats.get(digits);
  if (!f)
    formats.set(
      digits,
      (f = new Intl.NumberFormat("en-ZA", { minimumFractionDigits: digits, maximumFractionDigits: digits })),
    );
  return f;
};
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** 1002 -> "1 002", -0.13 -> "−0,13" (a true minus), and never a signed zero. */
export function num(value: number | null | undefined, digits = 0): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "–";
  const text = formatOf(digits).format(Math.abs(digits ? value : Math.round(value)));
  return value < 0 && /[1-9]/.test(text) ? `−${text}` : text;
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

/** When a source is from, as the site writes dates: "Sep 2026", "18 Dec 2026", "Jul–Sep 2026", "1981–2010". */
export function asOf(text: string): string {
  const [, y, m, d] = /^(\d{4})-(\d\d)(?:-(\d\d))?$/.exec(text) ?? [];
  if (y) return `${d ? `${Number(d)} ` : ""}${monthLabel(`${y}-${m}`)}`;
  const [, qy, q] = /^(\d{4})-Q([1-4])$/.exec(text) ?? [];
  if (qy) return monthRange(`${qy}-${Number(q) * 3 - 2}`, `${qy}-${Number(q) * 3}`);
  return text.replace(/^(\d{4})-(\d{4})$/, "$1–$2");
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

/** Position (0-100) of a ratio on a log2 axis from 1/limit to limit. */
export function logPosition(ratio: number | null | undefined, limit = 4): number {
  if (ratio === null || ratio === undefined || !(ratio > 0)) return 0;
  const span = Math.log2(limit);
  return Math.max(0, Math.min(100, ((Math.log2(ratio) + span) / (2 * span)) * 100));
}

/**
 * A ratio bar, in % of its track: from the middle (the SA rate) out to the ratio, on a log scale from ⅛× to 8×.
 * One scale everywhere, so half and double are the same length. `cut` is the end where a bar runs off the scale.
 */
export function ratioSpan(ratio: number): { left: number; width: number; cut: "left" | "right" | null } {
  const at = ratio > 0 ? logPosition(ratio, 8) : 0;
  return {
    left: Math.min(50, at),
    width: Math.abs(at - 50),
    cut: ratio > 8 ? "right" : ratio < 1 / 8 ? "left" : null,
  };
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

/** "rape", "rape and serious assault", "murder, rape and serious assault". */
export const andList = (xs: string[]): string =>
  xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`;

/** A municipal financial year from the year it ends in: 2024 -> "2023/24" (July 2023 to June 2024). */
export const finYear = (end: number | string) => {
  const y = Number(end);
  return Number.isFinite(y) ? `${y - 1}/${String(y).slice(-2)}` : String(end);
};

/** A share in percent: "81%", and "<1%" for what is above nothing but rounds to it. */
export const share = (percent: number) => (percent > 0 && percent < 1 ? "<1%" : `${num(percent)}%`);

/** Kilometres: "480 m", "1,6 km", "24 km". */
export function distance(km: number): string {
  const m = Math.round(km * 100) * 10;
  if (m < 1000) return `${num(m)} m`;
  return `${num(km, km < 9.95 ? 1 : 0)} km`;
}

/** Minutes: "22 min", "2 h 5 min" (to the nearest 5 from an hour up). */
export function duration(min: number): string {
  const whole = Math.max(1, Math.round(min));
  if (whole < 60) return `${whole} min`;
  const five = Math.round(min / 5) * 5;
  const m = five % 60;
  return `${Math.floor(five / 60)} h${m ? ` ${m} min` : ""}`;
}

/** People counted: to the nearest 100, or the nearest 10 below 1 000. */
export const people = (n: number) => num(n < 1000 ? Math.round(n / 10) * 10 : Math.round(n / 100) * 100);
/** People estimated: "About 4 900", the same on every screen. */
export const aboutPeople = (n: number) => (n < 10 ? "Fewer than 10" : `About ${people(n)}`);
