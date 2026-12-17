/**
 * Build-time helpers for the printable area report (pages/area/[id]/report.astro): where each key
 * figure sits among all areas, the strengths and watch-outs drawn from them, practical questions
 * to check in person, and a small locator map drawn as plain SVG so it prints without tiles.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { measureOf, shareBelow, spreadOf } from "./dist";
import type { KeyNum } from "./living";
import { polylabel } from "./polylabel";
import { amenityKinds, getScorecards, type Scorecard } from "./scores";
import type { areaTopics } from "./topics";
import { num } from "./format";
import { betterShare, displayName } from "./scale";
import type { Station } from "./types";

/** A key figure placed among all areas. pos: share of areas with a lower figure (0-100). */
export interface PlacedFig extends KeyNum {
  pos: number | null;
  /** 0-100, higher is better; null where higher is neither better nor worse. */
  better: number | null;
  text: string;
  tone: "good" | "poor" | "fair";
}

export function place(k: KeyNum): PlacedFig {
  const blank = { ...k, pos: null, better: null, text: "", tone: "fair" as const };
  if (!k.dist || k.v === null || k.v === undefined) return blank;
  const sp = spreadOf(k.dist);
  if (!sp) return blank;
  const m = measureOf(k.dist);
  const pos = Math.max(1, Math.min(99, shareBelow(sp, k.v)));
  const of = m.of ?? "areas";
  if (m.better === null) {
    const hi = Math.round(pos);
    return {
      ...k,
      pos,
      better: null,
      text: hi >= 50 ? `Higher than ${hi}% of ${of}` : `Lower than ${100 - hi}% of ${of}`,
      tone: "fair",
    };
  }
  const better = Math.round(m.better === "high" ? pos : 100 - pos);
  return {
    ...k,
    pos,
    better,
    text: betterShare(better, of),
    tone: better >= 60 ? "good" : better <= 40 ? "poor" : "fair",
  };
}

export interface Point {
  /** What the point is about, used to pick a question to ask. */
  key: string;
  head: string;
  text: string;
}

const RATING_TEXT: Partial<Record<keyof Scorecard, { label: string; good: string; poor: string }>> = {
  // Crime: the text is the reading's own per-crime line (lib/scale.ts violentNote, propertyNote).
  violent: { label: "Violent crime", good: "", poor: "" },
  property: { label: "Break-ins and car crime", good: "", poor: "" },
  direction: {
    label: "Crime trend",
    good: "Recorded crime is falling.",
    poor: "Recorded crime is rising.",
  },
  schools: {
    label: "Schools",
    good: "Matric results at the area's schools are better than in most areas.",
    poor: "Matric results at the area's schools are weaker than in most areas.",
  },
  // Shops and services: the text names only the kinds of place that are there (see highlights).
  convenience: { label: "Shops and services", good: "", poor: "" },
  // Council: the text is the reading's own detail (the Auditor-General outcome and any water cuts).
  gov: { label: "Council", good: "", poor: "" },
};

/**
 * Strengths and watch-outs: the scorecard readings and key figures furthest from the middle of
 * the national spread. At most `n` of each, strongest first.
 */
const lcFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const listed = (xs: string[]) =>
  xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`;

/**
 * The convenience line in words, from what is mapped: never "clinics close at hand" where none are.
 * `kinds` are the kinds of place with at least one in or near the area (lib/scores.ts amenityKinds).
 */
export function convenienceText(tone: "good" | "poor", kinds: string[]): string {
  if (tone === "good")
    return kinds.length
      ? `${listed(kinds.map((k, i) => (i ? k : k.charAt(0).toUpperCase() + k.slice(1))))} are mapped close by.`
      : "";
  const all = ["food shops", "health facilities", "transport stops"];
  const few = all.filter((k) => !kinds.includes(k));
  return few.length
    ? `No ${listed(few)} mapped in or near the area, and few other everyday places.`
    : "Few everyday places mapped in and around the area.";
}

export function highlights(
  card: Scorecard,
  figs: PlacedFig[],
  n = 4,
  kinds: string[] = [],
): { good: Point[]; watch: Point[] } {
  const cands: (Point & { tone: "good" | "poor"; strength: number })[] = [];
  for (const [key, t] of Object.entries(RATING_TEXT)) {
    const r = card[key as "violent"];
    if (!t) continue;
    if (!r || r.tone === "fair" || r.tone === "neutral") continue;
    // Schools: the tile gives the pass rate itself; "better than most areas" is a judgement.
    if (key === "schools") continue;
    // A low recorded break-in rate is never a selling point: many break-ins go unreported.
    if (key === "property" && r.tone === "good") continue;
    // Crime readings: high percentile = more crime. Others: high = better.
    const crime = key === "violent" || key === "property" || key === "direction";
    // Council and trend are categories: they count, but never outrank a far-from-middle percentile.
    const goodness = crime ? 100 - r.pct : r.pct;
    const text =
      key === "violent" || key === "property"
        ? r.note
          ? `${r.note}.`
          : ""
        : key === "convenience"
          ? convenienceText(r.tone, kinds)
          : key === "gov"
            ? // The council's own outcome and, where it counts, its water cuts: never a catch-all reason.
              (r.detail ?? "").replace(/^.*?, Auditor-General /, "Auditor-General ")
            : r.tone === "good"
              ? t.good
              : t.poor;
    if (!text) continue;
    cands.push({
      key,
      // Crime and trend readings are comparisons with the SA rate or a tested direction; the others
      // carry their figures in the text, so the head names the topic only (no "excellent", "sound").
      head:
        key === "violent" || key === "property" || key === "direction"
          ? `${t.label}: ${lcFirst(r.word)}.`
          : `${t.label}:`,
      text,
      tone: r.tone,
      // Ratings outrank single figures at the same distance from the middle.
      strength: Math.abs(goodness - 50) + 8,
    });
  }
  for (const f of figs) {
    if (f.better === null || !f.dist) continue;
    // Ookla speed tests are licensed for non-commercial use only: never a selling point on the report.
    if (f.dist === "internet") continue;
    // Blue Drop scores how a water authority manages drinking-water quality, not whether the taps run:
    // a high score is never sold as a strength (Johannesburg scored 98% in 2023 amid months of outages).
    if (f.dist === "blue" && f.better >= 85) continue;
    // Likewise a low recorded crime figure: recorded crime is lowest where little is reported.
    if (f.dist.startsWith("rate-") && f.better >= 85) continue;
    if (f.better > 15 && f.better < 85) continue;
    cands.push({
      key: f.dist,
      head: `${f.label}: ${f.value}.`,
      text: `${f.text}.`,
      tone: f.better >= 85 ? "good" : "poor",
      strength: Math.abs(f.better - 50),
    });
  }
  const pick = (tone: "good" | "poor") => {
    const seen = new Set<string>();
    return cands
      .filter((c) => c.tone === tone)
      .sort((a, b) => b.strength - a.strength)
      .filter((c) => (seen.has(c.key) ? false : (seen.add(c.key), true)))
      .slice(0, n)
      .map(({ key, head, text }) => ({ key, head, text }));
  };
  return { good: pick("good"), watch: pick("poor") };
}

/** Practical checks for a buyer or tenant, led by this area's watch-outs. */
const QUESTIONS: Record<string, string> = {
  violent: "Walk the street after dark, and ask neighbours how safe the walk to transport and shops feels.",
  property:
    "Ask what security the home has (gates, alarm, off-street parking) and how many break-ins the street has had this year.",
  "rate-burglary": "Ask how many break-ins the street has had this year, and what security the home has.",
  "rate-car-theft": "Check for off-street or secure parking: theft from cars is the main crime here.",
  direction: "Ask neighbours or the local community policing forum what has changed in the last year or two.",
  convenience: "Time the trip to the nearest shops, clinic and school without a car.",
  commute: "Do the trip to work at rush hour: the figure here assumes no traffic.",
  internet: "Check which fibre or LTE networks reach the exact address; speeds vary street by street.",
  hospital: "Note the nearest hospital and emergency service, and how long they take to reach.",
  clinic: "Find the nearest public clinic and its hours.",
  blue: "Ask neighbours how often the tap water is cut or not safe to drink; budget for a filter or tank if needed.",
  "water-cuts": "Ask neighbours how often the water goes off, and for how long; consider a tank.",
  flood: "Ask whether the home or street has flooded, and check the municipality's flood lines.",
  pm25: "Ask about smoke from fires or industry nearby, especially in winter.",
  gov: "Ask how quickly the municipality fixes water, power and road faults here.",
  collection: "Ask how quickly the municipality fixes water, power and road faults here.",
  cash: "Ask how quickly the municipality fixes water, power and road faults here.",
  "piped-water": "Check that the home has piped water inside, and how reliable it is.",
  matric: "Visit the schools you would use: area pass rates hide big differences between schools.",
  schools: "Visit the schools you would use: area pass rates hide big differences between schools.",
};

export function questions(watch: Point[], n = 5): string[] {
  const out: string[] = [];
  for (const w of watch) {
    const q = QUESTIONS[w.key];
    if (q && !out.includes(q)) out.push(q);
  }
  const general = [
    "Look at the exact street, not only the area: crime and services vary block by block.",
    "Ask the seller or landlord for recent municipal bills, to check rates and service charges.",
    "Visit on a weekday evening and on a weekend to hear what the area is like.",
  ];
  for (const g of general) if (out.length < n) out.push(g);
  return out.slice(0, n);
}

// ---- locator map ------------------------------------------------------------------------------

type Ring = [number, number][];
interface Feature {
  properties: { id: string; name: string };
  geometry: { type: "Polygon"; coordinates: Ring[] } | { type: "MultiPolygon"; coordinates: Ring[][] };
}
let features: Feature[] | undefined;
function areaFeatures(): Feature[] {
  if (!features) {
    const dir = join(process.cwd(), "public", "data");
    features = (JSON.parse(readFileSync(join(dir, "areas.geojson"), "utf-8")) as { features: Feature[] })
      .features;
  }
  return features;
}
const polys = (f: Feature): Ring[][] =>
  f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates;

export interface MapShape {
  id: string;
  d: string;
  self: boolean;
  tone: "good" | "fair" | "poor" | "none";
  label: { x: number; y: number; name: string } | null;
  /** Projected size of the largest part, to rank labels. */
  size: number;
}
export interface ReportMap {
  w: number;
  h: number;
  shapes: MapShape[];
  /** Scale bar: length in map units and its label. */
  bar: { px: number; km: number };
}

/**
 * The area and everything around it, shaded by violent crime. Equirectangular projection scaled by
 * cos(latitude), which is accurate enough at this size.
 */
export function reportMap(s: Station, w = 360, h = 300): ReportMap | null {
  const all = areaFeatures();
  const me = all.find((f) => f.properties.id === s.id);
  if (!me) return null;
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of polys(me))
    for (const [x, y] of p[0]!) {
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
  const k = Math.cos((((y0 + y1) / 2) * Math.PI) / 180);
  // Pad so the neighbours show: the area takes roughly the middle half of the frame.
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  let spanX = (x1 - x0) * k * 2.8;
  let spanY = (y1 - y0) * 2.8;
  if (spanX / spanY > w / h) spanY = (spanX * h) / w;
  else spanX = (spanY * w) / h;
  const scale = w / spanX;
  const px = (x: number) => (w / 2 + (x - cx) * k * scale).toFixed(1);
  const py = (y: number) => (h / 2 - (y - cy) * scale).toFixed(1);
  const bx0 = cx - spanX / k / 2;
  const bx1 = cx + spanX / k / 2;
  const by0 = cy - spanY / 2;
  const by1 = cy + spanY / 2;

  const cards = getScorecards();
  const neighbours = new Set(s.neighbours.map((n) => n.id));
  const shapes: MapShape[] = [];
  for (const f of all) {
    const ps = polys(f);
    const hit = ps.some((p) =>
      p[0]!.some(([x, y]) => x >= bx0 - 0.3 && x <= bx1 + 0.3 && y >= by0 - 0.3 && y <= by1 + 0.3),
    );
    if (!hit) continue;
    let inView = false;
    const d = ps
      .map((p) =>
        p
          .map((ring) => {
            for (const [x, y] of ring) if (x >= bx0 && x <= bx1 && y >= by0 && y <= by1) inView = true;
            return `M${ring.map(([x, y]) => `${px(x)},${py(y)}`).join("L")}Z`;
          })
          .join(""),
      )
      .join("");
    // Polygons that wrap the frame without a vertex inside it still count when they hold its centre.
    if (!inView && !ps.some((p) => inside([cx, cy], p[0]!))) continue;
    const self = f.properties.id === s.id;
    const v = cards.get(f.properties.id)?.violent;
    const tone = v ? (v.tone === "good" ? "good" : v.tone === "poor" ? "poor" : "fair") : "none";
    let label: MapShape["label"] = null;
    const biggest = ps.reduce((a, b) => (ringArea(b[0]!) > ringArea(a[0]!) ? b : a));
    const size = ringArea(biggest[0]!);
    if (self || neighbours.has(f.properties.id)) {
      f.properties.name = displayName(f.properties.id, f.properties.name);
      const [lx, ly] = polylabel(biggest as [number, number][][]);
      const X = Number(px(lx));
      const Y = Number(py(ly));
      if (X > 20 && X < w - 20 && Y > 10 && Y < h - 10) label = { x: X, y: Y, name: f.properties.name };
    }
    shapes.push({ id: f.properties.id, d, self, tone, label, size });
  }
  // Drop labels that would overlap one already placed: the area's own first, then larger areas.
  // The scale bar, bottom left (about a fifth of the width plus "20 km"), is placed first.
  const placed: { x0: number; x1: number; y0: number; y1: number }[] = [
    { x0: 0, x1: w * 0.28 + 45, y0: h - 22, y1: h },
  ];
  for (const sh of [...shapes].sort((a, b) => Number(b.self) - Number(a.self) || b.size - a.size)) {
    if (!sh.label) continue;
    // Generous glyph widths (13 px serif bold, 8.5 px sans) plus the white halo, so wide names such as
    // "Ngqamakhwe" never print into the area's own name.
    const half = (sh.label.name.length * (sh.self ? 8 : 5.3)) / 2 + 3;
    const tall = sh.self ? 9 : 6;
    // The area's own name is never dropped: it slides in from the frame's edge instead.
    if (sh.self) sh.label = { ...sh.label, x: Math.min(Math.max(sh.label.x, half + 2), w - half - 2) };
    const box = {
      x0: sh.label.x - half,
      x1: sh.label.x + half,
      y0: sh.label.y - tall,
      y1: sh.label.y + tall,
    };
    const outside = box.x0 < 2 || box.x1 > w - 2 || box.y0 < 2 || box.y1 > h - 2; // would be cut by the frame
    if (outside || placed.some((b) => box.x0 < b.x1 && box.x1 > b.x0 && box.y0 < b.y1 && box.y1 > b.y0))
      sh.label = null;
    else placed.push(box);
  }
  // Draw the area itself last so its outline sits on top.
  shapes.sort((a, b) => Number(a.self) - Number(b.self));

  // A round scale bar about a fifth of the width.
  const kmPerUnit = 111.32; // km per degree of latitude
  const kmAcross = spanY * kmPerUnit * (w / h);
  const target = kmAcross / 5;
  const mag = 10 ** Math.floor(Math.log10(target));
  const km = [1, 2, 5, 10].map((m) => m * mag).find((x) => x >= target * 0.6) ?? mag * 10;
  return { w, h, shapes, bar: { px: (km / kmAcross) * w, km } };
}

function ringArea(r: Ring): number {
  let a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j]![0] - r[i]![0]) * (r[j]![1] + r[i]![1]);
  return Math.abs(a / 2);
}

function inside([x, y]: [number, number], r: Ring): boolean {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i]!;
    const [xj, yj] = r[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

/**
 * F1 (Sprint 1 judge): OpenStreetMap counts clinics and hospitals inside the area's boundary, while the
 * nearest mapped clinic is measured from the area's centre and may sit just across the boundary (Bramley:
 * "Clinics and hospitals 0" beside "Masakhane Clinic, 0,8 km"). Where none is mapped inside but a clinic is
 * mapped nearby, one line says so, so the two figures never read as a contradiction. Null otherwise.
 */
/** The clinic step's own "near" radius (pipeline clinics.py NEAR_KM). */
export const HEALTH_NOTE_KM = 5;

export function healthOutside(s: Station): string | null {
  const health = s.amenities?.counts.find((c) => c.key === "health");
  const c = s.living?.clinics;
  if (!s.amenities || (health?.in_area ?? 0) > 0 || !c?.nearest || c.nearest_km === null) return null;
  // Further away nothing on the sheet suggests a clinic is close, so nothing needs reconciling.
  if (c.nearest_km > HEALTH_NOTE_KM) return null;
  const km = c.nearest_km < 1 ? "under 1 km" : `${num(c.nearest_km, 1)} km`;
  // clinics.count: clinics inside the boundary on the clinic step's wider tags (healthcare=clinic too).
  if ((c.count ?? 0) > 0)
    return `${num(c.count)} ${c.count === 1 ? "clinic is" : "clinics are"} mapped inside the area under a tag this count leaves out; the nearest, ${c.nearest}, is ${km} from the centre.`;
  return `No clinic or hospital is mapped inside the boundary; the nearest mapped clinic, ${c.nearest}, is ${km} from the centre, outside the area.`;
}

/**
 * Every figure placed among South Africa's areas, as the report and the area page weigh them for strengths and
 * watch-outs: the safety figures, the people-and-place figures, then each topic's. One list, so both pages pick
 * the same points.
 */
export function standOutFigs(s: Station, t: ReturnType<typeof areaTopics>): PlacedFig[] {
  const pop = s.area?.population ?? null;
  return [
    ...t.safetyNums.map((k) =>
      place({ ...k, label: k.label.replace(/, (up \d+%|down \d+%|no change)$/, "") }),
    ),
    ...(pop
      ? [
          place({
            value: num(Math.round(pop / 100) * 100),
            label: "Residents (Census 2022)",
            dist: "residents",
            v: pop,
          }),
        ]
      : []),
    ...(s.area?.density
      ? [place({ value: num(s.area.density), label: "People per km²", dist: "density", v: s.area.density })]
      : []),
    ...t.livingNums.filter((k) => !k.label.startsWith("Residents")).map(place),
    ...t.schoolFigs.map(place),
    ...t.envNums.slice(0, 3).map(place),
    ...t.svcNums.slice(0, 3).map(place),
    ...t.councilNums.map(place),
  ];
}

/** The strengths and watch-outs for an area: the report's and the area page's "What stands out". */
export function standOut(s: Station, t: ReturnType<typeof areaTopics>, n: number) {
  return highlights(t.card, standOutFigs(s, t), n, amenityKinds(s));
}

/** The key figures as one neutral list: the furthest from the national middle first, no strengths or warnings. */
export function keyPoints(h: { good: Point[]; watch: Point[] }, n: number): Point[] {
  const out: Point[] = [];
  for (let i = 0; out.length < n && (i < h.watch.length || i < h.good.length); i++) {
    if (h.watch[i]) out.push(h.watch[i]!);
    if (out.length < n && h.good[i]) out.push(h.good[i]!);
  }
  return out;
}
