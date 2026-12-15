/**
 * The free branded agent pack (Sprint 2, 4R): an agent's name, agency and phone, kept only in this browser's
 * localStorage and written onto the printed report and pack by the browser. Nothing here, or in
 * scripts/agent.ts, sends them anywhere: no form, no request, no analytics, no share link carries them.
 * Pure and client-safe; unit-tested.
 */

export interface Agent {
  name: string;
  agency: string;
  phone: string;
}

/** The one localStorage key. Clearing it removes every trace. */
export const AGENT_KEY = "zastats-agent";
export const AGENT_LIMITS = { name: 40, agency: 40, phone: 20 } as const;

/** The locked wording: an agent can fill in who they are, never change what za-stats says about them. */
export const NOT_ENDORSED = "za-stats does not verify or endorse this agent.";
/** The label over the agent's own words on the sheet: they are the agent's, not za-stats'. */
export const AGENT_LABEL = "Agent's details (unverified)";
/** za-stats' own line, printed on a row of its own under the agent's details. */
export const ZA_LINE = `Prepared using za-stats. ${NOT_ENDORSED}`;

/**
 * Free text an agent may not print under the za-stats masthead (Red Team Sprint 2, S2): our name, the police's,
 * and claims about the area or the agent. Matched on a folded copy (`fold`: Unicode NFKC, invisible format
 * characters removed, accents dropped, look-alike letters, digits and punctuation mapped), so "Z.A-St4ts",
 * "S A P S", "Verifíed", "Ｓａｆｅ" (full width) and "Sa\u200bfe" (zero-width space) are caught too. Letters from
 * any script but Latin are refused outright (judge Sprint 2, F8: "Ѕаfe" in Cyrillic printed).
 */
const BLOCKED_SQUASHED = [
  "zastats",
  "zastat",
  "police",
  "polisie",
  "saps",
  "southafricanpolice",
  "crimeintel",
  "crimestop",
  "10111",
  "verif",
  "certif",
  "accredit",
  "endorse",
  "approved",
  "official",
  "guarantee",
  "government",
  "crimefree",
  "lowcrime",
  "nocrime",
  "zerocrime",
  "crimeless",
  "lowrisk",
  "norisk",
  "zerorisk",
  "riskfree",
  "safest",
  "safety",
  "secure",
  "commander",
  "constable",
  "sergeant",
] as const;
/** Short words checked as whole words only, so "Thomas Apsley" or "Sapsford" stay printable. */
const BLOCKED_WORDS = new Set([
  "saps",
  "safe",
  "safer",
  "cpf",
  "gov",
  "rating",
  "rated",
  "polis",
  "cop",
  "cops",
]);
/**
 * Word beginnings that are refused whatever follows (judge Sprint 2, F8: "SafeHomes Realty", "Policing
 * Partners"). "safe" catches SafeHomes and Safeguard; "polic" policing and policeman; "polis" polisie.
 */
const BLOCKED_PREFIXES = ["safe", "polic", "polis"] as const;
const LOOKALIKE: Record<string, string> = {
  "0": "o",
  "1": "i",
  "3": "e",
  "4": "a",
  "5": "s",
  "7": "t",
  $: "s",
  "@": "a",
  "|": "l",
  "!": "i",
  // Latin letters that are not plain a-z but read as them.
  ı: "i",
  ł: "l",
  ø: "o",
  đ: "d",
  ħ: "h",
  ß: "ss",
  æ: "ae",
  œ: "oe",
  ſ: "s",
  ʃ: "s",
  ɑ: "a",
  ɡ: "g",
  ɩ: "i",
  ʋ: "u",
  // Cyrillic and Greek letters that look like Latin ones. These are refused anyway (LATIN_ONLY); mapping them
  // too means the reason a reader sees names the claim, and a later change to the script rule still blocks them.
  а: "a",
  в: "b",
  е: "e",
  ё: "e",
  ѕ: "s",
  і: "i",
  ї: "i",
  ј: "j",
  к: "k",
  м: "m",
  н: "h",
  о: "o",
  р: "p",
  с: "c",
  т: "t",
  у: "y",
  х: "x",
  ԁ: "d",
  ӏ: "l",
  ԛ: "q",
  ԝ: "w",
  α: "a",
  β: "b",
  ε: "e",
  η: "n",
  ι: "i",
  κ: "k",
  ν: "v",
  ο: "o",
  ρ: "p",
  τ: "t",
  υ: "u",
  χ: "x",
  ω: "w",
};
/** Invisible format characters (zero-width space and joiners, soft hyphen, word joiner, BOM, bidi marks...). */
const FORMAT = /[\p{Cf}\u034f\u115f\u1160\u17b4\u17b5\u180b-\u180f\u3164\ufe00-\ufe0f\uffa0]/gu;
/** A letter from a script other than Latin (Cyrillic "Ѕ", Greek "ο", Cherokee "Ꮪ"...). */
const NOT_LATIN = /[^\P{L}\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u;

/** The text as it reads: NFKC, with no invisible characters. */
const visible = (v: string) => v.normalize("NFKC").replace(FORMAT, "");

/** For matching only: words split where lower case meets upper ("SafeHomes"), accents and case dropped. */
function fold(v: string): string {
  return visible(v)
    .replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase();
}

/** Why a typed name or agency cannot be printed, or null if it can. */
export function agentProblem(raw: unknown): string | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  for (const field of ["name", "agency"] as const) {
    const v = typeof r[field] === "string" ? fold(r[field] as string) : "";
    if (!v.trim()) continue;
    if (/https?:|www\.|\.(co\.za|com|org|net|za)\b|@/.test(v))
      return "No web or email addresses: the page already carries za-stats' address.";
    // Digits kept for "10111"; look-alikes mapped for the words.
    const digits = v.replace(/[^0-9]/g, "");
    const letters = [...v].map((c) => LOOKALIKE[c] ?? c).join("");
    const squashed = letters.replace(/[^a-z]/g, "");
    // Single letters spaced or dotted out ("S. A. P. S.") are joined into one word first.
    const words = letters
      .replace(/\b([a-z])[\s.\-_]+(?=[a-z]\b)/g, "$1")
      .split(/[^a-z]+/)
      .filter(Boolean);
    if (
      digits.includes("10111") ||
      BLOCKED_SQUASHED.some((b) => b.length > 4 && squashed.includes(b)) ||
      words.some((w) => BLOCKED_WORDS.has(w) || BLOCKED_PREFIXES.some((p) => w.startsWith(p)))
    )
      return "Your name and agency only: no mention of za-stats or the police, and no claims such as safe, verified or certified.";
    if (NOT_LATIN.test(v))
      return "Please type your name and agency in Latin letters (a to z, with accents if you need them).";
  }
  return null;
}

// Control characters (and the bidi overrides that could reorder the locked sentence) never reach the page.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f‎‏‪-‮⁦-⁩]/g;

function clip(v: unknown, max: number): string {
  return typeof v === "string"
    ? visible(v.replace(CONTROL, " ")).replace(/\s+/g, " ").trim().slice(0, max).trim()
    : "";
}

/**
 * A stored or typed agent, cleaned: trimmed, length-limited, phone digits and + ( ) - only. Null without a name,
 * or when the name or agency says something an agent may not print (agentProblem).
 */
export function cleanAgent(raw: unknown): Agent | null {
  if (!raw || typeof raw !== "object") return null;
  if (agentProblem(raw)) return null;
  const r = raw as Record<string, unknown>;
  const name = clip(r.name, AGENT_LIMITS.name);
  if (!name) return null;
  return {
    name,
    agency: clip(r.agency, AGENT_LIMITS.agency),
    phone: clip(r.phone, AGENT_LIMITS.phone)
      .replace(/[^\d+() -]/g, "")
      .trim(),
  };
}

/** A stored value (the raw localStorage string), cleaned; null when it is unreadable or refused. */
export function storedAgent(raw: string | null): Agent | null {
  if (raw === null) return null;
  try {
    return cleanAgent(JSON.parse(raw));
  } catch {
    return null;
  }
}

/** The agent's own words, each in quotes: "“Pieter Botha”, “Example Realty”, 082 555 0101". */
export function agentWho(a: Agent): string {
  return [`“${a.name}”`, a.agency ? `“${a.agency}”` : "", a.phone].filter(Boolean).join(", ");
}

/**
 * The whole printed text, as a reader sees it: "Agent's details (unverified): “Pieter Botha”, “Example Realty”,
 * 082 555 0101. Prepared using za-stats. za-stats does not verify or endorse this agent."
 */
export function agentLine(a: Agent): string {
  return `${AGENT_LABEL}: ${agentWho(a)}. ${ZA_LINE}`;
}

/**
 * A WhatsApp share link for a page: wa.me with only the page's own address and a fixed line of text. It never
 * carries the agent's details (the B2 acceptance test checks every request while a branded pack prints).
 */
export function whatsappHref(title: string, pageUrl: string): string {
  return `https://wa.me/?text=${encodeURIComponent(`${title}: ${pageUrl}`)}`;
}
