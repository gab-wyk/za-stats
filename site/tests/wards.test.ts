import { describe, expect, it } from "vitest";
import { contains, ELECTIONS, parseParties, partyLabel, toResult } from "../src/lib/live/wards";

const square = (x0: number, y0: number, s: number) => [
  [x0, y0],
  [x0 + s, y0],
  [x0 + s, y0 + s],
  [x0, y0 + s],
  [x0, y0],
];

describe("wards", () => {
  it("tests points against polygons with holes and multipolygons", () => {
    const poly = { type: "Polygon" as const, coordinates: [square(0, 0, 10), square(4, 4, 2)] };
    expect(contains(poly, 1, 1)).toBe(true);
    expect(contains(poly, 5, 5)).toBe(false); // in the hole
    expect(contains(poly, 11, 1)).toBe(false);
    const multi = { type: "MultiPolygon" as const, coordinates: [[square(0, 0, 1)], [square(5, 5, 1)]] };
    expect(contains(multi, 5.5, 5.5)).toBe(true);
    expect(contains(multi, 3, 3)).toBe(false);
    expect(contains(null, 0, 0)).toBe(false);
  });

  it("turns IEC party names into readable labels without changing acronyms", () => {
    expect(partyLabel("AFRICAN NATIONAL CONGRESS")).toBe("African National Congress");
    expect(partyLabel("PAN AFRICANIST CONGRESS OF AZANIA")).toBe("Pan Africanist Congress of Azania");
    expect(partyLabel("#HOPE4SA")).toBe("#HOPE4SA");
    expect(partyLabel("RISE MZANSI")).toBe("Rise Mzansi");
    expect(partyLabel("Other")).toBe("Other parties");
    expect(partyLabel("ACTIONSA")).toBe("ActionSA");
    expect(partyLabel("UMKHONTO WESIZWE")).toBe("uMkhonto weSizwe Party");
    expect(partyLabel("AL JAMA-AH")).toBe("Al Jama-ah");
  });

  it("parses party votes into shares of valid votes and ignores bad entries", () => {
    const p = parseParties('[["ANC",600],["DA",300],["Other",100],["bad"]]', 1000);
    expect(p.map((x) => x.share)).toEqual([0.6, 0.3, 0.1]);
    expect(parseParties("not json", 10)).toEqual([]);
    expect(parseParties("[]", 0)).toEqual([]);
  });

  it("reads a ward's properties; no winner in a national election", () => {
    const nat = ELECTIONS.find((e) => e.kind === "national")!;
    const r = toResult(nat, {
      ward_id: 79700029,
      municipality: "JHB - City of Johannesburg",
      registered: 10000,
      cast: 6000,
      valid: 5900,
      turnout_pct: 60,
      parties: '[["ANC",3000],["DA",2900]]',
      winner: "",
      winner_pct: -1,
    });
    expect(r.municipality).toBe("City of Johannesburg");
    expect(r.winner).toBeNull();
    expect(r.winnerPct).toBeNull();
    expect(r.parties[0]?.share).toBeCloseTo(3000 / 5900);
    expect(ELECTIONS.map((e) => e.year)).toEqual([2026, 2024, 2021]);
    expect(nat.outlines).toBe(2021);
  });
});
