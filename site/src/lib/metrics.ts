/**
 * The measures an area map can be coloured by. Pure data, no DOM: the map
 * components import it at build time to render the measure picker, and
 * scripts/areamap.ts uses it in the browser.
 */
import type { AreaProps } from "./types";
import { lowerText } from "./format";

export type MetricKey =
  "rate" | "excess" | "cluster" | "tier" | "lights" | "density" | "amenities" | "turnout";

export type MetricGroup = "Safety" | "Living";

export interface MetricInfo {
  key: MetricKey;
  label: string;
  group: MetricGroup;
  /** One sentence under the picker: what the colours mean. */
  blurb: string;
  /** CSS custom property holding the colours, light to dark ("" for categorical measures). */
  ramp: string;
  /** How the classes are drawn. */
  scale: "percentile" | "quintile" | "ratio" | "category";
  /** Unit for class breaks (quintile measures). */
  unit?: string;
}

export const METRIC_LIST: MetricInfo[] = [
  {
    key: "rate",
    label: "Crime per resident",
    group: "Safety",
    blurb:
      "Serious crime per resident, smoothed where few people live. Each colour is a fifth of all precincts.",
    ramp: "--ramp-crime",
    scale: "percentile",
  },
  {
    key: "excess",
    label: "Crime vs expected",
    group: "Safety",
    blurb:
      "Serious crime against what a model expects for precincts with the same people, density, lights and amenities.",
    ramp: "--ramp-diverging",
    scale: "ratio",
  },
  {
    key: "cluster",
    label: "Crime clusters",
    group: "Safety",
    blurb:
      "Precincts whose crime rate clusters with their neighbours' (local Moran's I, 999 permutations, p < 0.05).",
    ramp: "--ramp-cluster",
    scale: "category",
  },
  {
    key: "lights",
    label: "Light at night",
    group: "Living",
    blurb:
      "How bright the precinct is at night, seen from space (SUPR-NTL). It shows how built-up a place is, not how safe.",
    ramp: "--ramp-lights",
    scale: "percentile",
  },
  {
    key: "density",
    label: "Population density",
    group: "Living",
    blurb: "Residents per km² from Census 2022. Each colour is a fifth of all precincts.",
    ramp: "--ramp-density",
    scale: "quintile",
    unit: "per km²",
  },
  {
    key: "amenities",
    label: "Amenities",
    group: "Living",
    blurb: "Schools, clinics, shops, transport stops and parks mapped in OpenStreetMap inside the precinct.",
    ramp: "--ramp-amenities",
    scale: "quintile",
    unit: "places",
  },
  {
    key: "turnout",
    label: "Voter turnout",
    group: "Living",
    blurb: "Turnout in the latest local-government ward vote. Each colour is a fifth of all precincts.",
    ramp: "--ramp-turnout",
    scale: "quintile",
    unit: "%",
  },
];

/**
 * The retired Low-to-Critical "safety tier" is kept only so old map links still parse; it is not
 * offered anywhere. The site has one safety scale: the area page's ratings.
 */
export const METRICS = Object.fromEntries(METRIC_LIST.map((m) => [m.key, m])) as Record<
  MetricKey,
  MetricInfo
>;

export const TIERS = ["low", "moderate", "elevated", "high", "critical"] as const;
export const TIER_NAMES: Record<string, string> = {
  low: "Low",
  moderate: "Moderate",
  elevated: "Elevated",
  high: "High",
  critical: "Critical",
};

export const CLUSTERS = ["hot", "high-outlier", "low-outlier", "cold"] as const;
export const CLUSTER_NAMES: Record<string, string> = {
  hot: "High, with high neighbours",
  "high-outlier": "High outlier",
  "low-outlier": "Low outlier",
  cold: "Low, with low neighbours",
};
const CLUSTER_TEXT: Record<string, string> = {
  hot: "High recorded crime, as in the precincts around it",
  "high-outlier": "High crime among low-crime neighbours",
  "low-outlier": "Low crime among high-crime neighbours",
  cold: "Low recorded crime, as in the precincts around it",
};

const fmt = new Intl.NumberFormat("en-ZA");

/** Whether an area has a figure for the measure. */
export function hasValue(p: AreaProps, k: MetricKey): boolean {
  if (k === "tier") return p.tier !== "none";
  if (k === "cluster") return Boolean(p.cluster) && p.cluster !== "none";
  if (k === "excess") return p.excess > -50;
  return (p[k] as number) >= 0;
}

/** Short value for a tooltip, e.g. "1,240 per km²" or "Top 12%". */
export function shortValue(p: AreaProps, k: MetricKey): string {
  if (!hasValue(p, k)) return k === "cluster" ? "No significant cluster" : "No figure";
  switch (k) {
    case "rate":
    case "lights": {
      const v = p[k];
      return v >= 50 ? `Top ${Math.max(1, 100 - v)}%` : `Bottom ${Math.max(1, v)}%`;
    }
    case "excess": {
      const r = 2 ** p.excess;
      if (r >= 0.8 && r <= 1.25) return `${r.toFixed(2)}× expected (in line)`;
      return `${r.toFixed(r >= 10 ? 0 : 1)}× expected`;
    }
    case "cluster":
      return CLUSTER_NAMES[p.cluster] ?? "";
    case "tier":
      return `${TIER_NAMES[p.tier] ?? p.tier} tier`;
    case "density":
      return `${fmt.format(p.density)} per km²`;
    case "amenities":
      return `${fmt.format(p.amenities)} mapped places`;
    case "turnout":
      return `${p.turnout.toFixed(1)}% (${p.turnout_year})`;
  }
}

/** A full sentence about one area's value. */
export function describe(p: AreaProps, k: MetricKey): string {
  if (!hasValue(p, k))
    return k === "cluster"
      ? "Not part of a significant crime cluster"
      : `No ${lowerText(METRICS[k].label)} figure`;
  switch (k) {
    case "rate":
      return `More serious crime per resident than ${p.rate}% of precincts`;
    case "lights":
      return `Brighter at night than ${p.lights}% of precincts`;
    case "excess":
      return `${(2 ** p.excess).toFixed(1)}× the serious crime expected for a precinct like it`;
    case "cluster":
      return CLUSTER_TEXT[p.cluster] ?? "";
    case "tier":
      return `Safety tier: ${TIER_NAMES[p.tier] ?? p.tier}`;
    case "density":
      return `${fmt.format(p.density)} people per km²`;
    case "amenities":
      return `${fmt.format(p.amenities)} mapped amenities`;
    case "turnout":
      return `${p.turnout.toFixed(1)}% turnout in the ${p.turnout_year} ward vote`;
  }
}

/** Upper bounds of the lower four fifths of the values that exist. */
export function quintileBreaks(values: number[]): number[] {
  const v = values.filter((x) => x >= 0).sort((a, b) => a - b);
  if (v.length < 5) return [];
  return [0.2, 0.4, 0.6, 0.8].map((q) => v[Math.min(v.length - 1, Math.floor(q * v.length))] as number);
}

/** Round a class break to two significant figures so legends read cleanly. */
export function niceBreak(x: number): number {
  if (x <= 0) return 0;
  if (x < 10) return Math.round(x * 10) / 10;
  const mag = 10 ** (Math.floor(Math.log10(x)) - 1);
  return Math.round(x / mag) * mag;
}

/** log2 ratio class edges for "Crime vs expected": ½×, 0.8×, 1.25×, 2×. */
export const RATIO_BREAKS = [-1, -0.32, 0.32, 1];
export const RATIO_LABELS = ["½×", "0.8×", "1.25×", "2×"];

/** Class index (0-4) of an area for a graduated measure, or -1. */
export function classOf(p: AreaProps, k: MetricKey, breaks: number[]): number {
  if (!hasValue(p, k)) return -1;
  const v = p[k] as number;
  let i = 0;
  while (i < breaks.length && v >= (breaks[i] as number)) i++;
  return i;
}
