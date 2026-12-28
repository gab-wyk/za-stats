/** Plain-language lines for schools, distances and council finances. */
import { num } from "./format";
import { MIN_RATED_SCHOOLS, schoolsGate } from "./scale";
import type { AccessItem, AreaMeta, SchoolsFigures } from "./types";

type SchoolsMeta = NonNullable<AreaMeta["schools"]>;

const n = (v: number) => num(v);

/** May the area's combined matric pass rate be set against the national one? Only past the schools gate. */
export function schoolsComparable(s: SchoolsFigures): boolean {
  const high = (s.secondary ?? 0) + (s.combined ?? 0);
  return high === 0 || schoolsGate({ high, rated: s.matric?.schools ?? 0 });
}

/**
 * What the school figures beside it cannot show: independent schools, how many candidates the pass rate rests on,
 * and South Africa's own rate, which stands beside a precinct's only when most of its high schools have a result.
 */
export function schoolSummary(s: SchoolsFigures, meta: SchoolsMeta | null | undefined): string {
  const parts: string[] = [];
  if (s.independent)
    parts.push(
      s.independent === s.count
        ? `${s.count === 1 ? "It is" : "All are"} independent.`
        : `${n(s.independent)} of the ${n(s.count)} ${s.independent === 1 ? "is" : "are"} independent.`,
    );
  const m = s.matric;
  const high = (s.secondary ?? 0) + (s.combined ?? 0);
  if (m && m.pct !== null && m.schools < MIN_RATED_SCHOOLS) {
    parts.push(`${n(m.wrote ?? 0)} candidates wrote matric.`);
  } else if (m && m.pct !== null && high > 0 && !schoolsGate({ high, rated: m.schools })) {
    // The schools gate (lib/scale.ts): the few public schools with results are not the area's schools,
    // so their pass rate is never set against the national one.
    parts.push(
      `Public matric (NSC) results exist for ${n(m.schools)} of ${n(high)} high schools. Independent schools mostly write the IEB exams, whose results are not published by school, so the pass rate here is not compared with South Africa’s.`,
    );
  } else if (m && m.pct !== null && meta?.national_pass) {
    parts.push(
      `Across South Africa ${num(meta.national_pass)}% passed matric.` +
        (m.good
          ? ` At ${n(m.good)} ${m.good === 1 ? "school" : "schools"} here ${meta.good_pass}% or more did.`
          : ""),
    );
  } else if (m && m.schools) {
    parts.push(`${n(m.wrote ?? 0)} candidates wrote matric, too few for a fair pass rate.`);
  } else if (s.secondary === 0 && s.combined === 0) {
    parts.push("There is no high school in the precinct.");
  }
  return parts.join(" ");
}

export function nearestOf(items: AccessItem[] | null | undefined, key: AccessItem["key"]): AccessItem | null {
  return items?.find((a) => a.key === key) ?? null;
}

export function aroundText(name: string, items: AccessItem[]): string {
  const close = items.filter((a) => a.km <= 5 && a.key !== "coast").map((a) => a.label.toLowerCase());
  if (!close.length)
    return `No passenger train station, hospital, shopping centre, college or beach is within 5 km of the centre of ${name}.`;
  const list = close.length > 1 ? `${close.slice(0, -1).join(", ")} and ${close.at(-1)}` : close[0];
  return `Within 5 km of the centre of ${name}: ${list}.`;
}
