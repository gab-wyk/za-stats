import { describe, expect, it } from "vitest";
import { forwardUrl } from "../src/lib/redirects";

describe("old addresses open the same thing on the map", () => {
  it("carries a spot's query over whole", () => {
    expect(forwardUrl("spot", "?lat=-33.9175&lon=18.387&label=Regent%20Road")).toBe(
      "?lat=-33.9175&lon=18.387&label=Regent%20Road",
    );
  });
  it("opens the first two compared areas, one alone, or the map of all", () => {
    expect(forwardUrl("compare", "?ids=sea-point,moroka,weza")).toBe("?area=sea-point&area2=moroka");
    expect(forwardUrl("compare", "?ids=sea-point")).toBe("?area=sea-point");
    expect(forwardUrl("compare", "")).toBe("?layer=compare");
    expect(forwardUrl("compare", "?ids=<img src=x>")).toBe("?layer=compare");
  });
  it("opens the city or province the finder was set to", () => {
    expect(forwardUrl("finder", "?in=metro:Johannesburg%20District&for=families")).toBe("?g=johannesburg");
    expect(forwardUrl("finder", "?in=prov:Western%20Cape")).toBe("?g=western-cape");
    expect(forwardUrl("finder", "?in=metro:Atlantis")).toBe("?all=1");
    expect(forwardUrl("finder", "")).toBe("?all=1");
  });
});
