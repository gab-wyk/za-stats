import type { APIRoute } from "astro";
import { branding } from "../lib/branding";

/**
 * Whether agent branding was built, and the truth gates that decided it (lib/branding.ts). Published so
 * anyone can see why branding is on or off; scripts/check-release.mjs fails if a page carries the agent
 * panel while this says a gate failed.
 */
export const GET: APIRoute = () => {
  const b = branding();
  return new Response(JSON.stringify({ on: b.on, reason: b.reason, gates: b.gates }, null, 1), {
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
};
