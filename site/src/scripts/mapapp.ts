/**
 * The map is the screen. One map fills the window and never goes away; everything else sits on
 * top of it in one panel: a bottom sheet on phones (peek, half, full) and a side panel on wider
 * screens. The panel shows a spot in layers, so there is depth without a wall of figures:
 *
 *   1. a glance: the spot's name and four headline answers;
 *   2. one line per topic, with a one-line answer and a small strip that places the figure
 *      among all areas;
 *   3. a topic opened on its own, with the map switched to that topic (only schools, the police
 *      area, ...), its figures, and "How we know" folded away;
 *   4. a tapped place: its name and distance.
 *
 * Compare is a second pin and a split card, on the same map. Every view is a history entry, so
 * the browser's back button closes the topic, the compare or the spot before it leaves the site.
 * All DOM is built with textContent: no HTML strings from data.
 */
import type { GeoJSONSource, Map as MlMap, Marker } from "maplibre-gl";
import { containingArea, inSouthAfrica, type Point } from "../lib/geo";
import { areaHref, areaUrl, url } from "../lib/paths";
import type { AreaProfile } from "../lib/areaprofile";
import type { Hit } from "../lib/search";
import { aboutPeople, distance, duration, num, partyName, people, ratioSpan } from "../lib/format";
import { cases, FEW_CASES_NOTE, ratioNote, ratioText, tooFew, xsaBand, type Band } from "../lib/scale";
import {
  BORDER,
  BORDER_2,
  BOUNDARY,
  CLEAR,
  CRIME_FILLS,
  INK,
  NO_FIGURE,
  ROUTE,
  STRAIGHT_LINE,
  SWATCH,
  WHITE,
} from "../lib/palette";
import { sharedEdges } from "../lib/sharededges";
import {
  DESTINATIONS,
  FAMILIES,
  FAMILY_OF,
  family,
  glyphFor,
  iconId,
  markerSvg,
  type Family,
} from "../lib/placeicons";
import { nearestEssentials, readOsmPlaces, type EssentialPlace } from "../lib/live/osmplaces";
import { summarisePlaces, type NearbyPlace, type PlacesSummary } from "../lib/live/overture";
import { lookupGrid, type GridResult } from "../lib/live/grid";
import { lookupWards, partyLabel, type WardLookup } from "../lib/live/wards";
import {
  addRaster,
  addSvgImage,
  classify,
  hasData,
  keyBar,
  keyStrength,
  loadAreas,
  loadRasterMeta,
  maplibre,
  palette,
  renderLegend,
} from "./areamap";
import { METRIC_LIST, METRICS, type MetricKey } from "../lib/metrics";
import { atZoom, buildStyle, byZoom, FONT_BOLD, SLOT_FILL, SLOT_TOP } from "./mapstyle";
import { addNightGlow, GLOW_LEGEND } from "./nightglow";
import { circle, pinElement } from "./spotmap";
import { initSearch, type SearchBox } from "./search";
import { findArea } from "./searchdata";
import { distanceM } from "../lib/live/geo";
import { driveToHub, osrmRoute, walkTo, type Hub, type Route } from "./routing";

type ML = typeof import("maplibre-gl");

/* ------------------------------------------------------------------ data shapes */

interface Fig {
  value: string;
  label: string;
  /** Where and when, on the line under the label. */
  where?: string;
  note?: string;
  standing?: string;
  tone?: "good" | "fair" | "poor";
  at?: number;
  scale?: "lowhigh" | "worsebetter";
}
interface SpotData {
  id: string;
  name: string;
  province: string;
  muni: string | null;
  population: number | null;
  status: string;
  tiles: {
    key: string;
    label: string;
    word: string;
    tone: string;
    level: number | null;
    note: string | null;
  }[];
  crime: {
    lede: string;
    /** For a business district, harbour or airport: whose crime the rates count. "" elsewhere. */
    visitors: string;
    nums: Fig[];
    ratios: {
      key: string;
      label: string;
      ratio: number;
      count: number | null;
      few: boolean;
      change: string;
      rank: string | null;
    }[];
    to: string;
    year: string;
  };
  schools: { nums: Fig[]; word: string | null; unplaced: boolean };
  living: { lede: string; nums: Fig[] };
  services: { lede: string; nums: Fig[] };
  environment: { lede: string; nums: Fig[] };
  water: { cuts: number | null; where: string | null; quality: number | null; qualityYear: number | null };
  air: number | null;
  council: { lede: string; nums: Fig[]; muni: string | null };
  updated: string;
}

interface Spot extends Point {
  label: string | null;
  /** Set when a whole police precinct was opened (its own address), not just a point in it. */
  area?: string;
}
/** Everything read for one spot; filled in as each lookup returns. */
interface SpotInfo {
  spot: Spot;
  areaId: string | null;
  areaGeom: GeoJSON.Geometry | null;
  /** The police precinct's night-light percentile (0-100, within 5 km) and people per km², from the area list. */
  areaLights: number | null;
  areaDensity: number | null;
  /** The municipality's code (e.g. CPT, MP325), from the area list. */
  areaMuni: string | null;
  /** The drive from this spot to the nearest job centre, routed live. */
  drive: (Route & { hub: Hub }) | null;
  /** The nearest hospital, station and shopping centre to the spot itself. */
  essentials: EssentialPlace[] | null;
  data: SpotData | null;
  places: PlacesSummary | null;
  grid: GridResult | null;
  wards: WardLookup | null;
  /** The parts that could not be read; "Try again" reads them once more. */
  failed: Set<string>;
  /** In the sea, a lake or another country: no precinct covers it, so it has no figures at all. */
  outside: boolean;
  /** Some parts are still on their way after SLOW_MS. */
  slow: boolean;
}

type View = "start" | "static" | "spot" | "topic" | "compare" | "poi" | "browse" | "group" | "profile";
interface State {
  view: View;
  a: Spot | null;
  b: Spot | null;
  topic: string | null;
  /** The metro or province open in the "All precincts" panel. */
  g?: string | null;
  /** How many steps into the visit this is: 0 is the page the reader arrived on, with nothing of ours behind it. */
  n?: number;
}

const RADIUS = 500;
/** The spot's pin on screen, in pixels (.spot-pin in map.css). */
const PIN = { w: 30, h: 42 };
const NOWHERE = "No figures here: this is the sea, a lake or another country.";
/** After this long without an answer, say that the connection is slow. */
const SLOW_MS = 6000;
/** Below this zoom (with no spot picked) a tap picks a province instead of a spot. */
const PROVINCE_ZOOM = 6.3;
/** Below this (until the reader flies somewhere), a tap picks a district municipality or metro. */
const DISTRICT_ZOOM = 8;
/**
 * The map's cursor says both things the map does: the pin in its ring picks a spot (a click), the
 * four arrows round it pan (a drag). While dragging, only the arrows are left.
 */
const arrows = (c: string, w: number) =>
  `<g fill="${c}" stroke="${WHITE}" stroke-width="${w}" stroke-linejoin="round">` +
  '<path d="M22 3l4 5h-8z"/><path d="M22 43l4-5h-8z"/><path d="M1.5 24l5-4v8z"/><path d="M42.5 24l-5-4v8z"/></g>';
const cursorUrl = (svg: string, fallback: string) =>
  `url("data:image/svg+xml,${encodeURIComponent(svg)}") 22 24, ${fallback}`;
const PICK_CURSOR = cursorUrl(
  '<svg xmlns="http://www.w3.org/2000/svg" width="44" height="44" viewBox="0 0 44 44">' +
    arrows(INK, 1.4) +
    `<circle cx="22" cy="24" r="9.5" fill="${WHITE}" fill-opacity=".35" stroke="${WHITE}" stroke-width="3.5"/>` +
    `<circle cx="22" cy="24" r="9.5" fill="none" stroke="${INK}" stroke-width="1.6"/>` +
    `<path d="M22 24c-1.2-3-5-5.6-5-9.6a5 5 0 0 1 10 0c0 4-3.8 6.6-5 9.6z" fill="${INK}" stroke="${WHITE}" stroke-width="1.4"/>` +
    `<circle cx="22" cy="14.6" r="1.9" fill="${WHITE}"/></svg>`,
  "crosshair",
);
const MOVE_CURSOR = cursorUrl(
  '<svg xmlns="http://www.w3.org/2000/svg" width="44" height="44" viewBox="0 0 44 44">' +
    arrows(INK, 1.6) +
    `<circle cx="22" cy="24" r="4" fill="${INK}" stroke="${WHITE}" stroke-width="2"/></svg>`,
  "grabbing",
);
const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

/* ------------------------------------------------------------------ small DOM helpers */

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T | null;
const metres = (m: number) => distance(m / 1000);
const round5 = (x: number) => String(Math.round(x * 1e5) / 1e5);

/* ------------------------------------------------------------------ topics */

interface Topic {
  key: string;
  title: string;
  /** What to say while there is nothing to show: still reading, or why it can't be read. Null when there is. */
  blank(i: SpotInfo): string | null;
  how: string;
  caveat?: string;
}

const tile = (i: SpotInfo, key: string) => i.data?.tiles.find((t) => t.key === key) ?? null;
/** A rating inside a sentence: "No SAPS figures" keeps its capitals. */
const lowerWord = (s: string | null) => (s ? s.charAt(0).toLowerCase() + s.slice(1) : "no figure");
/** A school from the Department of Basic Education list (colleges and the like come from OpenStreetMap). */
const isDbeSchool = (p: NearbyPlace) =>
  p.group === "learning" && /^((Primary|Secondary|Combined) school|School)\b/.test(p.category);
const schoolsNear = (i: SpotInfo) => (i.places?.all ?? []).filter(isDbeSchool);
const latestWard = (i: SpotInfo) => i.wards?.results.find((r) => r.ward)?.ward ?? null;

interface Fact {
  label: string;
  /** What the group's heading does not already say about this figure: its own ground, year or limit. */
  sub?: string;
  value: string;
  /** Crimes only: where the figure falls on the five steps around the SA rate. */
  band?: Band;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** One crime against the SA rate per resident, or its count where there are too few to compare. */
function crimeFact(d: SpotData, key: string, label: string): Fact | null {
  const r = d.crime.ratios.find((x) => x.key === key);
  if (!r) return null;
  if (r.count !== null && tooFew(r.count)) return { label, sub: cap(FEW_CASES_NOTE), value: cases(r.count) };
  return { label, value: `${ratioText(r.ratio)} SA rate`, band: xsaBand(r.ratio) };
}

const minutes = (seconds: number) => duration(seconds / 60);

/** One line of the spot panel: what it is, and its figure. null = nothing here, undefined = reading. */
function factOf(key: FactKey, i: SpotInfo): Fact | null | undefined {
  const d = i.data;
  const noData = i.failed.has("data") ? null : undefined;
  switch (key) {
    case "violent": {
      if (!d) return noData;
      const t = tile(i, "violent");
      if (!t) return null;
      // "About the SA rate, but murder 2,1×": the word is the figure, what it may not hide goes under the label.
      const [word, but] = t.word.split(", but ");
      return {
        label: "Violent crime",
        value: word!.replace("the SA rate", "SA rate"),
        ...(but ? { sub: `But ${but}` } : {}),
        ...(t.level === null ? {} : { band: (4 - t.level) as Band }),
      };
    }
    case "cars":
      return d ? crimeFact(d, "theft-from-motor-vehicle", "Theft from cars") : noData;
    case "burglary":
      return d ? crimeFact(d, "burglary-residential", "Home burglary") : noData;
    case "living": {
      if (i.drive)
        return {
          label: `Drive to ${i.drive.hub.name}`,
          sub: `${metres(i.drive.metres)}, without traffic`,
          value: minutes(i.drive.seconds),
        };
      if (!i.failed.has("drive")) return undefined;
      if (!d) return noData;
      const f = areaDrive(i);
      return f
        ? {
            label: `Drive to ${f.hub}`,
            sub: "From precinct centre, without traffic",
            value: f.value,
          }
        : null;
    }
    case "schools":
      if (!i.places) return i.failed.has("places") ? null : undefined;
      // Whether none here means none, or a province without locations, is in the precinct's file.
      if (!d && !schoolsNear(i).length) return noData;
      if (d?.schools.unplaced && !schoolsNear(i).length)
        return { label: "Schools", sub: "No locations published", value: "Not known" };
      return { label: "Schools", value: num(schoolsNear(i).length) };
    case "people": {
      if (i.failed.has("grid")) return null;
      const p = i.grid?.people;
      if (!p) return undefined;
      return { label: "People living here", value: aboutPeople(p.people) };
    }
    case "services": {
      if (!d) return noData;
      const w = d.water;
      if (w.cuts !== null)
        return {
          label: "Homes without water 2+ days",
          sub: `In a year, all of ${w.where}`,
          value: `${num(w.cuts, 0)} in 100`,
        };
      return w.quality === null
        ? null
        : {
            label: "Drinking-water score",
            sub: `Government Blue Drop audit, ${w.qualityYear ?? ""}`,
            value: `${num(w.quality)}%`,
          };
    }
    case "environment":
      if (!d) return noData;
      return d.air === null
        ? null
        : {
            label: "Fine dust in the air",
            sub: "SA limit 20, WHO guideline 5",
            value: `${num(d.air, 1)} µg/m³`,
          };
    case "ward": {
      if (i.failed.has("wards")) return null;
      if (!i.wards) return undefined;
      const w = latestWard(i);
      const top = w?.parties[0];
      if (!w || !top) return null;
      const no = String(w.wardId).slice(-3).replace(/^0+/, "");
      return {
        label: `Ward ${no}, ${w.election.year} local election`,
        sub: `Largest party: ${partyLabel(partyName(top.party))}`,
        value: `${num(top.share * 100, 0)}%`,
      };
    }
    case "council": {
      if (!d) return noData;
      const t = tile(i, "gov");
      return t
        ? {
            label: "Council’s accounts",
            sub: (t.note ?? d.muni ?? "").replace(", audit ", ", "),
            value: t.word,
          }
        : null;
    }
    case "around":
      if (i.failed.has("places")) return null;
      if (!i.places) return undefined;
      return {
        label: "Shops and other places",
        value: i.places.total ? num(i.places.total) : "None mapped",
      };
  }
}

/** What each topic's figures cover, so the map can show and fit that: spot = the 500 m circle. */
/** Topics about the things on the map: the places are drawn on these and on the spot itself, and nowhere else. */
const PLACE_TOPICS = ["around", "schools"];

/** How strongly each colouring is drawn, by zoom: all of it from afar, less in town, where streets matter too. */
const STRENGTH: Record<string, number[]> = {
  compare: [5, 0.9, 14, 0.75],
  people: [10, 1, 14, 0.75],
  lights: [10, 1, 14, 0.8],
};

const TOPIC_SCOPE: Record<string, "spot" | "police" | "ward" | "muni" | "survey" | "route"> = {
  around: "spot",
  schools: "spot",
  people: "spot",
  crime: "police",
  living: "route",
  services: "survey",
  environment: "police",
  ward: "ward",
  council: "muni",
};

/** The metros' codes on the district outlines, and their slugs in the "All precincts" lists. */
const METRO_SLUG: Record<string, string> = {
  CPT: "cape-town",
  JHB: "johannesburg",
  ETH: "durban",
  TSH: "pretoria",
  EKU: "ekurhuleni",
  NMA: "gqeberha",
  BUF: "east-london",
  MAN: "bloemfontein",
};

/**
 * The spot panel: four groups in the order people ask about a place. A heading says once what its lines
 * share, so a line is a name and a figure. Each line: its key, the topic it opens, its name while loading.
 */
const FACT_GROUPS = [
  {
    title: "Crime",
    note: (i: SpotInfo) => (i.data ? `${i.data.name} precinct, ${i.data.crime.year}` : ""),
    facts: [
      ["violent", "crime", "Violent crime"],
      ["cars", "crime", "Theft from cars"],
      ["burglary", "crime", "Home burglary"],
    ],
  },
  {
    title: "Nearby",
    note: () => `Within ${RADIUS} m`,
    facts: [
      ["people", "people", "People living here"],
      ["schools", "schools", "Schools"],
      ["around", "around", "Shops and other places"],
    ],
  },
  {
    title: "Daily life",
    note: () => "",
    facts: [
      ["living", "living", "Drive to a business centre"],
      ["services", "services", "Homes without water 2+ days"],
      ["environment", "environment", "Fine dust in the air"],
    ],
  },
  {
    title: "Ward and council",
    note: () => "",
    facts: [
      ["ward", "ward", "Ward, local election"],
      ["council", "council", "Council’s accounts"],
    ],
  },
] as const;
type FactKey = (typeof FACT_GROUPS)[number]["facts"][number][0];

const READING = "Loading…";
/** Topics whose figures come with the precinct's own file. */
const precinctBlank = (i: SpotInfo) =>
  i.data ? null : i.failed.has("data") ? "These figures didn’t load." : READING;

const TOPICS: Topic[] = [
  {
    key: "around",
    title: "Shops and other places",
    blank: (i) => (i.failed.has("places") ? "The places didn’t load." : i.places ? null : READING),
    how: "Places come from OpenStreetMap, schools from the Department of Basic Education’s list. A place nobody has mapped is not counted.",
  },
  {
    key: "crime",
    title: "Recorded crime",
    blank: (i) =>
      i.data?.status === "no_data"
        ? "SAPS publishes no crime figures for this police precinct."
        : precinctBlank(i),
    how: "SAPS case counts, divided by the residents Census 2022 counted in the precinct. The SA rate is South Africa’s cases per resident: 1× is the same, 2× is twice as many. A few large precincts pull it up, so a precinct can be higher than most others and still below it.",
    caveat:
      "The police (SAPS) give crime for a whole precinct, not for a street. Crime nobody reported is not counted. Theft from cars is counted where the car stood, so visitors’ cars are included.",
  },
  {
    key: "schools",
    title: "Schools",
    blank: (i) => (i.places || i.data ? null : precinctBlank(i)),
    how: "The Department of Basic Education’s list of schools, and its latest matric results for each school.",
    caveat: "Children often go to school outside the precinct they live in.",
  },
  {
    key: "people",
    title: "People living here",
    blank: (i) =>
      i.failed.has("grid") ? "The population estimate didn’t load." : i.grid?.people ? null : READING,
    how: "WorldPop spreads the census count over buildings on a fine grid; the cells inside the circle are added up. For a circle this small, treat the result as an estimate.",
  },
  {
    key: "living",
    title: "Getting around",
    blank: precinctBlank,
    how: "The drive follows OpenStreetMap roads from this spot to the quickest of the three nearest business centres, at the speed limit. At rush hour it often takes 1,5 to 2 times as long. Other distances are straight lines.",
  },
  {
    key: "services",
    title: "Water and sewage",
    blank: precinctBlank,
    how: "Water cuts come from Stats SA’s General Household Survey, which covers a whole metro or province. The scores are the Department of Water and Sanitation’s.",
  },
  {
    key: "environment",
    title: "Air, flood and climate",
    blank: precinctBlank,
    how: "Fine dust (PM2.5) is estimated from satellites by Washington University, flood zones by a global flood model. Climate figures are averages for 1981 to 2010. All are averages over the precinct.",
  },
  {
    key: "council",
    title: "Council",
    blank: precinctBlank,
    how: "Audit outcomes are the Auditor-General’s, finances the National Treasury’s. They describe the whole municipality.",
  },
  {
    key: "ward",
    title: "Ward and elections",
    blank: (i) =>
      i.failed.has("wards")
        ? "The ward results didn’t load."
        : !i.wards
          ? READING
          : latestWard(i)
            ? null
            : "No ward was found at this spot.",
    how: "Electoral Commission results for each voting district, added up for the ward this spot is in.",
  },
];

/** The drive from the spot itself, routed live, in the same shape as the area's figures. */
function driveFig(i: SpotInfo): Fig | null {
  if (!i.drive) return null;
  return {
    value: minutes(i.drive.seconds),
    label: `Drive to ${i.drive.hub.name}`,
    where: `${metres(i.drive.metres)} from this spot, without traffic`,
  };
}
function travelNums(i: SpotInfo): Fig[] {
  const live = driveFig(i);
  // The area's own drive time is from its main centre: the live one from the spot replaces it.
  const area = (i.data?.living.nums ?? []).filter(
    (f) => !/^Residents/.test(f.label) && !(live && /^Drive to /.test(f.label)),
  );
  return live ? [live, ...area] : area;
}

/** A fact's label with what it measures under it. */
function factText(label: string, sub?: string): HTMLElement {
  const t = el("span", "mx-fact-text");
  t.append(el("span", "mx-fact-label", label));
  if (sub) t.append(el("span", "mx-fact-sub", sub));
  return t;
}
/** Five steps around the SA rate, the middle one "about the same", with this precinct's step filled. */
function saSteps(band: Band): HTMLElement {
  const e = el("span", "mx-steps");
  e.setAttribute("aria-hidden", "true");
  for (let n = 0; n < 5; n++) e.append(el("i", n === band ? "on" : undefined));
  return e;
}
/** The precinct's own drive time, from its main centre: only for when a live route can't be had. */
function areaDrive(i: SpotInfo): { hub: string; value: string } | null {
  const f = i.data?.living.nums.find((n) => /^Drive to /.test(n.label));
  const hub = f?.label.replace(/^Drive to /, "");
  return f && hub ? { hub, value: f.value } : null;
}

/* ------------------------------------------------------------------ the app */

export async function initMapApp(): Promise<void> {
  // Read before the address is tidied: ?layer=compare, people or lights opens the map in those colours.
  const wantLayer = new URLSearchParams(location.search).get("layer") ?? "";
  // The area whose page this is (pages/area/[id].astro), if it is one.
  const pageArea = JSON.parse($("mx-area")?.textContent ?? "null") as {
    id: string;
    name: string;
    lat: number | null;
    lon: number | null;
  } | null;
  const debugMap = new URLSearchParams(location.search).has("debugmap");
  const root = $("mx");
  const sheet = $("mx-sheet");
  const scroll = $("mx-scroll");
  if (!root || !sheet || !scroll) return;
  const views = Object.fromEntries(
    [...root.querySelectorAll<HTMLElement>(".mx-view")].map((v) => [v.dataset["v"], v]),
  ) as Record<View, HTMLElement>;

  /* ---- sheet: peek / half / full on phones; a side panel on wide screens ---- */
  const wide = window.matchMedia("(min-width: 48rem)");
  type Snap = "peek" | "half" | "full";
  let snap: Snap = "peek";
  const sheetHeight = () => sheet.getBoundingClientRect().height;
  const peekPx = () => {
    const head = views[current.view]?.querySelector<HTMLElement>("[data-peek]");
    const grip = 28;
    return Math.min(sheetHeight() * 0.45, grip + (head ? head.offsetTop + head.offsetHeight + 14 : 150));
  };
  const offsetFor = (s: Snap) => {
    const h = sheetHeight();
    return s === "full" ? 0 : s === "half" ? Math.round(h * 0.5) : Math.round(h - peekPx());
  };
  const gripBtn = $<HTMLButtonElement>("mx-grip-btn");
  function setSnap(s: Snap, animate = true) {
    snap = s;
    sheet!.dataset["snap"] = s;
    root!.dataset["snap"] = s;
    if (wide.matches) {
      sheet!.style.transform = "";
      padMap();
      return;
    }
    sheet!.classList.toggle("mx-anim", animate);
    sheet!.style.transform = `translateY(${offsetFor(s)}px)`;
    root!.style.setProperty("--sheet", `${Math.round(sheetHeight() - offsetFor(s))}px`);
    gripBtn?.setAttribute("aria-expanded", String(s !== "peek"));
    gripBtn?.setAttribute("aria-label", s === "full" ? "Show the map" : "Show more");
    padMap();
  }
  // Drag the sheet by its grip, or by its content while it is not fully open (or fully open and
  // scrolled to the top, dragging down). A drag starts only after a few pixels, so taps on the
  // buttons inside still work; a quick flick moves one step.
  {
    let startY = 0;
    let startOff = 0;
    let lastY = 0;
    let lastT = 0;
    let v = 0;
    let armed = false;
    let dragging = false;
    let pid = -1;
    const down = (e: PointerEvent) => {
      if (wide.matches || (e.pointerType === "mouse" && e.button !== 0)) return;
      if ((e.target as HTMLElement).closest("input")) return;
      armed = true;
      dragging = false;
      pid = e.pointerId;
      startY = lastY = e.clientY;
      lastT = e.timeStamp;
      v = 0;
      startOff = offsetFor(snap);
    };
    const move = (e: PointerEvent) => {
      if (!armed || e.pointerId !== pid) return;
      const dy = e.clientY - startY;
      if (!dragging) {
        if (Math.abs(dy) < 8) return;
        const fromGrip = Boolean((e.target as HTMLElement).closest(".mx-grip"));
        const atTop = scroll!.scrollTop <= 0;
        if (!fromGrip && snap === "full" && !(atTop && dy > 0)) {
          armed = false; // let the content scroll
          return;
        }
        dragging = true;
        sheet!.classList.remove("mx-anim");
        sheet!.setPointerCapture(e.pointerId);
      }
      const dt = Math.max(1, e.timeStamp - lastT);
      v = (e.clientY - lastY) / dt;
      lastY = e.clientY;
      lastT = e.timeStamp;
      const off = Math.max(0, Math.min(offsetFor("peek"), startOff + dy));
      sheet!.style.transform = `translateY(${off}px)`;
    };
    const up = (e: PointerEvent) => {
      if (!armed || e.pointerId !== pid) return;
      armed = false;
      if (!dragging) return;
      dragging = false;
      if (sheet!.hasPointerCapture(e.pointerId)) sheet!.releasePointerCapture(e.pointerId);
      // A drag is not a tap: keep the click that follows from opening whatever was under the finger.
      sheet!.addEventListener("click", stopOnce, { capture: true, once: true });
      window.setTimeout(() => sheet!.removeEventListener("click", stopOnce, true), 0);
      const off = startOff + (e.clientY - startY);
      const order: Snap[] = ["full", "half", "peek"];
      let next: Snap;
      if (Math.abs(v) > 0.5) {
        const k = order.indexOf(snap) + (v > 0 ? 1 : -1);
        next = order[Math.max(0, Math.min(2, k))]!;
      } else {
        next = order.reduce((best, x) =>
          Math.abs(offsetFor(x) - off) < Math.abs(offsetFor(best) - off) ? x : best,
        );
      }
      setSnap(next);
    };
    const stopOnce = (c: Event) => c.stopPropagation();
    sheet.addEventListener("pointerdown", down);
    sheet.addEventListener("pointermove", move);
    sheet.addEventListener("pointerup", up);
    sheet.addEventListener("pointercancel", up);
    gripBtn?.addEventListener("click", () =>
      setSnap(snap === "peek" ? "half" : snap === "half" ? "full" : "half"),
    );
    // Scrolling the content of a half-open sheet opens it all the way first, as map apps do, so
    // nothing is ever stranded below the screen; so does moving the keyboard focus into it.
    sheet.addEventListener(
      "wheel",
      (e) => {
        if (!wide.matches && snap !== "full" && e.deltaY > 0) {
          e.preventDefault();
          setSnap("full");
        }
      },
      { passive: false },
    );
    sheet.addEventListener("focusin", (e) => {
      if (wide.matches || snap === "full") return;
      const r = (e.target as HTMLElement).getBoundingClientRect();
      if (r.bottom > window.innerHeight - 8) setSnap("full");
    });
  }
  wide.addEventListener("change", () => setSnap(snap, false));
  window.addEventListener("resize", () => setSnap(snap, false));

  /* ---- the map ---- */
  let map: MlMap | null = null;
  /** The map's own layers are in place, so a spot can be drawn on it. */
  let mapReady = false;
  let ml: ML | null = null;
  const markers: Marker[] = [];
  /** Keep what the map centres on clear of the panel. */
  let lastPad = "";
  function padMap() {
    if (!map) return;
    let pad;
    if (wide.matches) {
      const r = sheet!.getBoundingClientRect();
      pad = { left: Math.round(r.right + 24), top: 70, right: 70, bottom: 40 };
    } else {
      const visible = sheetHeight() - offsetFor(snap === "full" ? "half" : snap);
      const h = map.getContainer().clientHeight;
      pad = {
        left: 24,
        right: 24,
        // Below the search box, the map's views and the key to the one that is on.
        top: Math.round(Math.max(64, $("mx-over")?.getBoundingClientRect().bottom ?? 0) + 8),
        bottom: Math.max(0, Math.min(h - 200, Math.round(visible + 28))),
      };
    }
    // Setting the padding stops a camera move in flight, so only when it really changes.
    const key = JSON.stringify(pad);
    if (key === lastPad) return;
    lastPad = key;
    map.setPadding(pad);
  }

  async function startMap() {
    const box = $("mx-map");
    if (!box) return;
    try {
      ml = await maplibre();
      map = new ml.Map({
        container: box,
        style: buildStyle(palette()),
        bounds: [
          [16.3, -35.0],
          [33.0, -22.0],
        ],
        fitBoundsOptions: { padding: 40 },
        minZoom: 2.8,
        maxBounds: [
          // Wide enough that the country still fits a phone with the sheet and a key open.
          [-2, -52],
          [52, 0],
        ],
        attributionControl: false,
        dragRotate: false,
        pitchWithRotate: false,
      });
      map.touchZoomRotate.disableRotation();
      map.addControl(new ml.NavigationControl({ showCompass: false }), "top-right");
      map.getCanvas().style.cursor = PICK_CURSOR;
      map.on("dragstart", () => (map!.getCanvas().style.cursor = MOVE_CURSOR));
      map.on("dragend", () => (map!.getCanvas().style.cursor = PICK_CURSOR));
      await new Promise<void>((r) => (map!.loaded() ? r() : map!.once("load", () => r())));
      addLayers(map);
      wireMap(map, ml);
      void addLayerPanel(map);
      mapReady = true;
      showLevel();
      if (debugMap) (window as unknown as { zaMap: MlMap }).zaMap = map;
      padMap();
      if (current.view === "start") fitCountry(0);
    } catch (err) {
      console.warn("Map failed", err);
      map = null;
      root!.classList.add("mx-no-map");
      box.classList.add("mx-map-failed");
      box.textContent = "The map didn’t load. Search still works.";
    }
  }

  /** The whole country, centred in the part of the map the panel leaves free. */
  const SA_BOUNDS: [[number, number], [number, number]] = [
    [16.45, -34.84],
    [32.9, -22.12],
  ];
  function fitCountry(duration: number) {
    if (!map) return;
    // The map's own padding (set by padMap) keeps the panel's side clear; fitBounds adds this to it.
    padMap();
    map.fitBounds(SA_BOUNDS, { duration, padding: 8 });
  }

  /* ---- the way in: province, then district or metro, then a spot ---- */
  /**
   * Before a spot is picked, a tap zoomed far out picks a province and flies there; zoomed to a
   * province it picks a district municipality or metro; zoomed to one of those it picks a spot.
   * The levels follow the zoom: each fly moves the limits to where the reader now is.
   */
  let provinceCap = PROVINCE_ZOOM;
  let districtCap = DISTRICT_ZOOM;
  type Level = "province" | "district";
  function regionLevel(): Level | null {
    if (!map || current.view !== "start") return null;
    const z = map.getZoom();
    return z < provinceCap ? "province" : z < districtCap ? "district" : null;
  }
  function showLevel() {
    const l = regionLevel();
    root!.classList.toggle("mx-country", l === "province");
    root!.classList.toggle("mx-district", l === "district");
  }
  function flyToRegion(bbox: unknown, level: Level) {
    const b = typeof bbox === "string" ? (JSON.parse(bbox) as number[]) : (bbox as number[]);
    if (!map || !Array.isArray(b) || b.length !== 4) return;
    map.fitBounds(
      [
        [b[0]!, b[1]!],
        [b[2]!, b[3]!],
      ],
      { padding: 30, duration: flight && 1200 },
    );
    map.once("moveend", () => {
      const z = map!.getZoom();
      if (level === "province") {
        provinceCap = Math.min(PROVINCE_ZOOM, z - 0.6);
        districtCap = Math.max(z + 1.2, DISTRICT_ZOOM);
      } else {
        provinceCap = Math.min(provinceCap, z - 1.6);
        districtCap = z - 0.6;
      }
      for (const src of ["provinces", "districts"]) map!.removeFeatureState({ source: src });
      showLevel();
      map!.getCanvas().style.cursor = PICK_CURSOR;
    });
  }

  /* ---- layers: every layer on the map, listed and switchable from one panel ---- */
  interface LayerDef {
    key: string;
    label: string;
    note: string;
    group: "data" | "base";
    /** The map layers it covers (looked up when switched, so basemap layers can be matched by name). */
    ids: (m: MlMap) => string[];
    on: boolean;
    /** Rasters that colour the whole map: only one at a time. */
    raster?: boolean;
    /** Part of the drawn map that an aerial photo shows by itself. */
    drawn?: boolean;
    swatch: string;
  }
  let layerPanel: { refresh: () => void } | null = null;

  /* The national map, as a layer: every police precinct coloured by one measure. */
  let compareKey: MetricKey = "rate";
  let compareReady: Promise<void> | null = null;
  const compareMetrics = (fc: Awaited<ReturnType<typeof loadAreas>>) =>
    METRIC_LIST.filter((x) => x.key !== "lights" && hasData(fc, x.key));
  function ensureCompare(m: MlMap): Promise<void> {
    compareReady ??= loadAreas().then((fc) => {
      if (m.getSource("compare")) return;
      m.addSource("compare", { type: "geojson", data: fc as GeoJSON.FeatureCollection });
      m.addLayer(
        {
          id: "compare-fill",
          type: "fill",
          source: "compare",
          layout: { visibility: "none" },
          paint: {
            "fill-color": CLEAR,
            "fill-opacity": byZoom(STRENGTH["compare"]!),
          },
        },
        SLOT_FILL,
      );
      m.addLayer(
        {
          id: "compare-line",
          type: "line",
          source: "compare",
          layout: { visibility: "none" },
          paint: { "line-color": WHITE, "line-width": byZoom([4, 0.2, 8, 0.6, 12, 1.2]) },
        },
        SLOT_FILL,
      );
      if (!compareMetrics(fc).some((x) => x.key === compareKey))
        compareKey = compareMetrics(fc)[0]?.key ?? "rate";
      m.setPaintProperty("compare-fill", "fill-color", classify(compareKey, fc, NO_FIGURE).color);
    });
    return compareReady;
  }
  /** Show one of the map's named views: a colouring of the whole map, or "places" for none. */
  function showView(key: string) {
    if (!map) return;
    const m = map;
    for (const d of LAYERS) if (d.raster) d.on = d.key === key;
    placesPicked = null;
    void (key === "compare" ? ensureCompare(m) : Promise.resolve()).then(() => {
      applyLayers(m);
      layerPanel?.refresh();
    });
  }
  /** One colouring of the whole country, from far enough out to see it. */
  function showNational(key: string) {
    if (current.view === "start") fitCountry(0);
    showView(key);
  }
  const showCompareLayer = () => showNational("compare");
  /** Where a precinct figure comes from, for its key. */
  function metricSource(k: MetricKey): string {
    const at = $("mx-key")?.dataset ?? {};
    // Said on the key, which phones show too: the darkest precincts here can have little violent crime.
    if (k === "rate") return `SAPS, ${at["year"]}. Includes theft from cars`;
    if (METRICS[k].group === "Safety") return `SAPS, ${at["year"]}`;
    return (
      {
        density: "Census 2022",
        amenities: `OpenStreetMap, ${at["places"]}`,
        turnout: `Electoral Commission, ${at["vote"]}`,
      }[k as string] ?? ""
    );
  }
  /** The key to the areas' colours, with the measure they show to choose from. */
  function compareControls(m: MlMap): HTMLElement[] {
    const sel = el("select", "field");
    sel.setAttribute("aria-label", "Colour police precincts by");
    const blurb = el("p", undefined, METRICS[compareKey].blurb);
    const key = el("div", "mx-key-legend");
    const source = el("p", "mx-key-source", metricSource(compareKey));
    void ensureCompare(m)
      .then(() => loadAreas())
      .then((fc) => {
        for (const x of compareMetrics(fc)) {
          const o = el("option", undefined, x.label);
          o.value = x.key;
          o.selected = x.key === compareKey;
          sel.append(o);
        }
        const draw = () => {
          const c = classify(compareKey, fc, NO_FIGURE);
          m.setPaintProperty("compare-fill", "fill-color", c.color);
          renderLegend(key, c.legend);
          keyStrength(key, atZoom(STRENGTH["compare"]!, m.getZoom()));
          source.textContent = metricSource(compareKey);
          blurb.textContent = METRICS[compareKey].blurb;
        };
        sel.addEventListener("change", () => {
          compareKey = sel.value as MetricKey;
          draw();
          layerPanel?.refresh();
        });
        draw();
      });
    return [sel, key, source, blurb];
  }
  const styleIds = (m: MlMap, test: (id: string, type: string) => boolean) =>
    m
      .getStyle()
      .layers.filter((l) => test(l.id, l.type))
      .map((l) => l.id);
  const OUR_SYMBOLS = new Set([
    "place-cluster-count",
    "place-icons",
    "place-labels",
    "essential-icons",
    "pin-room",
  ]);
  const line = (c: string, px: number) => `linear-gradient(${c}, ${c}) center / 100% ${px}px no-repeat`;
  const ramp = (c: string[]) => `linear-gradient(90deg, ${c.join(", ")})`;
  /** The reader's own choice for the places, until another view is picked. */
  let placesPicked: boolean | null = null;
  /** A colouring and the places take turns, but a topic or place that is about them always shows them. */
  const placesWanted = () =>
    placesPicked ??
    (!LAYERS.some((d) => d.raster && d.on) ||
      current.view === "poi" ||
      (current.view === "topic" && PLACE_TOPICS.includes(current.topic ?? "")));
  /** What the veil leaves bright now: the spot's circle, or the ground a figure covers. */
  let veiled: "circle" | "police" = "circle";
  /** How the outline is drawn now: one figure's ground, a thin precinct behind a circle, or a whole group. */
  let coverWeight: "main" | "context" | "many" = "context";
  const LAYERS: LayerDef[] = [
    {
      key: "places",
      label: "Places",
      note: "Shops, schools, clinics and more within 500 m",
      group: "data",
      ids: () => ["place-clusters", "place-cluster-count", "place-icons", "place-labels", "selected-ring"],
      on: true,
      swatch: `url("data:image/svg+xml,${encodeURIComponent(markerSvg("shop", family("shops").colour, 24))}") center / 125% no-repeat`,
    },
    {
      key: "circle",
      label: `${RADIUS} m circle`,
      note: "What “within 500 m” covers",
      group: "data",
      ids: () => ["buffer-line"],
      on: true,
      swatch: `radial-gradient(circle, ${WHITE} 45%, ${INK} 47% 60%, transparent 62%)`,
    },
    {
      key: "police",
      label: "Outline",
      note: "The precinct, ward, council, metro or province a figure covers",
      group: "data",
      ids: () => ["cover-casing", "cover-line"],
      on: true,
      swatch: line(BOUNDARY, 2),
    },
    {
      key: "provinces",
      label: "Provinces, districts and borders",
      note: "From the Municipal Demarcation Board",
      group: "data",
      ids: () => ["prov-line", "dist-line", "country-line", "prov-fill", "dist-fill"],
      on: true,
      swatch: line(BORDER, 2),
    },
    {
      key: "people",
      label: "People per km²",
      note: "Where people live (WorldPop 2026)",
      group: "data",
      ids: () => ["pop", "pop-far"],
      on: false,
      raster: true,
      swatch: ramp(SWATCH.people),
    },
    {
      key: "compare",
      label: "Precinct figures",
      note: "Every police precinct, coloured by one figure",
      group: "data",
      ids: () => ["compare-fill", "compare-line"],
      on: false,
      raster: true,
      swatch: ramp(CRIME_FILLS),
    },
    {
      key: "lights",
      label: "Night lights",
      note: "Seen from space (SUPR-NTL)",
      group: "data",
      ids: () => ["ntl"],
      on: false,
      raster: true,
      swatch: ramp(SWATCH.lights),
    },
    {
      key: "relief",
      label: "Hills and valleys",
      note: "Shaded relief (Mapzen, AWS)",
      group: "base",
      drawn: true,
      ids: (m) => styleIds(m, (_, t) => t === "hillshade"),
      on: true,
      swatch: `linear-gradient(135deg, ${WHITE}, ${SWATCH.grey})`,
    },
    {
      key: "buildings",
      label: "Buildings",
      note: "Footprints, at street zoom",
      group: "base",
      drawn: true,
      ids: (m) => styleIds(m, (id) => /^building/.test(id)),
      on: true,
      swatch: `linear-gradient(${SWATCH.grey}, ${SWATCH.grey}) center / 70% 70% no-repeat`,
    },
    {
      key: "roads",
      label: "Roads and rail",
      note: "",
      group: "base",
      drawn: true,
      ids: (m) => styleIds(m, (id) => /^road-|^rail$|^bridge|^tunnel/.test(id)),
      on: true,
      swatch: `${line(WHITE, 4)}, ${line(SWATCH.grey, 6)}`,
    },
    {
      key: "names",
      label: "Place and street names",
      note: "",
      group: "base",
      ids: (m) => styleIds(m, (id, t) => t === "symbol" && !OUR_SYMBOLS.has(id)),
      on: true,
      swatch: WHITE,
    },
  ];

  const NAME_PAINT = ["text-color", "text-halo-color", "text-halo-width"] as const;
  /** How the basemap's own names are painted, by layer. */
  const names = new Map<string, [unknown, unknown, unknown]>();
  /** The reader's base map: the drawn one, or aerial photos. */
  let photo = false;
  /** A colouring needs the pale map under it to match its key, so the photo waits until it is off. */
  const photoOn = () => photo && !LAYERS.some((d) => d.raster && d.on);
  /** Pick the base map. The photo shows the ground itself, so it takes over from any colouring. */
  function setBase(m: MlMap, toPhoto: boolean) {
    photo = toPhoto;
    if (photo) for (const d of LAYERS) if (d.raster) d.on = false;
    applyLayers(m);
    layerPanel?.refresh();
    if (!photo) return;
    // The photos come from a server of volunteers: if none arrives, say so and go back to the map.
    let failed = 0;
    const stop = () => {
      m.off("error", onError);
      m.off("sourcedata", onData);
    };
    const onError = (e: object) => {
      if ((e as { sourceId?: string }).sourceId !== "photo" || ++failed < 3) return;
      stop();
      if (!photo) return;
      setBase(m, false);
      const mid = m.project(m.getCenter());
      noteAt({ x: mid.x, y: mid.y - 32 }, "The aerial photo didn’t load.");
    };
    const onData = (e: { sourceId?: string; tile?: unknown }) => {
      if (e.sourceId === "photo" && e.tile) stop();
    };
    m.on("error", onError);
    m.on("sourcedata", onData);
  }

  function applyLayers(m: MlMap) {
    const set = (id: string, on: boolean) =>
      m.getLayer(id) && m.setLayoutProperty(id, "visibility", on ? "visible" : "none");
    for (const d of LAYERS) if (d.key === "places") d.on = placesWanted();
    const onPhoto = photoOn();
    for (const d of LAYERS) for (const id of d.ids(m)) set(id, d.on && !(onPhoto && d.drawn));
    set("photo", onPhoto);
    // The photos stop past the coast and the border in black: the sea stays drawn, and so does the land outside.
    // Up close the wash goes, for its edge is simpler than the shore, and the photos reach past the border.
    set("waterway", !onPhoto);
    for (const id of ["water", "water-edge"])
      if (m.getLayer(id))
        m.setFilter(id, onPhoto ? ["==", ["get", "class"], "ocean"] : ["!=", ["get", "brunnel"], "tunnel"]);
    m.setPaintProperty("outside-wash", "fill-opacity", onPhoto ? byZoom([11, 1, 12.5, 0]) : 0.86);
    // Light lines and a dark veil on a photo; the other way round on the pale map.
    m.setPaintProperty("prov-line", "line-color", onPhoto ? WHITE : BORDER);
    m.setPaintProperty("dist-line", "line-color", onPhoto ? WHITE : BORDER_2);
    m.setPaintProperty("country-line", "line-color", onPhoto ? WHITE : BORDER);
    m.setPaintProperty("focus-dim", "fill-color", onPhoto ? INK : WHITE);
    m.setPaintProperty("focus-dim", "fill-opacity", onPhoto ? 0.35 : 0.45);
    const credit = $("mx-photo-credit");
    if (credit) credit.hidden = !onPhoto;
    // Under a colouring the buildings keep to a hint: their white would pass for a paler colour.
    const coloured = LAYERS.some((d) => d.raster && d.on);
    if (m.getLayer("building"))
      m.setPaintProperty("building", "fill-opacity", byZoom([14, 0, 15, coloured ? 0.12 : 1]));
    const busy = coloured || onPhoto;
    // Names are white with a dark edge on a photo. Grey ones are for a pale map: on a colour they are ink,
    // with a fuller halo.
    for (const id of styleIds(m, (id) => id.startsWith("label-"))) {
      if (!names.has(id))
        names.set(id, NAME_PAINT.map((k) => m.getPaintProperty(id, k)) as [unknown, unknown, unknown]);
      const own = names.get(id)!;
      const grey = id === "label-suburb" || id === "label-road";
      const now = onPhoto ? [WHITE, INK, 1.5] : coloured && grey ? [INK, own[1], 2] : own;
      NAME_PAINT.forEach((k, n) => m.setPaintProperty(id, k, now[n] as never));
    }
    // The veil would wash the colours out of step with their key, so a colouring goes without it.
    const shown = (key: string) => LAYERS.some((d) => d.key === key && d.on);
    // On the darker colours, or a photo, the circle, and the edge of a group of precincts, need a white line behind them.
    set("buffer-casing", busy && shown("circle"));
    if (coverWeight === "many") m.setPaintProperty("cover-casing", "line-width", busy ? 2.5 : 0);
    set("focus-dim", !coloured && LAYERS.some((d) => d.key === veiled && d.on));
  }

  /** The key of a raster: what it measures, its own colours, words along them, and who made it. */
  function rasterKey(title: string, stops: number[][], words: [number, string][], source: string) {
    const colours = stops.map(
      ([t, r, g, b, a]) => `rgba(${r},${g},${b},${((a ?? 255) / 255).toFixed(2)}) ${(t! * 100).toFixed(0)}%`,
    );
    return [
      el("p", "mx-key-title", title),
      keyBar(`linear-gradient(90deg, ${colours.join(", ")})`, words),
      el("p", "mx-key-source", source),
    ];
  }

  async function addLayerPanel(m: MlMap) {
    const wrap = $("mx-over");
    const keyCard = $("mx-key");
    const btn = $<HTMLButtonElement>("mx-layers-btn");
    const card = $("mx-layers");
    const list = $("mx-layer-list");
    if (!wrap || !btn || !card || !list || !keyCard) return;
    const [ntl, pop] = await Promise.all([loadRasterMeta("ntl"), loadRasterMeta("pop")]);
    if (pop) addRaster(m, "pop", pop, "Population: WorldPop 2026 (CC BY 4.0)", STRENGTH["people"]!);
    if (ntl && ml) addNightGlow(ml, m, ntl, STRENGTH["lights"]!);
    const shown = LAYERS.filter((d) => (d.key === "people" ? pop : d.key === "lights" ? ntl : true));

    const setOpen = (open: boolean) => {
      card.hidden = !open;
      keyCard.hidden = open || !keyCard.childElementCount;
      btn.setAttribute("aria-expanded", String(open));
    };
    const strength = () => {
      const on = shown.find((d) => d.raster && d.on);
      if (on) keyStrength(keyCard, atZoom(STRENGTH[on.key]!, m.getZoom()));
    };
    m.on("zoom", strength);
    /** The key to whatever colours the map now: always on the map while its colours are. */
    let keyed = "";
    const renderKey = () => {
      const on = shown.find((d) => d.raster && d.on);
      const at = (current.a ? info.get(keyOf(current.a)) : undefined) ?? null;
      const now = `${on?.key} ${at?.areaLights} ${at?.areaDensity}`;
      if (now !== keyed) {
        keyed = now;
        keyCard.replaceChildren();
        if (on?.key === "compare") keyCard.append(...compareControls(m));
        if (on?.key === "lights") {
          keyCard.append(
            ...rasterKey(
              `Night lights, ${ntl!.year}`,
              GLOW_LEGEND,
              [
                [0, "Faint"],
                [0.5, "Town"],
                [1, "City centre"],
              ],
              "SUPR-NTL satellite data, MindEarth (CC BY 4.0)",
            ),
          );
          if (at?.areaLights != null)
            keyCard.append(
              el("p", undefined, `This precinct is brighter at night than ${at.areaLights}% of precincts.`),
            );
        }
        if (on?.key === "people" && pop) {
          // The colours run evenly over the tenfolds, so 1 000 stands two thirds along, not in the middle.
          const at10 = (n: number) => Math.log(n / pop.low) / Math.log(pop.high / pop.low);
          keyCard.append(
            ...rasterKey(
              `People per km², ${pop.year}`,
              pop.stops,
              [
                [0, num(pop.low)],
                [at10(100), "100"],
                [at10(1000), num(1000)],
                [1, `${num(pop.high)}+`],
              ],
              "WorldPop estimate (CC BY 4.0)",
            ),
          );
          if (at?.areaDensity != null)
            keyCard.append(
              el(
                "p",
                undefined,
                `Average for this police precinct: ${num(at.areaDensity, 0)} people per km².`,
              ),
            );
        }
      }
      keyCard.hidden = !on || !card.hidden;
      strength();
      // Another measure than crime can colour the areas too: then none of the named views is on.
      const view = !on
        ? "places"
        : on.key === "compare" && METRICS[compareKey].group !== "Safety"
          ? ""
          : on.key;
      for (const b of viewBtns) b.setAttribute("aria-pressed", String(b.dataset["show"] === view));
    };
    const baseBtns = [...card.querySelectorAll<HTMLButtonElement>("[data-base]")];
    for (const b of baseBtns)
      b.addEventListener("click", () => {
        setOpen(false);
        setBase(m, b.dataset["base"] === "photo");
        btn.focus();
      });
    const viewBtns = [...wrap.querySelectorAll<HTMLButtonElement>("[data-show]")];
    for (const b of viewBtns) {
      const key = b.dataset["show"]!;
      b.hidden = (key === "people" && !pop) || (key === "lights" && !ntl);
      b.addEventListener("click", () => {
        setOpen(false);
        if (key === "compare" && METRICS[compareKey].group !== "Safety") {
          compareKey = "rate";
          keyed = "";
        }
        showView(key);
      });
    }
    const render = () => {
      for (const d of LAYERS) if (d.key === "places") d.on = placesWanted();
      renderKey();
      const onPhoto = photoOn();
      for (const b of baseBtns)
        b.setAttribute("aria-pressed", String((b.dataset["base"] === "photo") === onPhoto));
      list.replaceChildren();
      for (const group of ["data", "base"] as const) {
        const sec = el("div", "mx-layer-group");
        sec.append(el("p", "mx-layer-cap", group === "data" ? "Data" : "On the base map"));
        const ul = el("ul");
        for (const d of shown.filter((x) => x.group === group && !(onPhoto && x.drawn))) {
          const li = el("li");
          const id = `mx-layer-${d.key}`;
          const input = el("input");
          input.type = "checkbox";
          input.id = id;
          input.checked = d.on;
          const label = el("label");
          label.htmlFor = id;
          const sw = el("span", "mx-layer-swatch");
          sw.style.background = d.swatch;
          const text = el("span", "mx-layer-text");
          text.append(el("span", "mx-layer-name", d.label));
          if (d.note) text.append(el("span", "mx-layer-note", d.note));
          label.append(sw, text);
          li.append(label, input);
          input.addEventListener("change", () => {
            d.on = input.checked;
            if (d.key === "places") placesPicked = d.on;
            if (d.raster && d.on) for (const o of LAYERS) if (o.raster && o !== d) o.on = false;
            if (d.key === "compare" && d.on) void ensureCompare(m).then(() => applyLayers(m));
            applyLayers(m);
            render();
            document.getElementById(id)?.focus();
          });
          ul.append(li);
        }
        sec.append(ul);
        list.append(sec);
      }
    };
    layerPanel = { refresh: render };
    if (shown.some((d) => d.raster && d.key === wantLayer)) showNational(wantLayer);
    if (wantLayer === "photo") setBase(m, true);
    render();
    applyLayers(m);
    wrap.hidden = false;
    // The key takes room from the map on a phone: keep the country, or the spot, clear of it.
    let tall = 0;
    let arriving = true;
    new ResizeObserver(() => {
      const h = wide.matches || !card.hidden ? tall : wrap.offsetHeight;
      if (h === tall) return;
      tall = h;
      if (!h) return; // hidden behind the open sheet
      if (regionLevel() === "province") fitCountry(300);
      else if (!moved && (current.a || current.g)) {
        // The views' own names have only now appeared: the page is still arriving, so nothing flies.
        if (arriving) flight = 0;
        void drawMap(current, true);
      } else padMap();
      arriving = false;
    }).observe(wrap);
    btn.addEventListener("click", () => {
      render();
      setOpen(Boolean(card.hidden));
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !card.hidden) {
        setOpen(false);
        btn.focus();
      }
    });
    m.on("mousedown", () => setOpen(false));
    m.on("touchstart", () => setOpen(false));
  }

  /** The provinces and districts, once their outlines are here: what a list of precincts covers. */
  const regions: Record<string, Promise<GeoJSON.FeatureCollection | null>> = {};
  /** One of our own GeoJSON files, fetched here and not by the map's worker, so the review copy's packed files serve it too. */
  function geo(m: MlMap, source: string, file: string) {
    regions[source] = fetch(
      new URL(`${import.meta.env.BASE_URL.replace(/\/?$/, "/")}geo/${file}`, location.origin).href,
    )
      .then((r) => (r.ok ? (r.json() as Promise<GeoJSON.FeatureCollection>) : null))
      .then((fc) => {
        if (fc) (m.getSource(source) as GeoJSONSource).setData(fc);
        return fc;
      })
      .catch(() => null);
  }

  /** The job centres the drive goes to (pipeline: zastats.commute.HUBS). */
  let hubsP: Promise<Hub[]> | null = null;
  function loadHubs(): Promise<Hub[]> {
    hubsP ??= fetch(
      new URL(`${import.meta.env.BASE_URL.replace(/\/?$/, "/")}geo/hubs.json`, location.origin).href,
    )
      .then((r) => (r.ok ? (r.json() as Promise<Hub[]>) : Promise.reject(new Error(`HTTP ${r.status}`))))
      .catch(() => {
        hubsP = null; // read again the next time it is asked for
        return [];
      });
    return hubsP;
  }

  /** Municipal outlines, only fetched when a council figure is opened. */
  let munisP: Promise<GeoJSON.Feature[]> | null = null;
  function loadMunis(): Promise<GeoJSON.Feature[]> {
    munisP ??= fetch(
      new URL(`${import.meta.env.BASE_URL.replace(/\/?$/, "/")}geo/municipalities.geojson`, location.origin)
        .href,
    )
      .then((r) =>
        r.ok
          ? (r.json() as Promise<GeoJSON.FeatureCollection>)
          : Promise.reject(new Error(`HTTP ${r.status}`)),
      )
      .then((fc) => fc.features)
      .catch(() => {
        munisP = null;
        return [];
      });
    return munisP;
  }

  function addLayers(m: MlMap) {
    // Borders come from one source only: the official ward outlines (Municipal Demarcation Board),
    // dissolved into provinces and the country (pipeline/scripts/borders.py). The basemap's own
    // OpenStreetMap borders are hidden so two slightly different lines never sit side by side.
    for (const id of ["border-province", "border-country"]) {
      if (m.getLayer(id)) m.setLayoutProperty(id, "visibility", "none");
    }
    // Outside South Africa (and Lesotho): washed out to the paper colour. Under the basemap's water,
    // so the sea and the coast stay exactly as the basemap draws them; only the land border shows.
    m.addSource("outside", { type: "geojson", data: EMPTY });
    geo(m, "outside", "outside-sa.geojson");
    m.addLayer(
      {
        id: "outside-wash",
        type: "fill",
        source: "outside",
        paint: { "fill-color": palette().paper, "fill-opacity": 0.86 },
      },
      ["rc-ocean", "water"].find((id) => m.getLayer(id)),
    );
    // Everything of ours but the places goes under the names: borders, the veil, the outline, the route.
    const under = (l: Parameters<MlMap["addLayer"]>[0]) => m.addLayer(l, SLOT_TOP);
    // Provinces: the one under the pointer lights up at country scale, and a tap flies to it.
    m.addSource("provinces", { type: "geojson", data: EMPTY });
    geo(m, "provinces", "provinces.geojson");
    under({
      id: "prov-fill",
      type: "fill",
      source: "provinces",
      maxzoom: PROVINCE_ZOOM,
      paint: {
        "fill-color": BOUNDARY,
        "fill-opacity": ["case", ["boolean", ["feature-state", "hover"], false], 0.14, 0],
      },
    });
    // Districts and metros: the level between province and spot.
    m.addSource("districts", { type: "geojson", data: EMPTY });
    geo(m, "districts", "districts.geojson");
    under({
      id: "dist-fill",
      type: "fill",
      source: "districts",
      minzoom: 4.5,
      paint: {
        "fill-color": BOUNDARY,
        "fill-opacity": ["case", ["boolean", ["feature-state", "hover"], false], 0.14, 0],
      },
    });
    // The lines: province borders and the land border, with no coastline (the basemap draws that).
    m.addSource("borders", { type: "geojson", data: EMPTY });
    geo(m, "borders", "borders.geojson");
    under({
      id: "prov-line",
      type: "line",
      source: "borders",
      filter: ["==", ["get", "kind"], "province"],
      layout: { "line-join": "round" },
      paint: {
        "line-color": BORDER,
        "line-width": byZoom([4, 0.8, 8, 1.2]),
        "line-opacity": 0.8,
      },
    });
    under({
      id: "dist-line",
      type: "line",
      source: "borders",
      minzoom: 5.5,
      filter: ["==", ["get", "kind"], "district"],
      layout: { "line-join": "round" },
      paint: {
        "line-color": BORDER_2,
        "line-width": 0.8,
        "line-opacity": byZoom([5.5, 0, 6.5, 1]),
      },
    });
    under({
      id: "country-line",
      type: "line",
      source: "borders",
      filter: ["==", ["get", "kind"], "country"],
      layout: { "line-join": "round" },
      paint: {
        "line-color": BORDER,
        "line-width": byZoom([4, 1.2, 8, 2]),
      },
    });
    // With a spot picked, the map beyond its circle, or beyond what the open figure covers, dims a little.
    m.addSource("focus", { type: "geojson", data: EMPTY });
    under({
      id: "focus-dim",
      type: "fill",
      source: "focus",
      paint: { "fill-color": WHITE, "fill-opacity": 0.45 },
    });
    // What the open figure covers: a police precinct, ward or municipality (drawMap sets the weight).
    m.addSource("cover", { type: "geojson", data: EMPTY });
    under({
      id: "cover-casing",
      type: "line",
      source: "cover",
      layout: { "line-join": "round" },
      paint: { "line-color": WHITE, "line-width": 0 },
    });
    under({
      id: "cover-line",
      type: "line",
      source: "cover",
      layout: { "line-join": "round" },
      paint: { "line-color": BOUNDARY, "line-width": 1 },
    });
    // No simplifying: the circle showed its corners on a phone.
    m.addSource("buffer", { type: "geojson", data: EMPTY, tolerance: 0 });
    under({
      id: "buffer-casing",
      type: "line",
      source: "buffer",
      layout: { "line-join": "round", visibility: "none" },
      paint: { "line-color": WHITE, "line-width": 4.5 },
    });
    under({
      id: "buffer-line",
      type: "line",
      source: "buffer",
      layout: { "line-join": "round" },
      paint: { "line-color": INK, "line-width": 1.8 },
    });
    // The way from the pin to the place picked, along the streets.
    m.addSource("route", { type: "geojson", data: EMPTY });
    under({
      id: "route-casing",
      type: "line",
      source: "route",
      layout: { "line-join": "round", "line-cap": "round" },
      paint: { "line-color": WHITE, "line-width": 7 },
    });
    under({
      id: "route-line",
      type: "line",
      source: "route",
      layout: { "line-join": "round", "line-cap": "round" },
      paint: { "line-color": ROUTE, "line-width": 4 },
    });
    // A distance that is only a straight line, not along the streets: dashed, so it never passes for a way.
    m.addSource("crow", { type: "geojson", data: EMPTY });
    under({
      id: "crow-casing",
      type: "line",
      source: "crow",
      paint: { "line-color": WHITE, "line-width": 5, "line-opacity": 0.8 },
    });
    under({
      id: "crow-line",
      type: "line",
      source: "crow",
      paint: { "line-color": STRAIGHT_LINE, "line-width": 2.5, "line-dasharray": [3, 2] },
    });
    m.addSource("places", {
      type: "geojson",
      data: EMPTY,
      cluster: true,
      clusterRadius: 36,
      clusterMaxZoom: 17,
      clusterProperties: Object.fromEntries(
        FAMILIES.map((f) => [f.key, ["+", ["case", ["==", ["get", "family"], f.key], 1, 0]]]),
      ),
    });
    // A count takes a colour only when every place in it is of that kind; a mixed one is white with ink.
    const byKind = (one: (f: (typeof FAMILIES)[number]) => string, mixed: string) =>
      [
        "case",
        ...FAMILIES.flatMap((f) => [["==", ["get", f.key], ["get", "point_count"]], one(f)]),
        mixed,
      ] as never;
    m.addLayer({
      id: "place-clusters",
      type: "circle",
      source: "places",
      filter: ["has", "point_count"],
      paint: {
        "circle-color": byKind((f) => f.colour, WHITE),
        "circle-radius": ["step", ["get", "point_count"], 12, 10, 14, 50, 17],
        "circle-stroke-color": byKind(() => WHITE, INK),
        "circle-stroke-width": 1.5,
      },
    });
    m.addLayer({
      id: "place-cluster-count",
      type: "symbol",
      source: "places",
      filter: ["has", "point_count"],
      layout: {
        "text-field": ["get", "point_count_abbreviated"],
        "text-font": FONT_BOLD,
        "text-size": 13,
        "text-allow-overlap": true,
      },
      paint: { "text-color": byKind(() => WHITE, INK) },
    });
    // Getting around: the business centre the drive goes to, and the nearest hospital, station and mall.
    m.addSource("essentials", { type: "geojson", data: EMPTY });
    // Under the icons, so that they are placed first and no name runs over one.
    m.addLayer({
      id: "essential-labels",
      type: "symbol",
      source: "essentials",
      layout: {
        "text-field": ["get", "label"],
        "text-font": FONT_BOLD,
        "text-size": 12.5,
        // Under its icon, or beside or over it when something is in the way.
        "text-variable-anchor": ["top", "left", "right", "bottom"],
        "text-radial-offset": 1.4,
        "text-justify": "auto",
        "text-max-width": 9,
      },
      paint: { "text-color": INK, "text-halo-color": WHITE, "text-halo-width": 2 },
    });
    m.addLayer({
      id: "essential-icons",
      type: "symbol",
      source: "essentials",
      layout: { "icon-image": ["get", "icon"], "icon-allow-overlap": true },
    });
    m.addSource("selected", { type: "geojson", data: EMPTY });
    m.addLayer({
      id: "selected-ring",
      type: "circle",
      source: "selected",
      paint: {
        "circle-radius": 21,
        "circle-color": CLEAR,
        "circle-stroke-color": INK,
        "circle-stroke-width": 3,
      },
    });
    m.addLayer({
      id: "place-icons",
      type: "symbol",
      source: "places",
      filter: ["!", ["has", "point_count"]],
      layout: {
        "icon-image": ["get", "icon"],
        "icon-size": ["interpolate", ["linear"], ["zoom"], 12, 0.6, 15, 0.9, 17, 1],
        "icon-allow-overlap": true,
      },
    });
    m.addLayer({
      id: "place-labels",
      type: "symbol",
      source: "places",
      filter: ["all", ["!", ["has", "point_count"]], ["==", ["get", "label"], true]],
      layout: {
        "text-field": ["get", "name"],
        "text-font": FONT_BOLD,
        "text-size": 12.5,
        // Clear of the ring around an open place.
        "text-offset": [0, 2.1],
        "text-anchor": "top",
        "text-max-width": 9,
      },
      paint: { "text-color": INK, "text-halo-color": WHITE, "text-halo-width": 2 },
    });
    // Nothing to see: it keeps the room a pin stands in free, so no name is hidden behind one.
    m.addImage("pin-room", { width: PIN.w, height: PIN.h, data: new Uint8Array(PIN.w * PIN.h * 4) });
    m.addSource("pins", { type: "geojson", data: EMPTY });
    m.addLayer({
      id: "pin-room",
      type: "symbol",
      source: "pins",
      layout: { "icon-image": "pin-room", "icon-anchor": "bottom", "icon-allow-overlap": true },
    });
  }

  function wireMap(m: MlMap, lib: ML) {
    for (const layer of ["place-icons", "place-clusters"]) {
      m.on("mouseenter", layer, () => (m.getCanvas().style.cursor = "pointer"));
      m.on("mouseleave", layer, () => (m.getCanvas().style.cursor = PICK_CURSOR));
    }
    m.on("click", "place-icons", (e) => {
      const f = e.features?.[0];
      if (!f || f.geometry.type !== "Point") return;
      openPlace(Number(f.properties?.["i"]));
    });
    m.on("click", "place-clusters", async (e) => {
      const f = e.features?.[0];
      if (!f || f.geometry.type !== "Point") return;
      const src = m.getSource("places") as GeoJSONSource;
      const zoom = await src.getClusterExpansionZoom(Number(f.properties?.["cluster_id"]));
      m.easeTo(
        { center: f.geometry.coordinates as [number, number], zoom: Math.min(zoom, 19) },
        { originalEvent: e.originalEvent },
      );
    });
    const tapAt = (point: { x: number; y: number }, at: { lng: number; lat: number }) => {
      // Zoomed far out a 500 m circle means nothing: a tap picks the province or district and flies there.
      const level = regionLevel();
      if (level) {
        const r = m.queryRenderedFeatures([point.x, point.y], {
          layers: [level === "province" ? "prov-fill" : "dist-fill"],
        })[0];
        if (r) {
          hideTip();
          // A province or a metro opens its list of areas in the panel; a district just flies there.
          const g =
            level === "province"
              ? (r.properties?.["slug"] as string | undefined)
              : METRO_SLUG[String(r.properties?.["code"] ?? "")];
          if (g) go({ view: "group", a: null, b: null, topic: null, g });
          else flyToRegion(r.properties?.["bbox"], level);
          return;
        }
        // The outlines are drawn and the tap is on none of them.
        if (m.queryRenderedFeatures({ layers: [level === "province" ? "prov-fill" : "dist-fill"] }).length)
          return noteAt(point, NOWHERE);
      }
      const p = { lat: at.lat, lon: at.lng };
      if (isElsewhere(p)) noteAt(point, NOWHERE);
      else pick({ ...p, label: null });
    };
    m.on("click", (e) => {
      if (m.queryRenderedFeatures(e.point, { layers: ["place-icons", "place-clusters"] }).length) return;
      tapAt(e.point, e.lngLat);
    });
    // The precinct outlines are needed by the first tap: fetch them as soon as someone uses the map.
    m.once("mousedown", () => void warmAreas());
    m.once("touchstart", () => void warmAreas());
    m.on("mousedown", hideNote);
    m.on("touchstart", hideNote);
    m.on("movestart", (e) => {
      hideNote();
      if (e.originalEvent) moved = true;
    });

    // Without a mouse: arrow keys pan (MapLibre's own), a cross marks the middle, and Enter picks it.
    const canvas = m.getCanvas();
    canvas.setAttribute(
      "aria-label",
      "Map of South Africa. Arrow keys move it, plus and minus zoom, Enter picks the spot in the middle.",
    );
    const aim = el("div", "mx-aim");
    aim.setAttribute("aria-hidden", "true");
    aim.append(el("span", undefined, "Arrow keys move, Enter picks"));
    aim.hidden = true;
    m.getCanvasContainer().append(aim);
    const middle = () => m.project(m.getCenter());
    const placeAim = () => {
      const c = middle();
      aim.style.transform = `translate(${c.x}px, ${c.y}px)`;
    };
    canvas.addEventListener("focus", () => {
      if (!canvas.matches(":focus-visible")) return;
      void warmAreas();
      placeAim();
      aim.hidden = false;
    });
    canvas.addEventListener("blur", () => (aim.hidden = true));
    m.on("mousedown", () => (aim.hidden = true));
    m.on("move", placeAim);
    canvas.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      e.preventDefault();
      tapAt(middle(), m.getCenter());
    });
    // The province or district under the pointer lights up, with its name beside the pointer.
    const tip = $("mx-region-tip");
    const hideTip = () => {
      if (tip) tip.hidden = true;
    };
    let hovered: { source: string; id: string | number } | undefined;
    const unhover = () => {
      if (hovered) m.setFeatureState(hovered, { hover: false });
      hovered = undefined;
      hideTip();
    };
    m.on("mousemove", (e) => {
      const level = regionLevel();
      if (!level) return unhover();
      const source = level === "province" ? "provinces" : "districts";
      const f = m.queryRenderedFeatures(e.point, {
        layers: [level === "province" ? "prov-fill" : "dist-fill"],
      })[0];
      if (f?.id !== undefined && hovered?.id === f.id && hovered.source === source) {
        if (tip) tip.style.transform = `translate(${e.point.x + 16}px, ${e.point.y + 12}px)`;
        return;
      }
      unhover();
      if (f?.id !== undefined) {
        hovered = { source, id: f.id };
        m.setFeatureState(hovered, { hover: true });
        if (tip) {
          tip.textContent = String(f.properties?.["name"] ?? "");
          tip.style.transform = `translate(${e.point.x + 16}px, ${e.point.y + 12}px)`;
          tip.hidden = false;
        }
      }
      m.getCanvas().style.cursor = f ? "pointer" : PICK_CURSOR;
    });
    m.on("mouseout", unhover);
    m.on("movestart", hideTip);
    m.on("zoomend", () => {
      const z = m.getZoom();
      // Zooming well back out brings the levels back.
      if (z < provinceCap - 1.2) {
        provinceCap = PROVINCE_ZOOM;
        districtCap = DISTRICT_ZOOM;
      } else if (z < districtCap - 1.6) districtCap = Math.max(DISTRICT_ZOOM, provinceCap + 1.5);
      if (!regionLevel()) {
        unhover();
        if (m.getCanvas().style.cursor === "pointer") m.getCanvas().style.cursor = PICK_CURSOR;
      }
      showLevel();
    });
    void lib;
  }

  /* ---- state and history ---- */
  const START: State = { view: "start", a: null, b: null, topic: null };
  let current: State = START;
  let picking = false;
  const info = new Map<string, SpotInfo>();
  const keyOf = (s: Spot) => `${round5(s.lat)},${round5(s.lon)}${s.area ? `,${s.area}` : ""}`;
  let placeList: NearbyPlace[] = [];
  let familyFilter: Family | null = null;
  let poiIndex: number | null = null;

  function toUrl(s: State): string {
    // One precinct on its own has its own address, /area/<id>/; everything else is on the map's.
    if (s.view === "static") return location.pathname;
    const own = s.a?.area && s.view !== "compare" ? new URL(areaHref(s.a.area), location.origin) : null;
    const q = new URLSearchParams(own?.search);
    if (s.a && !own) {
      q.set("lat", round5(s.a.lat));
      q.set("lon", round5(s.a.lon));
      if (s.a.label) q.set("label", s.a.label);
    }
    if (s.b && s.view === "compare") {
      q.set("lat2", round5(s.b.lat));
      q.set("lon2", round5(s.b.lon));
      if (s.b.label) q.set("label2", s.b.label);
    }
    if (s.view === "topic" && s.topic) q.set("t", s.topic);
    if (s.view === "profile") q.set("t", "profile");
    if (s.view === "group" && s.g) q.set("g", s.g);
    if (s.view === "browse") q.set("all", "1");
    const qs = q.toString();
    return `${own?.pathname ?? url("")}${qs ? `?${qs}` : ""}`;
  }
  /** An area's own spot, from its page or an ?area= link (old compare links, the review copy). */
  const spotOf = (x: typeof pageArea | undefined): Spot | null =>
    x && x.lat !== null && x.lon !== null ? { lat: x.lat, lon: x.lon, label: x.name, area: x.id } : null;
  async function linkedArea(key: string): Promise<Spot | null> {
    const id = new URLSearchParams(location.search).get(key);
    if (!id) return null;
    const s = spotOf(await findArea(id).catch(() => undefined));
    if (!s) badLink = true;
    return s;
  }
  /** The address named a place that can't be opened: say so, rather than quietly show the whole country. */
  let badLink = false;
  const areaA = spotOf(pageArea) ?? (await linkedArea("area"));
  const areaB = await linkedArea("area2");
  function readUrl(): State {
    const q = new URLSearchParams(location.search);
    const get = (sfx: string): Spot | null => {
      if (!q.has(`lat${sfx}`)) return null;
      const lat = Number(q.get(`lat${sfx}`) || NaN);
      const lon = Number(q.get(`lon${sfx}`) || NaN);
      if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) {
        badLink = true;
        return null;
      }
      return { lat, lon, label: q.get(`label${sfx}`) };
    };
    const a = get("") ?? areaA;
    const b = a ? (get("2") ?? areaB) : null;
    const t = q.get("t");
    const g = q.get("g");
    if (!a && g) return { view: "group", a: null, b: null, topic: null, g };
    if (!a && q.has("all")) return { view: "browse", a: null, b: null, topic: null };
    return {
      view: !a
        ? pageArea
          ? "static"
          : "start"
        : b
          ? "compare"
          : t === "profile"
            ? "profile"
            : t && TOPICS.some((x) => x.key === t)
              ? "topic"
              : "spot",
      a,
      b,
      topic: t,
    };
  }
  function go(s: State, push = true) {
    const url = toUrl(s);
    const n = steps() + (push ? 1 : 0);
    if (push) history.pushState({ ...s, n }, "", url);
    else history.replaceState({ ...s, n }, "", url);
    render(s);
  }
  const steps = () => (history.state as State | null)?.n ?? 0;
  /** The browser's own Back where the last page is one of ours, else to `up`: never off the site. */
  const back = (up: State) => (steps() > 0 ? history.back() : go(up, false));
  window.addEventListener("popstate", (e) => {
    stopPicking();
    render((e.state as State | null) ?? readUrl());
  });

  /**
   * A tap, an address or a suggestion: a new spot, or the second one while comparing. Each is a step
   * of its own, so Back returns to the last one.
   */
  function pick(s: Spot) {
    if (picking && current.a) {
      stopPicking();
      go({ view: "compare", a: current.a, b: s, topic: null });
      return;
    }
    go({ view: "spot", a: s, b: null, topic: null });
  }
  /** A name from the search box or a list. */
  function openHit(h: Hit) {
    if (h.type === "group") {
      if (picking) stopPicking();
      go({ view: "group", a: null, b: null, topic: null, g: h.slug });
    } else if (h.lat === null || h.lon === null) {
      // The few precincts SAPS and the Demarcation Board give no location: their page says so.
      location.assign(areaUrl((h as { id: string }).id));
    } else {
      const area = h.type === "area" ? { area: h.id } : {};
      pick({ lat: h.lat, lon: h.lon, label: h.name, ...area });
    }
  }
  function stopPicking() {
    picking = false;
    root!.classList.remove("mx-picking");
    $("mx-pick")!.hidden = true;
  }

  /* ---- spots with no figures: the sea, a lake, another country ---- */
  let areasNow: Awaited<ReturnType<typeof loadAreas>>["features"] | null = null;
  const warmAreas = () =>
    loadAreas().then(
      (fc) => (areasNow = fc.features),
      () => null, // a tap still opens the spot, and that says what didn't load
    );
  /** Known to be outside every precinct; false while the outlines are still on their way. */
  const isElsewhere = (p: Point) => !inSouthAfrica(p) || Boolean(areasNow && !containingArea(p, areasNow));

  /** A few words at the point that was tapped. They go when the map is next touched or moved. */
  function noteAt(at: { x: number; y: number }, text: string) {
    const n = $("mx-note");
    if (!n) return;
    n.textContent = text;
    const [w, h] = [n.offsetWidth, n.offsetHeight];
    const room = root!.clientWidth - w - 8;
    const y = at.y - h - 12;
    n.style.transform = `translate(${Math.max(8, Math.min(room, at.x - w / 2))}px, ${y < 8 ? at.y + 12 : y}px)`;
  }
  const hideNote = () => {
    const n = $("mx-note");
    if (n?.textContent) n.textContent = "";
  };

  /* ---- reading a spot ---- */
  /** Each part of a spot's figures is read on its own, so one that fails leaves the rest standing. */
  const READERS: Record<string, (i: SpotInfo) => Promise<void>> = {
    data: async (i) => {
      const { features } = await loadAreas();
      areasNow = features;
      const inside = i.spot.area
        ? features.find((f) => f.properties.id === i.spot.area)
        : containingArea(i.spot, features);
      if (!inside) {
        i.outside = true;
        if (onScreen(i)) void drawMap(current, true);
        return;
      }
      i.areaId = inside.properties.id;
      i.areaGeom = (inside.geometry as GeoJSON.Geometry | undefined) ?? null;
      const ap = inside.properties as { lights?: number; density?: number; muni?: string };
      i.areaMuni = typeof ap.muni === "string" && ap.muni ? ap.muni : null;
      i.areaLights = typeof ap.lights === "number" && ap.lights >= 0 ? ap.lights : null;
      i.areaDensity = typeof ap.density === "number" && ap.density >= 0 ? ap.density : null;
      refresh(i);
      layerPanel?.refresh();
      const r = await fetch(url(`spot/${encodeURIComponent(i.areaId)}.json`));
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      i.data = (await r.json()) as SpotData;
    },
    essentials: async (i) => {
      i.essentials = await nearestEssentials(i.spot);
    },
    drive: async (i) => {
      i.drive = await driveToHub([i.spot.lon, i.spot.lat], await loadHubs());
      if (!i.drive) throw new Error("no route");
    },
    places: async (i) => {
      i.places = summarisePlaces(await readOsmPlaces(i.spot, RADIUS), i.spot, RADIUS);
    },
    grid: async (i) => {
      const g = await lookupGrid(i.spot, RADIUS, import.meta.env.BASE_URL);
      if (!g.people) throw new Error("no grid");
      i.grid = g;
    },
    wards: async (i) => {
      const w = await lookupWards(
        i.spot.lat,
        i.spot.lon,
        new URL(`${import.meta.env.BASE_URL.replace(/\/?$/, "/")}wards/`, location.origin).href,
      );
      if (w.results.every((r) => r.error)) throw new Error("no ward files");
      i.wards = w;
    },
  };
  /** Parts with a stand-in or an explanation of their own: the precinct's drive, the Getting around list. */
  const QUIET = ["drive", "essentials"];
  const didntLoad = (i: SpotInfo) => [...i.failed].filter((k) => !QUIET.includes(k));

  function read(i: SpotInfo, parts: string[]) {
    let waiting = parts.length;
    const slow = window.setTimeout(() => {
      i.slow = true;
      refresh(i);
    }, SLOW_MS);
    for (const part of parts) {
      i.failed.delete(part);
      void READERS[part]!(i)
        .catch((e) => {
          console.warn(`${part} didn't load`, e);
          i.failed.add(part);
        })
        .finally(() => {
          if (!--waiting) {
            window.clearTimeout(slow);
            i.slow = false;
          }
          refresh(i);
          const travel = QUIET.includes(part) && current.view === "topic" && current.topic === "living";
          if (travel && onScreen(i)) void drawMap(current, true);
        });
    }
  }
  function load(s: Spot): SpotInfo {
    const k = keyOf(s);
    const have = info.get(k);
    if (have) {
      if (s.label && !have.spot.label) have.spot.label = s.label;
      return have;
    }
    const i: SpotInfo = {
      spot: { ...s },
      areaId: null,
      areaGeom: null,
      areaLights: null,
      areaDensity: null,
      areaMuni: null,
      drive: null,
      essentials: null,
      data: null,
      places: null,
      grid: null,
      wards: null,
      failed: new Set(),
      outside: !s.area && !inSouthAfrica(s),
      slow: false,
    };
    info.set(k, i);
    if (!i.outside) read(i, Object.keys(READERS));
    return i;
  }
  const onScreen = (i: SpotInfo) => [current.a, current.b].some((s) => s && keyOf(s) === keyOf(i.spot));
  /** Read what failed once more. */
  function retry(i: SpotInfo) {
    read(i, [...i.failed]);
    refresh(i);
  }
  // Back online: what failed is read again without being asked.
  window.addEventListener("online", () => {
    for (const s of [current.a, current.b]) if (s && load(s).failed.size) retry(load(s));
  });
  /** A lookup came back: redraw what shows it, without moving the reader. */
  function refresh(i: SpotInfo) {
    if (!onScreen(i)) return;
    const top = scroll!.scrollTop;
    drawView(current, false);
    scroll!.scrollTop = top;
    showTitle(current);
    void drawMap(current, false);
  }

  /* ---- the map for a state ---- */
  /** The place in a link is simply there; from then on the map flies. */
  let flight = 0;
  /** The reader has moved the map since it was last fitted: leave it where they put it. */
  let moved = false;
  /** Files can arrive after the reader has gone on: only the newest drawing finishes, and makes any move still owed. */
  let drawing = 0;
  let moveDue = false;
  async function drawMap(s: State, move: boolean) {
    if (!map || !ml || !mapReady) return;
    const mine = ++drawing;
    moveDue ||= move;
    for (const mk of markers.splice(0)) mk.remove();
    const asked = [s.a, s.view === "compare" ? s.b : null].filter((x): x is Spot => Boolean(x));
    const spots = asked.filter((x) => !load(x).outside);
    const infos = spots.map((x) => load(x));
    const letters = spots.length > 1 ? ["A", "B"] : [undefined];
    spots.forEach((x, n) => {
      const mk = new ml!.Marker({ element: pinElement(letters[n]), anchor: "bottom" }).setLngLat([
        x.lon,
        x.lat,
      ]);
      mk.addTo(map!);
      markers.push(mk);
    });
    (map.getSource("pins") as GeoJSONSource).setData({
      type: "FeatureCollection",
      features: spots.map((x) => ({
        type: "Feature",
        properties: {},
        geometry: { type: "Point", coordinates: [x.lon, x.lat] },
      })),
    });
    const policeGeoms = infos.map((x) => x.areaGeom).filter((g): g is GeoJSON.Geometry => Boolean(g));
    // The map follows the level a figure is about: the circle for the spot itself, the police precinct
    // for figures counted per precinct, the ward for election results, the municipality for council,
    // the metro or province for water.
    const scope =
      s.view === "topic" ? (TOPIC_SCOPE[s.topic ?? ""] ?? "spot") : s.view === "profile" ? "police" : "spot";
    let scopeGeoms: GeoJSON.Geometry[] = [];
    if (scope === "police") scopeGeoms = policeGeoms;
    if (scope === "ward")
      scopeGeoms = infos
        .map((x) => latestWard(x)?.geometry as GeoJSON.Geometry | undefined)
        .filter((g): g is GeoJSON.Geometry => Boolean(g));
    if (scope === "muni") {
      const munis = await loadMunis();
      if (mine !== drawing) return;
      scopeGeoms = infos
        .map((x) => munis.find((f) => f.properties?.["code"] === x.areaMuni)?.geometry)
        .filter((g): g is GeoJSON.Geometry => Boolean(g));
    }
    // Water cuts are surveyed for a whole metro, or for the whole province outside the metros.
    if (scope === "survey") {
      const [metros, provinces] = await Promise.all([regions["districts"], regions["provinces"]]);
      if (mine !== drawing) return;
      scopeGeoms = infos
        .map((x) => {
          const where = x.data?.water?.where?.replace(/^the /, "");
          if (!where) return undefined;
          return (
            provinces?.features.find((f) => f.properties?.["name"] === where) ??
            metros?.features.find((f) => f.properties?.["code"] === x.areaMuni)
          )?.geometry;
        })
        .filter((g): g is GeoJSON.Geometry => Boolean(g));
    }
    // One outline at a time. Around a spot it is the circle, with the precinct thin behind it; for a
    // figure that covers more, only the outline of that; for the way somewhere, none.
    (map.getSource("buffer") as GeoJSONSource).setData({
      type: "FeatureCollection",
      features: scope === "spot" ? spots.map((x) => circle(x, RADIUS)) : [],
    });
    const cover = (geoms: GeoJSON.Geometry[], weight: typeof coverWeight) => {
      coverWeight = weight;
      (map!.getSource("cover") as GeoJSONSource).setData({
        type: "FeatureCollection",
        features: geoms.map((g) => ({ type: "Feature", properties: {}, geometry: g })),
      });
      const [line, casing] = { main: [2, 4.5], context: [1.25, 3], many: [0.9, 0] }[weight] as [
        number,
        number,
      ];
      map!.setPaintProperty("cover-line", "line-width", line);
      map!.setPaintProperty("cover-casing", "line-width", casing);
    };
    if (scope === "spot") cover(policeGeoms, "context");
    else cover(scopeGeoms, "main");
    const outerRings = (g: GeoJSON.Geometry) =>
      g.type === "Polygon"
        ? [g.coordinates[0]!]
        : g.type === "MultiPolygon"
          ? g.coordinates.map((p) => p[0]!)
          : [];
    // All areas: the metro or province open in the panel, every police precinct in it outlined.
    const group = s.view === "group" && s.g ? await groupAreas(s.g) : [];
    if (mine !== drawing) return;
    const metro = Object.keys(METRO_SLUG).find((code) => METRO_SLUG[code] === s.g);
    const region = group.length
      ? (await regions[metro ? "districts" : "provinces"])?.features.find((f) =>
          metro ? f.properties?.["code"] === metro : f.properties?.["slug"] === s.g,
        )
      : undefined;
    if (mine !== drawing) return;
    if (group.length)
      cover([{ type: "MultiLineString", coordinates: sharedEdges(group.map((f) => f.geometry)) }], "many");
    // Dim everything but the circles (or the area the figures cover): the inside stays bright.
    const holes: GeoJSON.Position[][] = region
      ? outerRings(region.geometry)
      : scope === "route"
        ? []
        : scope !== "spot" && scopeGeoms.length
          ? scopeGeoms.flatMap(outerRings)
          : spots.map((x) => (circle(x, RADIUS).geometry as GeoJSON.Polygon).coordinates[0]!);
    (map.getSource("focus") as GeoJSONSource).setData(
      holes.length
        ? {
            type: "Feature",
            properties: {},
            geometry: {
              type: "Polygon",
              coordinates: [
                [
                  [0, -60],
                  [60, -60],
                  [60, 0],
                  [0, 0],
                  [0, -60],
                ],
                // Holes must wind the other way from the outer ring, or they fill too.
                ...holes.map((r) => (ringArea(r) > 0 ? [...r].reverse() : r)),
              ],
            },
          }
        : EMPTY,
    );
    veiled = region || scope !== "spot" ? "police" : "circle";
    // Places: every family, or the topic's family, or the family the reader picked.
    const sel0 = s.view === "poi" && poiIndex !== null ? placeList[poiIndex] : undefined;
    const fam: Family | null =
      s.view === "topic" && s.topic === "around" ? familyFilter : sel0 ? family(sel0.group).key : null;
    const onlySchools = s.view === "topic" && s.topic === "schools";
    // Two spots compared: the table has the counts, and the lettered pins would sit on top of them.
    const showPlaces =
      Boolean(s.a) &&
      s.view !== "compare" &&
      s.view !== "profile" &&
      !(s.view === "topic" && !PLACE_TOPICS.includes(s.topic ?? ""));
    // The list keeps its order while a place is open, so the open place keeps its number.
    if (s.view !== "poi") placeList = showPlaces ? infos.flatMap((x) => x.places?.all ?? []) : [];
    const feats: GeoJSON.Feature[] = [];
    const needed = new Map<string, string>();
    placeList.forEach((p, idx) => {
      const f = family(p.group);
      if (fam && f.key !== fam) return;
      if (onlySchools && !isDbeSchool(p)) return;
      const glyph = glyphFor(p.group, p.category);
      const id = iconId(f.key, glyph);
      if (!needed.has(id)) needed.set(id, markerSvg(glyph, f.colour, 30));
      feats.push({
        type: "Feature",
        properties: {
          i: idx,
          name: p.name,
          family: f.key,
          icon: id,
          label: onlySchools || (s.view === "poi" && poiIndex === idx),
        },
        geometry: { type: "Point", coordinates: [p.at.lon, p.at.lat] },
      });
    });
    await Promise.all(
      [...needed].map(([id, svg]) => (map!.hasImage(id) ? null : addSvgImage(map!, id, svg, 30))),
    );
    if (mine !== drawing) return;
    (map.getSource("places") as GeoJSONSource).setData({ type: "FeatureCollection", features: feats });
    const sel = s.view === "poi" && poiIndex !== null ? placeList[poiIndex] : undefined;
    (map.getSource("selected") as GeoJSONSource).setData(
      sel
        ? {
            type: "Feature",
            properties: {},
            geometry: { type: "Point", coordinates: [sel.at.lon, sel.at.lat] },
          }
        : EMPTY,
    );
    const ess = scope === "route" ? essentialPoints(infos[0]) : [];
    await Promise.all(
      Object.values(DESTINATIONS).map((d) => {
        const id = iconId(d.family, d.glyph);
        return ess.length && !map!.hasImage(id)
          ? addSvgImage(map!, id, markerSvg(d.glyph, d.colour, 30), 30)
          : null;
      }),
    );
    if (mine !== drawing) return;
    (map.getSource("essentials") as GeoJSONSource).setData({ type: "FeatureCollection", features: ess });
    if (sel && s.a) showWalk([s.a.lon, s.a.lat], [sel.at.lon, sel.at.lat]);
    else if (scope === "route") showEssential(infos[0]);
    else clearRoute();
    if (layerPanel) applyLayers(map);
    if (!moveDue) return;
    moveDue = moved = false;
    queueMicrotask(() => (flight = 600));
    padMap();
    if (s.view === "start" || s.view === "static" || s.view === "browse" || (asked.length && !spots.length)) {
      fitCountry(flight);
      return;
    }
    if (group.length) {
      const pts = group.flatMap((f) => {
        const g = f.geometry;
        return g.type === "Polygon"
          ? g.coordinates.flat()
          : g.type === "MultiPolygon"
            ? g.coordinates.flat(2)
            : [];
      });
      const xs = pts.map((q) => q[0]!);
      const ys = pts.map((q) => q[1]!);
      const kind = s.g && Object.values(METRO_SLUG).includes(s.g) ? "district" : "province";
      flyToRegion([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], kind);
      return;
    }
    if (scope === "route" && (infos[0]?.drive || ess.length)) {
      const pts: GeoJSON.Position[] = [
        ...(infos[0]?.drive?.line ?? []),
        ...ess.map((f) => (f.geometry as GeoJSON.Point).coordinates),
        [infos[0]!.spot.lon, infos[0]!.spot.lat],
      ];
      // On a wide screen there is room to keep the names at the edges whole.
      fitGeom({ type: "Polygon", coordinates: [pts] }, wide.matches ? 80 : 40);
    } else if (scope !== "spot" && scopeGeoms.length) {
      fitGeom({ type: "GeometryCollection", geometries: scopeGeoms });
    } else if (sel && s.a) {
      // The place and the pin together, close enough that the place stands on its own.
      map.fitBounds(
        [
          [Math.min(sel.at.lon, s.a.lon), Math.min(sel.at.lat, s.a.lat)],
          [Math.max(sel.at.lon, s.a.lon), Math.max(sel.at.lat, s.a.lat)],
        ],
        { duration: 500, maxZoom: 17.5, padding: 60 },
      );
    } else if (spots.length) {
      const rings = spots.flatMap((x) => circle(x, RADIUS * 1.1).geometry.coordinates[0]!);
      const xs = rings.map((q) => q[0]!);
      const ys = rings.map((q) => q[1]!);
      map.fitBounds(
        [
          [Math.min(...xs), Math.min(...ys)],
          [Math.max(...xs), Math.max(...ys)],
        ],
        {
          duration: flight,
          maxZoom: 16,
          // Two pins sit at the edges of the view, and a pin stands above its own point.
          padding: { top: spots.length > 1 ? 56 : 24, right: 24, bottom: 24, left: 24 },
        },
      );
    }
  }
  /** The route on the map: the walk to the open place, or the drive to the nearest job centre. */
  let routeKey = "";
  /** Which Getting around place the map routes to: -1 the business centre, else an essential's index. */
  let essPick = { key: "", i: -1 };
  let essText = { key: "", text: "" };
  const essPickFor = (i: SpotInfo) =>
    essPick.key === keyOf(i.spot) ? essPick.i : i.drive ? -1 : i.essentials?.length ? 0 : -2;
  const essKey = (i: SpotInfo) => `${keyOf(i.spot)}:${essPickFor(i)}`;
  let walkText = { key: "", text: "" };
  const minutes = (sec: number) => `${Math.max(1, Math.round(sec / 60))} min`;
  function setRoute(r: Route | null, crow?: [[number, number], [number, number]]) {
    (map?.getSource("route") as GeoJSONSource | undefined)?.setData(
      r ? { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: r.line } } : EMPTY,
    );
    (map?.getSource("crow") as GeoJSONSource | undefined)?.setData(
      crow ? { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: crow } } : EMPTY,
    );
  }
  function showWalk(from: [number, number], to: [number, number]) {
    if (!map) return;
    const k = `walk:${from}>${to}`;
    if (k === routeKey) return;
    routeKey = k;
    setRoute(null);
    const run = async () => {
      if (routeKey !== k || !map) return;
      const r = await walkTo(map, from, to);
      if (routeKey !== k) return;
      walkText = {
        key: k,
        text: r
          ? `${metres(r.metres)} on foot along the streets, about ${minutes(r.seconds)}`
          : "No route found. The dashed red line is the straight-line distance.",
      };
      setRoute(r, r ? undefined : [from, to]);
      const note = $("mx-walk");
      if (note) note.textContent = walkText.text;
    };
    // The map's own streets are the fallback, so wait until they have loaded.
    map.once("idle", () => void run());
  }
  function showDrive(i: SpotInfo | undefined) {
    if (!map) return;
    const k = `drive:${i ? keyOf(i.spot) : ""}:${i?.drive ? "y" : "n"}`;
    if (k === routeKey) return;
    routeKey = k;
    setRoute(i?.drive ?? null);
  }
  /** Getting around: the way to the place picked, on foot when it's close, else by road. */
  function showEssential(i: SpotInfo | undefined) {
    if (!map || !i) return clearRoute();
    const idx = essPickFor(i);
    const e = idx >= 0 ? i.essentials?.[idx] : undefined;
    if (!e) return showDrive(i);
    const k = `ess:${essKey(i)}`;
    if (k === routeKey) return;
    routeKey = k;
    setRoute(null);
    const from: [number, number] = [i.spot.lon, i.spot.lat];
    const to: [number, number] = [e.at.lon, e.at.lat];
    const onFoot = e.distanceM < 1200;
    const m = map;
    void (async () => {
      const r = onFoot ? await walkTo(m, from, to) : await osrmRoute("car", from, to);
      if (routeKey !== k) return;
      const name = e.name || ESSENTIAL_WORD[e.kind];
      essText = {
        key: essKey(i),
        text: r
          ? `${name}: ${metres(r.metres)} ${onFoot ? "on foot" : "by road"}, about ${minutes(r.seconds)}${onFoot ? "" : " with no traffic"}`
          : `${name}: no route found. The dashed red line is the straight-line distance.`,
      };
      setRoute(r, r ? undefined : [from, to]);
      const note = $("mx-ess-note");
      if (note) note.textContent = essText.text;
    })();
  }
  function clearRoute() {
    if (!routeKey) return;
    routeKey = "";
    setRoute(null);
  }

  const ESSENTIAL_WORD = {
    hub: "Business centre",
    hospital: "Hospital",
    station: "Train or bus station",
    mall: "Shopping centre",
  };
  function essentialPoints(i: SpotInfo | undefined): GeoJSON.Feature[] {
    if (!i) return [];
    const out: GeoJSON.Feature[] = [];
    const add = (kind: keyof typeof ESSENTIAL_WORD, name: string, lon: number, lat: number) =>
      out.push({
        type: "Feature",
        properties: {
          kind,
          label: name || ESSENTIAL_WORD[kind],
          icon: iconId(DESTINATIONS[kind].family, DESTINATIONS[kind].glyph),
        },
        geometry: { type: "Point", coordinates: [lon, lat] },
      });
    if (i.drive) add("hub", i.drive.hub.name, i.drive.hub.lon, i.drive.hub.lat);
    for (const e of i.essentials ?? []) add(e.kind, e.name, e.at.lon, e.at.lat);
    return out;
  }

  function fitGeom(g: GeoJSON.Geometry, padding = 40) {
    if (!map) return;
    const flat = (x: GeoJSON.Geometry): number[][] =>
      x.type === "Polygon"
        ? x.coordinates.flat()
        : x.type === "MultiPolygon"
          ? x.coordinates.flat(2)
          : x.type === "GeometryCollection"
            ? x.geometries.flatMap(flat)
            : [];
    const pts = flat(g);
    if (!pts.length) return;
    const xs = pts.map((q) => q[0]!);
    const ys = pts.map((q) => q[1]!);
    map.fitBounds(
      [
        [Math.min(...xs), Math.min(...ys)],
        [Math.max(...xs), Math.max(...ys)],
      ],
      { duration: flight, padding },
    );
  }

  /* ---- the panel for a state ---- */
  /** The half-screen panel (wide screens only), remembered between visits. */
  function setHalf(on: boolean) {
    root!.classList.toggle("mx-half", on);
    try {
      localStorage.setItem("mx-half", on ? "1" : "0");
    } catch {
      /* private mode: fine, it just isn't remembered */
    }
    drawView(current, false);
    // After the panel has changed width, keep the spot in the middle of what is left.
    window.setTimeout(() => {
      padMap();
      void drawMap(current, true);
    }, 260);
  }
  try {
    if (localStorage.getItem("mx-half") === "1") root.classList.add("mx-half");
  } catch {
    /* no storage */
  }

  function render(s: State) {
    const prev = current;
    current = s;
    hideNote();
    if (prev.view !== "start" && prev.view !== "static") opened = true;
    if (s.view !== "topic" || s.topic !== "around") familyFilter = s.view === "poi" ? familyFilter : null;
    if (s.view !== "poi") poiIndex = null;
    root!.dataset["view"] = s.view;
    showLevel();
    drawView(s, true);
    const moved =
      prev.view !== s.view ||
      prev.topic !== s.topic ||
      prev.g !== s.g ||
      keyOf(prev.a ?? { lat: 0, lon: 0, label: null }) !== keyOf(s.a ?? { lat: 0, lon: 0, label: null }) ||
      (s.b && (!prev.b || keyOf(prev.b) !== keyOf(s.b)));
    // A new spot opens the sheet half way; a topic or a compare all the way.
    if (!wide.matches) {
      if (s.view === "start") setSnap("peek");
      else if (s.view === "static") setSnap("half");
      else if (s.view === "spot" && (prev.view === "start" || prev.view === "spot")) setSnap("half");
      // A place: just its name over the map. A topic: half, so the map shows what it switched to.
      else if (s.view === "poi") setSnap("peek");
      else if (s.view === "topic") setSnap("half");
      else if (s.view === "compare" || s.view === "browse" || s.view === "group")
        setSnap(snap === "peek" ? "half" : snap);
      else setSnap(snap);
    }
    void drawMap(s, Boolean(moved));
    showTitle(s);
  }

  /** Name what is open, in the search box and in the tab. */
  let box: SearchBox | null = null;
  function showTitle(s: State) {
    const name =
      s.view === "start" || s.view === "static"
        ? ""
        : s.view === "browse"
          ? "All precincts"
          : s.view === "group"
            ? (views.group.dataset["name"] ?? "")
            : s.a && s.view !== "compare" && load(s.a).outside
              ? ""
              : s.view === "compare" && s.a && s.b
                ? `${spotName(load(s.a))} and ${spotName(load(s.b))}`
                : s.a
                  ? spotName(load(s.a))
                  : "";
    if (s.view !== "static") document.title = name ? `${name} | za-stats` : "za-stats";
    if (!picking) box?.show(s.view === "browse" || s.view === "compare" ? "" : name);
  }

  /** Something has been opened since the page loaded. */
  let opened = false;
  function drawView(s: State, fresh: boolean) {
    for (const [k, v] of Object.entries(views)) v.hidden = k !== s.view;
    const v = views[s.view];
    if (!v) return;
    if (s.view === "start" || s.view === "static") {
      // Closing the panel took the focused button with it: go on from the heading.
      if (fresh && opened && !document.activeElement?.closest("#mx-q, #mx-results"))
        v.querySelector<HTMLElement>("h1, h2")?.focus({ preventScroll: true });
      return;
    }
    const onHeading = !fresh && v.querySelector("h2") === document.activeElement;
    v.replaceChildren();
    const nowhere = s.a && ["spot", "topic", "profile"].includes(s.view) && load(s.a).outside;
    if (nowhere) outsideView(v);
    else if (s.view === "spot" && s.a) spotView(v, load(s.a));
    else if (s.view === "topic" && s.a && s.topic) topicView(v, load(s.a), s.topic);
    if (s.view === "compare" && s.a && s.b) compareView(v, load(s.a), load(s.b));
    if (s.view === "poi" && s.a) poiView(v);
    if (s.view === "browse") browseView(v);
    if (s.view === "group" && s.g) groupView(v, s.g);
    else if (s.view === "profile" && s.a) profileView(v, load(s.a));
    fitTitle();
    if (fresh) {
      scroll!.scrollTop = 0;
      // Unless someone is already typing: the page may still be starting under their hands.
      if (!document.activeElement?.closest("#mx-search, #mx-results"))
        v.querySelector<HTMLElement>("h2")?.focus({ preventScroll: true });
    } else if (onHeading) v.querySelector<HTMLElement>("h2")?.focus({ preventScroll: true });
  }

  const spotName = (i: SpotInfo) => i.spot.label ?? (i.data ? `A spot in ${i.data.name}` : "This spot");

  /** Something didn't load: what, and a way to try again. */
  function sorry(text: string, again: () => void): HTMLElement {
    const p = el("p", "mx-sorry");
    const b = el("button", "btn", "Try again");
    b.type = "button";
    b.addEventListener("click", again);
    p.append(el("span", undefined, text), b);
    return p;
  }
  /** What to say about the figures that are missing or late; null when all is well. */
  function trouble(i: SpotInfo): HTMLElement | null {
    if (i.failed.size && didntLoad(i).length)
      return sorry(navigator.onLine ? "Some figures didn’t load." : "You seem to be offline.", () =>
        retry(i),
      );
    return i.slow ? el("p", "mx-late small muted", "Still loading. The connection is slow.") : null;
  }
  /** A spot no precinct covers has no figures: say so and offer the way back, not a list of zeros. */
  function outsideView(v: HTMLElement) {
    const head = el("header", "mx-head");
    head.dataset["peek"] = "";
    const h = el("h2", "mx-title", "No figures here");
    h.tabIndex = -1;
    head.append(h);
    const b = el("button", "btn primary", "Pick another spot");
    b.type = "button";
    b.addEventListener("click", () => back(START));
    const actions = el("div", "mx-actions");
    actions.append(b);
    v.append(
      head,
      el(
        "p",
        undefined,
        "This spot is outside every South African police precinct: in the sea, in a lake or in another country.",
      ),
      actions,
    );
  }

  /* level 1 and 2: the glance and one line per topic */
  function spotView(v: HTMLElement, i: SpotInfo) {
    // Head: where this is, and the button that widens the panel.
    const head = el("header", "mx-head");
    head.dataset["peek"] = "";
    const h = el("h2", "mx-title", spotName(i));
    h.tabIndex = -1;
    head.append(h, widener());
    v.append(head);

    // What to do with it: compare, share, read everything.
    const actions = el("div", "mx-actions");
    const cmp = el("button", "btn primary", "Compare");
    cmp.type = "button";
    cmp.addEventListener("click", startPicking);
    const copy = el("button", "btn", "Copy link");
    copy.type = "button";
    copy.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(location.href);
        copy.textContent = "Link copied";
      } catch {
        copy.textContent = "Not copied";
        // Over the middle of the map that shows, clear of the pin.
        const mid = map?.project(map.getCenter());
        if (mid) noteAt({ x: mid.x, y: mid.y - 32 }, "Copy the link from the address bar.");
      }
    });
    actions.append(cmp, copy);
    if (i.data) {
      const prof = el("button", "btn", "Full profile");
      prof.type = "button";
      prof.addEventListener("click", () => go({ ...current, view: "profile" }));
      actions.append(prof);
    }
    v.append(actions);
    const bad = trouble(i);
    if (bad) v.append(bad);

    // Level 1: the spot's facts in four groups. Every topic the data has is here, none picked for the
    // reader; each line opens its topic one level deeper.
    const sheet = el("div", "mx-groups");
    let loading = false;
    for (const g of FACT_GROUPS) {
      const list = el("ul", "mx-facts");
      for (const [key, topic, name] of g.facts) {
        const f = factOf(key, i);
        if (f === null) continue;
        loading ||= f === undefined;
        const li = el("li");
        const b = el("button", `mx-fact${f === undefined ? " is-loading" : ""}`);
        b.type = "button";
        b.append(factText(f?.label ?? name, f?.sub));
        // The crimes stand in columns: name, scale (or why there is none), figure.
        if (g.title === "Crime" && f) b.classList.add("has-steps");
        if (f?.band !== undefined) b.append(saSteps(f.band));
        b.append(el("span", "mx-fact-value", f?.value ?? "…"));
        b.addEventListener("click", () => go({ ...current, view: "topic", topic }));
        li.append(b);
        list.append(li);
      }
      // Nothing to show in it: no heading either.
      if (!list.childElementCount) continue;
      const box = el("section", "mx-group");
      const head = el("header", "mx-group-head");
      const h3 = el("h3", undefined, g.title);
      h3.id = `mx-g-${g.facts[0][0]}`;
      list.setAttribute("aria-labelledby", h3.id);
      head.append(h3);
      const note = g.note(i);
      if (note) head.append(el("span", "mx-group-note", note));
      box.append(head, list);
      sheet.append(box);
    }
    sheet.setAttribute("aria-busy", String(loading));
    v.append(sheet);
  }

  /* ---- all areas, by metro and province, and an area's every figure ---- */

  interface Browse {
    /** The financial year of the figures: "2025/26". */
    year: string;
    groups: { slug: string; name: string; kind: "metro" | "province"; ids: string[] }[];
    areas: Record<string, { n: string; d: string; pop: number | null; v: string | null; p: string | null }>;
  }
  let browseData: Promise<Browse | null> | null = null;
  const loadBrowse = () =>
    (browseData ??= fetch(url("geo/browse.json"))
      .then((r) => (r.ok ? (r.json() as Promise<Browse>) : Promise.reject(new Error(`HTTP ${r.status}`))))
      .catch(() => {
        browseData = null; // so that Try again asks again
        return null;
      }));
  const listFailed = () => sorry("The list of precincts didn’t load.", () => render(current));
  /** The police precincts of a metro or province, as map features. */
  async function groupAreas(slug: string): Promise<GeoJSON.Feature[]> {
    const [b, fc] = await Promise.all([loadBrowse(), loadAreas()]);
    const g = b?.groups.find((x) => x.slug === slug);
    if (!g) return [];
    const ids = new Set(g.ids);
    return fc.features.filter((f) => ids.has(f.properties.id)) as GeoJSON.Feature[];
  }
  /** Open an area from a list, at the same spot as the search box and its own address open it. */
  async function openArea(id: string) {
    const x = await findArea(id).catch(() => undefined);
    if (x) openHit({ type: "area", id, name: x.name, sub: "", lat: x.lat, lon: x.lon });
    else location.assign(areaHref(id));
  }
  const toStart = () => {
    stopPicking();
    go(START);
  };

  function browseView(v: HTMLElement) {
    backBar(v, "All precincts", () => back(START), "Back to the map");
    v.append(el("p", "mx-answer", "Pick a city or province to see every police precinct in it."));
    const wait = el("p", "muted", READING);
    v.append(wait);
    void loadBrowse().then((b) => {
      if (current.view !== "browse" || !wait.isConnected) return;
      if (!b) return wait.replaceWith(listFailed());
      wait.remove();
      for (const [kind, head] of [
        ["metro", "Cities"],
        ["province", "Provinces"],
      ] as const) {
        v.append(el("h3", undefined, head));
        const ul = el("ul", "mx-facts");
        for (const g of b.groups.filter((x) => x.kind === kind)) {
          const li = el("li");
          const btn = el("button", "mx-fact");
          btn.type = "button";
          btn.append(
            el("span", "mx-fact-label", g.name),
            el("span", "mx-fact-value", `${num(g.ids.length)} precincts`),
          );
          btn.addEventListener("click", () =>
            go({ view: "group", a: null, b: null, topic: null, g: g.slug }),
          );
          li.append(btn);
          ul.append(li);
        }
        v.append(ul);
      }
    });
  }

  function groupView(v: HTMLElement, slug: string) {
    backBar(
      v,
      "Police precincts",
      () => go({ view: "browse", a: null, b: null, topic: null }),
      "All precincts",
    );
    const wait = el("p", "muted", READING);
    v.append(wait);
    v.dataset["name"] = "";
    void loadBrowse().then((b) => {
      if (current.view !== "group" || current.g !== slug || !wait.isConnected) return;
      if (!b) return wait.replaceWith(listFailed());
      const g = b.groups.find((x) => x.slug === slug);
      if (!g) {
        wait.textContent = "This link doesn’t match a city or province. Go back for the full list.";
        return;
      }
      wait.remove();
      v.dataset["name"] = v.querySelector("h2")!.textContent = g.name;
      const rows = g.ids
        .map((id) => ({ id, a: b.areas[id] }))
        .filter((x): x is { id: string; a: Browse["areas"][string] } => Boolean(x.a))
        .sort((x, y) => x.a.n.localeCompare(y.a.n));
      showTitle(current);
      const people = rows.reduce((t, x) => t + (x.a.pop ?? 0), 0);
      const districts = new Set(rows.map((x) => x.a.d)).size;
      v.append(
        el(
          "p",
          "mx-answer",
          `${num(rows.length)} police precincts${g.kind === "province" ? ` in ${num(districts)} districts` : ""} · ${num(Math.round(people / 1000) * 1000)} residents`,
        ),
      );
      const find = el("input", "field mx-filter");
      find.type = "search";
      find.placeholder = `Find a precinct in ${g.name}`;
      find.setAttribute("aria-label", find.placeholder);
      v.append(find);
      v.append(el("p", "small muted", `Recorded crime per resident, against the SA rate, ${b.year}`));
      const ul = el("ul", "mx-areas");
      for (const x of rows) {
        const li = el("li");
        li.dataset["name"] = x.a.n.toLowerCase();
        const btn = el("button", "mx-area");
        btn.type = "button";
        const text = el("span", "mx-area-text");
        text.append(
          el("span", "mx-area-name", x.a.n),
          ...(x.a.v
            ? [
                el(
                  "span",
                  "mx-area-sub",
                  [
                    x.a.v === "Not rated"
                      ? "Too few residents for a crime rate"
                      : x.a.v === "Too few to compare"
                        ? "Too few violent crimes to compare"
                        : / rate/.test(x.a.v)
                          ? `Violent crime ${lowerWord(x.a.v).replace("the SA rate", "SA rate")}`
                          : x.a.v,
                    x.a.p,
                  ]
                    .filter(Boolean)
                    .join(" · "),
                ),
              ]
            : [el("span", "mx-area-sub", x.a.d)]),
        );
        btn.append(text);
        btn.addEventListener("click", () => void openArea(x.id));
        li.append(btn);
        ul.append(li);
      }
      find.addEventListener("input", () => {
        const q = find.value.trim().toLowerCase();
        for (const li of ul.children)
          (li as HTMLElement).hidden = Boolean(q) && !(li as HTMLElement).dataset["name"]!.includes(q);
      });
      v.append(ul);
    });
  }

  /** Every figure for the spot's police precinct, in the panel: the area profile without leaving the map. */
  function profileView(v: HTMLElement, i: SpotInfo) {
    const d = i.data;
    backBar(v, "Full profile", backToSpot, "Back to this spot");
    if (!d) {
      v.append(trouble(i) ?? el("p", "mx-answer", READING));
      return;
    }
    v.append(
      el(
        "p",
        "mx-answer",
        `${d.name} police precinct, ${d.muni ? `${d.muni}, ` : ""}${d.province}${d.population ? ` · ${people(d.population)} residents (Census 2022)` : ""}`,
      ),
    );
    const actions = el("div", "mx-actions");
    const print = el("a", "btn", "Print or save as PDF");
    print.href = `${areaUrl(d.id)}report/`;
    actions.append(print);
    v.append(actions);
    /** Crime, travel and the council open with a sentence; elsewhere the figures come first and the note after. */
    const section = (title: string, lede: string | null, list: Fig[], noteAfter = false) => {
      if (!lede && !list.length) return;
      v.append(el("h3", undefined, title));
      const text = lede ? [el("p", "mx-lede", lede)] : [];
      if (!noteAfter) v.append(...text);
      figs(v, list);
      if (noteAfter) v.append(...text);
    };
    // The list below has every crime's count and rate, and the categories further down both years.
    section(`Recorded crime, ${d.crime.year}`, d.crime.lede, d.crime.ratios.length ? [] : d.crime.nums);
    if (d.crime.ratios.length) {
      v.append(el("p", "small muted", "Per resident, against the SA rate"));
      crimeRatios(v, d.crime.ratios);
    }
    const notes = el("div");
    v.append(notes);
    // The live drive from the spot stands in for the precinct's own, so the profile and the spot agree.
    section("Getting around", d.living.lede, travelNums(i));
    section("Schools", d.schools.word, d.schools.nums, true);
    section("Water and sewage", d.services.lede, d.services.nums, true);
    section("Air, flood and climate", d.environment.lede, d.environment.nums, true);
    section(`Council${d.council.muni ? `: ${d.council.muni}` : ""}`, d.council.lede, d.council.nums);
    const more = el("div", "mx-more");
    v.append(more);
    void loadProfile(d.id).then((p) => {
      if (!p) {
        more.append(sorry("The longer tables didn’t load.", () => drawView(current, false)));
        return;
      }
      for (const n of p.notes) notes.append(el("p", "mx-lede", n));
      profileMore(more, p);
    });
    v.append(el("p", "small muted", `Crime figures to ${d.updated}`));
  }

  const profiles = new Map<string, Promise<AreaProfile | null>>();
  function loadProfile(id: string): Promise<AreaProfile | null> {
    const have = profiles.get(id);
    if (have) return have;
    const p = fetch(url(`profile/${encodeURIComponent(id)}.json`))
      .then((r) =>
        r.ok ? (r.json() as Promise<AreaProfile>) : Promise.reject(new Error(`HTTP ${r.status}`)),
      )
      .catch(() => {
        profiles.delete(id);
        return null;
      });
    profiles.set(id, p);
    return p;
  }

  /** The long part of the profile: crime by year and by category, schools, votes, and what is around. */
  function profileMore(v: HTMLElement, p: AreaProfile) {
    const table = (caption: string, heads: string[], rows: string[][]) => {
      const t = el("table", "mx-table");
      t.append(el("caption", undefined, caption));
      if (heads.length) {
        const tr = el("tr");
        for (const h of heads) {
          const th = el("th", undefined, h);
          th.scope = "col";
          tr.append(th);
        }
        const head = el("thead");
        head.append(tr);
        t.append(head);
      }
      const body = el("tbody");
      for (const [first = "", ...rest] of rows) {
        const tr = el("tr");
        const th = el("th", undefined, first);
        th.scope = "row";
        tr.append(th, ...rest.map((x) => el("td", undefined, x)));
        body.append(tr);
      }
      t.append(body);
      return t;
    };
    const fold = (title: string, ...inside: Node[]) => {
      const d = el("details", "fold mx-fold");
      d.append(el("summary", undefined, title), ...inside);
      v.append(d);
    };
    if (p.years.length) {
      fold(
        "Serious crime, year by year",
        table(
          "Cases SAPS recorded in the precinct",
          [],
          [...p.years].reverse().map((y) => [y.year, num(y.cases)]),
        ),
        ...(p.partial ? [el("p", "small muted", p.partial)] : []),
      );
      fold(
        "Every SAPS crime category",
        el(
          "p",
          "small muted",
          "These are SAPS’s own names. Robbery with aggravating circumstances is called armed robbery elsewhere here, and assault with intent to inflict grievous bodily harm serious assault.",
        ),
        ...p.categories.map((g) =>
          table(
            g.group,
            ["Crime", p.previous, p.latest],
            g.rows.map(([label, before, now]) => [label, num(before), num(now)]),
          ),
        ),
      );
    }
    if (p.schools.length)
      fold(
        "Every school",
        table(
          p.schoolYear ? `Learners, and matric pass rate in ${p.schoolYear}` : "Learners",
          ["School", "Learners", "Matric"],
          p.schools.map((x) => [
            `${x.name} (${x.what})`,
            num(x.learners),
            x.pass === null ? "–" : `${num(x.pass, 0)}%`,
          ]),
        ),
      );
    if (p.mapped.length)
      fold(
        "Places in the precinct",
        table(
          "From OpenStreetMap, where a low count can mean not mapped yet",
          [],
          p.mapped.map(([label, n]) => [label, num(n)]),
        ),
      );
    if (p.votes.length)
      fold(
        "Votes in the precinct",
        table(
          "All the wards that cover the precinct",
          ["Election", "Turnout", "Leading party"],
          p.votes.map((x) => [
            `${x.election} election`,
            `${num(x.turnout, 0)}%`,
            `${x.party}, ${num(x.share, 0)}%`,
          ]),
        ),
      );
    if (p.places.length) fold("Suburbs and towns in it", el("p", undefined, `${p.places.join(", ")}.`));
    if (p.neighbours.length) {
      const ul = el("ul", "mx-facts");
      for (const n of p.neighbours) {
        const li = el("li");
        const b = el("button", "mx-fact");
        b.type = "button";
        b.append(el("span", "mx-fact-label", n.name));
        b.addEventListener("click", () => void openArea(n.id));
        li.append(b);
        ul.append(li);
      }
      fold("Precincts next to it", ul);
    }
  }

  /** A small stroked icon for a chip. */
  function svgIcon(d: string): SVGSVGElement {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    const p = document.createElementNS(ns, "path");
    p.setAttribute("d", d);
    svg.append(p);
    return svg;
  }

  /** Widen the panel to half the screen (wide screens only). */
  function widener(): HTMLElement {
    const b = el("button", "btn icon mx-wider");
    b.type = "button";
    const half = root!.classList.contains("mx-half");
    b.setAttribute("aria-pressed", String(half));
    b.setAttribute("aria-label", half ? "Make the panel narrower" : "Widen the panel to half the screen");
    b.title = half ? "Narrower panel" : "Half-screen panel";
    b.append(svgIcon(half ? "M20 12h-9M15 8l-4 4 4 4M5 4v16" : "M4 12h9M9 8l4 4-4 4M19 4v16"));
    b.addEventListener("click", () => setHalf(!root!.classList.contains("mx-half")));
    return b;
  }
  $("mx-close")?.addEventListener("click", toStart);

  /** A view's title, a size smaller when it does not fit on one line beside its buttons. */
  function fitTitle() {
    const h = views[current.view]?.querySelector<HTMLElement>(".mx-title");
    if (!h) return;
    h.classList.remove("is-long");
    h.classList.toggle("is-long", h.offsetHeight > 1.5 * parseFloat(getComputedStyle(h).lineHeight));
  }
  window.addEventListener("resize", fitTitle);
  void document.fonts.ready.then(fitTitle);

  function backBar(
    v: HTMLElement,
    title: string,
    backTo: () => void,
    backLabel: string,
    info?: HTMLElement[],
  ) {
    const bar = el("div", "mx-dhead");
    bar.dataset["peek"] = "";
    const back = el("button", "btn icon mx-back");
    back.type = "button";
    back.setAttribute("aria-label", backLabel);
    back.append(svgIcon("M15 5l-7 7 7 7"));
    back.addEventListener("click", backTo);
    const h = el("h2", "mx-title", title);
    h.tabIndex = -1;
    bar.append(back, h);
    // The i button holds what the figures can't tell you and how we know them, folded away.
    let note: HTMLElement | null = null;
    if (info?.length) {
      const ib = el("button", "btn icon mx-info");
      ib.type = "button";
      ib.append(svgIcon("M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v5M12 7.5v.5"));
      ib.setAttribute("aria-label", "How we know, and what these figures can’t tell you");
      ib.setAttribute("aria-expanded", "false");
      note = el("div", "mx-caveat small");
      note.append(...info);
      note.hidden = true;
      ib.addEventListener("click", () => {
        note!.hidden = !note!.hidden;
        ib.setAttribute("aria-expanded", String(!note!.hidden));
      });
      bar.append(ib);
    }
    bar.append(widener());
    v.append(bar);
    if (note) v.append(note);
  }

  const backToSpot = () => back({ view: "spot", a: current.a, b: null, topic: null });

  function figs(v: HTMLElement, list: Fig[]) {
    if (!list.length) return;
    const ul = el("ul", "mx-figs");
    for (const f of list) {
      const li = el("li");
      li.append(el("span", "mx-fig-value", f.value), el("span", "mx-fig-label", f.label));
      if (f.where) li.append(el("span", "mx-fig-standing small", f.where));
      const beside = f.standing ?? f.note;
      if (beside) li.append(el("span", "mx-fig-standing small", beside));
      ul.append(li);
    }
    v.append(ul);
  }

  /** Crimes against the SA rate, one row each: the same rows as components/charts/RatioBars.astro. */
  function crimeRatios(v: HTMLElement, list: SpotData["crime"]["ratios"]) {
    const ul = el("ul", "mx-ratios");
    for (const r of list) {
      const li = el("li");
      const bar = el("span", "mx-ratio-bar");
      bar.setAttribute("aria-hidden", "true");
      // Too few cases for a multiple means no bar either.
      if (!r.few) {
        const at = ratioSpan(r.ratio);
        const fill = el("span", `mx-ratio-fill${at.cut ? ` cut-${at.cut}` : ""}`);
        fill.style.left = `${at.left}%`;
        fill.style.width = `${at.width}%`;
        bar.append(fill);
      }
      li.append(
        el("span", "mx-ratio-label", r.label),
        bar,
        el("span", "mx-ratio-x", r.few ? cases(r.count ?? 0) : ratioText(r.ratio)),
        el("span", "mx-ratio-note", ratioNote(r)),
        ...(r.rank ? [el("span", "mx-ratio-note", r.rank)] : []),
      );
      ul.append(li);
    }
    const axis = el("p", "mx-ratio-axis");
    axis.setAttribute("aria-hidden", "true");
    axis.append(el("span", undefined, "⅛×"), el("span", undefined, "SA rate"), el("span", undefined, "8×"));
    v.append(ul, axis);
  }

  /** What goes behind a topic's i button: its caveat, then how we know. */
  function howInfo(t: Topic, i: SpotInfo): HTMLElement[] {
    const out: HTMLElement[] = [];
    if (t.caveat) out.push(el("p", undefined, t.caveat));
    out.push(el("p", "mx-how-head", "How we know"), el("p", undefined, t.how));
    if (i.data) {
      const b = el("button", "mx-link", `Full profile of the ${i.data.name} precinct`);
      b.type = "button";
      b.addEventListener("click", () => go({ ...current, view: "profile" }));
      const p = el("p");
      p.append(b);
      out.push(p);
    }
    return out;
  }

  /* level 3: one topic, with the map switched to it */
  function topicView(v: HTMLElement, i: SpotInfo, key: string) {
    const t = TOPICS.find((x) => x.key === key);
    if (!t) return;
    backBar(v, t.title, backToSpot, "Back to this spot", howInfo(t, i));
    const blank = t.blank(i);
    if (blank && blank !== READING && didntLoad(i).length) v.append(sorry(blank, () => retry(i)));
    else if (blank) v.append(el("p", "mx-answer", i.slow ? "Still loading. The connection is slow." : blank));
    const d = i.data;
    if (key === "around") aroundDetail(v, i);
    if (key === "crime" && d) {
      const lede = [d.crime.lede, d.crime.visitors].filter(Boolean).join(" ");
      if (lede) v.append(el("p", "mx-lede", lede));
      if (d.crime.ratios.length) {
        v.append(el("h3", undefined, `Per resident, against the SA rate, ${d.crime.year}`));
        crimeRatios(v, d.crime.ratios);
      } else figs(v, d.crime.nums);
    }
    if (key === "schools") schoolsDetail(v, i);
    if (key === "people") peopleDetail(v, i);
    if (key === "living") {
      // Each place is a choice: tap it and the map draws the way there.
      const ul = el("ul", "mx-near");
      const pick = essPickFor(i);
      const row = (idx: number, to: keyof typeof DESTINATIONS, name: string, kind: string, right: string) => {
        const li = el("li");
        const r = el("button", "mx-near-row mx-ess-row");
        r.type = "button";
        r.setAttribute("aria-pressed", String(pick === idx));
        const ico = el("span", "mx-fam-ico");
        ico.innerHTML = markerSvg(DESTINATIONS[to].glyph, DESTINATIONS[to].colour, 26); // our own SVG, no data in it
        const text = el("span", "mx-near-text");
        text.append(el("span", "mx-near-name", name), el("span", "mx-near-cat small", kind));
        r.append(ico, text, el("span", "mx-near-d small", right));
        r.addEventListener("click", () => {
          essPick = { key: keyOf(i.spot), i: idx };
          drawView(current, false);
          void drawMap(current, true);
        });
        li.append(r);
        ul.append(li);
      };
      if (i.drive)
        row(
          -1,
          "hub",
          i.drive.hub.name,
          `Business centre · ${metres(i.drive.metres)} by road`,
          `${minutes(i.drive.seconds)} drive`,
        );
      (i.essentials ?? []).forEach((e, idx) =>
        row(
          idx,
          e.kind,
          e.name || ESSENTIAL_WORD[e.kind],
          ESSENTIAL_WORD[e.kind],
          `${metres(e.distanceM)} away`,
        ),
      );
      if (ul.childElementCount) {
        v.append(el("h3", undefined, "From this spot"), ul);
        const note = el("p", "mx-walk small", essText.key === essKey(i) ? essText.text : "");
        note.id = "mx-ess-note";
        v.append(note);
        if (!i.drive)
          v.append(el("p", "small muted", "The drive to the nearest business centre didn’t load."));
      }
      if (d) {
        const rest = travelNums(i).filter((f) => !f.where?.includes("from this spot"));
        if (rest.length) {
          v.append(el("h3", undefined, `From the centre of the ${d.name} precinct`));
          figs(
            v,
            rest.map((f) =>
              f.where
                ? { ...f, where: f.where.replace("From the precinct’s centre, without", "Without") }
                : f,
            ),
          );
        }
      }
    }
    if (key === "services" && d) {
      figs(v, d.services.nums);
      if (d.services.lede) v.append(el("p", "mx-lede", d.services.lede));
    }
    if (key === "environment" && d) {
      figs(v, d.environment.nums);
      if (d.environment.lede) v.append(el("p", "mx-lede", d.environment.lede));
    }
    if (key === "council" && d) {
      if (d.council.muni) v.append(el("h3", undefined, d.council.muni));
      if (d.council.lede) v.append(el("p", "mx-lede", d.council.lede));
      figs(v, d.council.nums);
    }
    if (key === "ward") wardDetail(v, i);
  }

  function aroundDetail(v: HTMLElement, i: SpotInfo) {
    if (!i.places) return;
    const counts = new Map<Family, NearbyPlace[]>();
    for (const p of i.places.all) {
      const f = FAMILY_OF[p.group] ?? "other";
      counts.set(f, [...(counts.get(f) ?? []), p]);
    }
    v.append(
      el(
        "p",
        "small muted",
        i.places.total
          ? `${num(i.places.total)} ${i.places.total === 1 ? "place" : "places"} within ${RADIUS} m. Tap a group to see only those on the map.`
          : `No places are mapped within ${RADIUS} m. Rural places are often not mapped yet.`,
      ),
    );
    const ul = el("ul", "mx-fams");
    for (const f of FAMILIES) {
      const list = counts.get(f.key) ?? [];
      // A group with nothing in it here isn't listed at all.
      if (!list.length) continue;
      const li = el("li");
      const b = el("button", "mx-fam");
      b.type = "button";
      b.setAttribute("aria-pressed", String(familyFilter === f.key));
      const ico = el("span", "mx-fam-ico");
      ico.innerHTML = markerSvg(f.glyph, f.colour, 30); // our own SVG, no data in it
      b.append(ico, el("span", "mx-fam-label", f.label), el("b", "mx-fam-n", num(list.length)));
      b.addEventListener("click", () => {
        familyFilter = familyFilter === f.key ? null : f.key;
        drawView(current, false);
        void drawMap(current, false);
      });
      li.append(b);
      ul.append(li);
    }
    v.append(ul);
    nearestList(
      v,
      i.places.all.filter((p) => p.name && (!familyFilter || FAMILY_OF[p.group] === familyFilter)),
      familyFilter ? "Nearest in this group" : "Nearest places",
    );
  }

  function nearestList(v: HTMLElement, list: NearbyPlace[], title: string) {
    if (!list.length) return;
    v.append(el("h3", undefined, title));
    const ul = el("ul", "mx-near");
    for (const p of [...list].sort((a, b) => a.distanceM - b.distanceM).slice(0, 8)) {
      const li = el("li");
      const b = el("button", "mx-near-row");
      b.type = "button";
      const f = family(p.group);
      const ico = el("span", "mx-fam-ico");
      ico.innerHTML = markerSvg(glyphFor(p.group, p.category), f.colour, 26);
      const text = el("span", "mx-near-text");
      text.append(el("span", "mx-near-name", p.name), el("span", "mx-near-cat small", p.category));
      b.append(ico, text, el("span", "mx-near-d small", metres(p.distanceM)));
      b.addEventListener("click", () => {
        const idx = placeList.indexOf(p);
        if (idx >= 0) openPlace(idx);
      });
      li.append(b);
      ul.append(li);
    }
    v.append(ul);
  }

  function schoolsDetail(v: HTMLElement, i: SpotInfo) {
    const near = schoolsNear(i);
    nearestList(v, near, near.length ? `Schools within ${RADIUS} m` : "");
    if (!near.length && i.places && !i.data?.schools.unplaced)
      v.append(el("p", "mx-lede", `There is no school within ${RADIUS} m.`));
    if (i.data) {
      v.append(el("h3", undefined, `The ${i.data.name} police precinct`));
      figs(v, i.data.schools.nums);
      if (i.data.schools.word) v.append(el("p", "mx-lede", i.data.schools.word));
    }
  }

  function peopleDetail(v: HTMLElement, i: SpotInfo) {
    const p = i.grid?.people;
    if (!p) return;
    const f: Fig[] = [
      { value: aboutPeople(p.people), label: `People within ${RADIUS} m`, where: "An estimate" },
      { value: people(p.perKm2), label: "People per km²" },
    ];
    if (p.under5 !== null) f.push({ value: `${num(p.under5 * 100, 0)}%`, label: "Under 5" });
    if (p.age60plus !== null) f.push({ value: `${num(p.age60plus * 100, 0)}%`, label: "60 and older" });
    figs(v, f);
    if (i.data?.population)
      v.append(
        el(
          "p",
          "small muted",
          `The whole ${i.data.name} police precinct had ${people(i.data.population)} residents in Census 2022.`,
        ),
      );
  }

  function wardDetail(v: HTMLElement, i: SpotInfo) {
    for (const r of i.wards?.results ?? []) {
      const w = r.ward;
      if (!w) continue;
      v.append(
        el("h3", undefined, `Ward ${String(w.wardId).slice(-3).replace(/^0+/, "")}, ${r.election.title}`),
      );
      v.append(
        el("p", "small muted", `${num(w.turnoutPct, 0)}% of ${num(w.registered)} registered voters voted.`),
      );
      const ul = el("ul", "mx-parties");
      for (const p of w.parties.slice(0, 4)) {
        const li = el("li");
        const bar = el("span", "mx-party-bar");
        const fill = el("span");
        fill.style.width = `${Math.max(1, p.share * 100)}%`;
        bar.append(fill);
        bar.setAttribute("aria-hidden", "true");
        li.append(
          el("span", "mx-party-name", partyLabel(partyName(p.party))),
          bar,
          el("span", "mx-party-pct", `${num(p.share * 100, 0)}%`),
        );
        ul.append(li);
      }
      v.append(ul);
      if (r.election.key === "2026-local") continue;
      break; // the newest local election and the one before it are enough here
    }
  }

  /* level 4: one place */
  function openPlace(idx: number) {
    poiIndex = idx;
    go({ ...current, view: "poi" });
  }
  function poiView(v: HTMLElement) {
    const p = poiIndex !== null ? placeList[poiIndex] : undefined;
    backBar(v, p?.name || "Unnamed place", () => history.back(), "Back");
    if (!p) return;
    const f = family(p.group);
    const row = el("p", "mx-poi");
    v.querySelector("[data-peek]")?.removeAttribute("data-peek");
    row.dataset["peek"] = "";
    const ico = el("span", "mx-fam-ico");
    ico.innerHTML = markerSvg(glyphFor(p.group, p.category), f.colour, 30);
    row.append(ico, el("span", undefined, `${p.category} · ${metres(p.distanceM)} from the spot`));
    const wk = current.a ? `walk:${[current.a.lon, current.a.lat]}>${[p.at.lon, p.at.lat]}` : "";
    const walk = el(
      "p",
      "mx-walk",
      walkText.key === wk ? walkText.text : "Finding the walk along the streets…",
    );
    walk.id = "mx-walk";
    v.append(
      row,
      walk,
      el(
        "p",
        "small muted",
        `${f.label}. ${isDbeSchool(p) ? "From the Department of Basic Education’s list." : "From OpenStreetMap."}`,
      ),
    );
  }

  /* compare: two pins and a split card */
  function startPicking() {
    picking = true;
    root!.classList.add("mx-picking");
    const bar = $("mx-pick");
    if (bar) bar.hidden = false;
    // On a phone the keyboard would cover the map that is to be tapped.
    if (wide.matches) $<HTMLInputElement>("mx-q")?.focus();
    else setSnap("peek");
  }
  $("mx-pick-cancel")?.addEventListener("click", () => {
    stopPicking();
    if (!wide.matches) setSnap("half");
  });

  /** Drives for the comparison, by spot and centre: seconds, null when there is no route. */
  const drives = new Map<string, number | null>();
  const driveKey = (i: SpotInfo, h: Hub) => `${keyOf(i.spot)}>${h.name}`;
  function driveTo(i: SpotInfo, h: Hub): number | null | undefined {
    if (i.drive?.hub.name === h.name) return i.drive.seconds;
    const k = driveKey(i, h);
    if (!drives.has(k) && !routing.has(k)) {
      routing.add(k);
      void osrmRoute("car", [i.spot.lon, i.spot.lat], [h.lon, h.lat]).then((r) => {
        drives.set(k, r?.seconds ?? null);
        routing.delete(k);
        if (current.view === "compare") drawView(current, false);
      });
    }
    return drives.get(k);
  }
  const routing = new Set<string>();
  /** The centres both spots are timed to: the nearest of each, unless they are in different cities. */
  function compareHubs(a: SpotInfo, b: SpotInfo): Hub[] {
    if (!a.drive || !b.drive) return [];
    if (a.drive.hub.name === b.drive.hub.name) return [a.drive.hub];
    return distanceM(a.spot, b.spot) > 100_000 ? [] : [a.drive.hub, b.drive.hub];
  }

  function compareView(v: HTMLElement, a: SpotInfo, b: SpotInfo) {
    backBar(v, "Compare two spots", backToSpot, "Close the comparison");
    const none = [a, b].findIndex((i) => i.outside);
    if (none >= 0) {
      const w = `Spot ${"AB"[none]} is in the sea, in a lake or in another country, so there is nothing to compare it on.`;
      v.append(el("p", "mx-answer", w), another());
      return;
    }
    const bad = trouble([a, b].find((i) => didntLoad(i).length) ?? (a.slow ? a : b));
    if (bad) v.append(bad);
    const table = el("table", "mx-cmp");
    const thead = el("thead");
    const hr = el("tr");
    hr.append(el("td"));
    for (const [n, i] of [
      ["A", a],
      ["B", b],
    ] as const) {
      const th = el("th", "r");
      th.scope = "col";
      th.append(el("span", "mx-letter", n), el("span", "mx-cmp-name", spotName(i)));
      hr.append(th);
    }
    thead.append(hr);
    // The same lines as each spot's own panel, so a figure never changes between the two.
    const NONE = "Not known";
    /** Rows from here on go in `into`: the crimes have a part of their own, under one heading. */
    let into = el("tbody");
    const row = (label: string, f: (i: SpotInfo) => string | null) => {
      const [ta, tb] = [f(a), f(b)];
      // A measure neither spot has says nothing: leave the row out.
      if (ta === NONE && tb === NONE) return;
      const tr = el("tr");
      const th = el("th", undefined, label);
      th.scope = "row";
      tr.append(th, el("td", "r num", ta ?? "…"), el("td", "r num", tb ?? "…"));
      into.append(tr);
    };
    const fact =
      (key: FactKey, show: (f: Fact) => string = (f) => f.value) =>
      (i: SpotInfo) => {
        const f = factOf(key, i);
        return f === undefined ? null : f === null ? NONE : show(f);
      };
    const place = into;
    // What the rows of a part share is said once, in its heading, so labels and cells stay short.
    const headed = (part: HTMLElement, text: string) => {
      if (!part.childElementCount) return;
      const tr = el("tr");
      const th = el("th", "mx-cmp-head", text);
      th.colSpan = 3;
      th.scope = "rowgroup";
      tr.append(th);
      part.prepend(tr);
    };
    row("Police precinct", (i) => i.data?.name ?? (i.failed.has("data") ? NONE : null));
    const crimes = (into = el("tbody", "mx-cmp-part"));
    const crime = (key: FactKey) => fact(key, (f) => f.value.replace(/ SA rate/, ""));
    row(
      "Violent crime",
      fact("violent", (f) =>
        [f.value.replace(/ SA rate/, ""), f.sub?.replace(/^But/, "but")].filter(Boolean).join(", "),
      ),
    );
    row("Theft from cars", crime("cars"));
    row("Home burglary", crime("burglary"));
    const year = a.data?.crime.year ?? b.data?.crime.year;
    headed(crimes, `Per resident, against the SA rate${year ? `, ${year}` : ""}`);
    const near = (into = el("tbody", "mx-cmp-part"));
    row("Schools", fact("schools"));
    row("People", fact("people"));
    row("Shops and other places", fact("around"));
    headed(near, `Within ${RADIUS}\u00a0m of each spot`);
    const rest = (into = el("tbody", "mx-cmp-part"));
    // Both spots to the same place, routed live; each to its own nearest only when that can't be had.
    const hubs = compareHubs(a, b);
    if (hubs.length)
      for (const h of hubs)
        row(`Drive to ${h.name}`, (i) => {
          const t = driveTo(i, h);
          return t === undefined ? null : t === null ? NONE : minutes(t);
        });
    else
      row(
        "Drive to business centre",
        fact("living", (f) => `${f.value}, ${f.label.slice(9)}`),
      );
    row("Matric pass", (i) =>
      i.data
        ? (tile(i, "schools")?.word.replace(/ passed( matric)?$/, "") ?? NONE)
        : i.failed.has("data")
          ? NONE
          : null,
    );
    row("Homes without water 2+ days", (i) =>
      i.data && i.data.water.cuts === null ? NONE : fact("services")(i),
    );
    row("Fine dust in the air", fact("environment"));
    row("Council’s accounts", fact("council"));
    table.append(thead, place, crimes, near, rest);
    const wrap = el("div", "mx-cmp-wrap");
    wrap.append(table);
    v.append(
      wrap,
      el(
        "p",
        "small muted",
        "Crime, the matric pass rate and dust are for each spot’s whole police precinct, water cuts for a year in its whole metro or province. Dust is a yearly average; SA’s limit is 20 µg/m³. Drives are without traffic.",
      ),
    );
    v.append(another());
  }
  function another(): HTMLElement {
    const again = el("button", "btn", "Pick a different second spot");
    again.type = "button";
    again.addEventListener("click", () => {
      go({ view: "spot", a: current.a, b: null, topic: null }, false);
      startPicking();
    });
    return again;
  }

  /* ---- menu: the mark opens the site's other pages ---- */
  const menuBtn = $<HTMLButtonElement>("mx-menu-btn");
  const menu = $("mx-menu");
  if (menuBtn && menu) {
    const setMenu = (open: boolean) => {
      menu.hidden = !open;
      menuBtn.setAttribute("aria-expanded", String(open));
    };
    menuBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      setMenu(Boolean(menu.hidden));
      if (!menu.hidden) menu.querySelector("a")?.focus();
    });
    document.addEventListener("click", (e) => {
      if (!menu.hidden && !menu.contains(e.target as Node)) setMenu(false);
    });
    // What the map can show opens here; the pages of text are ordinary links.
    menu.querySelectorAll<HTMLAnchorElement>("a[data-open]").forEach((a) =>
      a.addEventListener("click", (e) => {
        e.preventDefault();
        setMenu(false);
        if (a.dataset["open"] === "browse") go({ view: "browse", a: null, b: null, topic: null });
        else if (a.dataset["open"] === "start") toStart();
        else showCompareLayer();
      }),
    );
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !menu.hidden) {
        setMenu(false);
        menuBtn.focus();
      }
    });
  }

  /* ---- search: names, addresses and "my location" all open here, on the map ---- */
  box = initSearch({
    onHit: openHit,
    isElsewhere,
    onSpot: (p, label) => pick({ lat: p.lat, lon: p.lon, label }),
  });
  // The examples on the start view open exactly what typing their name does.
  root.querySelectorAll<HTMLAnchorElement>("a[data-hit]").forEach((a) =>
    a.addEventListener("click", (e) => {
      e.preventDefault();
      openHit(JSON.parse(a.dataset["hit"]!) as Hit);
    }),
  );
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || (e.target as HTMLElement).closest("input")) return;
    if (picking) $("mx-pick-cancel")?.click();
    else if (current.view === "topic" || current.view === "poi" || current.view === "compare") backToSpot();
  });

  /* ---- start ---- */
  const first = readUrl();
  history.replaceState({ ...first, n: steps() }, "", toUrl(first));
  setSnap("peek", false);
  // The figures don't wait for the map: on a slow line they are there first.
  render(first);
  if (badLink && first.view === "start") box.say("This link didn’t open a spot. Search, or tap the map.");
  await startMap();
  void drawMap(current, true);
  // Keep the head of the sheet in view once its size is known (fonts, first figures).
  new ResizeObserver(() => setSnap(snap, false)).observe(views.start);
}

/** Twice the signed area of a ring (positive: anticlockwise, with north up). */
function ringArea(r: GeoJSON.Position[]): number {
  let a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++)
    a += (r[j]![0]! - r[i]![0]!) * (r[j]![1]! + r[i]![1]!);
  return a;
}
