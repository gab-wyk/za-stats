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
  it("refuses the judge's seven bypasses and their variants (Sprint 2 ruling, F8)", () => {
    const zw = (s: string) => s.replace("|", "\u200b");
    const hostile: [string, Record<string, string>][] = [
      // The seven strings that printed on the judge's build.
      ["compound", { name: "Thandi", agency: "SafeHomes Realty" }],
      ["zero-width space", { name: "Thandi", agency: zw("Sa|fe Suburb Specialists") }],
      ["Cyrillic Ѕ and а", { name: "Thandi", agency: "\u0405\u0430fe Area Realty" }],
      ["station commander", { name: "Sandton Station Commander" }],
      ["zero crime", { name: "Thandi", agency: "Zero Crime Estates" }],
      ["low risk", { name: "Thandi", agency: "Low-risk area experts" }],
      ["polis", { name: "S.A. Polis" }],
      // Variants of each.
      ["full width (NFKC)", { name: "Thandi", agency: "\uff33\uff41\uff46\uff45 Homes" }],
      ["mathematical bold (NFKC)", { name: "\u{1d412}\u{1d400}\u{1d40f}\u{1d412}" }],
      ["zero-width joiner", { name: "za\u200d-stats" }],
      ["word joiner", { name: "Po\u2060lice Reservist" }],
      ["soft hyphen", { name: "Thandi", agency: "Ver\u00adified" }],
      ["variation selector", { name: "Sa\ufe0ffe Homes" }],
      ["Greek omicron", { name: "Thandi", agency: "P\u03bflice Partners" }],
      ["Cyrillic word, no claim", { name: "\u0421\u0435\u0440\u0433\u0435\u0439" }],
      ["Cherokee look-alike", { name: "\u13da\u13aaFE" }],
      ["listed compound, lower case", { name: "Thandi", agency: "safeguard properties" }],
      ["policing", { name: "Thandi", agency: "Community Policing Realty" }],
      ["polisie", { name: "Thandi", agency: "Polisie Vriende" }],
      ["rank beside a police word", { name: "Commander Botha", agency: "Sandton Station" }],
      ["zerocrime", { name: "Thandi", agency: "ZeroCrime Homes" }],
      ["no risk", { name: "Thandi", agency: "No Risk Realty" }],
      ["risk-free", { name: "Thandi", agency: "Risk-free Rentals" }],
      ["spaced word", { name: "Thandi", agency: "S a f e Homes" }],
      // Red Team round 3, M4: these printed on the round 3 build.
      ["small capitals", { name: "Thandi", agency: "\ua731\u1d00\ua730\u1d07 Homes" }],
      ["Afrikaans: Veilig Eiendomme", { name: "Thandi", agency: "Veilig Eiendomme" }],
      ["Afrikaans: Veiligste", { name: "Thandi", agency: "Veiligste Huise" }],
      ["Afrikaans: Krimvry", { name: "Thandi", agency: "Krimvry Eiendomme" }],
      ["isiZulu: Ukuphepha", { name: "Thandi", agency: "Ukuphepha Homes" }],
      ["split word: S afe", { name: "Thandi", agency: "S afe Homes" }],
      ["split word: Sa fe", { name: "Thandi", agency: "Sa fe Homes" }],
      ["Lo-crime", { name: "Thandi", agency: "Lo-crime Realty" }],
      ["Gangfree", { name: "Thandi", agency: "Gangfree Homes" }],
      ["Murder-free", { name: "Thandi", agency: "Murder-free Estates" }],
      ["lower-case compound", { name: "Thandi", agency: "safehomes realty" }],
      ["10 111 spaced", { name: "Thandi 10 111" }],
      ["10111 as the phone", { name: "Thandi", phone: "10 111" }],
    ];
    for (const [why, h] of hostile) {
      expect(agentProblem(h), why).not.toBeNull();
      expect(cleanAgent(h), why).toBeNull();
    }
    // Ordinary names still print: accents, apostrophes, Afrikaans particles, names with "safe"-like letters.
    for (const ok of [
      { name: "Zoë Nel", agency: "Coastal Realty" },
      { name: "Nomvula N\u02bcwa", agency: "Ubuntu Homes" },
      { name: "Thabo O'Reilly", agency: "Safari Properties" },
      { name: "Jacques le Roux", agency: "Copperleaf Estates" },
      { name: "Michelle McDonald", agency: "DeVilliers Homes" },
    ])
      expect(cleanAgent(ok), ok.name).not.toBeNull();
    // Constable is a real surname (John Constable): the box, not the list, marks it as the agent's own words.
    expect(cleanAgent({ name: "John Constable" })).not.toBeNull();
  });
  it("police ranks that are real surnames print; a rank beside a police word does not (judge round 3, nit)", () => {
    for (const ok of [
      { name: "Thabo Sergeant" },
      { name: "John Constable", agency: "Coastal Realty" },
      { name: "Lerato Major", agency: "Major Properties" },
      { name: "Commander Botha" },
      { name: "Pieter Captain", agency: "General Homes" },
      { name: "Anna Inspector" },
    ])
      expect(cleanAgent(ok), ok.name).not.toBeNull();
    for (const bad of [
      { name: "Sandton Station Commander" },
      { name: "Thabo", agency: "Station Commander Realty" },
      { name: "Sergeant Botha", agency: "Crime Intelligence" },
      { name: "Detective Constable Nel" },
      { name: "Captain Dlamini", agency: "Randburg Precinct" },
      { name: "Thabo Sergeant", agency: "Flying Squad Homes" },
      { name: "Major Botha", agency: "JMPD" },
      { name: "Thandi", agency: "StationCommander Homes" },
    ]) {
      expect(agentProblem(bad), bad.name).not.toBeNull();
      expect(cleanAgent(bad), bad.name).toBeNull();
    }
    // What prints is what reads: NFKC applied, invisible characters gone.
    expect(cleanAgent({ name: "Pie\u200bter \uff22otha" })!.name).toBe("Pieter Botha");
  });
  it("real names print: whole words only, no prefixes or run-together matches (Red Team round 3, S1)", () => {
    // Every name the Red Team found refused, and more real South African names and agencies.
    const names = [
      "Safeer Patel",
      "Safeera Khan",
      "Safeeyah Hendricks",
      "Safet Hod\u017ei\u0107",
      "Policarpo Fernandes",
      "Polisa Mokoena",
      "Nori Skosana",
      "Leonor Iskandar",
      "Barlow Riskin",
      "John Constable",
      "Oliver Ifeanyi",
      "Steve Rifkin",
      "Glen Dorsey",
      "Musa Fester",
      "Napoli Cele",
      "Thomas Apsley",
      "Jac\u00f3 Ferreira",
      "Th\u00e9r\u00e8se du Plessis",
      "Zo\u00eb Nel",
      "N'wa-Ngxola Baloyi",
      "Ma'Dlamini",
      "Kgaogelo Ma\u0161aba",
      "Nguy\u1ec5n Van An",
      "Jo-Anne van der Merwe-Smit",
      "Sipho Ndlovu",
      "Ayanda Dlamini",
      "Fatima Safodien",
    ];
    const agencies = [
      "Polistina Realty",
      "Engel & V\u00f6lkers",
      "Pam Golding Properties",
      "Seeff",
      "Sapsford Homes",
      "Safari Properties",
      "RE/MAX Living",
    ];
    expect(names.length).toBeGreaterThanOrEqual(20);
    for (const name of names) {
      expect(agentProblem({ name }), name).toBeNull();
      expect(cleanAgent({ name }), name).not.toBeNull();
    }
    for (const agency of agencies) expect(agentProblem({ name: "Pieter", agency }), agency).toBeNull();
  });
  it("never deletes stored details: refused ones are kept, not printed, and the panel says why (round 3, S1)", async () => {
    const store = new Map<string, string>();
    const g = globalThis as { localStorage?: unknown };
    const before = g.localStorage;
    g.localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    };
    try {
      const { loadAgent, readStored } = await import("../src/scripts/agent");
      const { AGENT_KEY, storedAgent } = await import("../src/lib/agent");
      // The judge's seeded SAPS profile: it never prints, it stays stored, and the reason is given.
      const saps = JSON.stringify({ name: "Sandton SAPS Crime Intelligence", phone: "10111" });
      store.set(AGENT_KEY, saps);
      expect(loadAgent()).toBeNull();
      expect(store.get(AGENT_KEY)).toBe(saps);
      const state = readStored();
      expect(state.agent).toBeNull();
      expect(state.refused?.name).toBe("Sandton SAPS Crime Intelligence");
      expect(state.refused?.why).toMatch(/za-stats or the police/);
      // A name main accepted that the round 3 screen refused: now it prints, and it was never removed.
      store.set(AGENT_KEY, JSON.stringify({ name: "Safeer Patel", agency: "", phone: "" }));
      expect(loadAgent()).toEqual({ name: "Safeer Patel", agency: "", phone: "" });
      expect(store.has(AGENT_KEY)).toBe(true);
      // Unreadable values are ignored, not removed.
      store.set(AGENT_KEY, "{not json");
      expect(loadAgent()).toBeNull();
      expect(store.get(AGENT_KEY)).toBe("{not json");
      // Acceptable details stay, written back cleaned.
      store.set(
        AGENT_KEY,
        JSON.stringify({ name: " Pie\u200bter ", agency: "Example Realty", phone: "082" }),
      );
      expect(loadAgent()).toEqual({ name: "Pieter", agency: "Example Realty", phone: "082" });
      expect(storedAgent(store.get(AGENT_KEY)!)).toEqual(JSON.parse(store.get(AGENT_KEY)!));
    } finally {
      g.localStorage = before;
    }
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
