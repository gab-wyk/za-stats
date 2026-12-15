/**
 * The finder presets (Sprint 1 gate "every preset result satisfies its blurb"). Over the real generated data
 * when it is there. A preset whose blurb stops holding fails here, naming the areas: it is never just hidden.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const HAVE = existsSync(join(process.cwd(), "public", "data", "index.json"));
/** The five largest metros: every offered preset must list at least this many areas in each. */
const BIG_METROS = [
  "Cape Town",
  "Johannesburg",
  "Durban (eThekwini)",
  "Pretoria (Tshwane)",
  "Ekurhuleni (East Rand)",
];
const MIN_LISTED = 3;

describe.skipIf(!HAVE)("finder presets over the real data", async () => {
  const { PRESETS } = await import("../src/lib/finder");
  const { checkPresets, presetChecks, shownPresets } = await import("../src/lib/presets");
  const { finderRows } = await import("../src/lib/scores");

  it("no preset ranks a business district where a crime residents bear at home is 2× the SA rate or more (Red Team round 3, S3)", async () => {
    const { rank, MIN_RESIDENTS } = await import("../src/lib/finder");
    const { rankLists, groups } = await import("../src/lib/rankings");
    const rows = finderRows();
    const byId = new Map(rows.map((r) => [r.id, r]));
    // Brooklyn: home burglary 3,9×. In the finder for custom weights, in no preset.
    expect(byId.get("brooklyn")?.ok).toBe(true);
    expect(byId.get("brooklyn")?.homeHigh).toMatch(/^home burglary [\d,]+×$/);
    for (const p of PRESETS) {
      const listed = rank(rows, p.weights, MIN_RESIDENTS, p.floors).map((x) => x.r);
      for (const r of listed) if (r.nonres) expect(r.homeHigh, `${p.key}: ${r.id}`).toBeNull();
      expect(listed.some((r) => r.id === "brooklyn")).toBe(false);
    }
    for (const g of groups())
      for (const l of rankLists(g.ids))
        for (const row of l.rows)
          expect(byId.get(row.s.id)?.homeHigh ?? null, `${g.slug} ${l.key}`).toBeNull();
    // Pretoria Central (home burglary 0,6×) may stay; its chip names its armed robbery, as its tile does.
    expect(byId.get("pretoria-central")?.homeHigh).toBeNull();
    expect(byId.get("pretoria-central")?.vword).toMatch(/^About the SA rate, but armed robbery [\d,]+×$/);
  });
  it("every preset is offered, and every area it lists satisfies its blurb", () => {
    for (const c of presetChecks())
      expect(c.failures, `${c.preset.key} lists areas its blurb excludes`).toEqual([]);
    expect(shownPresets().map((p) => p.key)).toEqual(PRESETS.map((p) => p.key));
    expect(shownPresets().length).toBeGreaterThanOrEqual(4);
  });

  it(`every offered preset lists at least ${MIN_LISTED} areas in each of the five largest metros`, () => {
    for (const c of presetChecks())
      for (const m of BIG_METROS)
        expect(c.listed.get(m) ?? 0, `${c.preset.key} in ${m}`).toBeGreaterThanOrEqual(MIN_LISTED);
  });

  it("can fail: a preset whose floors are looser than its blurb is caught, with the areas named", () => {
    const families = PRESETS.find((p) => p.key === "families")!;
    // The blurb still promises a hospital within 30 km; the floor no longer enforces it.
    const { hospitalKmMax: _dropped, ...floors } = families.floors;
    const loose = { ...families, key: "loose", floors };
    // And one row that breaks the blurb outright, so the fixture fails whatever the data.
    const rows = finderRows().map((r) => ({ ...r }));
    const victim = rows.find(
      (r) => r.ok && families.holds(r) && r.district === "City of Cape Town District",
    )!;
    victim.hospital = 80;
    const [check] = checkPresets([loose], rows);
    expect(check!.failures).toContain(victim.id);
    expect(checkPresets([families], rows)[0]!.failures).toEqual([]);
  });
});
