import { describe, expect, it } from "vitest";
import { verdict, type VerdictFacts } from "../src/lib/verdict";

const base: VerdictFacts = {
  name: "Testville",
  status: "ok",
  nonres: null,
  population: 24000,
  violent: { word: "Below the SA rate", tone: "good" },
  property: {
    word: "Well above the SA rate",
    tone: "poor",
    ratios: [
      { key: "burglary-residential", label: "home burglary", ratio: 1.9, count: 300 },
      { key: "theft-from-motor-vehicle", label: "theft from cars", ratio: 35.2, count: 3000 },
    ],
  },
};

describe("verdict", () => {
  it("never calls break-ins high: home burglary and theft from cars are named separately (judge gate)", () => {
    const v = verdict({
      ...base,
      property: {
        word: "Well above the SA rate",
        tone: "poor",
        ratios: [
          { key: "burglary-residential", label: "home burglary", ratio: 0.53, count: 120 },
          { key: "theft-from-motor-vehicle", label: "theft from cars", ratio: 8.3, count: 900 },
        ],
      },
    });
    expect(v).not.toMatch(/(high|very high)[^.]*break-ins|break-ins[^.]*(high|very high)/i);
    expect(v).toContain("home burglary is 0,5× the SA rate and theft from cars 8,3× the SA rate");
  });

  it("leads with safety, naming the area, and contrasts the two kinds of crime", () => {
    expect(verdict(base)).toBe(
      "Recorded violent crime in Testville is below the SA rate per resident; home burglary is 1,9× the SA rate and 3\u00a0000 thefts from cars were recorded (35× the SA rate per resident).",
    );
  });

  it("adds the standout crime with its numbers", () => {
    const v = verdict({
      ...base,
      violent: { word: "Above the SA rate", tone: "poor" },
      property: {
        word: "Below the SA rate",
        tone: "good",
        ratios: [
          { key: "burglary-residential", label: "home burglary", ratio: 0.5, count: 40 },
          { key: "theft-from-motor-vehicle", label: "theft from cars", ratio: 0.7, count: 50 },
        ],
      },
      standout: { crime: "armed robbery", rate: 521, national: 195, count: 120, year: "2025/26" },
    });
    expect(v).toContain("Armed robbery stands out at 521 per 100 000 residents (120 cases in 2025/26)");
    expect(v).toContain("home burglary is 0,5× the SA rate and theft from cars 0,7× the SA rate");
  });

  it("never claims anything for areas without figures or with too few residents", () => {
    expect(verdict({ ...base, status: "no_data", neighbourName: "Harding" })).toBe(
      "SAPS publishes no crime figures for Testville, so this page gives it no safety rating. Crime here is probably recorded at Harding.",
    );
    const small = verdict({ ...base, status: "too_small", population: 18 });
    expect(small).toContain("About 20 people live in Testville");
    expect(small).not.toMatch(/violent|break-ins/i);
  });

  it("puts the visitor caveat first for business districts", () => {
    expect(verdict({ ...base, nonres: "cbd" })).toMatch(/^Testville is a business district: far more people/);
  });

  it("picks only clearly unusual extras, at most two, and never the old template", () => {
    const v = verdict({
      ...base,
      schools: { rank: 10, pass: 70, n: 5, year: 2024 },
      amenities: { pct: 95, total: 300, hospitalKm: 2 },
      commute: { hub: "Cape Town CBD", text: "6 min", min: 6 },
      council: { muni: "City of Test", code: "unqualified", year: 2024 },
    });
    expect(v).toContain("70% of matric candidates at Testville's 5 schools passed in 2024");
    expect(v).toContain("everyday places are mapped in OpenStreetMap in Testville");
    expect(v).not.toContain("Cape Town CBD"); // third-strongest: dropped
    expect(v).not.toMatch(/busy at night|well served by shops, schools/);
  });

  it("never praises schools when the schools rating is low", () => {
    const v = verdict({ ...base, schools: { rank: 5, pass: 60, n: 4, year: 2024 } });
    // Figures, never a judgement word about the schools.
    expect(v).not.toMatch(/\b(strong|weak)\b/);
    expect(v).toContain("60% of matric candidates");
  });

  it("reports a zero-count standout as no recorded cases, not a smoothed rate", () => {
    const v = verdict({
      ...base,
      standout: { crime: "murder", rate: 5.2, national: 37.2, count: 0, year: "2025/26" },
    });
    expect(v).toContain("No murders were recorded in Testville in 2025/26");
  });
});
