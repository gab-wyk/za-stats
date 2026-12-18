import { describe, expect, it } from "vitest";
import { GROUP_ORDER } from "../src/lib/live/categories";
import { FAMILIES, family, glyphFor, GLYPHS, markerSvg } from "../src/lib/placeicons";
import { spotsHref } from "../src/lib/paths";

describe("place icons", () => {
  it("puts every place group in one of the six families", () => {
    for (const g of GROUP_ORDER) expect(FAMILIES.map((f) => f.key)).toContain(family(g).key);
  });
  it("matches the families the counts use", () => {
    expect(family("cars").key).toBe("shop");
    expect(family("public").key).toBe("comm");
    expect(family("stay").key).toBe("other");
  });
  it("picks a drawing from the category", () => {
    expect(glyphFor("health", "Pharmacy")).toBe("pharmacy");
    expect(glyphFor("health", "Hospital")).toBe("hospital");
    expect(glyphFor("health", "Dentist")).toBe("clinic");
    expect(glyphFor("food", "Coffee shop")).toBe("cafe");
    expect(glyphFor("transport", "Train station")).toBe("train");
    expect(glyphFor("public", "Police department")).toBe("police");
    expect(glyphFor("other", "Something")).toBe("other");
  });
  it("draws a marker with the group colour and a white drawing", () => {
    const svg = markerSvg("school", "#6b3fa0", 30);
    expect(svg).toContain('fill="#6b3fa0"');
    expect(svg).toContain(GLYPHS.school);
    expect(svg).toContain('stroke="#ffffff"');
  });
});

describe("spots links", () => {
  it("names both spots", () => {
    const href = spotsHref({ lat: -33.917501, lon: 18.387 }, "A", { lat: -33.98, lon: 18.46 }, "B");
    expect(href).toContain("spots/?lat=-33.9175&lon=18.387&label=A&lat2=-33.98&lon2=18.46&label2=B");
  });
});
