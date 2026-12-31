import { describe, expect, it, test } from "vitest";
import {
  aboutPeople,
  asOf,
  direction,
  distance,
  duration,
  finYear,
  monthLabel,
  monthRange,
  num,
  ordinal,
  pct,
  people,
  share,
  slug,
  titleCase,
} from "../src/lib/format";

describe("format", () => {
  it("formats numbers the South African way and handles missing values", () => {
    expect(num(1452038)).toMatch(/^1\s452\s038$/);
    expect(num(null)).toBe("–");
    expect(num(-0.134, 2)).toMatch(/^−0[.,]13$/);
    expect(num(-0.001, 2)).toMatch(/^0[.,]00$/);
    expect(num(2.549, 1)).toMatch(/^2[.,]5$/);
  });

  it("writes shares, distances, times, people and years one way", () => {
    const plain = (s: string) => s.replace(/\s/g, " ");
    expect([0, 0.3, 1, 81.4].map(share)).toEqual(["0%", "<1%", "1%", "81%"]);
    expect([0.48, 0.997, 1.64, 9.96, 24.4].map(distance)).toEqual([
      "480 m",
      "1,0 km",
      "1,6 km",
      "10 km",
      "24 km",
    ]);
    expect([0.2, 22.4, 59.6, 119, 125].map(duration)).toEqual(["1 min", "22 min", "1 h", "2 h", "2 h 5 min"]);
    expect([24312, 847].map((n) => plain(people(n)))).toEqual(["24 300", "850"]);
    expect([3, 4880].map((n) => plain(aboutPeople(n)))).toEqual(["Fewer than 10", "About 4 900"]);
    expect(finYear(2025)).toBe("2024/25");
  });

  it("signs percentages with a true minus", () => {
    expect(pct(0.1234)).toBe("+12,3%");
    expect(pct(-0.0925)).toBe("−9,3%");
    expect(pct(0)).toBe("0,0%");
    expect(pct(null)).toBe("–");
    expect(pct(Number.NaN)).toBe("–");
  });

  it("treats small changes as flat", () => {
    expect(direction(0.01)).toBe("flat");
    expect(direction(0.05)).toBe("up");
    expect(direction(-0.05)).toBe("down");
    expect(direction(null)).toBe("none");
  });

  it("labels months and ranges", () => {
    expect(monthLabel("2026-09")).toBe("Sep 2026");
    expect(monthRange("2026-04", "2026-09")).toBe("Apr–Sep 2026");
    expect(monthRange("2025-10", "2026-03")).toBe("Oct 2025–Mar 2026");
  });

  it("builds ordinals, slugs and former names", () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 101].map(ordinal)).toEqual([
      "1st",
      "2nd",
      "3rd",
      "4th",
      "11th",
      "12th",
      "13th",
      "21st",
      "22nd",
      "101st",
    ]);
    expect(slug("KwaZulu-Natal")).toBe("kwazulu-natal");
    expect(slug("Pretoria Moot")).toBe("pretoria-moot");
    expect(titleCase("east-london")).toBe("East London");
  });
});

describe("analysis formatting", () => {
  it("formats p-values", async () => {
    const { pValue } = await import("../src/lib/format");
    expect(pValue(0.0004)).toMatch(/^p ≤ 0[.,]001$/);
    expect(pValue(0.004)).toMatch(/^p = 0[.,]004$/);
    expect(pValue(0.03)).toMatch(/^p = 0[.,]03$/);
    expect(pValue(null)).toBe("–");
  });
  it("places ratios on a log axis", async () => {
    const { logPosition, ratioSpan } = await import("../src/lib/format");
    expect(logPosition(1)).toBe(50);
    expect(logPosition(4)).toBe(100);
    expect(logPosition(0.25)).toBe(0);
    expect(logPosition(16)).toBe(100);
    // A bar runs from the middle; one that leaves the ⅛×-8× scale says at which end.
    expect(ratioSpan(1)).toEqual({ left: 50, width: 0, cut: null });
    expect(ratioSpan(8)).toEqual({ left: 50, width: 50, cut: null });
    expect(ratioSpan(35)).toEqual({ left: 50, width: 50, cut: "right" });
    expect(ratioSpan(0.5).left).toBeCloseTo(33.33, 1);
    expect(ratioSpan(0.01)).toEqual({ left: 0, width: 50, cut: "left" });
  });
});

test("a source's date is written the way the site writes dates", () => {
  expect(["2026-09", "2026-12-18", "2026-Q3", "1981-2010", "2025", "v2.1"].map(asOf)).toEqual([
    "Sep 2026",
    "18 Dec 2026",
    "Jul–Sep 2026",
    "1981–2010",
    "2025",
    "v2.1",
  ]);
});
