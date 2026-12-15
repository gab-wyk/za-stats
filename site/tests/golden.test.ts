/**
 * Checks over the real generated data (public/data), when it is there: the rules every area page,
 * ranking and finder row must keep. Skipped when the data has not been built.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const HAVE = existsSync(join(process.cwd(), "public", "data", "index.json"));

describe.skipIf(!HAVE)("ratings over the real data", async () => {
  const { allStations, finderRows, getScorecards, verdict } = await import("../src/lib/scores");
  const { rankLists, groups } = await import("../src/lib/rankings");
  const { glanceTiles } = await import("../src/lib/glance");
  const { PRESETS } = await import("../src/lib/finder");
  const PERSONA = new Set(PRESETS.map((p) => p.key));
  const stations = allStations();
  const cards = getScorecards();

  it("rates no area without figures or with fewer than 2,000 residents", () => {
    for (const [id, c] of cards) {
      const pop = stations.get(id)!.area?.population ?? null;
      if (c.status.status !== "ok") {
        expect(c.violent, id).toBeNull();
        expect(c.property, id).toBeNull();
      }
      if (c.violent) expect(pop === null || pop >= 2000, id).toBe(true);
    }
  });

  it("never prints 'Lower than in 0%' or 'Higher than in 100%'", () => {
    for (const [id, c] of cards) {
      for (const t of glanceTiles(stations.get(id)!, c)) {
        expect(t.note ?? "", id).not.toMatch(/\b(0|100)% of/);
      }
    }
  });

  it("writes verdicts whose sentences repeat on at most a handful of pages", () => {
    const seen = new Map<string, number>();
    for (const [id, s] of stations) {
      const v = verdict(s, cards.get(id)!);
      expect(v.length, id).toBeGreaterThan(20);
      expect(v).not.toMatch(/busy at night|well served by shops, schools and transport/);
      for (const sentence of v.split(/(?<=\.)\s+/)) seen.set(sentence, (seen.get(sentence) ?? 0) + 1);
    }
    const worst = [...seen.entries()].sort((a, b) => b[1] - a[1])[0]!;
    expect(worst[1], worst[0]).toBeLessThanOrEqual(5);
  });

  it("keeps unrated, small, harbour and airport areas out of every ranking and the finder pool", () => {
    const bad = new Set(
      [...cards]
        .filter(
          ([id, c]) =>
            c.status.status !== "ok" ||
            c.status.nonres === "port" ||
            c.status.nonres === "airport" ||
            (stations.get(id)!.area?.population ?? 0) < 5000,
        )
        .map(([id]) => id),
    );
    const nonres = new Set([...cards].filter(([, c]) => c.status.nonres !== null).map(([id]) => id));
    for (const g of groups().slice(0, 3))
      for (const l of rankLists(g.ids))
        for (const r of l.rows) {
          expect(bad.has(r.s.id), `${g.slug} ${l.key} ${r.s.id}`).toBe(false);
          // A business district only in a "Best for" list, and always with its caveat under it.
          if (nonres.has(r.s.id)) {
            expect(PERSONA.has(l.key), `${g.slug} ${l.key} ${r.s.id}`).toBe(true);
            expect(r.caveat, `${g.slug} ${l.key} ${r.s.id}`).toMatch(/far more people work, shop or travel/);
          }
        }
    for (const r of finderRows()) if (bad.has(r.id)) expect(r.ok, r.id).toBe(false);
  });

  it("puts lived-in business districts back in the finder, each with its visitor caveat (judge Sprint 2)", () => {
    const rows = new Map(finderRows().map((r) => [r.id, r]));
    for (const id of ["sandton", "bramley", "randburg", "brooklyn"]) {
      const r = rows.get(id)!;
      expect(r.ok, id).toBe(true);
      expect(r.caveat, id).toMatch(/far more people work, shop or travel through it than live in it/);
    }
    for (const id of ["or-tambo-intern-airp", "int-airp-king-shaka", "maydon-wharf", "table-bay-harbour"])
      expect(rows.get(id)?.ok, id).toBe(false);
  });

  it("names the recorded-burglary list honestly, with the under-reporting note", () => {
    const l = rankLists(groups()[0]!.ids).find((x) => x.key === "property")!;
    expect(l.title).toBe("Fewest burglaries and car break-ins reported to police");
    // The caveat sits above the list, in its blurb, not below it.
    expect(l.blurb).toMatch(/under-reported/);
  });
});
