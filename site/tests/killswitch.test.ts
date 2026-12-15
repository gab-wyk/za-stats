/**
 * The branding kill-switch can trip (Red Team Sprint 2, B1). For every truth gate in src/lib/truthgates.ts, a
 * fixture reintroduces the regression the gate exists for, by swapping one area's data or one text function in
 * the gate context, and the test asserts that this gate fails and that branding (lib/branding.ts decide) turns
 * off. A gate without a mutation here fails the last test, so a new gate cannot be added untested.
 *
 * tests/killswitch-verdict.test.ts does the Red Team's own mutation at module level: the verdict says
 * "...; break-ins are high", and the build's own branding() comes out off.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const HAVE = existsSync(join(process.cwd(), "public", "data", "index.json"));

/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!HAVE)("every truth gate can fail, and turns branding off when it does", async () => {
  const { TRUTH_GATES, defaultCtx, runGates } = await import("../src/lib/truthgates");
  const { decide } = await import("../src/lib/branding");
  type Ctx = ReturnType<typeof defaultCtx>;
  const base = defaultCtx();

  /** One area's scorecard or station replaced; everything else as built. */
  const card = (ctx: Ctx, id: string, patch: (c: any) => any): Ctx => ({
    ...ctx,
    cards: new Map(ctx.cards).set(id, patch({ ...ctx.cards.get(id)! })),
  });
  const station = (ctx: Ctx, id: string, patch: (s: any) => any): Ctx => ({
    ...ctx,
    stations: new Map(ctx.stations).set(id, patch({ ...ctx.stations.get(id)! })),
  });
  const firstWhere = (f: (s: any, c: any) => boolean) =>
    [...base.stations].find(([id, s]) => f(s, base.cards.get(id)))![0];
  const rateRatio = (s: any, key: string) => {
    const r = s.analysis?.rates.find((x: any) => x.key === key);
    return r?.national ? (r.eb ?? r.rate) / r.national : null;
  };
  /** The verdict, with the Red Team's mutation: the safety sentence ends "; break-ins are high". */
  const breakInsHigh = (v: string) =>
    v.replace(/^(Recorded violent crime[^.]*)\./, "$1; break-ins are high.");
  const tilesWith = (key: string, patch: (t: any) => any, only?: string) => (s: any, c: any) =>
    base.glanceTiles(s, c).map((t) => (t.key === key && (!only || s.id === only) ? patch({ ...t }) : t));

  const MUTATIONS: Record<string, (ctx: Ctx) => Ctx> = {
    "no-down-0": (ctx) => ({ ...ctx, changeWord: () => "down 0%" }),
    "schools-tile": (ctx) =>
      card(ctx, "sandton", (c) => ({
        ...c,
        schools: { pct: 70, word: "Above average", tone: "good", detail: "" },
      })),
    "schools-compare": (ctx) => ({ ...ctx, schoolSummary: () => "Matric pass 90%, above the national 82%." }),
    "schools-named": (ctx) => ({
      ...ctx,
      glanceTiles: tilesWith("schools", (t) => ({ ...t, word: "Good" }), "randburg"),
    }),
    "one-basis": (ctx) => {
      const i = ctx.meta.years.indexOf(ctx.meta.previous_year!);
      const id = firstWhere((s) => s.total_prev != null);
      return station(ctx, id, (s) => ({
        ...s,
        series: s.series.map((v: any, j: number) => (j === i ? v + 7 : v)),
      }));
    },
    "commercial-out": (ctx) =>
      station(ctx, "mmametlake", (s) => ({ ...s, peak: { year: "2025/26", total: 1379 } })),
    "openings-detected": (ctx) => ({
      ...ctx,
      meta: { ...ctx.meta, openings: { ...ctx.meta.openings!, neighbours: [] } },
    }),
    "openings-rankings": (ctx) => ({
      ...ctx,
      groups: () => [{ slug: "johannesburg", ids: [] }] as any,
      rankLists: () =>
        [{ key: "improving", rows: [{ s: ctx.stations.get("honeydew"), value: "down" }] }] as any,
    }),
    honeydew: (ctx) =>
      card(ctx, "honeydew", (c) => ({
        ...c,
        direction: { ...c.direction, detail: "Serious crime fell about 3% a year from 2016/17 to 2025/26" },
      })),
    "from-semicolon": (ctx) => ({ ...ctx, verdict: (s, c) => `${base.verdict(s, c)} Crime fell from ;` }),
    "no-flips": (ctx) =>
      card(
        ctx,
        firstWhere((_, c) => Boolean(c?.violent)),
        (c) => ({
          ...c,
          violent: { ...c.violent, pct: 95, tone: "good" },
        }),
      ),
    "metro-red": (ctx) => {
      const metro =
        /City of Cape Town|Johannesburg|eThekwini|Tshwane|Ekurhuleni|Nelson Mandela|Buffalo City|Mangaung/;
      let out = ctx;
      for (const [id, s] of ctx.stations)
        if (metro.test(s.district) && ctx.cards.get(id)?.violent)
          out = card(out, id, (c) => ({ ...c, violent: { ...c.violent, tone: "poor" } }));
      return out;
    },
    "no-composite": (ctx) =>
      card(ctx, "sea-point", (c) => ({
        ...c,
        violent: { ...c.violent, note: "Recorded: murder 1 case (0,4×), violent crime 3,2× the SA rate" },
      })),
    "murder-line": (ctx) =>
      card(ctx, "sea-point", (c) => ({
        ...c,
        violent: { ...c.violent, note: "Recorded: carjacking 2,0× the SA rate" },
      })),
    "murder-guard": (ctx) =>
      card(
        ctx,
        firstWhere((s, c) => Boolean(c?.violent) && (rateRatio(s, "murder") ?? 0) > 1.1),
        (c) => ({
          ...c,
          violent: { ...c.violent, band: 1 },
        }),
      ),
    "recorded-lines": (ctx) => ({
      ...ctx,
      glanceTiles: tilesWith("violent", (t) => ({ ...t, lines: [] }), "sea-point"),
    }),
    "word-number": (ctx) => ({
      ...ctx,
      glanceTiles: tilesWith(
        "violent",
        (t) => ({ ...t, word: "Below the SA rate", note: "Recorded: murder 3,0× the SA rate" }),
        "steenberg",
      ),
    }),
    "breakins-below": (ctx) => ({
      ...ctx,
      glanceTiles: tilesWith(
        "property",
        (t) => ({
          ...t,
          word: "Below the SA rate",
          note: "Recorded: home burglary 1,4×, theft from cars 0,5× the SA rate",
        }),
        "steenberg",
      ),
    }),
    // The Red Team's mutation, through the context (killswitch-verdict.test.ts does it in the module itself).
    "breakins-high": (ctx) => ({ ...ctx, verdict: (s, c) => breakInsHigh(base.verdict(s, c)) }),
    "visitor-rule": (ctx) => card(ctx, "steenberg", (c) => ({ ...c, visitorCaveat: !c.visitorCaveat })),
    "visitor-resident": (ctx) =>
      card(ctx, "steenberg", (c) => ({
        ...c,
        visitor: {
          kind: "ratio",
          crime: { key: "murder", label: "murder", ratio: 2, count: 40 },
          resident: 1,
        },
      })),
    townships: (ctx) => card(ctx, "philippi-east", (c) => ({ ...c, visitorCaveat: true })),
    "no-clinic-at-hand": (ctx) => {
      const id = firstWhere((s) => {
        const h = s.amenities?.counts.find((x: any) => x.key === "health");
        return h && h.in_area + h.near === 0;
      });
      return {
        ...ctx,
        verdict: (s, c) => (s.id === id ? `${base.verdict(s, c)} A clinic is at hand.` : base.verdict(s, c)),
      };
    },
    hospitals: (ctx) =>
      station(
        ctx,
        firstWhere((s) => Boolean(s.access?.find((a: any) => a.key === "hospital"))),
        (s) => ({
          ...s,
          access: s.access.map((a: any) => (a.key === "hospital" ? { ...a, name: "Masakhane Clinic" } : a)),
        }),
      ),
    covid: (ctx) =>
      station(
        ctx,
        firstWhere((s) => Boolean(s.living?.clinics)),
        (s) => ({
          ...s,
          living: { ...s.living, clinics: { ...s.living.clinics, nearest: "COVID-19 Testing Site" } },
        }),
      ),
    "trend-window": (ctx) =>
      card(ctx, "sea-point", (c) => ({
        ...c,
        direction: { ...c.direction, detail: "Serious crime up 12% lately" },
      })),
    presets: (ctx) => ({ ...ctx, finderRows: () => base.finderRows().map((r) => ({ ...r, hospital: 999 })) }),
    "a1-sea-point": (ctx) => card(ctx, "sea-point", (c) => ({ ...c, visitorCaveat: false })),
    "a3-bramley": (ctx) => card(ctx, "bramley", (c) => ({ ...c, visitorCaveat: false })),
    "b1-bramley-report": (ctx) => ({
      ...ctx,
      highlights: (...a: Parameters<Ctx["highlights"]>) => {
        const h = base.highlights(...a);
        return { ...h, good: [...h.good, { text: "A clinic close by" } as any] };
      },
    }),
    "f1-clinic": (ctx) => ({ ...ctx, healthOutside: () => null }),
    "f1-double-count": (ctx) =>
      station(ctx, "bramley", (s) => ({
        ...s,
        amenities: {
          ...s.amenities,
          counts: s.amenities.counts.map((c: any) => ({ ...c, near: c.in_area + 1 })),
        },
      })),
    "f2-car-note": (ctx) => card(ctx, "point", (c) => ({ ...c, carNote: null })),
    "f3-first-year": (ctx) => ({
      ...station(ctx, "sea-point", (s) => ({ ...s, series: [null, ...s.series.slice(1)] })),
      firstWithData: () => 0,
    }),
    "f4-fragile": (ctx) =>
      station(ctx, "rondebosch", (s) => ({
        ...s,
        analysis: {
          ...s.analysis,
          trends: s.analysis.trends.map((t: any) => (t.key === "total" ? { ...t, fragile: false } : t)),
        },
      })),
    // The Red Team's case: Steenberg back to a bare "About the SA rate" beside murder 2,1×.
    "f5-about": (ctx) =>
      card(ctx, "steenberg", (c) => ({
        ...c,
        violent: { ...c.violent, word: "About the SA rate", headline: null },
      })),
    "f6-murder-basis": (ctx) => ({
      ...ctx,
      verdict: (s, c) =>
        `${base.verdict(s, c)} Murder: 1 case in 2025/26, against 37 per 100 000 nationally.`,
    }),
    "pilot-pages": (ctx) => ({
      ...ctx,
      pilots: ctx.pilots.map((p, i) =>
        i === 0
          ? { ...p, named_places: [...(p as any).named_places, ["Gate 2 Entrance"]], named: p.named + 1 }
          : p,
      ) as any,
    }),
    "pilot-bryanston": (ctx) => ({
      ...ctx,
      pilots: ctx.pilots.map((p) => (p.slug === "bryanston" ? { ...p, also: ["sandton"] } : p)),
    }),
    // The Red Team's round 3 case: Hamburg's key figure back to "0 murders" over a percentile chart.
    "f9-murder-estimate": (ctx) => ({
      ...ctx,
      areaTopics: (s) => {
        const t = base.areaTopics(s);
        return s.id !== "hamburg"
          ? t
          : {
              ...t,
              safetyNums: t.safetyNums.map((k) =>
                /^Murders in /.test(k.label)
                  ? { value: k.value, label: k.label, dist: "rate-murder", v: 38 }
                  : k,
              ),
            };
      },
    }),
    // Brooklyn (home burglary 3,9×) back in the presets, as on the round 3 build.
    "visitor-scope": (ctx) => ({
      ...ctx,
      finderRows: () => base.finderRows().map((r) => (r.id === "brooklyn" ? { ...r, homeHigh: null } : r)),
    }),
    // A business district back in the finder with its caveat dropped.
    "finder-backfill": (ctx) => ({
      ...ctx,
      finderRows: () => base.finderRows().map((r) => (r.id === "sandton" ? { ...r, caveat: null } : r)),
    }),
    // J1: the district page's old sentence, "left out of rankings and the finder", on a findable district.
    "j1-district-placement": (ctx) => ({
      ...ctx,
      finderPlacement: () => "The area is left out of rankings and the finder.",
    }),
    // The finder says nothing when Families leaves Sandton out.
    "finder-why": (ctx) => ({ ...ctx, whyLeftOut: () => [] }),
    // J2: Hamburg (0 murders) ranks "6 of 11 on murder" among its peers again.
    "j2-analysis-murder": (ctx) => ({
      ...ctx,
      analysisView: (s) => {
        const v = base.analysisView(s);
        return s.id !== "hamburg" || !v
          ? v
          : { ...v, standing: { ...v.standing, murder: { rank: 6, of: 11 } } };
      },
    }),
    // The nit: "sergeant" back on the whole-word list.
    "agent-ranks": (ctx) => ({
      ...ctx,
      agentProblem: (r) => (/sergeant/i.test(JSON.stringify(r)) ? "refused" : base.agentProblem(r)),
    }),
  };

  it("today, over the built data, every gate passes", () => {
    for (const r of runGates(base)) expect(r.detail, r.id).toEqual([]);
  });

  for (const g of TRUTH_GATES)
    it(`${g.id} trips on its regression, and branding goes off`, () => {
      const mutate = MUTATIONS[g.id];
      expect(mutate, `no mutation for gate ${g.id}`).toBeTypeOf("function");
      const results = runGates(mutate!(base));
      const mine = results.find((r) => r.id === g.id)!;
      expect(mine.ok, `${g.id} did not trip`).toBe(false);
      const b = decide(results);
      expect(b.on).toBe(false);
      expect(b.reason).toContain(g.name);
    });
});
