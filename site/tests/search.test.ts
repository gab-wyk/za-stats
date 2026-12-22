import { describe, expect, it } from "vitest";
import { addressLike, search, type SearchArea, type SearchData, type SearchPlace } from "../src/lib/search";

const area = (
  id: string,
  name: string,
  district: string,
  province: string,
  more: Partial<SearchArea> = {},
) => ({
  id,
  name,
  district,
  province,
  aliases: [],
  lat: -30,
  lon: 25,
  kind: null,
  population: null,
  ...more,
});
const CT = "City of Cape Town District";
const JHB = "Johannesburg District";
const areas = [
  area("sea-point", "Sea Point", CT, "Western Cape", { kind: "suburb" }),
  area("cape-town-central", "Cape Town Central", CT, "Western Cape"),
  area("brixton", "Brixton", JHB, "Gauteng"),
  area("kwadukuza", "KwaDukuza", "Ilembe District", "Kwazulu-Natal"),
  area("makhanda", "Makhanda", "Sarah Baartman District", "Eastern Cape", {
    aliases: ["grahamstown"],
    kind: "city",
  }),
  area("randburg", "Randburg", JHB, "Gauteng"),
  area("sandton", "Sandton", JHB, "Gauteng", { kind: "city" }),
  area("sandringham", "Sandringham", JHB, "Gauteng"),
  area("mthatha", "Mthatha", "OR Tambo District", "Eastern Cape"),
  area("madeira", "Madeira", "OR Tambo District", "Eastern Cape"),
  area("meadowlands", "Meadowlands", JHB, "Gauteng"),
];
const at = (id: string) => areas.findIndex((a) => a.id === id);
const places: SearchPlace[] = [
  ["Sea Point", "suburb", -33.917, 18.392, at("sea-point"), 0],
  ["Fresnaye", "suburb", -33.92, 18.38, at("sea-point"), 0],
  ["Cape Town", "city", -33.929, 18.417, at("cape-town-central"), 3740026],
  ["Melville", "suburb", -29.38, 31.26, at("kwadukuza"), 0],
  ["Melville", "suburb", -26.175, 28.006, at("brixton"), 3355],
  ["Bryanston", "suburb", -26.058, 28.018, at("randburg"), 0],
  ["Bryanston", "suburb", -26.051, 28.028, at("sandton"), 0],
  ["Mthatha", "city", -31.59, 28.788, at("madeira"), 210783],
  ["Soweto", "city", -26.223, 27.89, at("meadowlands"), 1270000],
  ["Elandskraal", "village", -28.4, 30.6, -1, 0],
];
const data: SearchData = {
  areas,
  places,
  groups: [
    { slug: "cape-town", name: "Cape Town", kind: "metro", count: 61 },
    { slug: "johannesburg", name: "Johannesburg", kind: "metro", count: 42 },
    { slug: "east-london", name: "East London (Buffalo City)", kind: "metro", count: 20 },
    { slug: "gauteng", name: "Gauteng", kind: "province", count: 150 },
  ],
};
const first = (q: string) => search(data, q)[0];

describe("search", () => {
  it("opens a precinct named after its suburb once, at that suburb", () => {
    const hits = search(data, "sea point");
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ type: "area", id: "sea-point", sub: "Suburb, City of Cape Town" });
  });

  it("opens a suburb as itself, never as the precinct around it", () => {
    expect(first("Fresnaye")).toMatchObject({ type: "place", name: "Fresnaye", lat: -33.92 });
    expect(first("Soweto")).toMatchObject({ type: "place", name: "Soweto", lat: -26.223 });
  });

  it("opens a city as its list of areas, with its centre next", () => {
    expect(first("Cape Town")).toMatchObject({ type: "group", slug: "cape-town" });
    expect(search(data, "cape town")[1]).toMatchObject({
      type: "place",
      sub: "City centre, City of Cape Town",
    });
    expect(first("Jozi")).toMatchObject({ type: "group", slug: "johannesburg" });
    expect(first("gauteng")).toMatchObject({ type: "group", sub: "Province, 150 police precincts" });
  });

  it("counts a short nickname only when it is typed whole", () => {
    expect(first("el")).toMatchObject({ type: "group", slug: "east-london" });
    expect(first("ela")).toMatchObject({ type: "place", name: "Elandskraal" });
  });

  it("lists every place of one name, the metro's first, and says where each is", () => {
    expect(search(data, "Melville").map((h) => h.sub)).toEqual([
      "Suburb, City of Johannesburg",
      "Suburb, Ilembe District, KwaZulu-Natal",
    ]);
  });

  it("lists a suburb mapped on both sides of a precinct border once", () => {
    expect(search(data, "Bryanston")).toHaveLength(1);
  });

  it("puts the town before the precinct that shares its name", () => {
    expect(search(data, "Mthatha").map((h) => h.type)).toEqual(["place", "area"]);
  });

  it("finds a renamed area by its old name and says so", () => {
    expect(first("Grahams")).toMatchObject({
      id: "makhanda",
      sub: "City, Sarah Baartman District, Eastern Cape. Once Grahamstown",
    });
  });

  it("puts a city before a precinct when both only start with the words", () => {
    expect(search(data, "sand").map((h) => h.name)).toEqual(["Sandton", "Sandringham"]);
  });

  it("ignores one letter and names nothing matches", () => {
    expect(search(data, "s")).toEqual([]);
    expect(search(data, "asdfgh")).toEqual([]);
  });

  it("carries no figure or rating of any kind", () => {
    for (const q of ["sea point", "cape town", "sand", "melville"])
      for (const h of search(data, q))
        expect(`${h.name} ${h.sub}`).not.toMatch(/crime|rate|safe|better|worse/i);
  });

  it("knows a street address when it sees one", () => {
    expect(addressLike("12 Regent Road")).toBe(true);
    expect(addressLike("Regent Road, Sea Point")).toBe(true);
    expect(addressLike("Sea Point")).toBe(false);
  });
});
