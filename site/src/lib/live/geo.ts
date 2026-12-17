/**
 * Small, pure geometry helpers for the live "around this spot" figures: web-mercator tile maths,
 * distances and areas on a local flat projection. Good to well under 1% over the 1 km radii used here.
 * Unit-tested in tests/live.test.ts.
 */

export const EARTH_M = 6_371_008.8;
const RAD = Math.PI / 180;

export interface LonLat {
  lon: number;
  lat: number;
}

export interface TileId {
  z: number;
  x: number;
  y: number;
}

/** Tile column and row of a point (slippy-map convention). */
export function tileOf(lat: number, lon: number, z: number): TileId {
  const n = 2 ** z;
  const x = Math.floor(((lon + 180) / 360) * n);
  const r = lat * RAD;
  const y = Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n);
  return { z, x: Math.min(n - 1, Math.max(0, x)), y: Math.min(n - 1, Math.max(0, y)) };
}

/** Longitude of a tile's west edge (x) and latitude of its north edge (y), for fractional x/y too. */
export function tileToLonLat(z: number, x: number, y: number): LonLat {
  const n = 2 ** z;
  const lon = (x / n) * 360 - 180;
  const lat = Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) / RAD;
  return { lon, lat };
}

/** Every tile at zoom z that a circle of radius metres around the point can touch. */
export function tilesCovering(lat: number, lon: number, radiusM: number, z: number): TileId[] {
  const dLat = radiusM / (EARTH_M * RAD);
  const dLon = dLat / Math.cos(lat * RAD);
  const nw = tileOf(lat + dLat, lon - dLon, z);
  const se = tileOf(lat - dLat, lon + dLon, z);
  const out: TileId[] = [];
  for (let x = nw.x; x <= se.x; x++) for (let y = nw.y; y <= se.y; y++) out.push({ z, x, y });
  return out;
}

/** Great-circle distance in metres. */
export function distanceM(a: LonLat, b: LonLat): number {
  const dLat = (b.lat - a.lat) * RAD;
  const dLon = (b.lon - a.lon) * RAD;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_M * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** Metres east and north of an origin, on a flat projection centred there. */
export function toLocal(origin: LonLat, p: LonLat): [number, number] {
  return [
    (p.lon - origin.lon) * RAD * EARTH_M * Math.cos(origin.lat * RAD),
    (p.lat - origin.lat) * RAD * EARTH_M,
  ];
}

/** Signed area (m²) of a ring of lon/lat points; the sign follows the winding. */
export function ringAreaM2(ring: LonLat[]): number {
  if (ring.length < 3) return 0;
  const o = ring[0]!;
  let s = 0;
  let [px, py] = toLocal(o, ring[ring.length - 1]!);
  for (const p of ring) {
    const [x, y] = toLocal(o, p);
    s += px * y - x * py;
    px = x;
    py = y;
  }
  return s / 2;
}

/** Length in metres of a line of lon/lat points. */
export function lineLengthM(line: LonLat[]): number {
  let m = 0;
  for (let i = 1; i < line.length; i++) m += distanceM(line[i - 1]!, line[i]!);
  return m;
}

/** Average of a ring's vertices: close enough to a building's centre for a "is it inside 500 m" test. */
export function ringCentre(ring: LonLat[]): LonLat {
  let lon = 0;
  let lat = 0;
  const n =
    ring.length > 1 && ring[0]!.lon === ring.at(-1)!.lon && ring[0]!.lat === ring.at(-1)!.lat
      ? ring.length - 1
      : ring.length;
  for (let i = 0; i < n; i++) {
    lon += ring[i]!.lon;
    lat += ring[i]!.lat;
  }
  return { lon: lon / n, lat: lat / n };
}

/** Area of a circle in km². */
export function circleKm2(radiusM: number): number {
  return (Math.PI * radiusM * radiusM) / 1e6;
}
