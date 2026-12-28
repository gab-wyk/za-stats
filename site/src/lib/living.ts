/** Plain-language lines and key numbers for service delivery, environment, commute and internet. */
import type { AreaMeta, ResidentFigures, Station } from "./types";
import type { DistKey } from "./dist";
import { distance, duration, num, share } from "./format";

/** A key figure; dist and v place it among all areas on a chart (components/KeyFigures.astro). */
export type KeyNum = {
  value: string;
  /** What, where and when on one line. */
  label: string;
  /** The same in two parts, for a row: what it is, and under it where and when. Without them, `label` is the row. */
  what?: string;
  where?: string;
  dist?: DistKey;
  v?: number | null;
  /** Plain words shown in place of a chart and rank ("Too few to compare"). */
  note?: string;
};

const n0 = (v: number) => num(v);

/** "the City of Cape Town" for a metro, "Western Cape" for a province. */
export function residentsWhere(r: ResidentFigures): string {
  return r.level === "metro" ? (r.name.startsWith("City of") ? `the ${r.name}` : r.name) : r.name;
}

/**
 * A council's collection rate, or null when the figure can't be right: below 30% or above 120%
 * of billing means the source mapped the wrong line item. Never clamped.
 */
export function validCollection(f: { collection_rate: number | null } | null | undefined): number | null {
  const c = f?.collection_rate;
  return c === null || c === undefined || !Number.isFinite(c) || c < 30 || c > 120 ? null : c;
}

/** "Johannesburg" for the metro, "Bushbuckridge municipality", "Alfred Nzo district". */
export function wsaShort(name: string): string {
  return (
    name
      .replace(/\s+Metropolitan Municipality$/i, "")
      .replace(/\s+Local Municipality$/i, " municipality")
      .replace(/\s+District Municipality$/i, " district")
      // The Green Drop report's short forms.
      .replace(/\s+MM$/, "")
      .replace(/\s+LM$/, " municipality")
      .replace(/\s+DM$/, " district")
      // Metros that one of the two reports lists as local.
      .replace(/^(Buffalo City|Mangaung) municipality$/, "$1")
      .replace(/^City of /, "")
  );
}

/** What the service figures mean. The figures themselves are in serviceNums: neither repeats the other. */
export function serviceLede(s: Station): string {
  const blue = s.municipality?.water_quality?.blue ?? null;
  const green = s.municipality?.sewage_quality?.green ?? null;
  // The scores are about managing water, not about whether the taps run: that has to be said beside them.
  if (blue !== null && green !== null)
    return "Blue Drop and Green Drop are the government’s audits of how drinking water and sewage are managed. They say nothing about water cuts.";
  if (blue !== null)
    return "Blue Drop is the government’s audit of how drinking water is managed. It says nothing about water cuts.";
  if (green !== null) return "Green Drop is the government’s audit of how sewage is treated.";
  return "";
}

/** "Cape Town", "the Western Cape": the metro or province a survey figure covers, after "all of". */
export const groundOf = (r: ResidentFigures): string =>
  r.level === "metro" ? wsaShort(r.name) : /Cape$|Free State/.test(r.name) ? `the ${r.name}` : r.name;

export function serviceNums(s: Station, meta: AreaMeta | null): KeyNum[] {
  const out: KeyNum[] = [];
  const r = s.municipality?.residents;
  if (r?.water_cut_48h !== null && r?.water_cut_48h !== undefined)
    out.push({
      value: `${n0(r.water_cut_48h)} in 100`,
      label: `Homes without water for two days or more in a year, all of ${groundOf(r)}`,
      what: "Homes without water 2+ days",
      where: `In a year, all of ${groundOf(r)}`,
      dist: "water-cuts",
      v: r.water_cut_48h,
    });
  const wq = s.municipality?.water_quality;
  if (wq?.blue !== null && wq?.blue !== undefined)
    out.push({
      value: `${n0(wq.blue)}%`,
      label: `Drinking-water score, ${wsaShort(wq.wsa)}, ${meta?.water_quality?.blue_year ?? ""} (Blue Drop)`,
      what: "Drinking-water score",
      where: `Blue Drop audit, ${wsaShort(wq.wsa)}, ${meta?.water_quality?.blue_year ?? ""}`,
      dist: "blue",
      v: wq.blue,
    });
  const sq = s.municipality?.sewage_quality;
  if (sq?.green !== null && sq?.green !== undefined) {
    // The two reports spell some authorities differently (Amathole, Amatole): the one above gives the name for both.
    const isDistrict = (n: string) => / district$/.test(n);
    const own = wsaShort(sq.wsa);
    const above = wq?.blue === null || wq?.blue === undefined ? own : wsaShort(wq.wsa);
    const wsa = isDistrict(above) === isDistrict(own) ? above : own;
    out.push({
      value: `${n0(sq.green)}%`,
      label: `Sewage treatment score, ${wsa}, ${meta?.sewage_quality?.audit ?? ""} (Green Drop)`,
      what: "Sewage treatment score",
      where: `Green Drop audit, ${wsa}, ${meta?.sewage_quality?.audit ?? ""}`,
      dist: "green",
      v: sq.green,
    });
  }
  const c = s.living?.clinics;
  if (c?.nearest_km !== null && c?.nearest_km !== undefined)
    out.push({
      value: distance(c.nearest_km),
      label: c.nearest ?? "Nearest mapped clinic",
      ...(c.nearest ? { what: "Nearest mapped clinic", where: c.nearest } : {}),
      dist: "clinic",
      v: c.nearest_km,
    });
  return out.slice(0, 3);
}

/** The climate in a sentence; dust, flood zone and rain are figures of their own (environmentNums). */
export function environmentLede(s: Station): string {
  const c = s.living?.climate;
  if (!c) return "";
  return c.winter_low === null
    ? `In the hottest month, afternoons average ${n0(c.summer_high)} °C.`
    : `In the hottest month, afternoons average ${n0(c.summer_high)} °C; in the coldest, nights average ${n0(c.winter_low)} °C.`;
}

export function environmentNums(s: Station): KeyNum[] {
  const l = s.living;
  const out: KeyNum[] = [];
  if (l?.air)
    out.push({
      value: `${num(l.air.pm25, 1)} µg/m³`,
      label: "Fine dust in the air, yearly average. SA’s limit is 20, the WHO’s guideline 5",
      what: "Fine dust in the air",
      where: "Yearly average. SA limit 20, WHO guideline 5",
      dist: "pm25",
      v: l.air.pm25,
    });
  if (l?.flood)
    out.push({
      value: share(l.flood.share),
      label: "Land that a 1-in-100-year river flood would cover",
      what: "Land in a river flood zone",
      where: "What a 1-in-100-year flood would cover",
      dist: "flood",
      v: l.flood.share,
    });
  if (l?.climate?.rain_mm)
    out.push({
      value: `${n0(l.climate.rain_mm)} mm`,
      label: "Rain a year",
    });
  return out.slice(0, 3);
}

/**
 * Where a precinct's drive starts. The few without a published location (no outline, no pin) were measured from the
 * place of the same name on OpenStreetMap (data/canonical/commute.csv and places.csv).
 */
export const driveFrom = (s: Station): string =>
  s.lat === null ? `the place called ${s.name} on OpenStreetMap` : "the precinct’s centre";

/** "25 min", "1 h 40 min". */
export const driveTime = duration;
