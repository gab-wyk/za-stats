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

export function schoolSummary(name: string, s: SchoolsFigures, meta: SchoolsMeta | null | undefined): string {
  const parts = [`${name} has ${n(s.count)} ${s.count === 1 ? "school" : "schools"}`];
  if (s.independent) parts[0] += `, ${n(s.independent)} of them independent`;
  parts[0] += ".";
  const m = s.matric;
  const high = (s.secondary ?? 0) + (s.combined ?? 0);
  if (m && m.pct !== null && m.schools < MIN_RATED_SCHOOLS) {
    parts.push(
      `Only ${m.schools === 1 ? "one school" : `${n(m.schools)} schools`} here wrote matric (${n(m.wrote ?? 0)} candidates, ${Math.round(m.pct)}% passed): too few to speak for the precinct.`,
    );
  } else if (m && m.pct !== null && high > 0 && !schoolsGate({ high, rated: m.schools })) {
    // The schools gate (lib/scale.ts): the few public schools with results are not the area's schools,
    // so their pass rate is never set against the national one.
    parts.push(
      `Only ${n(m.schools)} of its ${n(high)} high schools have public matric (NSC) results; independent schools mostly write the IEB, which publishes no school-level results. So the pass rate here is not compared with the national one.`,
    );
  } else if (m && m.pct !== null && meta?.national_pass) {
    const diff = m.pct - meta.national_pass;
    const how = Math.abs(diff) < 2 ? "about the same as" : diff > 0 ? "above" : "below";
    parts.push(
      `Together its matric candidates passed at ${num(m.pct)}%, ${how} the national ${num(meta.national_pass)}%` +
        (m.good
          ? `, and ${n(m.good)} ${m.good === 1 ? "school" : "schools"} passed ${meta.good_pass}% or more.`
          : "."),
    );
  } else if (m && m.schools) {
    parts.push(`Too few matric candidates here (${n(m.wrote ?? 0)}) to compare the pass rate fairly.`);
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
    return `No station, hospital, shopping centre, college or beach is within 5 km of the centre of ${name}.`;
  const list = close.length > 1 ? `${close.slice(0, -1).join(", ")} and ${close.at(-1)}` : close[0];
  return `Within 5 km of the centre of ${name}: ${list}.`;
}
