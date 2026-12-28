/**
 * Sprint 2 gates (Sprint 1 judge follow-ups F1-F6), checked over the real generated data and on pure
 * functions. Each block names the follow-up it enforces. Data blocks skip when the data has not been built
 * (CI builds it first; gates.test.ts fails in CI if it is missing).
 */
import { describe, expect, it } from "vitest";
import { firstWithData } from "../src/lib/format";
import { carNote, type CrimeRatio } from "../src/lib/scale";
import { verdict as writeVerdict, type VerdictFacts } from "../src/lib/verdict";

const r = (key: string, ratio: number, count: number | null = 50): CrimeRatio => ({
  key,
  label: key,
  ratio,
  count,
});

describe("F2 theft-from-cars note: the rule", () => {
  const base = { nonres: null, lightPct: 50, densityPct: 90 };
  // Point, Durban: theft from cars 9.9x, murder 2.5x, home burglary 0.4x. Contrast 3.98 < 4: no caveat.
  const point = [r("theft-from-motor-vehicle", 9.9), r("murder", 2.49), r("burglary-residential", 0.41)];
  it("applies to a town centre that misses the visitor caveat", () => {
    expect(carNote({ ...base, ratios: point })).toEqual({ ratio: 9.9, against: [point[1]] });
    // Under 10 cases a crime is not among those measured.
    const few = [point[0]!, r("murder", 2.49, 9)];
    expect(carNote({ ...base, ratios: few })).toEqual({ ratio: 9.9, against: [] });
  });
  it("never applies where the visitor caveat already does, below 5x, on few cases, or where another crime is higher", () => {
    expect(carNote({ ...base, ratios: [r("theft-from-motor-vehicle", 35), r("murder", 0.4)] })).toBeNull();
    expect(carNote({ ...base, ratios: [r("theft-from-motor-vehicle", 4.9), r("murder", 2)] })).toBeNull();
    expect(carNote({ ...base, ratios: [r("theft-from-motor-vehicle", 9, 9), r("murder", 3)] })).toBeNull();
    expect(
      carNote({ ...base, ratios: [r("theft-from-motor-vehicle", 6), r("murder", 3), r("carjacking", 7)] }),
    ).toBeNull();
  });
});

describe("F3 charts start at their first figure", () => {
  it("skips the empty years before 2015/16", () => {
    expect(firstWithData([null, null, 3, 4], [null, 1, 2, 3])).toBe(1);
    expect(firstWithData([null, null, 3, 4])).toBe(2);
    expect(firstWithData([null, null], [])).toBe(0);
  });
});

describe("F6 murder on one basis", () => {
  const facts = (count: number, rate: number): VerdictFacts =>
    ({
      name: "Testville",
      status: "ok",
      nonres: null,
      population: 54_000,
      total: 1000,
      year: "2025/26",
      neighbourName: null,
      violent: null,
      property: null,
      standout: { crime: "murder", rate, national: 37.2, count, year: "2025/26" },
      mixedSuburbs: null,
      trend: null,
      schools: null,
      amenities: null,
      commute: null,
      council: null,
    }) as unknown as VerdictFacts;
  it("compares nothing under 10 cases, not even with the count the SA rate implies", () => {
    expect(writeVerdict(facts(1, 2.1))).toMatch(/yet\. 1 murder was recorded in Testville in 2025\/26\.$/);
    expect(writeVerdict(facts(0, 0))).toMatch(/yet\. No murders were recorded in Testville in 2025\/26\.$/);
    expect(writeVerdict(facts(9, 80))).not.toMatch(/SA rate|×/);
    // Beside the rows, which give the count: nothing.
    expect(writeVerdict(facts(1, 2.1), ["rates"])).toMatch(/yet\.$/);
  });
  it("gives the multiple from 10 cases", () => {
    expect(writeVerdict(facts(10, 14.9))).toMatch(/Murder in Testville is 0,4× the SA rate \(10 cases/);
  });
});

// The Sprint 2 data gates (F1-F6, the suburb pilot) live in src/lib/truthgates.ts with the Sprint 1 gates, and
// run in tests/gates.test.ts and in the branding switch; tests/killswitch.test.ts proves each can fail.

describe("suburb pilot words (lib/pilots.ts)", async () => {
  const { pilotH1, pilotLead, pilotSchoolsLine, PILOT_BANNED } = await import("../src/lib/pilots");
  it("leads with the precinct, says the figures are the whole police precinct's, and never says safe", () => {
    expect(pilotH1({ name: "Bryanston" }, "Randburg")).toBe(
      "Bryanston: crime for the Randburg police precinct",
    );
    const lead = pilotLead({ name: "Bryanston" }, "Randburg");
    expect(lead.split(". ")[0]).toMatch(/Randburg police precinct/);
    expect(lead).toMatch(/for the whole Randburg police precinct, not for Bryanston alone/);
    expect(PILOT_BANNED.test("Is Bryanston safe?")).toBe(true);
    expect(PILOT_BANNED.test(pilotH1({ name: "Bryanston" }, "Randburg"))).toBe(false);
  });
  it("names every police precinct a suburb spans, with its share (Red Team Sprint 2, minor 1)", async () => {
    const { pilotSpans } = await import("../src/lib/pilots");
    const names: Record<string, string> = {
      randburg: "Randburg",
      sandton: "Sandton",
      douglasdale: "Douglasdale",
    };
    const spans = [
      { id: "randburg", share: 0.81 },
      { id: "sandton", share: 0.11 },
      { id: "douglasdale", share: 0.08 },
    ];
    expect(pilotSpans({ name: "Bryanston", spans }, (id) => names[id]!)).toBe(
      "Bryanston spans more than one police precinct: the ground its mapped places cover is mostly in the Randburg police precinct (81%), with parts in Sandton (11%) and Douglasdale (8%). Crime in those parts is counted by those stations.",
    );
    expect(pilotSpans({ name: "Rivonia", spans: [{ id: "sandton", share: 1 }] }, (id) => id)).toBeNull();
  });
  it("applies the schools gate to the suburb's own high schools", () => {
    const p = (high: number, rated: number) =>
      ({ name: "X", schools_near: { high, rated, km: 3 } }) as Parameters<typeof pilotSchoolsLine>[0];
    expect(pilotSchoolsLine(p(9, 2))).toMatch(/not rated/);
    expect(pilotSchoolsLine(p(4, 2))).toMatch(/not rated/);
    expect(pilotSchoolsLine(p(5, 3))).not.toMatch(/not rated|national/);
  });
});

describe("WhatsApp share link (lib/share.ts)", async () => {
  const { whatsappHref } = await import("../src/lib/share");
  it("carries only the page address and a fixed text", () => {
    const h = whatsappHref(
      "Douglasdale: crime, schools and services",
      "https://example.org/area/douglasdale/",
    );
    expect(h).toBe(
      "https://wa.me/?text=Douglasdale%3A%20crime%2C%20schools%20and%20services%3A%20https%3A%2F%2Fexample.org%2Farea%2Fdouglasdale%2F",
    );
  });
});
