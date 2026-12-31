/** Questions people search for about an area, answered only from figures we publish. */
import { AUDIT_WORDS } from "./audit";
import { finYear, lowerText, num, partyName } from "./format";
import type { Scorecard } from "./scores";
import type { AreaMeta, Station } from "./types";
import { aroundText, schoolSummary } from "./extras";
import { validCollection } from "./living";
import { crimeShare } from "./scale";
import { visitorText } from "./glance";

export interface Qa {
  q: string;
  a: string;
}

const listed = (xs: string[]) =>
  xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`;

export function areaFaq(
  s: Station,
  c: Scorecard,
  placeNames: string[],
  latestYear: string,
  _areaCount: number,
  areaMeta: AreaMeta | null = null,
): Qa[] {
  const out: Qa[] = [];

  if (c.status.status === "no_data") {
    out.push({
      q: `How much crime is recorded in ${s.name}?`,
      a: `SAPS publishes no crime figures for ${s.name}, so there is nothing to compare. The station’s figures are blank or zero every year, which usually means it was merged with a neighbouring station or renamed. Ask the local community policing forum, and check the streets you care about in person.`,
    });
  } else if (c.status.status === "too_small") {
    out.push({
      q: `How much crime is recorded in ${s.name}?`,
      a: `Too few people live in ${s.name} to rate crime per resident fairly: one or two cases would swing any rate. Its page lists the cases SAPS recorded. Check the streets you care about in person.`,
    });
  } else if (c.violent || c.property) {
    const bits: string[] = [];
    if (c.violent)
      bits.push(
        `Recorded violent crime (murder, rape, serious assault, armed robbery and carjacking) per resident is ${lowerText(c.violent.word.charAt(0))}${c.violent.word.slice(1).replace(/, but (.+) ([\d\s,]+×)$/, ", but $1 is $2 the SA rate")}. ${c.violent.note}. Per resident, ${lowerText(crimeShare(c.violent.pct, "the country’s rated precincts"))}.`,
      );
    if (c.property)
      bits.push(
        `Home burglary and theft from cars, each against the SA rate: ${c.property.note?.replace(/^Recorded: /, "")}.`,
      );
    if (c.direction) bits.push(c.direction.detail);
    if (c.visitor) bits.push(visitorText(s.name, c.visitor));
    bits.push(
      `Figures are SAPS crime statistics to ${latestYear}, for the police precinct that covers ${s.name}. No place is free of risk; check streets you care about in person.`,
    );
    out.push({ q: `How much crime is recorded in ${s.name}?`, a: bits.join(" ") });
  }

  const life: string[] = [];
  const pop = s.area?.population;
  if (pop)
    life.push(
      `About ${num(pop < 1000 ? Math.max(10, Math.round(pop / 10) * 10) : Math.round(pop / 100) * 100)} people live in the ${s.name} precinct${s.area?.density ? ` (${num(s.area.density)} per km²)` : ""}.`,
    );
  if (c.convenience && s.amenities) {
    const get = (k: string) => s.amenities?.counts.find((x) => x.key === k);
    const food = get("food");
    const health = get("health");
    const transport = get("transport");
    life.push(
      `OpenStreetMap shows ${num(food?.in_area ?? 0)} food shops, ${num(health?.in_area ?? 0)} health facilities (clinics, hospitals, doctors) and ${num(transport?.in_area ?? 0)} transport stops inside it.`,
    );
  }
  if (life.length) out.push({ q: `What is it like to live in ${s.name}?`, a: life.join(" ") });

  if (placeNames.length)
    out.push({
      q: `Which suburbs and towns are in the ${s.name} precinct?`,
      a: `${listed(placeNames.slice(0, 12))}${placeNames.length > 12 ? ` and ${placeNames.length - 12} more` : ""}. These are the suburbs and towns inside the ${s.name} police precinct.`,
    });

  if (s.schools) {
    const top = s.schools.list
      .filter((r) => r.pass_pct !== null && (r.wrote ?? 0) >= 20)
      .sort((a, b) => (b.pass_pct ?? 0) - (a.pass_pct ?? 0))
      .slice(0, 3)
      .map((r) => `${r.name} (${num(r.pass_pct, 0)}%)`);
    out.push({
      q: `What are the schools like in ${s.name}?`,
      a:
        `${s.name} has ${num(s.schools.count)} ${s.schools.count === 1 ? "school" : "schools"}. ` +
        schoolSummary(s.schools, areaMeta?.schools) +
        (top.length ? ` Highest matric pass rates: ${listed(top)}.` : "") +
        " Source: Department of Basic Education.",
    });
  }

  if (s.access?.length) {
    const pick = s.access.filter((a) => ["rail", "hospital", "mall", "airport"].includes(a.key));
    out.push({
      q: `How far is ${s.name} from a hospital, train station and airport?`,
      a: `${pick.map((a) => `Nearest ${lowerText(a.label)}: ${a.name ? `${a.name}, ` : ""}about ${num(a.km, a.km < 10 ? 1 : 0)} km`).join(". ")}. ${aroundText(s.name, s.access)} Straight-line distances from OpenStreetMap.`,
    });
  }

  const vote = s.electoral?.results.at(-1);
  const audit = s.municipality?.audit.at(-1);
  if (s.municipality?.name || vote) {
    const bits: string[] = [];
    if (s.municipality?.name) bits.push(`${s.name} falls under ${s.municipality.name}.`);
    if (audit)
      bits.push(
        `The Auditor-General’s opinion on its accounts for ${finYear(audit.year)}: ${AUDIT_WORDS[audit.code]?.opinion ?? lowerText(audit.label)}.`,
      );
    const fin = s.municipality?.finance;
    const collected = validCollection(fin);
    if (collected !== null)
      bits.push(
        `${fin!.year ? `In ${finYear(fin!.year)} it` : "It"} collected ${num(collected, 0)}% of what it billed for rates and services${fin!.cash_months !== null ? ` and held ${num(fin!.cash_months, 1)} months of cash` : ""}.`,
      );
    const water = s.municipality?.services?.find((v) => v.key === "piped_water");
    const power = s.municipality?.services?.find((v) => v.key === "electricity");
    if (water && power)
      bits.push(
        `In the 2022 Census, ${num(water.pct, 0)}% of its households had piped water and ${num(power.pct, 0)}% had electricity for lighting.`,
      );
    if (vote)
      bits.push(
        `In the ${vote.year} ${vote.election} election, ${partyName(vote.top_party)} led the local ward vote with ${num(vote.top_party_share_pct, 1)}% on a ${num(vote.turnout_pct, 0)}% turnout.`,
      );
    out.push({ q: `Who runs ${s.name}?`, a: bits.join(" ") });
  }
  return out;
}

export function faqJsonLd(faq: Qa[]) {
  return {
    "@type": "FAQPage",
    mainEntity: faq.map((x) => ({
      "@type": "Question",
      name: x.q,
      acceptedAnswer: { "@type": "Answer", text: x.a },
    })),
  };
}
