import { describe, expect, it } from "vitest";
import { sharedEdges } from "../src/lib/sharededges";

const square = (x: number): GeoJSON.Polygon => ({
  type: "Polygon",
  coordinates: [
    [
      [x, 0],
      [x + 1, 0],
      [x + 1, 1],
      [x, 1],
      [x, 0],
    ],
  ],
});

describe("sharedEdges", () => {
  const segments = (lines: GeoJSON.Position[][]) =>
    lines.flatMap((l) => l.slice(1).map((q, i) => [String(l[i]), String(q)].sort().join("|")));

  it("draws the border between two neighbours once", () => {
    const got = segments(sharedEdges([square(0), square(1)]));
    expect(got).toHaveLength(7); // two squares of four sides, one of them shared
    expect(new Set(got).size).toBe(7);
  });
  it("keeps an area on its own as one closed line, and skips areas with no outline", () => {
    expect(sharedEdges([square(0), null])).toEqual(square(0).coordinates);
  });
});
