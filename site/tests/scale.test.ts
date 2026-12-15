import { describe, expect, it } from "vitest";
import {
  aboutHeadline,
  fewMurders,
  headlineWord,
  homeCrimeHigh,
  visitorText,
  betterShare,
  crimeShare,
  bandLevel,
  bandTone,
  bandWord,
  propertyNote,
  quintileTone,
  quintileWord,
  ratioText,
  schoolsGate,
  violentNote,
  visitorReason,
  xsaBand,
  displayName,
  districtLabel,
  fifth,
  rankable,
  findable,
  LIVED_IN_DENSITY_PCT,
  schoolWord,
  statusOf,
} from "../src/lib/scale";

describe("the one rating scale", () => {
  it("names crime fifths and their tones", () => {
    expect([5, 25, 50, 70, 95].map(quintileWord)).toEqual([
      "Very low",
      "Low",
      "Average",
      "High",
      "Very high",
    ]);
    expect([5, 45, 95].map(quintileTone)).toEqual(["good", "fair", "poor"]);
    expect([0, 19, 20, 99, 100].map(fifth)).toEqual([0, 0, 1, 4, 4]);
    expect(schoolWord(85)).toBe("Very good");
  });

  it("says crime the same way as every reading, 'better/worse than', never 0% or 100%", () => {
    expect(crimeShare(94)).toBe("Worse than 94% of areas");
    expect(crimeShare(18)).toBe("Better than 82% of areas");
    expect(crimeShare(100)).toBe("Worse than 99% of areas");
    expect(crimeShare(0)).toBe("Better than 99% of areas");
    expect(betterShare(0, "councils")).toBe("Worse than 99% of councils");
  });
});

describe("statusOf: the data contract with defaults", () => {
  it("uses the pipeline's fields when present", () => {
    expect(statusOf({ data_status: "too_small", nonresidential: "cbd", neighbour: "x" })).toEqual({
      status: "too_small",
      nonres: "cbd",
      neighbour: "x",
    });
  });
  it("falls back: all-zero or missing series is no data, never zero crime", () => {
    expect(statusOf({ total: 0, series: [0, 0, null] }).status).toBe("no_data");
    expect(statusOf({ total: null, series: [] }).status).toBe("no_data");
    expect(statusOf({ total: 8, series: [5, 8], population: 18 }).status).toBe("too_small");
    expect(statusOf({ total: 800, series: [5, 8], population: 20000 })).toEqual({
      status: "ok",
      nonres: null,
      neighbour: null,
    });
  });
  it("ranks only rated, residential areas with 5,000+ residents", () => {
    const ok = { status: "ok" as const, nonres: null, neighbour: null };
    expect(rankable(ok, 6000)).toBe(true);
    expect(rankable(ok, 4000)).toBe(false);
    expect(rankable({ ...ok, nonres: "cbd" }, 40000)).toBe(false);
    expect(rankable({ ...ok, status: "no_data" }, 40000)).toBe(false);
  });
  it("finds lived-in business districts too, never harbours or airports (findable)", () => {
    const ok = { status: "ok" as const, nonres: null, neighbour: null };
    expect(findable(ok, 6000, 10)).toBe(true);
    expect(findable(ok, 4000, 90)).toBe(false);
    // Sandton: 53 010 residents, density at the 77th percentile.
    expect(findable({ ...ok, nonres: "commercial" }, 53010, 77)).toBe(true);
    expect(findable({ ...ok, nonres: "cbd" }, 37765, 89)).toBe(true);
    // At the median it is in; below it, or with no density figure, out.
    expect(findable({ ...ok, nonres: "cbd" }, 37765, LIVED_IN_DENSITY_PCT)).toBe(true);
    expect(findable({ ...ok, nonres: "cbd" }, 37765, LIVED_IN_DENSITY_PCT - 1)).toBe(false);
    expect(findable({ ...ok, nonres: "commercial" }, 37765, null)).toBe(false);
    // Too few residents, harbours and airports, unrated: out, however dense.
    expect(findable({ ...ok, nonres: "commercial" }, 4999, 90)).toBe(false);
    expect(findable({ ...ok, nonres: "port" }, 60000, 90)).toBe(false);
    expect(findable({ ...ok, nonres: "airport" }, 60000, 90)).toBe(false);
    expect(findable({ ...ok, status: "too_small", nonres: "cbd" }, 60000, 90)).toBe(false);
  });
});

describe("display names", () => {
  it("fixes raw SAPS names", () => {
    expect(displayName("int-airp-king-shaka", "Int Airp King Shaka")).toBe(
      "King Shaka International Airport",
    );
    expect(displayName("heidelberg-c", "Heidelberg(C)")).toBe("Heidelberg (Western Cape)");
    expect(displayName("x", "Somewhere(EC)")).toBe("Somewhere (Eastern Cape)");
    expect(displayName("sea-point", "Sea Point")).toBe("Sea Point");
  });
  it("names metros and port groups plainly", () => {
    expect(districtLabel("Johannesburg District")).toBe("City of Johannesburg");
    expect(districtLabel("Kwazulu-Natal: ports of entry: Air")).toBe("Airports, KwaZulu-Natal");
    expect(districtLabel("Ugu District")).toBe("Ugu District");
  });
});

describe("crime against the SA rate (2R)", () => {
  it("bands the x-SA reading at 0.5, 0.8, 1.25 and 2", () => {
    expect([0.3, 0.5, 0.79, 0.8, 1.24, 1.25, 1.99, 2, 18].map((x) => xsaBand(x))).toEqual([
      0, 1, 1, 2, 2, 3, 3, 4, 4,
    ]);
    expect(bandWord(0)).toBe("Well below the SA rate");
    expect(bandWord(2)).toBe("About the SA rate");
    expect([0, 1, 2, 3, 4].map(bandTone)).toEqual(["good", "good", "fair", "poor", "poor"]);
    expect([0, 2, 4].map(bandLevel)).toEqual([4, 2, 0]);
  });
  it("murder guard: never below 'About' when murder is above the SA rate", () => {
    expect(xsaBand(0.3, true)).toBe(2);
    expect(xsaBand(0.6, true)).toBe(2);
    expect(xsaBand(1.6, true)).toBe(3);
    expect(xsaBand(0.6, false)).toBe(1);
  });
  it("writes per-crime notes, the murder line always, never one composite number", () => {
    const v = violentNote([
      { key: "murder", label: "murder", ratio: 0.7, count: 25 },
      { key: "carjacking", label: "carjacking", ratio: 8.3, count: 120 },
      { key: "rape", label: "rape", ratio: 0.5, count: 30 },
    ]);
    expect(v).toBe("Recorded: murder 0,7×, carjacking 8,3× the SA rate");
    // Sea Point (acceptance A1): one murder leads with the count; its smoothed ratio follows in brackets, so every
    // murder line carries the same unit (Red Team Sprint 2, S3: "murder 8 cases" beside "murder 1,8×").
    expect(
      violentNote([
        { key: "murder", label: "murder", ratio: 0.37, count: 1 },
        { key: "robbery-aggravating", label: "armed robbery", ratio: 0.9, count: 80 },
      ]),
    ).toBe("Recorded: murder 1 case (too few cases to compare reliably), armed robbery 0,9× the SA rate");
    // F9 (judge Sprint 2; Red Team round 3, S2): below 5 murders the ratio leans on the province, and says so in
    // plain words; from 5 it is plain.
    for (const n of [0, 1, 4])
      expect(violentNote([{ key: "murder", label: "murder", ratio: 1.0, count: n }])).toBe(
        `Recorded: murder ${n} ${n === 1 ? "case" : "cases"} (too few cases to compare reliably)`,
      );
    expect([0, 4, 5, null].map((n) => fewMurders("murder", n))).toEqual([true, true, false, false]);
    expect(fewMurders("rape", 0)).toBe(false);
    expect(violentNote([{ key: "murder", label: "murder", ratio: 1.0, count: 5 }])).toBe(
      "Recorded: murder 5 cases (1,0×)",
    );
    // A murder line from 0 to 4 cases carries no ratio, so it never leads an About word.
    expect(aboutHeadline(2, [{ key: "murder", label: "murder", ratio: 1.5, count: 3 }])).toBeNull();
    expect(aboutHeadline(2, [{ key: "murder", label: "murder", ratio: 1.5, count: 5 }])?.key).toBe("murder");
    expect(headlineWord("About the SA rate", { key: "murder", label: "murder", ratio: 2.1, count: 9 })).toBe(
      "About the SA rate, but murder 2,1×",
    );
    expect(
      propertyNote([
        { key: "theft-from-motor-vehicle", label: "theft from cars", ratio: 35.2, count: 3000 },
        { key: "burglary-residential", label: "home burglary", ratio: 1.9, count: 300 },
      ]),
    ).toBe("Recorded: home burglary 1,9×, theft from cars 35× the SA rate");
    expect(violentNote([{ key: "murder", label: "murder", ratio: 1.81, count: 6 }])).toBe(
      "Recorded: murder 6 cases (1,8×)",
    );
    expect(ratioText(0.04)).toBe("0,0×");
    expect(ratioText(18.56)).toBe("19×");
  });
});

describe("F5: 'About the SA rate' never hides a high figure (Red Team Sprint 2, S3)", () => {
  const c = (key: string, ratio: number, count: number | null = 40) => ({ key, label: key, ratio, count });
  it("leads with murder at 1,5× or more, else the highest shown crime at 2× or more", () => {
    // Steenberg: murder 2,1×.
    const steenberg = aboutHeadline(2, [c("murder", 2.08), c("robbery-aggravating", 1.3)]);
    expect(steenberg?.key).toBe("murder");
    expect(headlineWord("About the SA rate", steenberg)).toBe("About the SA rate, but murder 2,1×");
    // Murder wins over a higher other crime from 5 cases, when its ratio is shown; from 0 to 4 cases it shows no
    // ratio (F9), so the next crime leads.
    expect(aboutHeadline(2, [c("murder", 1.6, 5), c("carjacking", 3)])?.key).toBe("murder");
    expect(aboutHeadline(2, [c("murder", 1.6, 4), c("carjacking", 3)])?.key).toBe("carjacking");
    expect(aboutHeadline(2, [c("murder", 0.9), c("assault-gbh", 3.6)])?.key).toBe("assault-gbh");
    // Beacon Bay: murder 0,6×, nothing at 2×: the plain word.
    expect(aboutHeadline(2, [c("murder", 0.58, 8), c("robbery-aggravating", 1.4)])).toBeNull();
    // A few-case crime other than murder prints a count, not a ratio, so it cannot be the headline.
    expect(aboutHeadline(2, [c("murder", 0.9), c("carjacking", 4, 3)])).toBeNull();
    // Only the About band: "Above" already says it.
    expect(aboutHeadline(3, [c("murder", 2.5)])).toBeNull();
    expect(headlineWord("About the SA rate", null)).toBe("About the SA rate");
  });
});

describe("the visitor rule (published on /about/#visitors)", () => {
  const base = { nonres: null, ratios: [], lightPct: 10, densityPct: 90 };
  const cr = (key: string, ratio: number, count = 40) => ({ key, label: key, ratio, count });
  it("fires for flagged non-residential areas first", () => {
    expect(visitorReason({ ...base, nonres: "cbd" })).toEqual({ kind: "nonres", nonres: "cbd" });
  });
  it("fires for a visitor crime at 5x the SA rate on 10+ cases, far above crime against residents", () => {
    // Sea Point: theft from cars 35x, murder 0.4x, rape 0.8x.
    const car = cr("theft-from-motor-vehicle", 35.2);
    const sea = [car, cr("murder", 0.4), cr("rape", 0.8)];
    expect(visitorReason({ ...base, ratios: sea })).toEqual({ kind: "ratio", crime: car, resident: 0.8 });
    expect(visitorReason({ ...base, ratios: [{ ...car, ratio: 4.99 }] })).toBeNull();
    expect(visitorReason({ ...base, ratios: [{ ...car, count: 9 }] })).toBeNull();
  });
  it("never fires on murder, rape, serious assault or home burglary, however high", () => {
    for (const key of ["murder", "rape", "assault-gbh", "burglary-residential"])
      expect(visitorReason({ ...base, ratios: [cr(key, 9)] }), key).toBeNull();
  });
  it("never fires where crime against residents is high too (dense townships)", () => {
    // Lingelethu West: carjacking 9.7x, murder 2.9x. KwaZakhele: carjacking 5.4x, murder 4.6x.
    expect(visitorReason({ ...base, ratios: [cr("carjacking", 9.7), cr("murder", 2.9)] })).toBeNull();
    expect(visitorReason({ ...base, ratios: [cr("carjacking", 5.4), cr("murder", 4.6)] })).toBeNull();
    // Philippi East: murder 5.8x, armed robbery 3.7x.
    expect(
      visitorReason({ ...base, ratios: [cr("murder", 5.8), cr("robbery-aggravating", 3.7)] }),
    ).toBeNull();
  });
  it("fires for bright, thinly lived-in areas, unless crime against residents is high", () => {
    expect(visitorReason({ ...base, lightPct: 85, densityPct: 40 })).toEqual({ kind: "light" });
    expect(visitorReason({ ...base, lightPct: 85, densityPct: 70 })).toBeNull();
    expect(visitorReason({ ...base, lightPct: 85, densityPct: 40, ratios: [cr("murder", 2.1)] })).toBeNull();
  });
});

describe("the schools gate", () => {
  it("rates schools only when more than half of the high schools have NSC results", () => {
    expect(schoolsGate({ high: 18, rated: 3 })).toBe(false); // Sandton
    expect(schoolsGate({ high: 10, rated: 5 })).toBe(false); // exactly half: not rated
    expect(schoolsGate({ high: 10, rated: 6 })).toBe(true);
    expect(schoolsGate({ high: 0, rated: 0 })).toBe(false);
  });
});

describe("the business-district caveat names only street crimes (Red Team round 3, S3)", () => {
  it("never says the ratings as a whole read high, and says what it does not discount", () => {
    const t = visitorText("Brooklyn", { kind: "nonres", nonres: "commercial" });
    expect(t).not.toMatch(/the ratings read higher/);
    expect(t).toMatch(/street crimes that fall on visitors \(armed robbery, theft from cars, carjacking\)/);
    expect(t).toMatch(/Home burglary, murder, rape and assault are not discounted\.$/);
    expect(visitorText("X", { kind: "light" })).toMatch(/are not discounted\.$/);
  });
  it("finds the crime residents bear at home at 2× or more, on enough cases", () => {
    const r = (key: string, label: string, ratio: number, count: number | null) => ({
      key,
      label,
      ratio,
      count,
    });
    expect(
      homeCrimeHigh([r("burglary-residential", "home burglary", 3.85, 384), r("murder", "murder", 0.5, 8)])
        ?.label,
    ).toBe("home burglary");
    // Visitor crimes never count; few cases never count.
    expect(homeCrimeHigh([r("robbery-aggravating", "armed robbery", 2.5, 900)])).toBeNull();
    expect(homeCrimeHigh([r("murder", "murder", 3, 4), r("rape", "rape", 2.5, 9)])).toBeNull();
    expect(homeCrimeHigh([r("murder", "murder", 3, 5)])?.label).toBe("murder");
    expect(homeCrimeHigh([r("assault-gbh", "serious assault", 1.99, 300)])).toBeNull();
  });
});
