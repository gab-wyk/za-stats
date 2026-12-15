import { describe, expect, it } from "vitest";
import { clip, dataDate, datasetPeriod, indexable, noindexPath } from "../src/lib/seo";
import { EMBED_FALLBACK_HEIGHT, embedSnippet } from "../src/lib/embed";

describe("page metadata", () => {
  it("clips descriptions at a word, within the limit", () => {
    expect(clip("Short and sweet.")).toBe("Short and sweet.");
    const long = "Is Sea Point safe? ".repeat(20);
    const out = clip(long);
    expect(out.length).toBeLessThanOrEqual(158);
    expect(out.endsWith("…")).toBe(true);
    expect(out).not.toMatch(/\s…$/);
  });

  it("dates the data by its latest month, not by the build", () => {
    expect(dataDate({ months: ["2026-07", "2026-08", "2026-09"] })).toBe("2026-09-30");
    expect(dataDate({ months: ["2024-02"] })).toBe("2024-02-29");
    expect(dataDate({ months: [], latest_year: "2025/26" })).toBe("2026-03-31");
    expect(datasetPeriod({ years: ["2008/09", "2025/26"], months: ["2026-09"] })).toBe("2008-04/2026-09");
  });

  it("keeps reports, embeds and areas without figures out of the index", () => {
    expect(noindexPath("/za-stats/area/sea-point/report/")).toBe(true);
    expect(noindexPath("/area/sea-point/embed/")).toBe(true);
    expect(noindexPath("/za-stats/area/sea-point/")).toBe(false);
    expect(indexable({ data_status: "no_data" })).toBe(false);
    expect(indexable({ data_status: "too_small" })).toBe(true);
    expect(indexable({})).toBe(true);
    expect(indexable(undefined)).toBe(true);
  });
});

describe("embed code", () => {
  it("is an iframe that fits a phone plus the auto-height loader, with names escaped", () => {
    const code = embedSnippet("sea-point", 'Sea "Point" <b>', "https://example.org");
    expect(code).toContain(`height="${EMBED_FALLBACK_HEIGHT}"`);
    expect(code).toContain("data-za-stats");
    expect(code).toMatch(/src="https:\/\/example\.org\/[^"]*area\/sea-point\/embed\/"/);
    expect(code).toMatch(/<script async src="https:\/\/example\.org\/[^"]*embed\.js"><\/script>$/);
    expect(code).toContain("Sea &quot;Point&quot; &lt;b>");
    expect(EMBED_FALLBACK_HEIGHT).toBeGreaterThanOrEqual(600);
  });
});
