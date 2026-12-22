/** Plain-language lines and key numbers for service delivery, environment, commute and internet. */
import type { AreaMeta, Living, ResidentFigures, SewageQuality, Station, WaterQuality } from "./types";
import type { DistKey } from "./dist";

/** A key figure; dist and v place it among all areas on a chart (components/KeyFigures.astro). */
export type KeyNum = {
  value: string;
  label: string;
  dist?: DistKey;
  v?: number | null;
  /** Plain words shown in place of a chart and rank (F9: "Too few cases to compare reliably with other areas"). */
  note?: string;
};

const n0 = (v: number) => Math.round(v).toLocaleString("en-ZA");
const n1 = (v: number) => v.toLocaleString("en-ZA", { maximumFractionDigits: 1, minimumFractionDigits: 1 });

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

/** "City of Johannesburg" for the metro, "Bushbuckridge municipality", "Alfred Nzo district". */
export function wsaShort(name: string): string {
  return name
    .replace(/\s+Metropolitan Municipality$/i, "")
    .replace(/\s+Local Municipality$/i, " municipality")
    .replace(/\s+District Municipality$/i, " district");
}

export function waterLine(wq: WaterQuality | null | undefined): string {
  if (!wq || wq.blue === null) return "";
  // The score is about managing drinking-water quality; it says nothing about whether the taps run.
  return `${wsaShort(wq.wsa)}, which runs the tap water, scored ${n0(wq.blue)}% for managing drinking-water quality in the government's Blue Drop audit. The audit does not measure water cuts.`;
}

export function sewageLine(sq: SewageQuality | null | undefined): string {
  if (!sq || sq.green === null) return "";
  return `${wsaShort(sq.wsa)}, which runs the sewage works, scored ${n0(sq.green)}% in the government's Green Drop audit of wastewater treatment.`;
}

export function serviceLede(s: Station, _meta: AreaMeta | null): string {
  const r = s.municipality?.residents;
  // Whether the taps run comes first: a good quality score says nothing about cuts.
  const parts = [
    r?.water_cut_48h !== null && r?.water_cut_48h !== undefined
      ? `In ${residentsWhere(r)}, ${n0(r.water_cut_48h)} in 100 households had their water cut for two days or more in a year.`
      : "",
    waterLine(s.municipality?.water_quality),
    sewageLine(s.municipality?.sewage_quality),
  ];
  return parts.filter(Boolean).join(" ");
}

export function serviceNums(s: Station, meta: AreaMeta | null): KeyNum[] {
  const out: KeyNum[] = [];
  const r = s.municipality?.residents;
  if (r?.water_cut_48h !== null && r?.water_cut_48h !== undefined)
    out.push({
      value: `${n0(r.water_cut_48h)}%`,
      label: `${residentsWhere(r).replace(/^the /, "")} (all of it): homes without water for 2+ days in a year`,
      dist: "water-cuts",
      v: r.water_cut_48h,
    });
  const wq = s.municipality?.water_quality;
  if (wq?.blue !== null && wq?.blue !== undefined)
    out.push({
      value: `${n0(wq.blue)}%`,
      label: `${wsaShort(wq.wsa)}: Blue Drop drinking-water quality score, ${meta?.water_quality?.blue_year ?? ""} audit`,
      dist: "blue",
      v: wq.blue,
    });
  const sq = s.municipality?.sewage_quality;
  if (sq?.green !== null && sq?.green !== undefined)
    out.push({
      value: `${n0(sq.green)}%`,
      label: `${wsaShort(sq.wsa)}: Green Drop sewage treatment score, ${meta?.sewage_quality?.audit ?? ""} audit`,
      dist: "green",
      v: sq.green,
    });
  const c = s.living?.clinics;
  if (c?.nearest_km !== null && c?.nearest_km !== undefined)
    out.push({
      value: `${c.nearest_km < 1 ? "<1" : n1(c.nearest_km)} km`,
      label: c.nearest ?? "Nearest mapped clinic",
      dist: "clinic",
      v: c.nearest_km,
    });
  return out.slice(0, 3);
}

/** Air quality in words: the WHO guideline is 5 µg/m³ a year; South Africa's own standard is 20. */
/** Fine particles against the two standards, in words: no "clean" or "polluted" judgement. */
export function airStandard(pm: number): string {
  const sa = pm <= 20 ? "under South Africa's annual limit of 20" : "above South Africa's annual limit of 20";
  const who = pm <= 5 ? "within WHO's guideline of 5" : "above WHO's guideline of 5";
  return `${sa}, ${who}`;
}

export function environmentLede(s: Station, meta: AreaMeta | null): string {
  const l = s.living;
  const parts: string[] = [];
  if (l?.air && meta?.living?.air) {
    const times = l.air.pm25 / meta.living.air.who;
    parts.push(
      `Fine particles in the air average ${n1(l.air.pm25)} µg/m³ a year: ${airStandard(l.air.pm25)}${times >= 1.5 ? ` (${n1(times)} times)` : ""}.`,
    );
  }
  if (l?.flood && meta?.living?.flood) {
    parts.push(
      l.flood.share >= 1
        ? `About ${n0(l.flood.share)}% of the area lies in a 1-in-${meta.living.flood.return_period}-year river flood zone.`
        : "Very little of the area lies in a river flood zone.",
    );
  }
  if (l?.climate) {
    parts.push(
      `Summer days average ${n0(l.climate.summer_high)}°C at the hottest${l.climate.winter_low !== null ? `, winter nights ${n0(l.climate.winter_low)}°C at the coldest` : ""}.`,
    );
  }
  return parts.join(" ");
}

export function environmentNums(s: Station): KeyNum[] {
  const l = s.living;
  const out: KeyNum[] = [];
  if (l?.air)
    out.push({ value: n1(l.air.pm25), label: "PM2.5 µg/m³ (WHO guideline 5)", dist: "pm25", v: l.air.pm25 });
  if (l?.flood)
    out.push({
      value: `${l.flood.share < 1 && l.flood.share > 0 ? "<1" : n0(l.flood.share)}%`,
      label: "Land in a 100-year flood zone",
      dist: "flood",
      v: l.flood.share,
    });
  if (l?.climate)
    out.push({
      value: `${n0(l.climate.summer_high)}°C`,
      label: "Hottest-month average high",
    });
  if (l?.climate?.rain_mm)
    out.push({
      value: `${n0(l.climate.rain_mm)} mm`,
      label: "Rain a year",
    });
  return out.slice(0, 3);
}

/** "25 min", "1 h 40 min". */
export function driveTime(min: number): string {
  if (min < 60) return `${n0(min)} min`;
  const h = Math.floor(min / 60);
  const m = Math.round((min - h * 60) / 5) * 5;
  return m ? `${h} h ${m} min` : `${h} h`;
}

export function commuteLine(l: Living | null | undefined): string {
  const c = l?.commute;
  if (!c?.hub) return "";
  return `${c.hub} is about ${driveTime(c.min)} by car from the main centre of the area, on an empty road.`;
}

export function internetLine(l: Living | null | undefined, meta: AreaMeta | null): string {
  const i = l?.internet;
  if (!i) return "";
  const med = meta?.living?.internet?.median_fixed;
  if (i.fixed_down !== null) {
    const how = med
      ? i.fixed_down >= med * 1.5
        ? "fast"
        : i.fixed_down <= med * 0.6
          ? "slow"
          : "typical"
      : "";
    return `Home internet speed tests here average ${n0(i.fixed_down)} Mbps${how ? `, ${how} for South Africa` : ""}.`;
  }
  if (i.mobile_down !== null) return `Mobile speed tests here average ${n0(i.mobile_down)} Mbps.`;
  return "";
}
