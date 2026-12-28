import { describe, expect, it } from "vitest";
import { labelPoint, polylabel } from "../src/lib/polylabel";
import { classOf, niceBreak, quintileBreaks, shortValue } from "../src/lib/metrics";
import type { AreaProps } from "../src/lib/types";

const area = (o: Partial<AreaProps>): AreaProps => ({
  id: "x",
  name: "X",
  tier: "none",
  score: -1,
  lights: -1,
  density: -1,
  turnout: -1,
  turnout_year: -1,
  amenities: -1,
  rate: -1,
  excess: -99,
  cluster: "none",
  ...o,
});

describe("polylabel", () => {
  it("puts a C-shaped area's label inside it, not at its centroid", () => {
    // A "C": the centroid (about 1.6, 2) falls in the open mouth.
    const c: [number, number][] = [
      [0, 0],
      [4, 0],
      [4, 1],
      [1, 1],
      [1, 3],
      [4, 3],
      [4, 4],
      [0, 4],
      [0, 0],
    ];
    const [x, y] = polylabel([c], 0.01);
    expect(x).toBeLessThan(1);
    expect(y).toBeGreaterThan(0);
    expect(y).toBeLessThan(4);
  });
  it("labels the biggest part of a multipolygon", () => {
    const small = [
      [
        [10, 10],
        [10.1, 10],
        [10.1, 10.1],
        [10, 10.1],
        [10, 10],
      ],
    ];
    const big = [
      [
        [0, 0],
        [2, 0],
        [2, 2],
        [0, 2],
        [0, 0],
      ],
    ];
    const lp = labelPoint({ type: "MultiPolygon", coordinates: [small, big] });
    expect(lp?.at[0]).toBeCloseTo(1, 1);
    expect(lp?.at[1]).toBeCloseTo(1, 1);
  });
});

describe("map classes", () => {
  it("rounds class edges to two significant figures", () => {
    expect(niceBreak(1234)).toBe(1200);
    expect(niceBreak(56.7)).toBe(57);
    expect(niceBreak(3.14)).toBe(3.1);
  });
  it("ignores missing values when splitting into fifths", () => {
    expect(quintileBreaks([-1, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10])).toEqual([3, 5, 7, 9]);
  });
  it("puts values on the right side of class edges", () => {
    const b = [10, 20, 30, 40];
    expect(classOf(area({ density: 5 }), "density", b)).toBe(0);
    expect(classOf(area({ density: 20 }), "density", b)).toBe(2);
    expect(classOf(area({ density: 99 }), "density", b)).toBe(4);
    expect(classOf(area({}), "density", b)).toBe(-1);
  });
  it("words percentiles from the nearer end", () => {
    expect(shortValue(area({ rate: 88 }), "rate")).toBe("Higher than 88% of precincts");
    expect(shortValue(area({ rate: 7 }), "rate")).toBe("Lower than 93% of precincts");
    expect(shortValue(area({}), "rate")).toBe("No figure");
  });
});
