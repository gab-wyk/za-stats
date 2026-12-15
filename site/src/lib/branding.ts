/**
 * Branding switches off if any truth gate fails (Sprint 2 gate, phase-1 judge ruling; Red Team Bet 4: never
 * put an agent's name under a false statement). Build-time.
 *
 * How (Red Team Sprint 2, B1): the gates are not a copy. `lib/truthgates.ts` holds every Sprint 1 and Sprint 2
 * gate once; `tests/gates.test.ts` runs each of them in CI, and this file runs the very same functions over the
 * data being built. Only when all pass do the report and the area pack get the agent panel and the agent's
 * box; otherwise they build unbranded and the agents page says branding is paused. So a deploy that skipped
 * the tests (a manual run) still cannot brand a report a gate would fail. `branding.json` publishes every
 * gate's result, and scripts/check-release.mjs fails the deploy if any page carries the agent panel while a
 * gate is failing. PUBLIC_AGENT_BRANDING=off switches it off by hand.
 */
import { runGates, TRUTH_GATES } from "./truthgates";

export interface Gate {
  id?: string;
  name: string;
  ok: boolean;
  /** The first few failures, for the build log and branding.json. */
  detail: string[];
}

/** Every truth gate (lib/truthgates.ts), evaluated over the built data. */
export function brandingGates(): Gate[] {
  return runGates();
}

/** How many gates the switch runs: the agents page says so. */
export const GATE_COUNT = TRUTH_GATES.length;

export interface Branding {
  on: boolean;
  gates: Gate[];
  reason: string;
}

/** Pure: branding is on only when every gate passes and nobody switched it off. */
export function decide(gates: Gate[], env: Record<string, string | undefined> = {}): Branding {
  const failed = gates.filter((g) => !g.ok);
  const manual = /^(off|0|false|no)$/i.test(env.PUBLIC_AGENT_BRANDING ?? "");
  return {
    on: gates.length > 0 && failed.length === 0 && !manual,
    gates,
    reason: manual
      ? "switched off by PUBLIC_AGENT_BRANDING"
      : failed.length
        ? `a truth gate failed: ${failed.map((g) => g.name).join("; ")}`
        : "every truth gate passes",
  };
}

let cached: Branding | undefined;

/** Whether the agent panel and the "Prepared by" line are built, and why not if they are not. */
export function branding(): Branding {
  if (cached) return cached;
  cached = decide(brandingGates(), { ...process.env, ...import.meta.env });
  if (!cached.on) console.warn(`Agent branding is OFF: ${cached.reason}`);
  return cached;
}
