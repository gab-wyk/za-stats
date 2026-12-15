/**
 * The Red Team's Sprint 2 mutation, at module level (B1): the verdict's safety sentence ends "; break-ins are
 * high", the bug the phase-1 judge found (§6.1). Before this sprint the build's branding switch stayed on and
 * printed it under an agent's name above "home burglary 0,5×". Now the build's own branding() is off.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

const HAVE = existsSync(join(process.cwd(), "public", "data", "index.json"));

vi.mock("../src/lib/verdict", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/lib/verdict")>();
  return {
    ...real,
    verdict: (f: Parameters<typeof real.verdict>[0]) =>
      real.verdict(f).replace(/^(Recorded violent crime[^.]*)\./, "$1; break-ins are high."),
  };
});

describe.skipIf(!HAVE)("the build's branding switch, with the verdict mutated", () => {
  it("prints the regression (the mutation is live), and branding is off because of it", async () => {
    const { verdict, getScorecard } = await import("../src/lib/scores");
    const { getStation } = await import("../src/lib/data");
    expect(verdict(getStation("bedfordview"), getScorecard("bedfordview"))).toMatch(/break-ins are high/);
    const { branding } = await import("../src/lib/branding");
    const b = branding();
    expect(b.on).toBe(false);
    const failed = b.gates.filter((g) => !g.ok).map((g) => g.id);
    expect(failed).toContain("breakins-high");
    expect(b.gates.find((g) => g.id === "breakins-high")!.detail.join(" ")).toMatch(/break-ins are high/);
  });
});
