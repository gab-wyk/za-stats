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
 * characters removed, accents dropped, look-alike letters, small capitals, digits and punctuation mapped), so
 * "Z.A-St4ts", "S A P S", "Verifíed", "Ｓａｆｅ" (full width), "ꜱᴀꜰᴇ" (small capitals) and "Sa\u200bfe" (zero-width
 * space) are caught too. Letters from any script but Latin are refused outright (judge Sprint 2, F8).
 *
 * Matching is by WHOLE WORD only (Red Team round 3, S1): a word, or two or three neighbouring words read
 * together ("Sa fe", "za stats", "crime free"), must equal a listed term. No prefixes and no substrings, so real
 * names that happen to begin with or contain a term's letters print: Safeer, Safet, Policarpo, Polisa,
 * Nori Skosana, Barlow Riskin, Glen Dorsey, Oliver Ifeanyi. Compounds such as "SafeHomes" are refused only
 * because they are on the explicit COMPOUNDS list (or split at their capital: "Safe Homes").
 */
const BLOCKED_WORDS = new Set([
  // za-stats itself.
  "zastats",
  "zastat",
  // The police.
  "saps",
  "police",
  "policing",
  "policeman",
  "polisie",
  "cpf",
  "reservist",
  // Government.
  "government",
  "gov",
  "official",
  "officially",
  // Verification and endorsement.
  "verified",
  "verify",
  "verification",
  "unverified",
  "certified",
  "certify",
  "certification",
  "accredited",
  "accreditation",
  "endorsed",
  "endorse",
  "endorsement",
  "approved",
  "guaranteed",
  "guarantee",
  "rated",
  "rating",
  // Safety claims: English, Afrikaans (veilig: safe) and isiZulu (phepha: safe).
  "safe",
  "safer",
  "safest",
  "safety",
  "secure",
  "veilig",
  "veiliger",
  "veiligste",
  "veiligheid",
  "ukuphepha",
  "kuphephile",
  "iphephile",
]);
/**
 * Police ranks are also real surnames and words in agency names (Thabo Sergeant, John Constable, Major
 * Properties), so they print on their own. Only beside a police word in the name or agency ("Sandton Station
 * Commander", "Sergeant Botha, Crime Intelligence") do they claim to speak for the police (judge round 3, nit).
 */
const RANKS = new Set([
  "constable",
  "sergeant",
  "sgt",
  "warrant",
  "lieutenant",
  "lt",
  "captain",
  "capt",
  "major",
  "colonel",
  "col",
  "brigadier",
  "general",
  "commissioner",
  "commander",
  "inspector",
  "superintendent",
  "detective",
]);
const POLICE_CONTEXT = new Set([
  "station",
  "precinct",
  "crime",
  "intelligence",
  "cid",
  "dpci",
  "hawks",
  "squad",
  "jmpd",
  "tmpd",
  "empd",
  "officer",
  "constable",
  "detective",
]);
/** A rank word beside a police word (or a second rank: "Detective Constable"). */
function rankClaim(words: string[]): boolean {
  const ranks = words.filter((w) => RANKS.has(w));
  if (!ranks.length) return false;
  return words.some((w) => POLICE_CONTEXT.has(w) && !(ranks.length === 1 && ranks[0] === w));
}

/** Run-together claims, matched as one word or as neighbouring words read together ("Zero Crime", "Low-risk"). */
const COMPOUNDS = new Set([
  "safehomes",
  "safehome",
  "safehouse",
  "safehouses",
  "safeproperties",
  "safeproperty",
  "saferealty",
  "safeestates",
  "safeestate",
  "safesuburbs",
  "safesuburb",
  "safeareas",
  "safearea",
  "safezone",
  "safeliving",
  "safeguard",
  "safeneighbourhoods",
  "veiligeiendomme",
  "veilighuise",
  "veiligwoon",
  "crimefree",
  "lowcrime",
  "locrime",
  "nocrime",
  "zerocrime",
  "crimeless",
  "crimeintel",
  "crimeintelligence",
  "crimestop",
  "lowrisk",
  "norisk",
  "zerorisk",
  "riskfree",
  "murderfree",
  "gangfree",
  "krimvry",
  "misdaadvry",
  "southafricanpolice",
  "stationcommander",
  "sapolis",
]);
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
  // Latin small capitals ("ꜱᴀꜰᴇ" reads SAFE; NFKC leaves them as they are).
  ᴀ: "a",
  ʙ: "b",
  ᴄ: "c",
  ᴅ: "d",
  ᴇ: "e",
  ꜰ: "f",
  ɢ: "g",
  ʜ: "h",
  ɪ: "i",
  ᴊ: "j",
  ᴋ: "k",
  ʟ: "l",
  ᴍ: "m",
  ɴ: "n",
  ᴏ: "o",
  ᴘ: "p",
  ꞯ: "q",
  ʀ: "r",
  ꜱ: "s",
  ᴛ: "t",
  ᴜ: "u",
  ᴠ: "v",
  ᴡ: "w",
  ʏ: "y",
  ᴢ: "z",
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

/** A listed term as a whole word, or as two or three neighbouring words read together ("Sa fe", "za stats"). */
function claims(words: string[]): boolean {
  for (const [i, w] of words.entries()) {
    if (BLOCKED_WORDS.has(w) || COMPOUNDS.has(w)) return true;
    for (const n of [2, 3]) {
      if (i + n > words.length) break;
      const joined = words.slice(i, i + n).join("");
      if (joined.length >= 4 && (BLOCKED_WORDS.has(joined) || COMPOUNDS.has(joined))) return true;
    }
  }
  return false;
}

/** Why a typed name or agency cannot be printed, or null if it can. */
export function agentProblem(raw: unknown): string | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const both: string[] = [];
  for (const field of ["name", "agency"] as const) {
    const v = typeof r[field] === "string" ? fold(r[field] as string) : "";
    if (!v.trim()) continue;
    if (/https?:|www\.|\.(co\.za|com|org|net|za)\b|@/.test(v))
      return "No web or email addresses: the page already carries za-stats' address.";
    // "10111" as a number of its own, spaced or dotted ("10 111") or not.
    const numbers: string[] = v.replace(/(\d)[\s.\-]+(?=\d)/g, "$1").match(/\d+/g) ?? [];
    const letters = [...v].map((c) => LOOKALIKE[c] ?? c).join("");
    // Single letters spaced or dotted out ("S. A. P. S.", "S a f e") are joined into one word first.
    const words = letters
      .replace(/\b([a-z])[\s.\-_]+(?=[a-z]\b)/g, "$1")
      .split(/[^a-z]+/)
      .filter(Boolean);
    both.push(...words);
    if (numbers.includes("10111") || claims(words) || rankClaim(both))
      return "Your name and agency only: no mention of za-stats or the police, and no claims such as safe, verified or certified.";
    if (NOT_LATIN.test(v))
      return "Please type your name and agency in Latin letters (a to z, with accents if you need them).";
  }
  // The police emergency number is never an agent's phone.
  const phone = typeof r.phone === "string" ? r.phone.replace(/[^\d]/g, "") : "";
  if (phone === "10111") return "That is the police emergency number: use your own phone number.";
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
