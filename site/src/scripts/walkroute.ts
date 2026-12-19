/**
 * A walking route between two nearby points, along the streets and paths of the basemap itself.
 *
 * Distances here are a few hundred metres, so no routing service is needed: the street lines are
 * already in the vector tiles the map has loaded (OpenMapTiles "transportation" layer). They are
 * joined into a graph where they share a point and searched with Dijkstra. Lines cut at tile edges
 * meet again because both halves end on the same edge point, give or take rounding, which the
 * snapping below absorbs.
 */
import type { Map as MlMap } from "maplibre-gl";

export interface WalkRoute {
  line: [number, number][];
  metres: number;
}

type P = [number, number];
/** Classes a person can walk along: no motorways, no rail, no ferries. */
const WALKABLE = new Set([
  "trunk",
  "primary",
  "secondary",
  "tertiary",
  "minor",
  "service",
  "track",
  "path",
  "pedestrian",
  "living_street",
  "residential",
  "unclassified",
]);

const R = 6371008.8;
const rad = Math.PI / 180;
function dist(a: P, b: P): number {
  const x = (b[0] - a[0]) * rad * Math.cos(((a[1] + b[1]) / 2) * rad);
  const y = (b[1] - a[1]) * rad;
  return Math.hypot(x, y) * R;
}
/** About 1.5 m: points this close are the same point. */
const keyOf = (p: P) => `${Math.round(p[0] * 7e4)},${Math.round(p[1] * 7e4)}`;

/** The nearest point on segment a-b to p, with how far along (0-1) it lies. */
function project(p: P, a: P, b: P): { at: P; t: number } {
  const k = Math.cos(p[1] * rad);
  const ax = a[0] * k,
    bx = b[0] * k,
    px = p[0] * k;
  const dx = bx - ax,
    dy = b[1] - a[1];
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((px - ax) * dx + (p[1] - a[1]) * dy) / len)) : 0;
  return { at: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], t };
}

/** The route, or null when the streets between the two points aren't loaded or don't join up. */
export function walkRoute(map: MlMap, from: P, to: P): WalkRoute | null {
  if (!map.getSource("omt")) return null;
  const feats = map.querySourceFeatures("omt", { sourceLayer: "transportation" });
  const nodes = new Map<string, number>();
  const pts: P[] = [];
  const adj: { to: number; w: number }[][] = [];
  const segs: [number, number][] = [];
  const node = (p: P) => {
    const k = keyOf(p);
    let n = nodes.get(k);
    if (n === undefined) {
      n = pts.length;
      nodes.set(k, n);
      pts.push(p);
      adj.push([]);
    }
    return n;
  };
  const link = (a: number, b: number) => {
    if (a === b) return;
    const w = dist(pts[a]!, pts[b]!);
    adj[a]!.push({ to: b, w });
    adj[b]!.push({ to: a, w });
  };
  for (const f of feats) {
    const cls = String(f.properties?.["class"] ?? "");
    if (!WALKABLE.has(cls) && !WALKABLE.has(String(f.properties?.["subclass"] ?? ""))) continue;
    const g = f.geometry;
    const lines =
      g.type === "LineString" ? [g.coordinates] : g.type === "MultiLineString" ? g.coordinates : [];
    for (const l of lines) {
      for (let i = 1; i < l.length; i++) {
        const a = node(l[i - 1] as P);
        const b = node(l[i] as P);
        if (a === b) continue;
        link(a, b);
        segs.push([a, b]);
      }
    }
  }
  if (!segs.length) return null;

  // Each end joins the streets at the nearest points of the few closest segments (within 150 m),
  // so a dead-end path or a footway inside a park can't strand it.
  const attach = (p: P): number | null => {
    const near: { d: number; at: P; a: number; b: number }[] = [];
    for (const [a, b] of segs) {
      const { at } = project(p, pts[a]!, pts[b]!);
      const d = dist(p, at);
      if (d <= 150) near.push({ d, at, a, b });
    }
    if (!near.length) return null;
    near.sort((x, y) => x.d - y.d);
    const n = pts.length;
    pts.push(p);
    adj.push([]);
    for (const c of near.slice(0, 6)) {
      if (c.d > near[0]!.d + 60) break;
      const m = pts.length;
      pts.push(c.at);
      adj.push([]);
      link(n, m);
      link(m, c.a);
      link(m, c.b);
    }
    return n;
  };
  const s = attach(from);
  const t = attach(to);
  if (s === null || t === null) return null;

  // Dijkstra with a binary heap.
  const d = new Float64Array(pts.length).fill(Infinity);
  const prev = new Int32Array(pts.length).fill(-1);
  const heap: [number, number][] = [[0, s]];
  d[s] = 0;
  const push = (x: [number, number]) => {
    heap.push(x);
    let i = heap.length - 1;
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (heap[up]![0] <= heap[i]![0]) break;
      [heap[up], heap[i]] = [heap[i]!, heap[up]!];
      i = up;
    }
  };
  const pop = (): [number, number] => {
    const top = heap[0]!;
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1,
          r = l + 1;
        let m = i;
        if (l < heap.length && heap[l]![0] < heap[m]![0]) m = l;
        if (r < heap.length && heap[r]![0] < heap[m]![0]) m = r;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i]!, heap[m]!];
        i = m;
      }
    }
    return top;
  };
  while (heap.length) {
    const [du, u] = pop();
    if (u === t) break;
    if (du > d[u]!) continue;
    for (const { to: v, w } of adj[u]!) {
      const nd = du + w;
      if (nd < d[v]!) {
        d[v] = nd;
        prev[v] = u;
        push([nd, v]);
      }
    }
  }
  if (!Number.isFinite(d[t]!)) return null;
  const line: P[] = [];
  for (let u = t; u !== -1; u = prev[u]!) line.push(pts[u]!);
  line.reverse();
  const metres = d[t]!;
  // A route far longer than the straight line means the streets between didn't join: don't show it.
  if (metres > dist(from, to) * 5 + 400) return null;
  return { line, metres };
}
