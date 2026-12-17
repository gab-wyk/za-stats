import { describe, expect, it } from "vitest";
import { convenienceText, highlights, questions, type PlacedFig } from "../src/lib/report";
import type { Reading, Scorecard } from "../src/lib/scores";

const r = (pct: number, tone: Reading["tone"], word = "x"): Reading => ({
  pct,
  tone,
  word,
  detail: "",
  note: "Recorded: murder 0.4× the SA rate",
});
const card = (over: Partial<Scorecard>): Scorecard => ({
  status: { status: "ok", nonres: null, neighbour: null },
  violent: null,
  property: null,
  direction: null,
  convenience: null,
  lively: null,
  gov: null,
  schools: null,
  visitorCaveat: false,
  visitor: null,
  carNote: null,
  mixed: false,
  ...over,
});
const fig = (label: string, better: number, dist: PlacedFig["dist"] = "hospital"): PlacedFig => ({
  value: "1",
  label,
  dist,
  v: 1,
  pos: better,
  better,
  text: `Better than ${better}% of areas`,
  tone: better >= 60 ? "good" : "poor",
});

describe("report highlights", () => {
  it("splits strengths and watch-outs, strongest first", () => {
    const c = card({ violent: r(5, "good", "Very low"), property: r(95, "poor", "Very high") });
    const { good, watch } = highlights(c, [fig("Hospital", 90), fig("Clinic", 10, "clinic")], 3);
    expect(good[0]?.key).toBe("violent");
    expect(watch[0]?.key).toBe("property");
    expect(good.map((g) => g.key)).toContain("hospital");
    expect(watch.map((g) => g.key)).toContain("clinic");
  });
  it("gives no rating words: no schools verdict, and places by topic only", () => {
    const c = card({ convenience: r(90, "good", "Excellent"), schools: r(10, "poor", "Low") });
    const { good, watch } = highlights(c, [], 3, ["food shops", "transport stops"]);
    expect(good.find((g) => g.key === "convenience")?.text).toBe(
      "Food shops and transport stops are mapped close by.",
    );
    expect(good.find((g) => g.key === "convenience")?.head).toBe("Shops and services:");
    expect(watch.find((g) => g.key === "schools")).toBeUndefined();
  });
  it("ignores middling figures", () => {
    const { good, watch } = highlights(card({}), [fig("Hospital", 50)], 3);
    expect(good).toEqual([]);
    expect(watch).toEqual([]);
  });
});

describe("report contradictions (judge gate B1)", () => {
  it("never says clinics are close at hand when none are mapped", () => {
    expect(convenienceText("good", ["pharmacies", "food shops"])).not.toMatch(/clinic/i);
    expect(convenienceText("good", ["health facilities", "food shops"])).toMatch(/health facilities/i);
    const c = card({ convenience: r(95, "good", "Excellent") });
    const { good } = highlights(c, [], 3, ["food shops", "parks"]);
    expect(good.map((g) => g.text).join(" ")).not.toMatch(/clinic/i);
  });
  it("crime strengths and watch-outs are the per-crime line, never a composite", () => {
    const c = card({ violent: r(95, "poor", "Above the SA rate") });
    const { watch } = highlights(c, [], 3);
    expect(watch[0]?.head).toBe("Violent crime: above the SA rate.");
    expect(watch[0]?.text).toMatch(/^Recorded: murder/);
  });
});

describe("questions to ask", () => {
  it("leads with the watch-outs, then general checks", () => {
    const qs = questions([{ key: "property", head: "", text: "" }]);
    expect(qs).toHaveLength(4);
    expect(qs[0]).toMatch(/security/);
  });
});
