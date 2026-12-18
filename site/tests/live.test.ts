import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { categoryLabel, placeGroup } from "../src/lib/live/categories";
import {
  circleKm2,
  distanceM,
  lineLengthM,
  ringAreaM2,
  tileOf,
  tilesCovering,
  tileToLonLat,
  type LonLat,
} from "../src/lib/live/geo";
import {
  decodeTile,
  parseReleases,
  releaseLabel,
  summariseBuildings,
  summarisePlaces,
  summariseStreets,
  type BuildingFeature,
  type PlaceFeature,
  type SegmentPiece,
} from "../src/lib/live/overture";
import * as grid from "../src/lib/live/grid";
import { middle, REFERENCE } from "../src/lib/live/reference";
import { distanceLabel, peopleLabel, radiusLabel, shareLabel, sourcesLabel } from "../src/lib/live/text";

const fixture = (name: string) =>
  new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));
const C: LonLat = { lon: 18.387, lat: -33.9175 };
/** A point dx metres east and dy north of C. */
const at = (dx: number, dy: number): LonLat => ({
  lon: C.lon + dx / (111_195 * Math.cos((C.lat * Math.PI) / 180)),
  lat: C.lat + dy / 111_195,
});

describe("live geometry", () => {
  it("finds the tile of a point and its corners", () => {
    const t = tileOf(-33.9175, 18.387, 14);
    const nw = tileToLonLat(14, t.x, t.y);
    const se = tileToLonLat(14, t.x + 1, t.y + 1);
    expect(nw.lon).toBeLessThanOrEqual(18.387);
    expect(se.lon).toBeGreaterThan(18.387);
    expect(nw.lat).toBeGreaterThanOrEqual(-33.9175);
    expect(se.lat).toBeLessThan(-33.9175);
  });

  it("covers a 500 m circle with one to four zoom-14 tiles", () => {
    const tiles = tilesCovering(-33.9175, 18.387, 500, 14);
    expect(tiles.length).toBeGreaterThanOrEqual(1);
    expect(tiles.length).toBeLessThanOrEqual(4);
    expect(tilesCovering(-26.2, 28.05, 1000, 14).length).toBeLessThanOrEqual(4);
  });

  it("measures distances, lengths and areas in metres", () => {
    expect(distanceM(C, at(300, 400))).toBeCloseTo(500, -1);
    expect(lineLengthM([C, at(100, 0), at(100, 100)])).toBeCloseTo(200, -1);
    const square = [at(0, 0), at(10, 0), at(10, 10), at(0, 10), at(0, 0)];
    expect(Math.abs(ringAreaM2(square))).toBeCloseTo(100, 0);
    expect(circleKm2(500)).toBeCloseTo(0.785, 3);
  });
});

describe("place groups", () => {
  it("puts each Overture category in an everyday group", () => {
    expect(placeGroup("pharmacy_and_drug_store")).toBe("health");
    expect(placeGroup("food_and_beverage_store")).toBe("groceries");
    expect(placeGroup("hardware_home_and_garden_store")).toBe("shops");
    expect(placeGroup("fast_food_restaurant")).toBe("food");
    expect(placeGroup("bar")).toBe("food");
    expect(placeGroup("barber")).toBe("beauty");
    expect(placeGroup("personal_or_beauty_service")).toBe("beauty");
    expect(placeGroup("christian_place_of_worship")).toBe("worship");
    expect(placeGroup("preschool")).toBe("learning");
    expect(placeGroup("atm")).toBe("money");
    expect(placeGroup("gas_station")).toBe("cars");
    expect(placeGroup("parking")).toBe("cars");
    expect(placeGroup("park")).toBe("leisure");
    expect(placeGroup("police_station")).toBe("public");
    expect(placeGroup("bed_and_breakfast")).toBe("stay");
    expect(placeGroup("train_station")).toBe("transport");
    expect(placeGroup("real_estate_service")).toBe("other");
    expect(placeGroup(null)).toBe("other");
    expect(categoryLabel("fast_food_restaurant")).toBe("Fast food restaurant");
  });
});

describe("summaries", () => {
  const place = (
    id: string,
    dx: number,
    conf: number,
    cat = "restaurant",
    status: string | null = null,
  ): PlaceFeature => ({
    id,
    name: `P${id}`,
    category: cat,
    confidence: conf,
    status,
    at: at(dx, 0),
  });

  it("counts places inside the circle, drops doubtful or closed ones, lists the nearest", () => {
    const s = summarisePlaces(
      [
        place("a", 100, 0.9),
        place("a", 100, 0.9), // same listing in two tiles
        place("b", 50, 0.9, "pharmacy"),
        place("c", 200, 0.2),
        place("d", 300, 0.9, "cafe", "permanently_closed"),
        place("e", 900, 0.9),
      ],
      C,
      500,
    );
    expect(s.total).toBe(2);
    expect(s.dropped).toBe(2);
    expect(s.nearest.map((n) => n.name)).toEqual(["Pb", "Pa"]);
    expect(s.groups).toEqual([
      { group: "food", count: 1 },
      { group: "health", count: 1 },
    ]);
  });

  it("measures buildings once each, by their largest piece", () => {
    const b = (id: string, dx: number, area: number, source = "OpenStreetMap"): BuildingFeature => ({
      id,
      areaM2: area,
      centre: at(dx, 0),
      source,
      underground: false,
    });
    const s = summariseBuildings(
      [
        b("1", 10, 30),
        b("2", 20, 100),
        b("2", 20, 60),
        b("3", 30, 200, "Google Open Buildings"),
        b("4", 900, 50),
      ],
      C,
      500,
    );
    expect(s.count).toBe(3);
    expect(s.medianM2).toBe(100);
    expect(s.bands.map((x) => x.count)).toEqual([1, 1, 1, 0]);
    expect(s.coveredShare).toBeCloseTo(330 / (Math.PI * 500 * 500), 6);
    expect(s.sources[0]).toEqual({ source: "OpenStreetMap", share: 2 / 3 });
  });

  it("counts street length and junctions where three or more street ends meet", () => {
    const t = tileOf(C.lat, C.lon, 14);
    const seg = (
      id: string,
      line: LonLat[],
      conns: [string, number][],
      cls = "residential",
    ): SegmentPiece => ({
      id,
      subtype: "road",
      cls,
      connectors: conns.map(([cid, a]) => ({ id: cid, at: a })),
      line,
      tile: t,
    });
    // A through street with a side street ending on it (a T), and a plain bend (two ends).
    const s = summariseStreets(
      [
        seg(
          "main",
          [at(-100, 0), at(100, 0)],
          [
            ["w", 0],
            ["t", 0.5],
            ["e", 1],
          ],
        ),
        seg(
          "side",
          [at(0, 0), at(0, 100)],
          [
            ["t", 0],
            ["n", 1],
          ],
        ),
        seg(
          "bend",
          [at(0, 100), at(50, 150)],
          [
            ["n", 0],
            ["x", 1],
          ],
        ),
        seg("path", [at(0, -100), at(0, -200)], [], "footway"),
        seg("motorway", [at(-200, 50), at(200, 50)], [], "motorway"),
      ],
      [
        { id: "t", at: at(0, 0) },
        { id: "n", at: at(0, 100) },
        { id: "w", at: at(-100, 0) },
      ],
      C,
      500,
    );
    expect(s.junctions).toBe(1);
    expect(s.streetKm).toBeCloseTo((200 + 100 + Math.hypot(50, 50)) / 1000, 2);
    expect(s.footKm).toBeCloseTo(0.1, 2);
  });
});

describe("decoding real Overture tiles", () => {
  it("reads buildings and streets from a recorded rural Limpopo tile", () => {
    const tile = { z: 14, x: 9580, y: 9312 };
    const b = decodeTile(fixture("overture-buildings-14-9580-9312.mvt"), tile);
    expect(b.buildings.length).toBeGreaterThan(20);
    expect(b.buildings.every((x) => x.areaM2 > 0 && x.areaM2 < 50_000)).toBe(true);
    const t = decodeTile(fixture("overture-transportation-14-9580-9312.mvt"), tile);
    expect(t.segments.length).toBeGreaterThan(0);
    expect(t.segments.some((s) => s.connectors.length >= 2)).toBe(true);
    // Every decoded point lies on or near its tile (tiles carry a small buffer).
    const nw = tileToLonLat(14, tile.x - 0.1, tile.y - 0.1);
    const se = tileToLonLat(14, tile.x + 1.1, tile.y + 1.1);
    for (const x of b.buildings) {
      expect(x.centre.lon).toBeGreaterThan(nw.lon);
      expect(x.centre.lon).toBeLessThan(se.lon);
    }
  });

  it("reads places with their category and confidence", () => {
    const p = decodeTile(fixture("overture-places-14-9601-9335.mvt"), { z: 14, x: 9601, y: 9335 });
    expect(p.places.length).toBeGreaterThan(10);
    expect(p.places.some((x) => x.category && x.confidence !== null)).toBe(true);
  });
});

describe("release discovery and wording", () => {
  it("picks the newest release from an S3 listing", () => {
    const xml =
      "<ListBucketResult><CommonPrefixes><Prefix>tiles/2026-10-21.0/</Prefix></CommonPrefixes>" +
      "<CommonPrefixes><Prefix>tiles/2026-12-16.0/</Prefix></CommonPrefixes>" +
      "<CommonPrefixes><Prefix>tiles/2026-11-18.0/</Prefix></CommonPrefixes></ListBucketResult>";
    expect(parseReleases(xml)[0]).toBe("2026-12-16.0");
    expect(parseReleases("<x/>")).toEqual([]);
    expect(releaseLabel("2026-12-16.0")).toBe("Dec 2026");
  });

  it("words distances and shares without false precision", () => {
    expect(distanceLabel(43)).toBe("40 m");
    expect(distanceLabel(2)).toBe("10 m");
    expect(distanceLabel(1234)).toMatch(/^1[,.]2 km$/);
    expect(radiusLabel(500)).toBe("500 m");
    expect(radiusLabel(1000)).toBe("1 km");
    expect(shareLabel(0.004)).toBe("under 1%");
    expect(shareLabel(0.238)).toBe("24%");
    expect(sourcesLabel([{ source: "OpenStreetMap", share: 0.97 }])).toBe("OpenStreetMap volunteers 97%");
  });
});

describe("our own grid files", () => {
  const { windowFor, cellsInCircle, summarisePeople, summariseLand, cellCentre } = grid;

  it("finds the cells around a spot", () => {
    const c = { lat: -33.9175, lon: 18.387 };
    const w = windowFor(c, 500)!;
    expect(w[2] - w[0]).toBeGreaterThanOrEqual(4);
    expect(w[3] - w[1]).toBeGreaterThanOrEqual(4);
    const cc = cellCentre(w[0], w[1]);
    expect(cc.lon).toBeLessThan(c.lon);
    expect(cc.lat).toBeGreaterThan(c.lat);
    expect(windowFor({ lat: 10, lon: 10 }, 500)).toBeNull();
    const idx = cellsInCircle({ col0: w[0], row0: w[1], width: w[2] - w[0], height: w[3] - w[1] }, c, 500);
    // A 500 m circle is about 0.79 km²; a cell here is about 0.063 km².
    expect(idx.length).toBeGreaterThan(8);
    expect(idx.length).toBeLessThan(18);
  });

  it("sums people and shares only over cells inside the circle", () => {
    const c = grid.cellCentre(100, 100);
    const w = { col0: 99, row0: 99, width: 3, height: 3 };
    const people = [0, 0, 0, 0, 1000, 0, 0, 0, 5000]; // centre cell, and a corner outside 300 m
    const s = summarisePeople(
      {
        ...w,
        bands: [people, people.map((p) => p * 0.1), people.map((p) => p * 0.2), people.map((p) => p * 0.05)],
      },
      c,
      200,
    );
    expect(s.people).toBe(1000);
    expect(s.under5).toBeCloseTo(0.1);
    expect(s.age15to24).toBeCloseTo(0.2);
    expect(s.age60plus).toBeCloseTo(0.05);
    const empty = summarisePeople({ ...w, bands: [new Array(9).fill(0), [], [], []] }, c, 200);
    expect(empty.people).toBe(0);
    expect(empty.under5).toBeNull();
  });

  it("averages land-cover shares", () => {
    const c = grid.cellCentre(100, 100);
    const w = { col0: 100, row0: 100, width: 1, height: 1 };
    const l = summariseLand({ ...w, bands: [[40], [10], [0], [50], [0], [0]] }, c, 100);
    expect(l.shares.find((x) => x.band === "built")!.share).toBeCloseTo(0.5);
    expect(l.covered).toBeCloseTo(1);
  });

  it("rounds people estimates to two figures", () => {
    expect(peopleLabel(6507)).toMatch(/^6\s500$/);
    expect(peopleLabel(64)).toBe("64");
    expect(peopleLabel(0.3)).toBe("0");
  });
});

describe("SA reference values", () => {
  it("are only given at the radius they were measured at, and only with enough spots", () => {
    expect(middle("people", 1000)).toBeNull();
    expect(middle("no-such-figure", REFERENCE.radiusM)).toBeNull();
    const v = middle("people", REFERENCE.radiusM);
    if (REFERENCE.spots >= 50) expect(v).toBeGreaterThan(0);
    else expect(v).toBeNull();
  });
});

describe("OpenStreetMap places file", () => {
  it("turns a feature into a grouped place and skips unknown groups", async () => {
    const { toPlace, boxAround } = await import("../src/lib/live/osmplaces");
    const p = toPlace({ name: "Spar", group: "groceries", kind: "Supermarket" }, [18.4, -33.9], 0);
    expect(p?.group).toBe("groceries");
    expect(p?.label).toBe("Supermarket");
    expect(toPlace({ name: "x", group: "nonsense" }, [18.4, -33.9], 1)).toBeNull();
    const s = toPlace(
      { name: "Sea Point High", group: "learning", kind: "Secondary school", note: "98% matric pass, 2025" },
      [18.38, -33.91],
      2,
    );
    expect(s?.label).toBe("Secondary school, 98% matric pass, 2025");
    const { isOsmSchool } = await import("../src/lib/live/osmplaces");
    expect(isOsmSchool({ group: "learning", kind: "School" })).toBe(true);
    expect(isOsmSchool({ group: "learning", kind: "University" })).toBe(false);
    const b = boxAround({ lat: -33.9, lon: 18.4 }, 500);
    expect(b.maxY - b.minY).toBeCloseTo((2 * 500) / 111_320, 6);
    expect(b.maxX - b.minX).toBeGreaterThan(b.maxY - b.minY);
  });
});
