/**
 * The plain-language summary and key figures for each topic of an area: shared by the area page
 * and its printable report, so both always say the same thing.
 */
import { categoryLabel, getIndex, getMeta } from "./data";
import { standing, type DistKey } from "./dist";
import { aroundText } from "./extras";
import { distance, finYear, lowerText, monthLabel, num, people as peopleText, share } from "./format";
import { shortLabel } from "./labels";
import {
  driveTime,
  environmentLede,
  environmentNums,
  serviceLede,
  validCollection,
  wsaShort,
  serviceNums,
  type KeyNum,
} from "./living";
import { getScorecard, getScorecards, hubInside, recentWindow, shownTrend, verdict } from "./scores";
import { changeText, FEW_CASES_NOTE, NONRES_NOTE, tooFew } from "./scale";
import type { Station } from "./types";

export type { KeyNum };

/** The Auditor-General's opinions in the official words. */
const AG_OPINION: Record<string, string> = {
  unqualified: "unqualified, no findings",
  unqualified_emphasis_of_matter: "unqualified, with findings",
  qualified: "qualified",
  adverse: "adverse",
  disclaimer: "disclaimer",
};

/** The crimes a key figure can count, as counted things. */
const PLURAL: Record<string, string> = {
  carjacking: "Carjackings",
  "theft-from-motor-vehicle": "Thefts from cars",
  "robbery-aggravating": "Armed robberies",
  rape: "Rapes",
  "assault-gbh": "Serious assaults",
};

/** What each Auditor-General outcome says about a council's accounts, in plain words. */
const AG_MEANS: Record<string, string> = {
  unqualified:
    "The accounts are reliable, and the auditor found nothing wrong with reporting or following the law.",
  unqualified_emphasis_of_matter:
    "The accounts are reliable, but the auditor found faults in how the council reports its results or follows the law.",
  qualified: "Parts of the accounts could not be relied on.",
  adverse: "The accounts had too many errors to be relied on.",
  disclaimer: "The council could not give the auditor enough evidence to judge the accounts.",
};

/** The crimes compared per resident against the national rate (bars, lede, compare). */
export const RATIO_KEYS = [
  "murder",
  "rape",
  "assault-gbh",
  "robbery-aggravating",
  "carjacking",
  "burglary-residential",
  "theft-from-motor-vehicle",
];

/** The words beside a count of too few cases, in place of a rank. */
export const FEW_CASES_KF = `${FEW_CASES_NOTE[0]!.toUpperCase()}${FEW_CASES_NOTE.slice(1)}`;

/** One crime against the SA rate: a row of the panel's list and of components/charts/RatioBars.astro. */
export interface RatioBarRow {
  /** The SAPS category it is. */
  key: string;
  label: string;
  ratio: number;
  count: number | null;
  /** Under MIN_CASES_FOR_RATIO cases: the count with FEW_CASES_NOTE, no bar and no multiple. */
  few: boolean;
  /** Against the year before: "down 15% on 2024/25", "13 cases in 2024/25", or "" when unknown. */
  change: string;
  /** "Per resident, higher than 63% of precincts", for the crimes that are key figures too. */
  rank: string | null;
}

const listed = (xs: string[]) =>
  xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`;

export function areaTopics(s: Station) {
  const meta = getMeta();
  const index = getIndex();
  const latest = meta.latest_year;
  const partial = meta.partial;
  const areaMeta = meta.area;
  const audit = s.municipality?.audit ?? [];
  const lastAudit = audit.at(-1) ?? null;

  const card = getScorecard(s.id);
  const cards = getScorecards();
  const st = card.status;
  const rated = st.status === "ok";
  const short = (key: string) => shortLabel(key, categoryLabel(key));

  // What stands out: crimes well above and well below the national rate, per resident.
  const rateRows = (s.analysis?.rates ?? [])
    .filter((r) => RATIO_KEYS.includes(r.key) && r.national)
    .map((r) => {
      const rate = r.eb ?? r.rate;
      const c = s.categories.find((x) => x.key === r.key);
      return rate === null
        ? null
        : {
            key: r.key,
            rate,
            national: r.national!,
            ratio: rate / r.national!,
            count: c?.count ?? r.count,
            prev: c?.prev ?? null,
          };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);
  const above = rated
    ? rateRows
        .filter((c) => c.ratio >= 1.5 && !tooFew(c.count))
        .sort((a, b) => b.ratio - a.ratio)
        .slice(0, 4)
    : [];
  const below = rated
    ? rateRows
        .filter(
          (c) =>
            c.ratio <= 0.67 &&
            // From too few cases nothing is said to be low.
            !tooFew(c.count) &&
            ["murder", "assault-gbh", "robbery-aggravating", "rape", "burglary-residential"].includes(c.key),
        )
        .sort((a, b) => a.ratio - b.ratio)
        .slice(0, 3)
    : [];

  const indexById = new Map(index.map((r) => [r.id, r]));
  // Alternatives: areas most like this one (pipeline peers) and neighbours, with less crime.
  const safety = (id: string) => {
    const c = cards.get(id);
    return c?.violent && c.property && c.status.nonres === null ? (c.violent.pct + c.property.pct) / 2 : null;
  };
  const mine = rated ? safety(s.id) : null;
  const alt = (ids: string[]) =>
    mine === null || !card.violent || !card.property
      ? []
      : ids
          .map((id) => ({ id, v: safety(id), row: indexById.get(id), c: cards.get(id) }))
          // Lower overall, and no worse on either kind of crime, so the list never contradicts its heading.
          .filter(
            (x) =>
              x.v !== null &&
              x.row &&
              x.c &&
              x.v < mine - 5 &&
              x.c.violent!.pct <= card.violent!.pct &&
              x.c.property!.pct <= card.property!.pct,
          )
          .sort((a, b) => a.v! - b.v!)
          .slice(0, 4);
  const saferPeers = alt((s.analysis?.peers?.areas ?? []).map((p) => p.id));
  const saferNear = alt(s.neighbours.map((n) => n.id)).filter((x) => !saferPeers.some((y) => y.id === x.id));
  const dataTo = partial ? monthLabel(partial.last_month) : latest;
  const prevYear = meta.previous_year;
  // Plain-language summaries and three key numbers per topic.
  const ebRate = (key: string) => s.analysis?.rates.find((r) => r.key === key)?.eb ?? null;
  const RATE_DIST: Record<string, DistKey> = {
    murder: "rate-murder",
    "burglary-residential": "rate-burglary",
    carjacking: "rate-carjacking",
    "robbery-aggravating": "rate-robbery",
    "assault-gbh": "rate-assault",
    "theft-from-motor-vehicle": "rate-car-theft",
    rape: "rate-rape",
  };
  // Areas too small to rate show their counts without placing them among all areas; too few cases are not placed.
  const withRate = (key: string, count: number | null) =>
    !rated || !RATE_DIST[key]
      ? {}
      : tooFew(count)
        ? { note: FEW_CASES_KF }
        : { dist: RATE_DIST[key], v: ebRate(key) };
  /** One crime as a key figure: "96", "Home burglaries in 2025/26, down 15% on 2024/25", and its rank. */
  const crimeNum = (
    what: string,
    c: { key: string; count: number | null; prev: number | null },
    withChange = true,
  ): KeyNum => {
    const change = withChange ? changeText(c.prev, c.count, prevYear) : "";
    return {
      value: num(c.count),
      label: `${what} in ${latest}${change ? `, ${change}` : ""}`,
      what,
      where: `${latest}${change ? `, ${change}` : ""}`,
      ...withRate(c.key, c.count),
    };
  };
  const cat = (key: string) => s.categories.find((c) => c.key === key);
  const w = recentWindow();
  const tt = shownTrend(s);
  const from = tt?.from ?? "2016/17";
  const lately = w ? `${w.now} against ${w.before}` : "the last 12 months";
  const trendWord: Record<string, string> = {
    Steady: `Recorded crime shows no clear rise or fall since ${from}.`,
    Improving: `Recorded crime has been falling since ${from}.`,
    Worsening: `Recorded crime has been rising since ${from}.`,
    Mixed: "The long trend and the last 12 months point different ways.",
    "Rising lately": `Recorded crime rose in ${lately}, by more than its normal ups and downs.`,
    "Easing lately": `Recorded crime fell in ${lately}, by more than its normal ups and downs.`,
    "Too soon to tell": card.direction?.detail ?? "",
  };
  // "is about the SA rate per resident, but murder is 2,1× that rate": the rating's own words, as a sentence.
  const violentSentence = card.violent
    ? `Violent crime per resident is ${card.violent.word.charAt(0).toLowerCase()}${card.violent.word
        .slice(1)
        .replace(/, but (.+) ([\d\s,]+×)$/, ", but $1 is $2 that rate")}.`
    : "";
  const led = card.violent?.headline?.key;
  // Named only when no crime is further above it: the list below has every multiple.
  const standsOut = above[0] && above[0].key !== led ? above[0] : undefined;
  const safetyLede =
    st.status === "no_data"
      ? ""
      : st.status === "too_small"
        ? `About ${num(Math.max(10, Math.round((s.area?.population ?? 0) / 10) * 10))} people live here, so few that one or two cases would swing any rate. These are the cases SAPS recorded in ${latest}.`
        : [
            violentSentence,
            standsOut ? `${short(standsOut.key)} is furthest above the SA rate.` : "",
            below.length
              ? `${listed(below.map((c, i) => (i === 0 ? short(c.key) : lowerText(short(c.key)))))} ${below.length > 1 ? "are" : "is"} below the SA rate.`
              : "",
            st.nonres
              ? `${s.name} is ${NONRES_NOTE[st.nonres]}: far more people work, shop or travel here than live here, so armed robbery, theft from cars and carjacking per resident overstate the risk to those who do.`
              : "",
            card.violent?.tone === "poor" && card.property?.tone === "good"
              ? "Recorded break-ins are low, but people without insurance seldom report them."
              : "",
            card.direction ? (trendWord[card.direction.word] ?? "") : "",
          ]
            .filter(Boolean)
            .join(" ") || verdict(s, card);
  const safetyNums: KeyNum[] =
    st.status === "no_data"
      ? []
      : [
          ...(cat("murder") ? [crimeNum("Murders", cat("murder")!, false)] : []),
          ...(cat("burglary-residential") ? [crimeNum("Home burglaries", cat("burglary-residential")!)] : []),
          ...(above[0] && above[0].key !== "burglary-residential" && above[0].key !== "murder"
            ? [crimeNum(PLURAL[above[0].key] ?? short(above[0].key), above[0])]
            : cat("carjacking")
              ? [crimeNum("Carjackings", cat("carjacking")!)]
              : []),
        ];
  const pop = s.area?.population ?? null;
  const people = pop ? peopleText(Math.max(10, pop)) : null;
  const inside = hubInside(s);
  const livingLede = s.access?.length ? aroundText(s.name, s.access) : "";
  const near1 = (key: string) => s.access?.find((a) => a.key === key);
  const commute = s.living?.commute;
  const fixedDown = s.living?.internet?.fixed_down;
  const livingNums: KeyNum[] = [
    ...(people
      ? [
          {
            value: people,
            label: "Residents (Census 2022)",
            what: "Residents",
            where: "Census 2022",
            dist: "residents" as DistKey,
            v: pop,
          },
        ]
      : []),
    ...(commute?.hub && !inside
      ? [
          {
            value: driveTime(commute.min),
            label: `Drive to ${commute.hub} from the precinct’s centre, without traffic`,
            what: `Drive to ${commute.hub}`,
            where: "From the precinct’s centre, without traffic",
            dist: "commute" as DistKey,
            v: commute.min,
          },
        ]
      : []),
    ...(fixedDown !== null && fixedDown !== undefined
      ? [
          {
            value: `${num(fixedDown)} Mbps`,
            label: "Average home internet speed test",
            dist: "internet" as DistKey,
            v: fixedDown,
          },
        ]
      : []),
    ...(near1("hospital")
      ? [
          {
            value: distance(near1("hospital")!.km),
            label: near1("hospital")!.name || "Nearest hospital",
            what: "Nearest hospital",
            ...(near1("hospital")!.name ? { where: near1("hospital")!.name } : {}),
            dist: "hospital" as DistKey,
            v: near1("hospital")!.km,
          },
        ]
      : []),
    ...(near1("rail") && near1("rail")!.km <= 30
      ? [
          {
            value: distance(near1("rail")!.km),
            label: /station/i.test(near1("rail")!.name)
              ? near1("rail")!.name
              : `${near1("rail")!.name || "Nearest"} station`,
            what: "Nearest train station",
            ...(near1("rail")!.name ? { where: near1("rail")!.name } : {}),
          },
        ]
      : near1("mall")
        ? [
            {
              value: distance(near1("mall")!.km),
              label: near1("mall")!.name || "Nearest shopping centre",
              what: "Nearest shopping centre",
              ...(near1("mall")!.name ? { where: near1("mall")!.name } : {}),
            },
          ]
        : []),
  ].slice(0, 3);
  const svcLede = serviceLede(s);
  const svcNums = serviceNums(s, areaMeta);
  const envLede = environmentLede(s);
  const envNums = environmentNums(s);
  const fin = s.municipality?.finance ?? null;
  const collected = validCollection(fin);
  const finIn = fin?.year ? `, ${finYear(fin.year)}` : "";
  const water = s.municipality?.services?.find((v) => v.key === "piped_water");
  const muniName = s.municipality?.name ?? "The municipality";
  const muniShort = s.municipality?.name ? wsaShort(s.municipality.name) : "The municipality";
  const councilLede = s.municipality
    ? lastAudit
      ? lastAudit.code === "outstanding"
        ? `The accounts for ${finYear(lastAudit.year)} did not reach the auditor in time.`
        : `The Auditor-General’s opinion for ${finYear(lastAudit.year)}: ${AG_OPINION[lastAudit.code] ?? lowerText(lastAudit.label)}. ${AG_MEANS[lastAudit.code] ?? ""}`.trim()
      : ""
    : "Not known. This precinct has no published outline.";
  // Council figures describe the whole municipality, so they are labelled with its name and placed
  // among councils, not among precincts.
  const councilNums: KeyNum[] = [
    ...(water
      ? [
          {
            value: share(water.pct),
            label: `Homes with piped water, all of ${muniShort} (Census 2022)`,
            what: "Homes with piped water",
            where: `All of ${muniShort}, Census 2022`,
            dist: "piped-water" as DistKey,
            v: water.pct,
          },
        ]
      : []),
    ...(collected !== null
      ? [
          {
            value: `${num(collected, 0)}%`,
            label: `Bills collected, ${muniShort}${finIn}`,
            what: "Bills collected",
            // The payment of old bills counts too, so the share can pass 100%.
            where: `${muniShort}${finIn}${Math.round(collected) > 100 ? ", old bills included" : ""}`,
            dist: "collection" as DistKey,
            v: collected,
          },
        ]
      : []),
    ...(fin?.cash_months !== null && fin?.cash_months !== undefined
      ? [
          {
            value: `${num(fin.cash_months, 1)} months`,
            label: `Cash in hand, ${muniShort}${finIn}`,
            what: "Cash in hand",
            where: `${muniShort}${finIn}`,
            dist: "cash" as DistKey,
            v: fin.cash_months,
          },
        ]
      : []),
  ];

  const m = s.schools?.matric;
  const ratedSchools = Boolean(card.schools);
  const schoolFigs: KeyNum[] = s.schools
    ? [
        { value: num(s.schools.count), label: "Schools in the precinct" },
        ...(m?.pct !== null && m?.pct !== undefined
          ? [
              {
                value: `${num(m.pct, 0)}%`,
                what: "Matric pass",
                where: `${areaMeta?.schools?.nsc_year ?? ""}, ${m.schools} ${m.schools === 1 ? "school" : "schools"}${ratedSchools ? "" : ", too few to speak for the precinct"}`,
                label: `Matric pass, ${areaMeta?.schools?.nsc_year ?? ""}, ${m.schools} ${m.schools === 1 ? "school" : "schools"}${ratedSchools ? "" : " (too few to speak for the precinct)"}`,
                ...(ratedSchools ? { dist: "matric" as DistKey, v: m.pct } : {}),
              },
            ]
          : []),
        { value: num(s.schools.learners), label: "Learners" },
      ]
    : [];

  // Rate per resident against the national rate, the same comparison as the summary sentence.
  const rankOf = (key: string) => {
    const k = safetyNums.find((n) => n.dist && n.dist === RATE_DIST[key]);
    return k?.dist && k.v !== null && k.v !== undefined ? (standing(k.dist, k.v)?.text ?? null) : null;
  };
  const ratioRows: RatioBarRow[] = rated
    ? RATIO_KEYS.map((k) => {
        const r = s.analysis?.rates.find((x) => x.key === k);
        const v = r?.eb ?? r?.rate ?? null;
        const count = cat(k)?.count ?? r?.count ?? null;
        return r && v !== null && r.national
          ? {
              key: k,
              label: short(k),
              ratio: v / r.national,
              count,
              few: tooFew(count),
              change: changeText(cat(k)?.prev, count, prevYear),
              rank: rankOf(k),
            }
          : null;
      }).filter((r): r is RatioBarRow => r !== null)
    : [];

  return {
    card,
    ratioRows,
    above,
    below,
    short,
    cat,
    dataTo,
    saferPeers,
    saferNear,
    safetyLede,
    safetyNums,
    livingLede,
    livingNums,
    svcLede,
    svcNums,
    envLede,
    envNums,
    councilLede,
    councilNums,
    schoolFigs,
    muniName,
  };
}
