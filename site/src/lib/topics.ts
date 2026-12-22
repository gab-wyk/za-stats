/**
 * The plain-language summary and key figures for each topic of an area: shared by the area page
 * and its printable report, so both always say the same thing.
 */
import { categoryLabel, getIndex, getMeta } from "./data";
import type { DistKey } from "./dist";
import { aroundText } from "./extras";
import { finYear, lowerText, monthLabel, num } from "./format";
import { shortLabel } from "./labels";
import {
  commuteLine,
  driveTime,
  environmentLede,
  environmentNums,
  internetLine,
  serviceLede,
  validCollection,
  wsaShort,
  serviceNums,
  type KeyNum,
} from "./living";
import { getScorecard, getScorecards, hubInside, recentWindow, shownTrend, verdict } from "./scores";
import { FEW_CASES_NOTE, fewMurders, NONRES_NOTE } from "./scale";
import type { Station } from "./types";

export type { KeyNum };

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

/** The key figure's words beside 0 to 4 murders, in place of a percentile and a smoothed rate. */
export const FEW_MURDERS_KF = `${FEW_CASES_NOTE[0]!.toUpperCase()}${FEW_CASES_NOTE.slice(1)} with other areas`;

/** One bar of the area page's ratio chart (components/charts/RatioBars.astro). */
export interface RatioBarRow {
  /** The SAPS category it is. */
  key: string;
  label: string;
  ratio: number;
  count: number | null;
  /** 0 to 4 murders: drawn as the count with FEW_CASES_NOTE, no bar (F9). */
  few: boolean;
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
            yoy: c?.yoy ?? null,
          };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);
  const above = rated
    ? rateRows
        .filter((c) => c.ratio >= 1.5 && c.count >= 10)
        .sort((a, b) => b.ratio - a.ratio)
        .slice(0, 4)
    : [];
  const below = rated
    ? rateRows
        .filter(
          (c) =>
            c.ratio <= 0.67 &&
            // Murder from 0 to 4 cases: too few to say it is low (F9).
            !fewMurders(c.key, c.count) &&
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
  // Areas too small to rate show their counts without placing them among all areas.
  const withRate = (key: string) => (rated && RATE_DIST[key] ? { dist: RATE_DIST[key], v: ebRate(key) } : {});
  const change = (c: { yoy: number | null }) =>
    c.yoy === null || !prevYear
      ? ""
      : Math.round(c.yoy * 100) === 0
        ? `, no change on ${prevYear}`
        : `, ${c.yoy > 0 ? "up" : "down"} ${num(Math.abs(c.yoy * 100), 0)}% on ${prevYear}`;
  const cat = (key: string) => s.categories.find((c) => c.key === key);
  const w = recentWindow();
  const tt = shownTrend(s);
  const from = tt?.from ?? "2016/17";
  const trendWord: Record<string, string> = {
    Steady: `Recorded crime shows no clear rise or fall from ${from} to ${tt?.to ?? latest}.`,
    Improving: `Recorded crime has been falling since ${from}.`,
    Worsening: `Recorded crime has been rising since ${from}.`,
    Mixed: "The long trend and the last 12 months point different ways.",
    "Rising lately": `Crime rose in ${w ? `${w.now} against ${w.before}` : "the last 12 months"}, more than normal ups and downs.`,
    "Easing lately": `Crime eased in ${w ? `${w.now} against ${w.before}` : "the last 12 months"}, more than normal ups and downs.`,
    "Too soon to tell": card.direction?.detail ?? "",
  };
  const per = (v: number) => num(v, v < 10 ? 1 : 0);
  const safetyLede =
    st.status === "no_data"
      ? ""
      : st.status === "too_small"
        ? `About ${num(Math.max(10, Math.round((s.area?.population ?? 0) / 10) * 10))} people live here: so few that one or two cases would swing any rate per resident. These are the cases SAPS recorded in ${latest}, without a rating.`
        : [
            st.nonres
              ? `${s.name} is ${NONRES_NOTE[st.nonres]}. Far more people work, shop or travel here than live here, so street crimes per resident (armed robbery, theft from cars, carjacking) overstate the risk to the people who do live here; home burglary, murder, rape and assault are not discounted.`
              : "",
            above[0]
              ? `The biggest problem is ${lowerText(short(above[0].key))}: ${per(above[0].rate)} per 100 000 residents, ${num(above[0].ratio, above[0].ratio < 10 ? 1 : 0)} times the national rate (${num(above[0].count)} cases in ${latest}).`
              : "",
            below.length
              ? `${listed(below.map((c, i) => (i === 0 ? short(c.key) : lowerText(short(c.key)))))} ${below.length > 1 ? "are" : "is"} well below the national rate per resident.`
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
          ...(cat("murder")
            ? [
                // F9 (Red Team round 3, S2): 0 to 4 murders are a count with plain words, never a percentile.
                fewMurders("murder", cat("murder")!.count) && rated
                  ? { value: num(cat("murder")!.count), label: `Murders in ${latest}`, note: FEW_MURDERS_KF }
                  : {
                      value: num(cat("murder")!.count),
                      label: `Murders in ${latest}`,
                      ...withRate("murder"),
                    },
              ]
            : []),
          ...(cat("burglary-residential")
            ? [
                {
                  value: num(cat("burglary-residential")!.count),
                  label: `Home burglaries in ${latest}${change(cat("burglary-residential")!)}`,
                  ...withRate("burglary-residential"),
                },
              ]
            : []),
          ...(above[0] && above[0].key !== "burglary-residential" && above[0].key !== "murder"
            ? [
                {
                  value: num(above[0].count),
                  label: `${short(above[0].key)} in ${latest}${change(above[0])}`,
                  ...withRate(above[0].key),
                },
              ]
            : cat("carjacking")
              ? [
                  {
                    value: num(cat("carjacking")!.count),
                    label: `Carjackings in ${latest}${change(cat("carjacking")!)}`,
                    ...withRate("carjacking"),
                  },
                ]
              : []),
        ];
  const pop = s.area?.population ?? null;
  const people = pop
    ? num(pop < 1000 ? Math.max(10, Math.round(pop / 10) * 10) : Math.round(pop / 100) * 100)
    : null;
  const inside = hubInside(s);
  const livingLede = [
    people ? `About ${people} people live here.` : "",
    card.mixed
      ? `The area takes in a town or city centre and ${s.places.filter((p) => (p.how ?? "inside") === "inside" && p.kind === "suburb").length} suburbs, so one set of figures covers very different streets.`
      : "",
    inside ? "" : commuteLine(s.living),
    internetLine(s.living, areaMeta),
    s.access?.length ? aroundText(s.name, s.access) : "",
  ]
    .filter(Boolean)
    .join(" ");
  const near1 = (key: string) => s.access?.find((a) => a.key === key);
  const km = (k: number) => `${num(k, k < 10 ? 1 : 0)} km`;
  const commute = s.living?.commute;
  const fixedDown = s.living?.internet?.fixed_down;
  const livingNums: KeyNum[] = [
    ...(people
      ? [{ value: people, label: "Residents (Census 2022)", dist: "residents" as DistKey, v: pop }]
      : []),
    ...(commute?.hub && !inside
      ? [
          {
            value: driveTime(commute.min),
            label: `Drive to ${commute.hub} from the main centre of the area, no traffic`,
            dist: "commute" as DistKey,
            v: commute.min,
          },
        ]
      : []),
    ...(fixedDown !== null && fixedDown !== undefined
      ? [
          {
            value: `${num(fixedDown)} Mbps`,
            label: "Home internet, average speed test",
            dist: "internet" as DistKey,
            v: fixedDown,
          },
        ]
      : []),
    ...(near1("hospital")
      ? [
          {
            value: km(near1("hospital")!.km),
            label: near1("hospital")!.name || "Nearest hospital",
            dist: "hospital" as DistKey,
            v: near1("hospital")!.km,
          },
        ]
      : []),
    ...(near1("rail") && near1("rail")!.km <= 30
      ? [
          {
            value: km(near1("rail")!.km),
            label: /station/i.test(near1("rail")!.name)
              ? near1("rail")!.name
              : `${near1("rail")!.name || "Nearest"} station`,
          },
        ]
      : near1("mall")
        ? [{ value: km(near1("mall")!.km), label: near1("mall")!.name || "Nearest shopping centre" }]
        : []),
  ].slice(0, 3);
  const svcLede = serviceLede(s, areaMeta);
  const svcNums = serviceNums(s, areaMeta);
  const envLede = environmentLede(s, areaMeta);
  const envNums = environmentNums(s);
  const fin = s.municipality?.finance ?? null;
  const collected = validCollection(fin);
  const water = s.municipality?.services?.find((v) => v.key === "piped_water");
  const cleanRun = audit.length
    ? audit
        .slice()
        .reverse()
        .findIndex((a) => a.code !== "unqualified")
    : -1;
  const muniName = s.municipality?.name ?? "The municipality";
  const muniShort = s.municipality?.name ? wsaShort(s.municipality.name) : "The municipality";
  const councilLede = s.municipality
    ? [
        lastAudit
          ? `${muniName}: ${
              lastAudit.code === "unqualified" && (cleanRun === -1 || cleanRun > 1)
                ? `${cleanRun === -1 ? audit.length : cleanRun} clean audits in a row`
                : `${lowerText(lastAudit.label)} in ${finYear(lastAudit.year)}`
            }.`
          : `${muniName}.`,
        collected !== null
          ? `It collects ${num(collected, 0)}% of what it bills${fin!.cash_months !== null ? ` and holds ${num(fin!.cash_months, 1)} months of cash` : ""}.`
          : fin?.cash_months !== null && fin?.cash_months !== undefined
            ? `It holds ${num(fin.cash_months, 1)} months of cash.`
            : "",
        water
          ? `${num(water.pct, 0)}% of households across the whole municipality have piped water (Census 2022; there is no figure for ${s.name} alone).`
          : "",
      ]
        .filter(Boolean)
        .join(" ")
    : "No municipality is linked to this area yet.";
  // Council figures describe the whole municipality, so they are labelled with its name and placed
  // among councils, not among areas.
  const councilNums: KeyNum[] = [
    ...(water
      ? [
          {
            value: `${num(water.pct, 0)}%`,
            label: `${muniShort}: homes with piped water`,
            dist: "piped-water" as DistKey,
            v: water.pct,
          },
        ]
      : []),
    ...(collected !== null
      ? [
          {
            value: `${num(collected, 0)}%`,
            label: `${muniShort}: bills collected, ${fin!.year}`,
            dist: "collection" as DistKey,
            v: collected,
          },
        ]
      : []),
    ...(fin?.cash_months !== null && fin?.cash_months !== undefined
      ? [
          {
            value: num(fin.cash_months, 1),
            label: `${muniShort}: months of cash in hand`,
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
        { value: num(s.schools.count), label: "Schools in the area (DBE list)" },
        ...(m?.pct !== null && m?.pct !== undefined
          ? [
              {
                value: `${num(m.pct, 0)}%`,
                label: `Matric pass, ${areaMeta?.schools?.nsc_year ?? ""}, ${m.schools} ${m.schools === 1 ? "school" : "schools"}${ratedSchools ? "" : " (too few to rate the area)"}`,
                ...(ratedSchools ? { dist: "matric" as DistKey, v: m.pct } : {}),
              },
            ]
          : []),
        { value: num(s.schools.learners), label: "Learners" },
      ]
    : [];

  // Rate per resident against the national rate, the same comparison as the summary sentence.
  const ratioRows: RatioBarRow[] = rated
    ? RATIO_KEYS.map((k) => {
        const r = s.analysis?.rates.find((x) => x.key === k);
        const v = r?.eb ?? r?.rate ?? null;
        const count = cat(k)?.count ?? r?.count ?? null;
        return r && v !== null && r.national
          ? { key: k, label: short(k), ratio: v / r.national, count, few: fewMurders(k, count) }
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
