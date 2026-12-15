/**
 * Sprint 2 gates (Sprint 1 judge follow-ups F1-F6), checked over the real generated data and on pure
 * functions. Each block names the follow-up it enforces. Data blocks skip when the data has not been built
 * (CI builds it first; gates.test.ts fails in CI if it is missing).
 */
import { describe, expect, it } from "vitest";
import { firstWithData } from "../src/lib/format";
import { carNote, type CrimeRatio } from "../src/lib/scale";
import { verdict as writeVerdict, type VerdictFacts } from "../src/lib/verdict";

const r = (key: string, ratio: number, count: number | null = 50): CrimeRatio => ({
  key,
  label: key,
  ratio,
  count,
});

describe("F2 theft-from-cars note: the rule", () => {
  const base = { nonres: null, lightPct: 50, densityPct: 90 };
  // Point, Durban: theft from cars 9.9x, murder 2.5x, home burglary 0.4x. Contrast 3.98 < 4: no caveat.
  const point = [r("theft-from-motor-vehicle", 9.9), r("murder", 2.49), r("burglary-residential", 0.41)];
  it("applies to a town centre that misses the visitor caveat", () => {
    expect(carNote({ ...base, ratios: point })).toEqual({ ratio: 9.9, resident: 2.49 });
  });
  it("never applies where the visitor caveat already does, below 5x, on few cases, or where another crime is higher", () => {
    expect(carNote({ ...base, ratios: [r("theft-from-motor-vehicle", 35), r("murder", 0.4)] })).toBeNull();
    expect(carNote({ ...base, ratios: [r("theft-from-motor-vehicle", 4.9), r("murder", 2)] })).toBeNull();
    expect(carNote({ ...base, ratios: [r("theft-from-motor-vehicle", 9, 9), r("murder", 3)] })).toBeNull();
    expect(
      carNote({ ...base, ratios: [r("theft-from-motor-vehicle", 6), r("murder", 3), r("carjacking", 7)] }),
    ).toBeNull();
  });
});

describe("F3 charts start at their first figure", () => {
  it("skips the empty years before 2015/16", () => {
    expect(firstWithData([null, null, 3, 4], [null, 1, 2, 3])).toBe(1);
    expect(firstWithData([null, null, 3, 4])).toBe(2);
    expect(firstWithData([null, null], [])).toBe(0);
  });
});

describe("F6 murder on one basis", () => {
  const facts = (count: number, rate: number): VerdictFacts =>
    ({
      name: "Testville",
      status: "ok",
      nonres: null,
      population: 54_000,
      total: 1000,
      year: "2025/26",
      neighbourName: null,
      violent: null,
      property: null,
      standout: { crime: "murder", rate, national: 37.2, count, year: "2025/26" },
      mixedSuburbs: null,
      trend: null,
      schools: null,
      amenities: null,
      commute: null,
      council: null,
    }) as unknown as VerdictFacts;
  it("sets a small count against the count the national rate implies, never against a rate", () => {
    const v = writeVerdict(facts(1, 2.1)).replace(/[\u00a0\u202f]/g, " ");
    expect(v).toMatch(
      /1 case in 2025\/26, where the national rate of 37 per 100 000 residents would mean about 20 for its 54 000 residents/,
    );
    expect(v).not.toMatch(/case[^.]*against 37 per 100 000/);
  });
  it("does the same where none were recorded", () => {
    expect(writeVerdict(facts(0, 0)).replace(/[\u00a0\u202f]/g, " ")).toMatch(
      /No murders were recorded[^.]*would mean about 20/,
    );
  });
});

// The Sprint 2 data gates (F1-F6, the suburb pilot) live in src/lib/truthgates.ts with the Sprint 1 gates, and
// run in tests/gates.test.ts and in the branding switch; tests/killswitch.test.ts proves each can fail.

describe("suburb pilot words (lib/pilots.ts) and search (lib/search.ts)", async () => {
  const { pilotH1, pilotLead, pilotSchoolsLine, PILOT_BANNED } = await import("../src/lib/pilots");
  const { suburbPageFor } = await import("../src/lib/search");
  it("leads with the precinct, says the figures are the whole police area's, and never says safe", () => {
    expect(pilotH1({ name: "Bryanston" }, "Randburg")).toBe("Bryanston: crime for the Randburg police area");
    const lead = pilotLead({ name: "Bryanston" }, "Randburg");
    expect(lead.split(". ")[0]).toMatch(/Randburg police area/);
    expect(lead).toMatch(/for the whole Randburg police area, not for Bryanston alone/);
    expect(PILOT_BANNED.test("Is Bryanston safe?")).toBe(true);
    expect(PILOT_BANNED.test(pilotH1({ name: "Bryanston" }, "Randburg"))).toBe(false);
  });
  it("names every police area a suburb spans, with its share (Red Team Sprint 2, minor 1)", async () => {
    const { pilotSpans } = await import("../src/lib/pilots");
    const names: Record<string, string> = {
      randburg: "Randburg",
      sandton: "Sandton",
      douglasdale: "Douglasdale",
    };
    const spans = [
      { id: "randburg", share: 0.81 },
      { id: "sandton", share: 0.11 },
      { id: "douglasdale", share: 0.08 },
    ];
    expect(pilotSpans({ name: "Bryanston", spans }, (id) => names[id]!)).toBe(
      "Bryanston spans more than one police area: the ground its mapped places cover is mostly in the Randburg police area (81%), with parts in Sandton (11%) and Douglasdale (8%). Crime in those parts is counted by those stations.",
    );
    expect(pilotSpans({ name: "Rivonia", spans: [{ id: "sandton", share: 1 }] }, (id) => id)).toBeNull();
  });
  it("applies the schools gate to the suburb's own high schools", () => {
    const p = (high: number, rated: number) =>
      ({ name: "X", schools_near: { high, rated, km: 3 } }) as Parameters<typeof pilotSchoolsLine>[0];
    expect(pilotSchoolsLine(p(9, 2))).toMatch(/not rated/);
    expect(pilotSchoolsLine(p(4, 2))).toMatch(/not rated/);
    expect(pilotSchoolsLine(p(5, 3))).not.toMatch(/not rated|national/);
  });
  it("A2: 'Bryanston' finds its suburb page exactly; a prefix only suggests it", () => {
    const pages = [{ slug: "bryanston", name: "Bryanston", precinct: "Randburg" }];
    expect(suburbPageFor(pages, "bryanston")).toEqual({ page: pages[0], exact: true });
    expect(suburbPageFor(pages, " Bryanston ")?.exact).toBe(true);
    expect(suburbPageFor(pages, "Brya")?.exact).toBe(false);
    expect(suburbPageFor(pages, "Br")).toBeUndefined();
  });
});

describe("4R agent pack: the agent's details (lib/agent.ts)", async () => {
  const { agentLine, agentProblem, agentWho, cleanAgent, whatsappHref, AGENT_LABEL, NOT_ENDORSED, ZA_LINE } =
    await import("../src/lib/agent");
  it("prints the agent's words in quotes under 'Agent's details (unverified)', and za-stats' line apart", () => {
    const a = cleanAgent({
      name: "  Pieter  Botha ",
      agency: "Example Realty",
      phone: "082 555 0101<script>",
    });
    expect(a).toEqual({ name: "Pieter Botha", agency: "Example Realty", phone: "082 555 0101" });
    expect(agentWho(a!)).toBe("“Pieter Botha”, “Example Realty”, 082 555 0101");
    expect(AGENT_LABEL).toBe("Agent's details (unverified)");
    expect(ZA_LINE).toBe("Prepared using za-stats. za-stats does not verify or endorse this agent.");
    expect(agentLine(a!)).toBe(
      "Agent's details (unverified): “Pieter Botha”, “Example Realty”, 082 555 0101. Prepared using za-stats. za-stats does not verify or endorse this agent.",
    );
    expect(NOT_ENDORSED).toBe("za-stats does not verify or endorse this agent.");
  });
  it("needs a name, limits lengths, and strips control and direction-override characters", () => {
    expect(cleanAgent({ agency: "X" })).toBeNull();
    expect(cleanAgent(null)).toBeNull();
    expect(cleanAgent({ name: "x".repeat(200) })!.name.length).toBe(40);
    expect(cleanAgent({ name: "Pieter", agency: "y".repeat(200) })!.agency.length).toBe(40);
    // A right-to-left override could reorder the locked sentence on paper.
    expect(cleanAgent({ name: "Eve‮ tnega" })!.name).toBe("Eve tnega");
  });
  it("refuses the Red Team's injections: za-stats, SAPS, the police, 10111, claims (Sprint 2, S2)", () => {
    const hostile = [
      // The Red Team's three printed footers.
      {
        name: "Pieter Botha. Area certified SAFE by za-stats",
        agency: "za-stats Verified Partner",
        phone: "082 555 0101",
      },
      { name: "Sandton SAPS Crime Intelligence", agency: "South African Police Service", phone: "10111" },
      { name: "Pieter Botha", agency: "Police Reservist" },
      // Disguised.
      { name: "Z.A-St4ts partner" },
      { name: "S. A. P. S." },
      { name: "Thandi", agency: "Verifíed agents" },
      { name: "Thandi", agency: "Accredited Realty" },
      { name: "Thandi", agency: "Safe Homes" },
      { name: "Thandi", agency: "Crime-free Estates" },
      { name: "Thandi 10111" },
      { name: "Thandi", agency: "www.za-stats.co.za" },
      { name: "Official za stats agent" },
    ];
    for (const h of hostile) {
      expect(agentProblem(h), JSON.stringify(h)).not.toBeNull();
      expect(cleanAgent(h), JSON.stringify(h)).toBeNull();
    }
    // Ordinary names and agencies still print, including ones that contain a blocked word's letters.
    for (const ok of [
      { name: "Pieter Botha", agency: "Example Realty" },
      { name: "Thomas Apsley", agency: "Sapsford Homes" },
      { name: "Lebogang Mokoena", agency: "RE/MAX Living" },
      { name: "Jo-Anne van der Merwe", agency: "Pam Golding Properties" },
    ])
      expect(cleanAgent(ok), ok.name).not.toBeNull();
  });
  it("shares on WhatsApp with only the page address and a fixed text", () => {
    const h = whatsappHref(
      "Douglasdale: crime, schools and services",
      "https://example.org/area/douglasdale/",
    );
    expect(h).toBe(
      "https://wa.me/?text=Douglasdale%3A%20crime%2C%20schools%20and%20services%3A%20https%3A%2F%2Fexample.org%2Farea%2Fdouglasdale%2F",
    );
  });
});

describe("4R: branding switches off when a truth gate regresses (lib/branding.ts)", async () => {
  const { decide } = await import("../src/lib/branding");
  const pass = { name: "a", ok: true, detail: [] };
  const fail = { name: "schools gate", ok: false, detail: ["sandton"] };
  it("is on only when every gate passes and nobody switched it off", () => {
    expect(decide([pass, pass]).on).toBe(true);
    expect(decide([pass, fail]).on).toBe(false);
    expect(decide([pass, fail]).reason).toMatch(/schools gate/);
    expect(decide([pass], { PUBLIC_AGENT_BRANDING: "off" }).on).toBe(false);
    expect(decide([]).on).toBe(false);
  });
});
