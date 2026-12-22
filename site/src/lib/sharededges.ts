/**
 * The outlines of neighbouring areas as lines, with every shared border in them once. Drawn as separate
 * polygons a border between two areas is drawn twice, and two runs of dashes laid over each other out of
 * step make a solid line.
 */
import type * as GeoJSON from "geojson";

export function sharedEdges(geoms: (GeoJSON.Geometry | null)[]): GeoJSON.Position[][] {
  const seen = new Set<string>();
  const lines: GeoJSON.Position[][] = [];
  const rings = geoms.flatMap((g) =>
    g?.type === "Polygon" ? g.coordinates : g?.type === "MultiPolygon" ? g.coordinates.flat() : [],
  );
  for (const ring of rings) {
    let run: GeoJSON.Position[] = [];
    for (let i = 1; i < ring.length; i++) {
      const [p, q] = [ring[i - 1]!, ring[i]!];
      const [a, b] = [String(p), String(q)];
      if (a === b) continue;
      const key = a < b ? `${a}|${b}` : `${b}|${a}`;
      if (seen.has(key)) {
        if (run.length) lines.push(run);
        run = [];
        continue;
      }
      seen.add(key);
      if (!run.length) run.push(p);
      run.push(q);
    }
    if (run.length) lines.push(run);
  }
  return lines;
}
