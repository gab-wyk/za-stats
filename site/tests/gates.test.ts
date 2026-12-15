/**
 * Sprint 1 and Sprint 2 merge gates (phase-1 judge ruling; Sprint 1 judge follow-ups), checked over the real
 * generated data. The gates themselves live in src/lib/truthgates.ts, once: this file runs each as its own
 * test, and lib/branding.ts runs the same functions at build time to decide agent branding (Red Team Sprint 2,
 * B1). tests/killswitch.test.ts proves each one can fail. Skipped when the data has not been built (CI builds
 * it before these run, and fails here if it did not).
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const DATA = join(process.cwd(), "public", "data");
const HAVE = existsSync(join(DATA, "index.json"));

// In CI the data is always built first: a missing build fails here instead of skipping every gate.
it("has the built data when run in CI", () => {
  expect(HAVE || !process.env.CI).toBe(true);
});

describe.skipIf(!HAVE)("truth gates (lib/truthgates.ts), over the built data", async () => {
  const { TRUTH_GATES, defaultCtx } = await import("../src/lib/truthgates");
  const ctx = defaultCtx();
  for (const sprint of [1, 2] as const)
    describe(`Sprint ${sprint}`, () => {
      for (const g of TRUTH_GATES.filter((x) => x.sprint === sprint))
        it(`${g.id}: ${g.name}`, () => {
          expect(g.check(ctx)).toEqual([]);
        });
    });
  it("the branding switch runs every one of these gates, and they all pass today", async () => {
    const { brandingGates, branding } = await import("../src/lib/branding");
    expect(brandingGates().map((g) => g.id)).toEqual(TRUTH_GATES.map((g) => g.id));
    expect(branding().on).toBe(true);
  });
});
