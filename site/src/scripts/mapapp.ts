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
import { areaUrl, url } from "../lib/paths";
import { num, partyName } from "../lib/format";
import { FAMILIES, FAMILY_OF, family, glyphFor, iconId, markerSvg, type Family } from "../lib/placeicons";
import { nearestEssentials, readOsmPlaces, type EssentialPlace } from "../lib/live/osmplaces";
import { summarisePlaces, type NearbyPlace, type PlacesSummary } from "../lib/live/overture";
import { lookupGrid, type GridResult } from "../lib/live/grid";
import { lookupWards, partyLabel, type WardLookup } from "../lib/live/wards";
import { addRaster, addSvgImage, loadAreas, loadRasterMeta, maplibre, palette } from "./areamap";
import { buildStyle, FONT_BOLD, SLOT_LINES } from "./mapstyle";
import { addNightGlow, GLOW_LEGEND } from "./nightglow";
import { circle, pinElement } from "./spotmap";
import { initSearch } from "./search";
import { driveToHub, walkTo, type Hub, type Route } from "./routing";

type ML = typeof import("maplibre-gl");

/* ------------------------------------------------------------------ data shapes */

interface Fig {
  value: string;
  label: string;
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
    nums: Fig[];
    ratios: { label: string; ratio: number; count: number | null; few: boolean }[];
    to: string;
    year: string;
  };
  schools: { nums: Fig[]; word: string | null };
  living: { lede: string; nums: Fig[] };
  services: { lede: string; nums: Fig[] };
  environment: { lede: string; nums: Fig[] };
  council: { lede: string; nums: Fig[]; muni: string };
  updated: string;
}

interface Spot extends Point {
  label: string | null;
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
  failed: Set<string>;
}

type View = "start" | "spot" | "topic" | "compare" | "poi";
interface State {
  view: View;
  a: Spot | null;
  b: Spot | null;
  topic: string | null;
}

const RADIUS = 500;
/** Police-area outline: the site's ochre, so it reads as ours and not as a road or border. */
const POLICE = "#b7801a";
/** Below this zoom (with no spot picked) a tap picks a province instead of a spot. */
const PROVINCE_ZOOM = 6.3;
/** Below this (until the reader flies somewhere), a tap picks a district municipality or metro. */
const DISTRICT_ZOOM = 8;
/** The map's pointer: a pin in its 500 m ring, in the mark's colours, so it says what a tap does. */
/**
 * The map's cursor says both things the map does: the pin in its ring picks a spot (a click), the
 * four arrows round it pan (a drag). While dragging, only the arrows are left.
 */
const arrows = (c: string, w: number) =>
  `<g fill="${c}" stroke="#fff" stroke-width="${w}" stroke-linejoin="round">` +
  '<path d="M22 3l4 5h-8z"/><path d="M22 43l4-5h-8z"/><path d="M1.5 24l5-4v8z"/><path d="M42.5 24l-5-4v8z"/></g>';
const cursorUrl = (svg: string, fallback: string) =>
  `url("data:image/svg+xml,${encodeURIComponent(svg)}") 22 24, ${fallback}`;
const PICK_CURSOR = cursorUrl(
  '<svg xmlns="http://www.w3.org/2000/svg" width="44" height="44" viewBox="0 0 44 44">' +
    arrows("#1a1a17", 1.4) +
    '<circle cx="22" cy="24" r="9.5" fill="rgba(255,255,255,.35)" stroke="#fff" stroke-width="3.5"/>' +
    '<circle cx="22" cy="24" r="9.5" fill="none" stroke="#007749" stroke-width="1.6" stroke-dasharray="3 2.4"/>' +
    '<path d="M22 24c-1.2-3-5-5.6-5-9.6a5 5 0 0 1 10 0c0 4-3.8 6.6-5 9.6z" fill="#1a1a17" stroke="#fff" stroke-width="1.4"/>' +
    '<circle cx="22" cy="14.6" r="1.9" fill="#FFB81C"/></svg>',
  "crosshair",
);
const MOVE_CURSOR = cursorUrl(
  '<svg xmlns="http://www.w3.org/2000/svg" width="44" height="44" viewBox="0 0 44 44">' +
    arrows("#1a1a17", 1.6) +
    '<circle cx="22" cy="24" r="4" fill="#007749" stroke="#fff" stroke-width="2"/></svg>',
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
const metres = (m: number) => (m >= 1000 ? `${num(m / 1000, 1)} km` : `${Math.round(m / 10) * 10} m`);
const round5 = (x: number) => String(Math.round(x * 1e5) / 1e5);

/** A strip that places a figure among all areas: worse on the left, better on the right. */
function strip(f: Fig, mini = false): HTMLElement | null {
  if (f.at === undefined) return null;
  const s = el("span", `mx-strip${mini ? " mx-strip-mini" : ""} tone-${f.tone ?? "fair"}`);
  s.setAttribute("aria-hidden", "true");
  const dot = el("span", "mx-strip-dot");
  dot.style.left = `${Math.max(3, Math.min(97, f.at))}%`;
  s.append(el("span", "mx-strip-mid"), dot);
  return s;
}

const ICON: Record<string, string> = {
  around: "M12 21s7-6.6 7-12a7 7 0 0 0-14 0c0 5.4 7 12 7 12zM12 11.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z",
  crime: "M12 3 4.5 6v5.5c0 4.6 3.2 8.4 7.5 9.5 4.3-1.1 7.5-4.9 7.5-9.5V6z",
  schools: "M2 9.5 12 5l10 4.5-10 4.5zM6 11.5V16c3.5 2.5 8.5 2.5 12 0v-4.5",
  people:
    "M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20a6.5 6.5 0 0 1 13 0M16 4.3a3.5 3.5 0 0 1 0 6.4M18 14.2a6.5 6.5 0 0 1 3.5 5.8",
  living: "M5 17h14M7 17l1.5-6h7l1.5 6M7.5 20.5h.01M16.5 20.5h.01M4 11h16",
  services: "M12 3c3 4 6 7.2 6 10.5a6 6 0 0 1-12 0C6 10.2 9 7 12 3z",
  environment: "M4 14a8 8 0 0 1 16 0M2 18h20M7 21h10",
  council: "M3 10h18M12 3l9 5H3zM5.5 10v8M10 10v8M14 10v8M18.5 10v8M3 21h18",
  ward: "M5 4h14v7l-7 9-7-9zM9 9.5l2 2 4-4",
};
function icon(key: string): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", "mx-ico");
  const p = document.createElementNS(ns, "path");
  p.setAttribute("d", ICON[key] ?? ICON["around"]!);
  svg.append(p);
  return svg;
}

/* ------------------------------------------------------------------ topics */

interface Topic {
  key: string;
  title: string;
  /** The one-line answer in the list, or null while it is still being read. */
  answer(i: SpotInfo): string | null;
  /** The figure whose strip shows beside the answer. */
  lead?(i: SpotInfo): Fig | null;
  /** The headline figure on the spot's front panel: undefined while still reading, null if there's none. */
  kpi(i: SpotInfo): Kpi | null | undefined;
  how: string;
  caveat?: string;
}

interface Kpi {
  value: string;
  context: string;
  tone?: "good" | "fair" | "poor" | undefined;
}
/** A figure from the area data as a KPI: its value, and its label without the authority's name. */
const figKpi = (f: Fig | null | undefined): Kpi | null =>
  f
    ? {
        value: f.value,
        context: `${f.label.replace(/^[^:]{3,60}: /, "").replace(/, \d{4}( audit)?$/, "")}${f.standing ? ` · ${lower(f.standing)}` : ""}`,
        tone: f.tone,
      }
    : null;
/** All recorded crime of the types SAPS reports, per resident, against the SA rate: no type picked. */
function crimeRatio(i: SpotInfo): number | null {
  const r = (i.data?.crime as { ratios?: { ratio: number; count: number }[] } | undefined)?.ratios ?? [];
  const counted = r.filter((x) => x.ratio > 0 && x.count > 0);
  if (!counted.length) return null;
  const cases = counted.reduce((a, x) => a + x.count, 0);
  const expected = counted.reduce((a, x) => a + x.count / x.ratio, 0);
  return cases / expected;
}

const tile = (i: SpotInfo, key: string) => i.data?.tiles.find((t) => t.key === key) ?? null;
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
/** A school from the Department of Basic Education list (colleges and the like come from OpenStreetMap). */
const isDbeSchool = (p: NearbyPlace) =>
  p.group === "learning" && /^((Primary|Secondary|Combined) school|School)\b/.test(p.category);
const schoolsNear = (i: SpotInfo) => (i.places?.all ?? []).filter(isDbeSchool);
const latestWard = (i: SpotInfo) => i.wards?.results.find((r) => r.ward)?.ward ?? null;

/** What each topic's figures cover, so the map can show and fit that: spot = the 500 m circle. */
const TOPIC_SCOPE: Record<string, "spot" | "police" | "ward" | "muni" | "route"> = {
  around: "spot",
  schools: "spot",
  people: "spot",
  crime: "police",
  living: "route",
  services: "police",
  environment: "police",
  ward: "ward",
  council: "muni",
};

/** The spot panel's groups: the ground each topic's figure covers, smallest first. */
const PROP_GROUPS = [
  { key: "spot", label: "At this spot", keys: ["around", "schools", "people", "living"] },
  { key: "precinct", label: "Police precinct", keys: ["crime", "services", "environment"] },
  { key: "ward", label: "Ward", keys: ["ward"] },
  { key: "muni", label: "Municipality", keys: ["council"] },
] as const;

const TOPICS: Topic[] = [
  {
    key: "around",
    title: `Within ${RADIUS} m`,
    kpi: (i) => {
      if (i.failed.has("places")) return null;
      if (!i.places) return undefined;
      const shop = i.places.all
        .filter((p) => p.group === "groceries")
        .sort((a, b) => a.distanceM - b.distanceM)[0];
      return {
        value: num(i.places.total),
        context: `places${shop ? ` · nearest grocery ${metres(shop.distanceM)}` : ""}`,
      };
    },
    answer: (i) => {
      if (i.failed.has("places")) return "Couldn't read the places just now";
      if (!i.places) return null;
      const shop = i.places.all
        .filter((p) => p.group === "groceries")
        .sort((a, b) => a.distanceM - b.distanceM)[0];
      return `${num(i.places.total)} places${shop ? ` · nearest grocery ${metres(shop.distanceM)}` : ""}`;
    },
    how: "Places mapped on OpenStreetMap, read for this spot when you open it; schools from the Department of Basic Education list. A place that isn't mapped isn't counted.",
  },
  {
    key: "crime",
    title: "Recorded crime",
    kpi: (i) => {
      if (!i.data) return i.failed.has("data") ? null : undefined;
      const r = crimeRatio(i);
      if (r === null) return null;
      return {
        value: `${num(r, r < 10 ? 1 : 0)}× SA`,
        context: "all reported crime per resident, whole police precinct",
        tone: r < 0.8 ? "good" : r <= 1.25 ? "fair" : "poor",
      };
    },
    answer: (i) => {
      if (!i.data) return i.failed.has("data") ? "No police precinct here" : null;
      const v = tile(i, "violent");
      const p = tile(i, "property");
      if (i.data.status === "no_data") return "SAPS publishes no figures for this police precinct";
      return `Violent: ${lower(v?.word ?? "no figure")} · break-ins: ${lower(p?.word ?? "no figure")}`;
    },
    lead: (i) => i.data?.crime.nums[0] ?? null,
    how: "SAPS crime statistics, per police precinct, divided by Census 2022 residents and compared with every other police precinct.",
    caveat:
      "SAPS publishes crime for each police precinct as a whole, never for a street or address. These figures are for the whole police precinct, not this spot alone, and count only what people reported.",
  },
  {
    key: "schools",
    title: "Schools",
    kpi: (i) => {
      if (!i.places) return i.failed.has("places") ? null : undefined;
      const t = tile(i, "schools");
      return {
        value: num(schoolsNear(i).length),
        context: `within ${RADIUS} m${t ? ` · area: ${lower(t.word)}` : ""}`,
      };
    },
    answer: (i) => {
      if (!i.places && !i.data) return null;
      const n = schoolsNear(i).length;
      const t = tile(i, "schools");
      return `${n} within ${RADIUS} m${t ? ` · area: ${lower(t.word)}` : ""}`;
    },
    lead: (i) => i.data?.schools.nums.find((f) => f.at !== undefined) ?? null,
    how: "The Department of Basic Education's list of schools, with matric results from its latest National Senior Certificate report.",
    caveat:
      "A pass rate says how many passed, not how well, and schools in the area may draw learners from far away.",
  },
  {
    key: "people",
    title: "People",
    kpi: (i) => {
      if (i.failed.has("grid")) return null;
      const p = i.grid?.people;
      if (!p) return undefined;
      return {
        value: num(Math.round(p.people / 10) * 10),
        context: `people within ${RADIUS} m · ${num(Math.round(p.perKm2 / 10) * 10)} per km²`,
      };
    },
    answer: (i) => {
      if (i.failed.has("grid")) return "Couldn't read the population grid";
      const p = i.grid?.people;
      if (!p) return null;
      return `About ${num(Math.round(p.people / 10) * 10)} within ${RADIUS} m · ${num(Math.round(p.perKm2 / 10) * 10)} per km²`;
    },
    how: "A population grid of about 250 m cells, summed inside the circle. Grids spread census counts over buildings, so treat a small circle as an estimate.",
  },
  {
    key: "living",
    title: "Getting around",
    kpi: (i) => {
      if (i.drive)
        return {
          value: `${Math.max(1, Math.round(i.drive.seconds / 60))} min`,
          context: `by road to ${i.drive.hub.name}, no traffic`,
        };
      if (!i.data) return i.failed.has("data") ? null : undefined;
      const f = travelNums(i).find((n) => /^Drive to /.test(n.label));
      return f ? { value: f.value, context: lower(shortLabel(f.label)), tone: f.tone } : null;
    },
    answer: (i) =>
      i.data
        ? travelNums(i)
            .slice(0, 2)
            .map((f) =>
              i.drive && f.label.includes("from this spot")
                ? `${f.value} by road to ${i.drive.hub.name}`
                : /^Drive/.test(f.label)
                  ? `${f.value} ${lower(shortLabel(f.label))}`
                  : `${f.label} ${f.value}`,
            )
            .join(" · ") || "No figures here"
        : null,
    lead: (i) => travelNums(i).find((f) => f.at !== undefined) ?? null,
    how: "The drive is routed live from this spot on OpenStreetMap roads (OSRM, run by FOSSGIS), to the quickest of the three nearest city centres, at speed limits without traffic; rush hour is often 1.5 to 2 times longer. Hospital, station and shopping centre are straight-line distances from the area's main centre.",
  },
  {
    key: "services",
    title: "Water, sewage and services",
    kpi: (i) => (i.data ? figKpi(i.data.services.nums[0]) : i.failed.has("data") ? null : undefined),
    answer: (i) => (i.data ? firstSentence(i.data.services.lede) || "No figures here" : null),
    lead: (i) => i.data?.services.nums[0] ?? null,
    how: "Blue Drop and Green Drop reports (Department of Water and Sanitation), Census 2022 household services, and the General Household Survey.",
  },
  {
    key: "environment",
    title: "Air, flood and climate",
    kpi: (i) => (i.data ? figKpi(i.data.environment.nums[0]) : i.failed.has("data") ? null : undefined),
    answer: (i) => (i.data ? firstSentence(i.data.environment.lede) || "No figures here" : null),
    lead: (i) => i.data?.environment.nums[0] ?? null,
    how: "Fine dust (PM2.5) from the Copernicus atmosphere service, flood zones from a global flood model, and long-term climate averages.",
  },
  {
    key: "council",
    title: "Council",
    kpi: (i) => {
      if (!i.data) return i.failed.has("data") ? null : undefined;
      const t = tile(i, "gov");
      return t ? { value: t.word, context: t.note ?? "" } : figKpi(i.data.council.nums[0]);
    },
    answer: (i) => (i.data ? firstSentence(i.data.council.lede) : null),
    lead: (i) => i.data?.council.nums[0] ?? null,
    how: "Auditor-General municipal audit outcomes and National Treasury municipal finance data. These describe the whole municipality.",
  },
  {
    key: "ward",
    title: "Ward and elections",
    kpi: (i) => {
      if (i.failed.has("wards")) return null;
      if (!i.wards) return undefined;
      const w = latestWard(i);
      const top = w?.parties[0];
      if (!w || !top) return null;
      return {
        value: `${num(top.share * 100, 0)}%`,
        context: `${partyLabel(partyName(top.party))} · ward ${String(w.wardId).slice(-3).replace(/^0+/, "")}, ${w.election.year}`,
      };
    },
    answer: (i) => {
      if (i.failed.has("wards")) return "Couldn't read the ward results";
      if (!i.wards) return null;
      const w = latestWard(i);
      if (!w) return "No ward found here";
      const top = w.parties[0];
      return `Ward ${String(w.wardId).slice(-3).replace(/^0+/, "")} · ${top ? `${partyLabel(partyName(top.party))} ${num(top.share * 100, 0)}%` : ""}`;
    },
    how: "Electoral Commission results per voting district, added up inside the ward under the pin.",
  },
];

/** Getting around: the area's key figures without the head count, which People covers. */
/** The drive from the spot itself, routed live, in the same shape as the area's figures. */
function driveFig(i: SpotInfo): Fig | null {
  if (!i.drive) return null;
  return {
    value: `${Math.max(1, Math.round(i.drive.seconds / 60))} min`,
    label: `Drive to ${i.drive.hub.name} from this spot (${num(i.drive.metres / 1000, 1)} km), no traffic`,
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

function firstSentence(s: string): string {
  const m = /^(.+?[.!?])(\s|$)/.exec(s.trim());
  return (m?.[1] ?? s).replace(/\.$/, "");
}
function shortLabel(label: string): string {
  return label.replace(/, no traffic$/, "").replace(/^Home internet, average speed test$/, "home internet");
}

/* ------------------------------------------------------------------ the app */

export async function initMapApp(): Promise<void> {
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
        top: 120,
        bottom: Math.max(0, Math.min(h - 200, Math.round(visible + 12))),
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
        minZoom: 3.5,
        maxBounds: [
          [8, -40],
          [40, -16],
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
      showLevel();
      if (debugMap) (window as unknown as { zaMap: MlMap }).zaMap = map;
      padMap();
      if (current.view === "start") fitCountry(0);
    } catch (err) {
      console.warn("Map failed", err);
      box.classList.add("mx-map-failed");
      box.textContent = "The map didn't load. Search still works.";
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
      { padding: 30, duration: 1200 },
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
    swatch: string;
  }
  let layerPanel: { refresh: () => void } | null = null;
  const styleIds = (m: MlMap, test: (id: string, type: string) => boolean) =>
    m
      .getStyle()
      .layers.filter((l) => test(l.id, l.type))
      .map((l) => l.id);
  const OUR_SYMBOLS = new Set(["place-cluster-count", "place-icons", "place-labels"]);
  const LAYERS: LayerDef[] = [
    {
      key: "places",
      label: "Places near the spot",
      note: "Shops, schools, clinics and more within 500 m, by kind",
      group: "data",
      ids: () => ["place-clusters", "place-cluster-count", "place-icons", "place-labels", "selected-ring"],
      on: true,
      swatch: `conic-gradient(${FAMILIES.map((f, n) => `${f.colour} ${(n * 100) / FAMILIES.length}% ${((n + 1) * 100) / FAMILIES.length}%`).join(",")})`,
    },
    {
      key: "circle",
      label: `${RADIUS} m circle`,
      note: "The walk-around area the counts cover; the rest of the map fades",
      group: "data",
      ids: () => ["buffer-line", "focus-dim"],
      on: true,
      swatch: "radial-gradient(circle, #fff 45%, #1a1a17 47% 60%, transparent 62%)",
    },
    {
      key: "police",
      label: "Area a figure covers",
      note: "The police precinct (SAPS), or the ward or municipality of the open figure",
      group: "data",
      ids: () => ["police-line", "police-fill", "scope-line"],
      on: true,
      swatch: `repeating-linear-gradient(90deg, ${POLICE} 0 5px, transparent 5px 8px) center / 100% 3px no-repeat`,
    },
    {
      key: "provinces",
      label: "Provinces, districts and borders",
      note: "Official outlines (Municipal Demarcation Board)",
      group: "data",
      ids: () => ["prov-line", "dist-line", "country-line", "prov-fill", "dist-fill"],
      on: true,
      swatch: "linear-gradient(#5b5248, #5b5248) center / 100% 2px no-repeat",
    },
    {
      key: "people",
      label: "People per km²",
      note: "Where people live, on a 100 m grid (WorldPop 2026)",
      group: "data",
      ids: () => ["pop"],
      on: false,
      raster: true,
      swatch: "linear-gradient(90deg, #c7e9b4, #41b6c4, #225ea8, #081d58)",
    },
    {
      key: "lights",
      label: "Lights at night",
      note: "Light seen from space: where activity is after dark (SUPR-NTL)",
      group: "data",
      ids: () => ["ntl"],
      on: false,
      raster: true,
      swatch: "linear-gradient(90deg, #fed66e, #fe9929, #cc4c02, #8c2d04)",
    },
    {
      key: "relief",
      label: "Hills and valleys",
      note: "Shaded relief",
      group: "base",
      ids: (m) => styleIds(m, (_, t) => t === "hillshade"),
      on: true,
      swatch: "linear-gradient(135deg, #fff, #b8b0a0)",
    },
    {
      key: "buildings",
      label: "Buildings",
      note: "Footprints, at street zoom",
      group: "base",
      ids: (m) => styleIds(m, (id) => /^building/.test(id)),
      on: true,
      swatch: "linear-gradient(#d9d2c5, #d9d2c5) center / 70% 70% no-repeat",
    },
    {
      key: "roads",
      label: "Roads and rail",
      note: "",
      group: "base",
      ids: (m) => styleIds(m, (id) => /^road-|^rail$|^bridge|^tunnel/.test(id)),
      on: true,
      swatch:
        "linear-gradient(#fff, #fff) center / 100% 4px no-repeat, linear-gradient(#cfc7b8, #cfc7b8) center / 100% 6px no-repeat",
    },
    {
      key: "names",
      label: "Place and street names",
      note: "",
      group: "base",
      ids: (m) => styleIds(m, (id, t) => t === "symbol" && !OUR_SYMBOLS.has(id)),
      on: true,
      swatch: "#fff",
    },
  ];

  function applyLayers(m: MlMap) {
    for (const d of LAYERS)
      for (const id of d.ids(m))
        if (m.getLayer(id)) m.setLayoutProperty(id, "visibility", d.on ? "visible" : "none");
  }

  /** A colour bar for a raster, from its own colour stops, with words at the ends. */
  function legendBar(stops: number[][], words: string[]): HTMLElement {
    const box = el("div", "mx-legend");
    const bar = el("div", "mx-legend-bar");
    bar.style.background = `linear-gradient(90deg, ${stops
      .map(
        ([t, r, g, b, a]) =>
          `rgba(${r},${g},${b},${Math.max(0.35, (a ?? 255) / 255).toFixed(2)}) ${(t! * 100).toFixed(0)}%`,
      )
      .join(", ")})`;
    const ends = el("div", "mx-legend-words");
    for (const w of words) ends.append(el("span", undefined, w));
    box.append(bar, ends);
    return box;
  }

  async function addLayerPanel(m: MlMap) {
    const wrap = $("mx-layers-wrap");
    const btn = $<HTMLButtonElement>("mx-layers-btn");
    const card = $("mx-layers");
    const list = $("mx-layer-list");
    if (!wrap || !btn || !card || !list) return;
    const [ntl, pop] = await Promise.all([loadRasterMeta("ntl"), loadRasterMeta("pop")]);
    if (pop) addRaster(m, "pop", pop, "Population: WorldPop 2026 (CC BY 4.0)", 0.8);
    if (ntl && ml) addNightGlow(ml, m, ntl, m.getLayer(SLOT_LINES) ? SLOT_LINES : undefined);
    const shown = LAYERS.filter((d) => (d.key === "people" ? pop : d.key === "lights" ? ntl : true));

    const render = () => {
      list.replaceChildren();
      for (const group of ["data", "base"] as const) {
        const sec = el("div", "mx-layer-group");
        sec.append(el("p", "mx-layer-cap", group === "data" ? "Data" : "Base map"));
        const ul = el("ul");
        for (const d of shown.filter((x) => x.group === group)) {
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
          li.append(input, label);
          if (d.on && d.key === "lights" && ntl) {
            li.append(legendBar(GLOW_LEGEND, ["No light", "Town", "City centre"]));
            const a = (current.a ? info.get(keyOf(current.a)) : undefined)?.areaLights;
            if (a != null)
              li.append(
                el(
                  "p",
                  "mx-legend-read",
                  `Around your spot, nights are brighter than in ${a}% of police precincts.`,
                ),
              );
          }
          if (d.on && d.key === "people" && pop) {
            li.append(legendBar(pop.stops, ["10", "1,000", "20,000+ per km²"]));
            const dn = (current.a ? info.get(keyOf(current.a)) : undefined)?.areaDensity;
            if (dn != null)
              li.append(
                el("p", "mx-legend-read", `Your spot's police precinct: about ${num(dn, 0)} people per km².`),
              );
          }
          input.addEventListener("change", () => {
            d.on = input.checked;
            if (d.raster && d.on) for (const o of LAYERS) if (o.raster && o !== d) o.on = false;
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
    render();
    applyLayers(m);
    wrap.hidden = false;
    const setOpen = (open: boolean) => {
      card.hidden = !open;
      btn.setAttribute("aria-expanded", String(open));
    };
    btn.addEventListener("click", () => setOpen(Boolean(card.hidden)));
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !card.hidden) {
        setOpen(false);
        btn.focus();
      }
    });
    m.on("mousedown", () => setOpen(false));
    m.on("touchstart", () => setOpen(false));
  }

  /** One of our own GeoJSON files, fetched here and not by the map's worker, so the review copy's packed files serve it too. */
  function geo(m: MlMap, source: string, file: string) {
    fetch(new URL(`${import.meta.env.BASE_URL.replace(/\/?$/, "/")}geo/${file}`, location.origin).href)
      .then((r) => (r.ok ? (r.json() as Promise<GeoJSON.FeatureCollection>) : null))
      .then((fc) => fc && (m.getSource(source) as GeoJSONSource).setData(fc))
      .catch(() => undefined);
  }

  /** The job centres the drive goes to (pipeline: zastats.commute.HUBS). */
  let hubsP: Promise<Hub[]> | null = null;
  function loadHubs(): Promise<Hub[]> {
    hubsP ??= fetch(
      new URL(`${import.meta.env.BASE_URL.replace(/\/?$/, "/")}geo/hubs.json`, location.origin).href,
    )
      .then((r) => (r.ok ? (r.json() as Promise<Hub[]>) : []))
      .catch(() => []);
    return hubsP;
  }

  /** Municipal outlines, only fetched when a council figure is opened. */
  let munisP: Promise<GeoJSON.Feature[]> | null = null;
  function loadMunis(): Promise<GeoJSON.Feature[]> {
    munisP ??= fetch(
      new URL(`${import.meta.env.BASE_URL.replace(/\/?$/, "/")}geo/municipalities.geojson`, location.origin)
        .href,
    )
      .then((r) => (r.ok ? (r.json() as Promise<GeoJSON.FeatureCollection>) : EMPTY))
      .then((fc) => fc.features)
      .catch(() => []);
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
    // With a spot picked, the map beyond its circle (or its police precinct, for crime) dims a little.
    m.addSource("focus", { type: "geojson", data: EMPTY });
    m.addLayer({
      id: "focus-dim",
      type: "fill",
      source: "focus",
      paint: { "fill-color": "#fbfaf6", "fill-opacity": 0.5 },
    });
    // Provinces: the one under the pointer lights up at country scale, and a tap flies to it.
    m.addSource("provinces", { type: "geojson", data: EMPTY });
    geo(m, "provinces", "provinces.geojson");
    m.addLayer({
      id: "prov-fill",
      type: "fill",
      source: "provinces",
      maxzoom: PROVINCE_ZOOM,
      paint: {
        "fill-color": POLICE,
        "fill-opacity": ["case", ["boolean", ["feature-state", "hover"], false], 0.14, 0],
      },
    });
    // Districts and metros: the level between province and spot.
    m.addSource("districts", { type: "geojson", data: EMPTY });
    geo(m, "districts", "districts.geojson");
    m.addLayer({
      id: "dist-fill",
      type: "fill",
      source: "districts",
      minzoom: 4.5,
      paint: {
        "fill-color": POLICE,
        "fill-opacity": ["case", ["boolean", ["feature-state", "hover"], false], 0.14, 0],
      },
    });
    // The lines: province borders and the land border, with no coastline (the basemap draws that).
    m.addSource("borders", { type: "geojson", data: EMPTY });
    geo(m, "borders", "borders.geojson");
    m.addLayer({
      id: "prov-line",
      type: "line",
      source: "borders",
      filter: ["==", ["get", "kind"], "province"],
      layout: { "line-join": "round" },
      paint: {
        "line-color": "#5b5248",
        "line-width": ["interpolate", ["linear"], ["zoom"], 4, 1, 8, 1.6, 12, 2],
        "line-opacity": ["interpolate", ["linear"], ["zoom"], 5, 0.75, 9, 0.45],
      },
    });
    m.addLayer({
      id: "dist-line",
      type: "line",
      source: "borders",
      minzoom: 5.5,
      filter: ["==", ["get", "kind"], "district"],
      layout: { "line-join": "round" },
      paint: {
        "line-color": "#5b5248",
        "line-width": ["interpolate", ["linear"], ["zoom"], 6, 0.6, 10, 1.1],
        "line-dasharray": [3, 2],
        "line-opacity": ["interpolate", ["linear"], ["zoom"], 5.5, 0, 6.5, 0.55, 11, 0.35],
      },
    });
    m.addLayer({
      id: "country-line",
      type: "line",
      source: "borders",
      filter: ["==", ["get", "kind"], "country"],
      layout: { "line-join": "round" },
      paint: {
        "line-color": "#3d3833",
        "line-width": ["interpolate", ["linear"], ["zoom"], 4, 1.2, 8, 2, 12, 2.6],
      },
    });
    m.addSource("police", { type: "geojson", data: EMPTY });
    m.addLayer({
      id: "police-fill",
      type: "fill",
      source: "police",
      paint: { "fill-color": POLICE, "fill-opacity": 0 },
    });
    m.addLayer({
      id: "police-line",
      type: "line",
      source: "police",
      paint: { "line-color": POLICE, "line-width": 2, "line-dasharray": [2.5, 1.5], "line-opacity": 0.9 },
    });
    // The ward or municipality a figure covers, outlined when that figure is open.
    m.addSource("scope", { type: "geojson", data: EMPTY });
    m.addLayer({
      id: "scope-line",
      type: "line",
      source: "scope",
      layout: { "line-join": "round" },
      paint: { "line-color": "#001489", "line-width": 2.5, "line-dasharray": [3, 1.5], "line-opacity": 0.85 },
    });
    m.addSource("buffer", { type: "geojson", data: EMPTY });
    m.addLayer({
      id: "buffer-fill",
      type: "fill",
      source: "buffer",
      paint: { "fill-color": "#ffffff", "fill-opacity": 0 },
    });
    m.addLayer({
      id: "buffer-line",
      type: "line",
      source: "buffer",
      paint: { "line-color": "#1a1a17", "line-width": 1.8 },
    });
    m.addSource("places", {
      type: "geojson",
      data: EMPTY,
      cluster: true,
      clusterRadius: 30,
      clusterMaxZoom: 17,
      clusterProperties: Object.fromEntries(
        FAMILIES.map((f) => [f.key, ["+", ["case", ["==", ["get", "family"], f.key], 1, 0]]]),
      ),
    });
    const most = ["max", ...FAMILIES.map((f) => ["get", f.key])];
    const colour: unknown[] = ["case"];
    for (const f of FAMILIES) colour.push(["==", ["get", f.key], most], f.colour);
    colour.push("#57534e");
    m.addLayer({
      id: "place-clusters",
      type: "circle",
      source: "places",
      filter: ["has", "point_count"],
      paint: {
        "circle-color": colour as never,
        "circle-radius": ["step", ["get", "point_count"], 13, 10, 15.5, 50, 18.5],
        "circle-stroke-color": "#ffffff",
        "circle-stroke-width": 2.5,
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
      paint: { "text-color": "#ffffff" },
    });
    // The walk from the pin to the place picked, along the streets.
    m.addSource("route", { type: "geojson", data: EMPTY });
    m.addLayer({
      id: "route-casing",
      type: "line",
      source: "route",
      layout: { "line-join": "round", "line-cap": "round" },
      paint: { "line-color": "#ffffff", "line-width": 7 },
    });
    m.addLayer({
      id: "route-line",
      type: "line",
      source: "route",
      layout: { "line-join": "round", "line-cap": "round" },
      paint: { "line-color": "#007749", "line-width": 4 },
    });
    // A distance that is only a straight line, not along the streets: dashed red, so it never
    // passes for a route.
    m.addSource("crow", { type: "geojson", data: EMPTY });
    m.addLayer({
      id: "crow-line",
      type: "line",
      source: "crow",
      layout: { "line-cap": "round" },
      paint: { "line-color": "#e03c31", "line-width": 2.5, "line-dasharray": [2, 2] },
    });
    // Getting around: the city centre the drive goes to, and the nearest hospital, station and mall.
    m.addSource("essentials", { type: "geojson", data: EMPTY });
    m.addLayer({
      id: "essential-dots",
      type: "circle",
      source: "essentials",
      paint: {
        "circle-radius": 8,
        "circle-color": [
          "match",
          ["get", "kind"],
          "hub",
          "#001489",
          "hospital",
          "#c62828",
          "station",
          "#57534e",
          "#7b4fa0",
        ],
        "circle-stroke-color": "#ffffff",
        "circle-stroke-width": 2.5,
      },
    });
    m.addLayer({
      id: "essential-labels",
      type: "symbol",
      source: "essentials",
      layout: {
        "text-field": ["get", "label"],
        "text-font": FONT_BOLD,
        "text-size": 12.5,
        "text-offset": [0, 1.1],
        "text-anchor": "top",
        "text-max-width": 10,
      },
      paint: { "text-color": "#1a1a17", "text-halo-color": "#ffffff", "text-halo-width": 1.6 },
    });
    m.addSource("selected", { type: "geojson", data: EMPTY });
    m.addLayer({
      id: "selected-ring",
      type: "circle",
      source: "selected",
      paint: {
        "circle-radius": 21,
        "circle-color": "rgba(0,0,0,0)",
        "circle-stroke-color": "#1a1a17",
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
        "text-offset": [0, 1.5],
        "text-anchor": "top",
        "text-max-width": 9,
      },
      paint: { "text-color": "#1a1a17", "text-halo-color": "#ffffff", "text-halo-width": 2 },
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
      m.easeTo({ center: f.geometry.coordinates as [number, number], zoom: Math.min(zoom, 19) });
    });
    m.on("click", (e) => {
      if (m.queryRenderedFeatures(e.point, { layers: ["place-icons", "place-clusters"] }).length) return;
      // Zoomed far out a 500 m circle means nothing: a tap picks the province or district and flies there.
      const level = regionLevel();
      if (level) {
        const r = m.queryRenderedFeatures(e.point, {
          layers: [level === "province" ? "prov-fill" : "dist-fill"],
        })[0];
        if (r) {
          hideTip();
          flyToRegion(r.properties?.["bbox"], level);
          return;
        }
      }
      const p = { lat: e.lngLat.lat, lon: e.lngLat.lng };
      if (!inSouthAfrica(p)) return;
      pick({ ...p, label: null });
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
  let current: State = { view: "start", a: null, b: null, topic: null };
  let picking = false;
  const info = new Map<string, SpotInfo>();
  const keyOf = (s: Spot) => `${round5(s.lat)},${round5(s.lon)}`;
  let placeList: NearbyPlace[] = [];
  let familyFilter: Family | null = null;
  let poiIndex: number | null = null;

  function toUrl(s: State): string {
    const q = new URLSearchParams();
    if (s.a) {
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
    const qs = q.toString();
    return `${location.pathname}${qs ? `?${qs}` : ""}`;
  }
  function readUrl(): State {
    const q = new URLSearchParams(location.search);
    const get = (sfx: string): Spot | null => {
      const lat = Number(q.get(`lat${sfx}`));
      const lon = Number(q.get(`lon${sfx}`));
      if (!q.has(`lat${sfx}`) || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
      return inSouthAfrica({ lat, lon }) ? { lat, lon, label: q.get(`label${sfx}`) } : null;
    };
    const a = get("");
    const b = a ? get("2") : null;
    const t = q.get("t");
    return {
      view: !a ? "start" : b ? "compare" : t && TOPICS.some((x) => x.key === t) ? "topic" : "spot",
      a,
      b,
      topic: t,
    };
  }
  function go(s: State, push = true) {
    const url = toUrl(s);
    if (push) history.pushState(s, "", url);
    else history.replaceState(s, "", url);
    render(s);
  }
  window.addEventListener("popstate", (e) => render((e.state as State | null) ?? readUrl()));

  /** A tap, an address or a suggestion: a new spot, or the second one while comparing. */
  function pick(s: Spot) {
    if (picking && current.a) {
      picking = false;
      root!.classList.remove("mx-picking");
      $("mx-pick")!.hidden = true;
      go({ view: "compare", a: current.a, b: s, topic: null });
      return;
    }
    go({ view: "spot", a: s, b: null, topic: null }, current.view === "start" || !current.a);
  }

  /* ---- reading a spot ---- */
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
    };
    info.set(k, i);
    const done = () => refresh(i);
    void loadAreas()
      .then(async (areas) => {
        const inside = containingArea(s, areas.features);
        if (!inside) throw new Error("outside");
        i.areaId = inside.properties.id;
        i.areaGeom = (inside.geometry as GeoJSON.Geometry | undefined) ?? null;
        const ap = inside.properties as { lights?: number; density?: number; muni?: string };
        i.areaMuni = typeof ap.muni === "string" && ap.muni ? ap.muni : null;
        i.areaLights = typeof ap.lights === "number" && ap.lights >= 0 ? ap.lights : null;
        i.areaDensity = typeof ap.density === "number" && ap.density >= 0 ? ap.density : null;
        done();
        layerPanel?.refresh();
        const r = await fetch(url(`spot/${encodeURIComponent(i.areaId)}.json`));
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        i.data = (await r.json()) as SpotData;
      })
      .catch((e) => {
        console.warn("area lookup failed", e);
        i.failed.add("data");
      })
      .finally(done);
    void nearestEssentials(s)
      .then((e) => (i.essentials = e))
      .catch(() => i.failed.add("essentials"))
      .finally(() => {
        done();
        if (current.view === "topic" && current.topic === "living") void drawMap(current, false);
      });
    void loadHubs()
      .then((hubs) => driveToHub([s.lon, s.lat], hubs))
      .then((r) => {
        i.drive = r;
        if (!r) i.failed.add("drive");
      })
      .catch(() => i.failed.add("drive"))
      .finally(() => {
        done();
        if (current.view === "topic" && current.topic === "living") void drawMap(current, true);
      });
    void readOsmPlaces(s, RADIUS)
      .then((list) => (i.places = summarisePlaces(list, s, RADIUS)))
      .catch(() => i.failed.add("places"))
      .finally(done);
    void lookupGrid(s, RADIUS, import.meta.env.BASE_URL)
      .then((g) => (i.grid = g))
      .catch(() => i.failed.add("grid"))
      .finally(done);
    void lookupWards(
      s.lat,
      s.lon,
      new URL(`${import.meta.env.BASE_URL.replace(/\/?$/, "/")}wards/`, location.origin).href,
    )
      .then((w) => (i.wards = w))
      .catch(() => i.failed.add("wards"))
      .finally(done);
    return i;
  }
  /** A lookup came back: redraw what shows it, without moving the reader. */
  function refresh(i: SpotInfo) {
    const shown = [current.a, current.b].filter(Boolean).map((s) => keyOf(s!));
    if (!shown.includes(keyOf(i.spot))) return;
    const top = scroll!.scrollTop;
    drawView(current, false);
    scroll!.scrollTop = top;
    drawMap(current, false);
  }

  /* ---- the map for a state ---- */
  async function drawMap(s: State, move: boolean) {
    if (!map || !ml) return;
    for (const mk of markers.splice(0)) mk.remove();
    const spots = [s.a, s.view === "compare" ? s.b : null].filter((x): x is Spot => Boolean(x));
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
    (map.getSource("buffer") as GeoJSONSource).setData({
      type: "FeatureCollection",
      features: spots.map((x) => circle(x, RADIUS)),
    });
    // The police precinct: outlined always, shaded when the crime topic is open.
    const policeGeoms = infos.map((x) => x.areaGeom).filter((g): g is GeoJSON.Geometry => Boolean(g));
    (map.getSource("police") as GeoJSONSource).setData({
      type: "FeatureCollection",
      features: policeGeoms.map((g) => ({ type: "Feature", properties: {}, geometry: g })),
    });
    // The map follows the level a figure is about: the circle for the spot itself, the police precinct
    // for figures counted per precinct, the ward for election results, the municipality for council.
    const scope = s.view === "topic" ? (TOPIC_SCOPE[s.topic ?? ""] ?? "spot") : "spot";
    let scopeGeoms: GeoJSON.Geometry[] = [];
    if (scope === "police") scopeGeoms = policeGeoms;
    if (scope === "ward")
      scopeGeoms = infos
        .map((x) => latestWard(x)?.geometry as GeoJSON.Geometry | undefined)
        .filter((g): g is GeoJSON.Geometry => Boolean(g));
    if (scope === "muni") {
      const munis = await loadMunis();
      scopeGeoms = infos
        .map((x) => munis.find((f) => f.properties?.["code"] === x.areaMuni)?.geometry)
        .filter((g): g is GeoJSON.Geometry => Boolean(g));
    }
    (map.getSource("scope") as GeoJSONSource).setData({
      type: "FeatureCollection",
      features:
        scope === "ward" || scope === "muni"
          ? scopeGeoms.map((g) => ({ type: "Feature", properties: {}, geometry: g }))
          : [],
    });
    const outerRings = (g: GeoJSON.Geometry) =>
      g.type === "Polygon"
        ? [g.coordinates[0]!]
        : g.type === "MultiPolygon"
          ? g.coordinates.map((p) => p[0]!)
          : [];
    // Dim everything but the circles (or the area the figures cover): the inside stays bright.
    const holes: GeoJSON.Position[][] =
      scope === "route"
        ? []
        : scope !== "spot" && scopeGeoms.length
          ? scopeGeoms.flatMap(outerRings)
          : spots.map((x) => (circle(x, RADIUS).geometry as GeoJSON.Polygon).coordinates[0]!);
    (map.getSource("focus") as GeoJSONSource).setData(
      holes.length && s.view !== "start"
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
    map.setPaintProperty("police-fill", "fill-opacity", scope === "police" ? 0.06 : 0);
    map.setPaintProperty("police-line", "line-width", scope === "police" ? 3 : 2);
    // Places: every family, or the topic's family, or the family the reader picked.
    const sel0 = s.view === "poi" && poiIndex !== null ? placeList[poiIndex] : undefined;
    const fam: Family | null =
      s.view === "topic" && s.topic === "around" ? familyFilter : sel0 ? family(sel0.group).key : null;
    const onlySchools = s.view === "topic" && s.topic === "schools";
    const showPlaces =
      s.view !== "start" &&
      !(s.view === "topic" && ["crime", "people", "ward", "council"].includes(s.topic ?? ""));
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
    (map.getSource("essentials") as GeoJSONSource).setData({ type: "FeatureCollection", features: ess });
    if (sel && s.a) showWalk([s.a.lon, s.a.lat], [sel.at.lon, sel.at.lat]);
    else if (scope === "route") showDrive(infos[0]);
    else clearRoute();
    if (!move) return;
    padMap();
    if (s.view === "start") {
      fitCountry(600);
      return;
    }
    if (scope === "route" && (infos[0]?.drive || ess.length)) {
      const pts: GeoJSON.Position[] = [
        ...(infos[0]?.drive?.line ?? []),
        ...ess.map((f) => (f.geometry as GeoJSON.Point).coordinates),
        [infos[0]!.spot.lon, infos[0]!.spot.lat],
      ];
      fitGeom({ type: "Polygon", coordinates: [pts] });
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
        { duration: 600, maxZoom: 16, padding: 24 },
      );
    }
  }
  /** The route on the map: the walk to the open place, or the drive to the nearest job centre. */
  let routeKey = "";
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
    map.setPaintProperty("route-line", "line-color", "#007749");
    const run = async () => {
      if (routeKey !== k || !map) return;
      const r = await walkTo(map, from, to);
      if (routeKey !== k) return;
      walkText = {
        key: k,
        text: r
          ? `${metres(r.metres)} on foot along the streets, about ${minutes(r.seconds)}`
          : "No street route found here, so the distance is a straight line (dashed red on the map).",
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
    map.setPaintProperty("route-line", "line-color", "#001489");
    setRoute(i?.drive ?? null);
  }
  function clearRoute() {
    if (!routeKey) return;
    routeKey = "";
    setRoute(null);
  }

  const ESSENTIAL_WORD = {
    hub: "City centre",
    hospital: "Hospital",
    station: "Station",
    mall: "Shopping centre",
  };
  function essentialPoints(i: SpotInfo | undefined): GeoJSON.Feature[] {
    if (!i) return [];
    const out: GeoJSON.Feature[] = [];
    const add = (kind: keyof typeof ESSENTIAL_WORD, name: string, lon: number, lat: number) =>
      out.push({
        type: "Feature",
        properties: { kind, label: name || ESSENTIAL_WORD[kind] },
        geometry: { type: "Point", coordinates: [lon, lat] },
      });
    if (i.drive) add("hub", i.drive.hub.name, i.drive.hub.lon, i.drive.hub.lat);
    for (const e of i.essentials ?? []) add(e.kind, e.name, e.at.lon, e.at.lat);
    return out;
  }

  function fitGeom(g: GeoJSON.Geometry) {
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
      { duration: 600 },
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
    if (s.view !== "topic" || s.topic !== "around") familyFilter = s.view === "poi" ? familyFilter : null;
    if (s.view !== "poi") poiIndex = null;
    root!.dataset["view"] = s.view;
    showLevel();
    drawView(s, true);
    const moved =
      prev.view !== s.view ||
      prev.topic !== s.topic ||
      keyOf(prev.a ?? { lat: 0, lon: 0, label: null }) !== keyOf(s.a ?? { lat: 0, lon: 0, label: null }) ||
      (s.b && (!prev.b || keyOf(prev.b) !== keyOf(s.b)));
    // A new spot opens the sheet half way; a topic or a compare all the way.
    if (!wide.matches) {
      if (s.view === "start") setSnap("peek");
      else if (s.view === "spot" && (prev.view === "start" || prev.view === "spot")) setSnap("half");
      // A place: just its name over the map. A topic: half, so the map shows what it switched to.
      else if (s.view === "poi") setSnap("peek");
      else if (s.view === "topic") setSnap("half");
      else if (s.view === "compare") setSnap(snap === "peek" ? "half" : snap);
      else setSnap(snap);
    }
    void drawMap(s, Boolean(moved));
    document.title =
      s.view === "start"
        ? "za-stats"
        : `${s.a ? spotName(load(s.a)) : "A spot"}${s.view === "compare" ? " compared" : ""} | za-stats`;
  }

  function drawView(s: State, fresh: boolean) {
    for (const [k, v] of Object.entries(views)) v.hidden = k !== s.view;
    const v = views[s.view];
    if (!v) return;
    if (s.view === "start") return;
    v.replaceChildren();
    if (s.view === "spot" && s.a) spotView(v, load(s.a));
    if (s.view === "topic" && s.a && s.topic) topicView(v, load(s.a), s.topic);
    if (s.view === "compare" && s.a && s.b) compareView(v, load(s.a), load(s.b));
    if (s.view === "poi" && s.a) poiView(v);
    if (fresh) {
      scroll!.scrollTop = 0;
      v.querySelector<HTMLElement>("h2")?.focus({ preventScroll: true });
    }
  }

  const spotName = (i: SpotInfo) =>
    i.spot.label ??
    (i.data ? `A spot in ${i.data.name}` : i.failed.has("data") ? "A dropped pin" : "This spot");

  /* level 1 and 2: the glance and one line per topic */
  function spotView(v: HTMLElement, i: SpotInfo) {
    // Head: where this is, and the two panel controls (wider, close).
    const head = el("header", "mx-head");
    head.dataset["peek"] = "";
    const titles = el("div", "mx-head-text");
    const h = el("h2", "mx-title", spotName(i));
    h.tabIndex = -1;
    // The precinct and municipality name the panel's groups, so the head holds only the place.
    titles.append(h);
    head.append(titles, panelControls());
    v.append(head);

    // Level 1: the spot's properties, one row each, every topic the data has, none picked for the
    // reader. Rows are grouped by the ground a figure covers, smallest first, so it is plain which
    // figures are about this exact spot and which about its precinct, ward or municipality. Each
    // row opens its topic, one level deeper; a topic with no figure here is left out.
    const list = el("div", "mx-props");
    list.setAttribute("aria-label", "This spot's properties");
    for (const g of PROP_GROUPS) {
      const rows: HTMLElement[] = [];
      for (const key of g.keys) {
        const t = TOPICS.find((x) => x.key === key);
        if (!t) continue;
        const k = t.kpi(i);
        if (k === null) continue;
        const li = el("li");
        const b = el(
          "button",
          `mx-prop${k?.tone ? ` tone-${k.tone}` : ""}${k === undefined ? " is-loading" : ""}`,
        );
        b.type = "button";
        const text = el("span", "mx-prop-text");
        text.append(
          el("span", "mx-prop-title", t.title),
          el("span", "mx-prop-context", k?.context ?? "Reading…"),
        );
        b.append(icon(t.key), text, el("span", "mx-prop-value", k?.value ?? "…"));
        b.addEventListener("click", () => go({ ...current, view: "topic", topic: t.key }));
        li.append(b);
        rows.push(li);
      }
      if (!rows.length) continue;
      const sec = el("section", "mx-prop-group");
      const name =
        g.key === "precinct" && i.data
          ? `${i.data.name} police precinct`
          : g.key === "muni" && i.data?.muni
            ? i.data.muni
            : g.label;
      sec.append(el("h3", "mx-prop-head", name));
      const ul = el("ul");
      ul.append(...rows);
      sec.append(ul);
      list.append(sec);
    }
    v.append(list);

    // Two actions, as chips: compare, share.
    const actions = el("div", "mx-actions");
    const cmp = el("button", "mx-chip");
    cmp.type = "button";
    cmp.append(svgIcon("M4 6h7v12H4zM13 6h7v12h-7z"), document.createTextNode("Compare"));
    cmp.addEventListener("click", startPicking);
    const copy = el("button", "mx-chip");
    copy.type = "button";
    const copyText = document.createTextNode("Copy link");
    copy.append(
      svgIcon(
        "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1",
      ),
      copyText,
    );
    copy.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(location.href);
        copyText.textContent = "Link copied";
      } catch {
        copyText.textContent = "Copy the address bar";
      }
    });
    actions.append(cmp, copy);
    if (i.data) {
      const prof = el("a", "mx-chip");
      prof.href = areaUrl(i.data.id);
      prof.append(svgIcon("M6 4h9l3 3v13H6zM9 11h6M9 15h6"), document.createTextNode("Full profile"));
      actions.append(prof);
    }
    v.append(actions);
  }

  /** A small stroked icon for a chip. */
  function svgIcon(d: string): SVGSVGElement {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("class", "mx-chip-icon");
    const p = document.createElementNS(ns, "path");
    p.setAttribute("d", d);
    svg.append(p);
    return svg;
  }

  /** Widen the panel to half the screen (wide screens), and close it back to the start. */
  function panelControls(): HTMLElement {
    const box = el("div", "mx-ctl");
    const wider = el("button", "mx-ctl-btn mx-ctl-wide");
    wider.type = "button";
    const half = root!.classList.contains("mx-half");
    wider.setAttribute("aria-pressed", String(half));
    wider.setAttribute("aria-label", half ? "Make the panel narrower" : "Widen the panel to half the screen");
    wider.title = half ? "Narrower panel" : "Half-screen panel";
    wider.append(svgIcon(half ? "M20 12h-7M16 8l-4 4 4 4M4 4v16" : "M4 12h16M16 8l4 4-4 4M8 8l-4 4 4 4"));
    wider.addEventListener("click", () => setHalf(!root!.classList.contains("mx-half")));
    const close = el("button", "mx-ctl-btn");
    close.type = "button";
    close.setAttribute("aria-label", "Close and start again");
    close.title = "Close";
    close.append(svgIcon("M6 6l12 12M18 6L6 18"));
    close.addEventListener("click", () => go({ view: "start", a: null, b: null, topic: null }));
    box.append(wider, close);
    return box;
  }

  function chevron(): SVGSVGElement {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("class", "mx-chev");
    const p = document.createElementNS(ns, "path");
    p.setAttribute("d", "M9 5l7 7-7 7");
    svg.append(p);
    return svg;
  }

  function backBar(
    v: HTMLElement,
    title: string,
    backTo: () => void,
    backLabel: string,
    info?: HTMLElement[],
  ) {
    const bar = el("div", "mx-dhead");
    bar.dataset["peek"] = "";
    const back = el("button", "mx-back");
    back.type = "button";
    back.setAttribute("aria-label", backLabel);
    back.append(chevron());
    back.addEventListener("click", backTo);
    const h = el("h2", "mx-dtitle", title);
    h.tabIndex = -1;
    bar.append(back, h);
    // The i button holds what the figures can't tell you and how we know them, folded away.
    let note: HTMLElement | null = null;
    if (info?.length) {
      const ib = el("button", "mx-info", "i");
      ib.type = "button";
      ib.setAttribute("aria-label", "How we know, and what these figures can't tell you");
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
    const wideOnly = panelControls();
    wideOnly.querySelector(".mx-ctl-btn:not(.mx-ctl-wide)")?.remove();
    bar.append(wideOnly);
    v.append(bar);
    if (note) v.append(note);
  }

  /** Back: the browser's own back when the previous entry is ours, so history stays tidy. */
  const backToSpot = () => {
    if ((history.state as State | null)?.view && current.a) history.back();
    else go({ view: "spot", a: current.a, b: null, topic: null }, false);
  };

  function figs(v: HTMLElement, list: Fig[]) {
    if (!list.length) return;
    const ul = el("ul", "mx-figs");
    for (const f of list) {
      const li = el("li");
      li.append(el("span", "mx-fig-value", f.value), el("span", "mx-fig-label", f.label));
      const st = strip(f);
      if (st) {
        const row = el("span", "mx-fig-strip");
        row.append(
          el("span", "mx-end small", f.scale === "lowhigh" ? "Low" : "Worse"),
          st,
          el("span", "mx-end small", f.scale === "lowhigh" ? "High" : "Better"),
        );
        li.append(row);
      }
      if (f.standing) li.append(el("span", `mx-fig-standing small tone-${f.tone ?? "fair"}`, f.standing));
      else if (f.note) li.append(el("span", "mx-fig-standing small", f.note));
      ul.append(li);
    }
    v.append(ul);
  }

  /** What goes behind a topic's i button: its caveat, then how we know. */
  function howInfo(t: Topic, i: SpotInfo): HTMLElement[] {
    const out: HTMLElement[] = [];
    if (t.caveat) out.push(el("p", undefined, t.caveat));
    out.push(el("p", "mx-how-head", "How we know"), el("p", undefined, t.how));
    if (i.data) {
      const a = el("a", undefined, `Every figure for the ${i.data.name} area`);
      a.href = areaUrl(i.data.id);
      const p = el("p");
      p.append(a);
      out.push(p);
    }
    return out;
  }

  /* level 3: one topic, with the map switched to it */
  function topicView(v: HTMLElement, i: SpotInfo, key: string) {
    const t = TOPICS.find((x) => x.key === key);
    if (!t) return;
    backBar(v, t.title, backToSpot, "Back to everything here", howInfo(t, i));
    const ans = t.answer(i);
    v.append(el("p", "mx-answer", ans ?? "Reading…"));
    const d = i.data;
    if (key === "around") aroundDetail(v, i);
    if (key === "crime" && d) {
      if (d.crime.lede) v.append(el("p", "mx-lede", d.crime.lede));
      figs(v, d.crime.nums);
      if (d.crime.ratios.length) {
        v.append(el("h3", "mx-h", `Per resident, against South Africa (${d.crime.year})`));
        const ul = el("ul", "mx-ratios");
        for (const r of d.crime.ratios) {
          const li = el("li");
          const bar = el("span", "mx-ratio-bar");
          const pos = Math.max(0, Math.min(100, 50 + (Math.log2(Math.max(0.0625, r.ratio)) / 4) * 50));
          const fill = el("span", r.ratio >= 1 ? "up" : "down");
          fill.style.left = `${Math.min(50, pos)}%`;
          fill.style.width = `${Math.abs(pos - 50)}%`;
          bar.append(el("span", "mx-ratio-mid"), fill);
          bar.setAttribute("aria-hidden", "true");
          li.append(
            el("span", "mx-ratio-label", r.label),
            bar,
            el(
              "span",
              "mx-ratio-x",
              r.few ? `${r.count ?? 0} cases` : `${num(r.ratio, r.ratio < 10 ? 1 : 0)}×`,
            ),
          );
          ul.append(li);
        }
        v.append(
          ul,
          el(
            "p",
            "small muted",
            "1× is the South African rate. Bars to the right are higher, to the left lower.",
          ),
        );
      }
    }
    if (key === "schools") schoolsDetail(v, i);
    if (key === "people") peopleDetail(v, i);
    if (key === "living") {
      const ul = el("ul", "mx-near");
      const row = (dot: string, name: string, kind: string, right: string) => {
        const li = el("li");
        const r = el("div", "mx-near-row mx-ess-row");
        const ico = el("span", "mx-ess-dot");
        ico.style.background = dot;
        const text = el("span", "mx-near-text");
        text.append(el("span", "mx-near-name", name), el("span", "mx-near-cat small", kind));
        r.append(ico, text, el("span", "mx-near-d small", right));
        li.append(r);
        ul.append(li);
      };
      if (i.drive)
        row(
          "#001489",
          i.drive.hub.name,
          `City centre · ${num(i.drive.metres / 1000, 1)} km by road`,
          `${Math.max(1, Math.round(i.drive.seconds / 60))} min drive`,
        );
      const COLOUR = { hospital: "#c62828", station: "#57534e", mall: "#7b4fa0" };
      for (const e of i.essentials ?? [])
        row(
          COLOUR[e.kind],
          e.name || ESSENTIAL_WORD[e.kind],
          ESSENTIAL_WORD[e.kind],
          `${metres(e.distanceM)} away`,
        );
      if (ul.childElementCount) {
        v.append(el("h3", "mx-h", "From this spot"), ul);
        if (!i.drive)
          v.append(
            el(
              "p",
              "small muted",
              "The drive to the nearest city centre is routed live on the site; it couldn't be reached just now.",
            ),
          );
      }
      if (d) {
        const rest = travelNums(i).filter((f) => !f.label.includes("from this spot"));
        if (rest.length) {
          v.append(el("h3", "mx-h", `From the ${d.name} precinct's main centre`));
          figs(v, rest);
        }
      }
    }
    if (key === "services" && d) {
      v.append(el("p", "mx-lede", d.services.lede));
      figs(v, d.services.nums);
    }
    if (key === "environment" && d) {
      v.append(el("p", "mx-lede", d.environment.lede));
      figs(v, d.environment.nums);
    }
    if (key === "council" && d) {
      v.append(el("p", "mx-lede", d.council.lede));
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
    v.append(el("p", "small muted", "Tap a group to show only those places on the map."));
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
    v.append(el("h3", "mx-h", title));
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
    if (!near.length && i.places)
      v.append(el("p", "mx-lede", `No school on the DBE list is within ${RADIUS} m.`));
    if (i.data) {
      v.append(el("h3", "mx-h", `The ${i.data.name} police precinct`));
      if (i.data.schools.word) v.append(el("p", "small muted", i.data.schools.word));
      figs(v, i.data.schools.nums);
    }
  }

  function peopleDetail(v: HTMLElement, i: SpotInfo) {
    const p = i.grid?.people;
    if (!p) return;
    const f: Fig[] = [
      { value: num(Math.round(p.people / 10) * 10), label: `People within ${RADIUS} m (estimate)` },
      { value: num(Math.round(p.perKm2 / 10) * 10), label: "People per km²" },
    ];
    if (p.under5 !== null) f.push({ value: `${num(p.under5 * 100, 0)}%`, label: "Under 5" });
    if (p.age60plus !== null) f.push({ value: `${num(p.age60plus * 100, 0)}%`, label: "60 and older" });
    figs(v, f);
    if (i.data?.population)
      v.append(
        el(
          "p",
          "small muted",
          `The whole ${i.data.name} police precinct: ${num(i.data.population)} residents (Census 2022).`,
        ),
      );
  }

  function wardDetail(v: HTMLElement, i: SpotInfo) {
    for (const r of i.wards?.results ?? []) {
      const w = r.ward;
      if (!w) continue;
      v.append(el("h3", "mx-h", `${r.election.title}`));
      v.append(
        el(
          "p",
          "small muted",
          `Ward ${String(w.wardId).slice(-3).replace(/^0+/, "")} · ${num(w.turnoutPct, 0)}% turnout of ${num(w.registered)} registered`,
        ),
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
    row.append(ico, el("span", undefined, `${p.category} · ${metres(p.distanceM)} from the pin`));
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
        `${f.label}. ${isDbeSchool(p) ? "From the Department of Basic Education school list." : "Mapped on OpenStreetMap."}`,
      ),
    );
  }

  /* compare: two pins and a split card */
  function startPicking() {
    picking = true;
    root!.classList.add("mx-picking");
    const bar = $("mx-pick");
    if (bar) bar.hidden = false;
    if (!wide.matches) setSnap("peek");
    $<HTMLInputElement>("mx-q")?.focus();
  }
  $("mx-pick-cancel")?.addEventListener("click", () => {
    picking = false;
    root.classList.remove("mx-picking");
    $("mx-pick")!.hidden = true;
    if (!wide.matches) setSnap("half");
  });

  function compareView(v: HTMLElement, a: SpotInfo, b: SpotInfo) {
    backBar(v, "Two spots side by side", backToSpot, "Close the comparison");
    const table = el("table", "mx-cmp");
    const thead = el("thead");
    const hr = el("tr");
    hr.append(el("th"));
    for (const [n, i] of [
      ["A", a],
      ["B", b],
    ] as const) {
      const th = el("th");
      th.scope = "col";
      th.append(el("span", "mx-letter", n), el("span", "mx-cmp-name", spotName(i)));
      hr.append(th);
    }
    thead.append(hr);
    const tbody = el("tbody");
    const row = (
      label: string,
      f: (i: SpotInfo) => string | null,
      better?: (i: SpotInfo) => number | null,
    ) => {
      const tr = el("tr");
      const th = el("th", undefined, label);
      th.scope = "row";
      tr.append(th);
      const ta = f(a);
      const tb = f(b);
      // A measure neither spot has says nothing: leave the row out.
      if ((ta === "–" || ta === "No figure") && (tb === "–" || tb === "No figure")) return;
      const va = better?.(a) ?? null;
      const vb = better?.(b) ?? null;
      for (const [i, mine, other] of [
        [a, va, vb],
        [b, vb, va],
      ] as const) {
        const td = el(
          "td",
          mine !== null && other !== null && mine > other ? "is-better" : "",
          (i === a ? ta : tb) ?? "…",
        );
        tr.append(td);
      }
      tbody.append(tr);
    };
    const tw = (key: string) => (i: SpotInfo) =>
      tile(i, key)?.word ?? (i.failed.has("data") ? "No figure" : null);
    const lvl = (key: string) => (i: SpotInfo) => tile(i, key)?.level ?? null;
    row("Police area", (i) => i.data?.name ?? (i.failed.has("data") ? "None" : null));
    row("Violent crime", tw("violent"), lvl("violent"));
    row("Break-ins and car crime", tw("property"), lvl("property"));
    row(`Places within ${RADIUS} m`, (i) => (i.places ? num(i.places.total) : null));
    row(`Schools within ${RADIUS} m`, (i) => (i.places ? num(schoolsNear(i).length) : null));
    row(`People within ${RADIUS} m`, (i) =>
      i.grid?.people ? num(Math.round(i.grid.people.people / 10) * 10) : null,
    );
    row("Area schools", tw("schools"));
    const byLabel = (part: string, list: (i: SpotInfo) => Fig[]) => (i: SpotInfo) =>
      i.data ? (list(i).find((f) => f.label.includes(part))?.value ?? "–") : null;
    // Each area drives to its own nearest centre, so name it: "6 min to Cape Town CBD".
    row("Drive to the nearest city centre", (i) => {
      // Routed live from each spot, so two spots in one area get their own times.
      if (i.drive) return `${Math.max(1, Math.round(i.drive.seconds / 60))} min to ${i.drive.hub.name}`;
      if (!i.data) return null;
      const f = i.data.living.nums.find((n) => /^Drive to /.test(n.label));
      if (!f) return "–";
      const hub = f.label.replace(/^Drive to /, "").replace(/, no traffic$/, "");
      return `${f.value} to ${hub}`;
    });
    row(
      "Fine dust (PM2.5)",
      byLabel("PM2.5", (i) => i.data!.environment.nums),
    );
    row("Council", tw("gov"));
    table.append(thead, tbody);
    const wrap = el("div", "mx-cmp-wrap");
    wrap.append(table);
    v.append(
      wrap,
      el(
        "p",
        "small muted",
        "Bold marks the better rating where the two differ. Crime is for each spot's whole police precinct.",
      ),
    );
    const again = el("button", "btn", "Pick a different second spot");
    again.type = "button";
    again.addEventListener("click", () => {
      go({ view: "spot", a: current.a, b: null, topic: null }, false);
      startPicking();
    });
    v.append(again);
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
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !menu.hidden) {
        setMenu(false);
        menuBtn.focus();
      }
    });
  }

  /* ---- search: the site's search (area, town and suburb names, old names; addresses on Enter).
     Names open their area or suburb page; an address or "my location" opens here, on the map. ---- */
  initSearch({
    ids: { form: "mx-search", input: "mx-q", list: "mx-results", status: "mx-status", locate: "mx-locate" },
    onSpot: (p, label) => {
      $<HTMLInputElement>("mx-q")?.blur();
      pick({ lat: p.lat, lon: p.lon, label });
    },
  });
  // Example spots on the start view open in place.
  root.querySelectorAll<HTMLAnchorElement>("a[data-spot]").forEach((a) =>
    a.addEventListener("click", (e) => {
      e.preventDefault();
      const [lat, lon] = (a.dataset["spot"] ?? "").split(",").map(Number);
      if (Number.isFinite(lat) && Number.isFinite(lon))
        pick({ lat: lat!, lon: lon!, label: a.dataset["label"] ?? null });
    }),
  );
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || (e.target as HTMLElement).closest("input")) return;
    if (picking) $("mx-pick-cancel")?.click();
    else if (current.view === "topic" || current.view === "poi" || current.view === "compare") history.back();
  });

  /* ---- start ---- */
  const first = readUrl();
  history.replaceState(first, "", toUrl(first));
  setSnap("peek", false);
  await startMap();
  render(first);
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
