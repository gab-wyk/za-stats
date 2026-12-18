#!/usr/bin/env node
/**
 * Reference values for the live "Within 500 m" figures: what each figure is around a typical spot
 * where South Africans live, so a visitor can read 1 200 buildings against something.
 *
 * Draws N spots at random, weighted by the WorldPop grid (public/grid/people.tif) and kept only
 * if they fall inside a South African police area (data/canonical/areas.geojson), runs the same
 * lookups the page runs (places from public/places/osm-places.fgb over a local range server,
 * buildings and streets live from Overture's S3, the grid files from disk), and writes the 25th, 50th
 * and 75th percentile of each figure to src/lib/live/reference.json. Seeded, so a rerun with the same
 * Overture release gives the same spots.
 *
 *   node scripts/live-reference.mjs [--n 400] [--seed 20261217]
 *
 * Behind a proxy, Node's fetch needs NODE_USE_ENV_PROXY=1.
 */
import { createReadStream, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { fromFile } from "geotiff";

const arg = (name, dflt) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? Number(process.argv[i + 1]) : dflt;
};
const N = arg("n", 400);
const SEED = arg("seed", 20261217);
const RADIUS = 500;
const root = fileURLToPath(new URL("..", import.meta.url));

// Small seeded generator (mulberry32), so the sample is reproducible.
let state = SEED >>> 0;
const rand = () => {
  state = (state + 0x6d2b79f5) >>> 0;
  let t = state;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const vite = await createServer({
  root,
  server: { middlewareMode: true },
  appType: "custom",
  logLevel: "error",
});
// The OpenStreetMap places file is read by HTTP range request, as in the browser: serve public/.
const files = createHttpServer((req, res) => {
  const path = `${root}public${decodeURIComponent(new URL(req.url, "http://x").pathname)}`;
  let size;
  try {
    size = statSync(path).size;
  } catch {
    res.writeHead(404).end();
    return;
  }
  const m = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? "");
  const start = m ? Number(m[1]) : 0;
  const end = m && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  res.writeHead(m ? 206 : 200, {
    "Content-Length": end - start + 1,
    "Content-Range": `bytes ${start}-${end}/${size}`,
    "Accept-Ranges": "bytes",
  });
  createReadStream(path, { start, end }).pipe(res);
});
await new Promise((ok) => files.listen(0, "127.0.0.1", ok));
globalThis.location = { origin: `http://127.0.0.1:${files.address().port}` };
const overture = await vite.ssrLoadModule("/src/lib/live/overture.ts");
const grid = await vite.ssrLoadModule("/src/lib/live/grid.ts");

// --- South Africa's outline, as police-area polygons with bounding boxes for a quick reject.
const areas = JSON.parse(readFileSync(`${root}../data/canonical/areas.geojson`, "utf8")).features.flatMap(
  (f) => {
    const g = f.geometry;
    const polys = g?.type === "Polygon" ? [g.coordinates] : g?.type === "MultiPolygon" ? g.coordinates : [];
    return polys.map((rings) => {
      const xs = rings[0].map((p) => p[0]);
      const ys = rings[0].map((p) => p[1]);
      return { rings, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
    });
  },
);
const inRing = (ring, x, y) => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};
const inSA = (x, y) =>
  areas.some(
    (a) =>
      x >= a.box[0] &&
      x <= a.box[2] &&
      y >= a.box[1] &&
      y <= a.box[3] &&
      inRing(a.rings[0], x, y) &&
      !a.rings.slice(1).some((h) => inRing(h, x, y)),
  );

// --- Population-weighted draw over the grid.
const tifs = {};
for (const name of ["people", "land"])
  tifs[name] = await (await fromFile(`${root}public/grid/${name}.tif`)).getImage();
const [pop] = await tifs.people.readRasters({ samples: [0] });
const cum = new Float64Array(pop.length);
let total = 0;
for (let i = 0; i < pop.length; i++) cum[i] = total += pop[i] > 0 ? pop[i] : 0;
const cols = tifs.people.getWidth();
const spots = [];
while (spots.length < N) {
  const r = rand() * total;
  let lo = 0;
  let hi = cum.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] < r) lo = mid + 1;
    else hi = mid;
  }
  const lon = grid.BOUNDS.west + ((lo % cols) + rand()) * grid.CELL;
  const lat = grid.BOUNDS.north - (Math.floor(lo / cols) + rand()) * grid.CELL;
  if (inSA(lon, lat)) spots.push({ lon, lat });
}

// --- Run each lookup.
const release = await overture.latestRelease();
async function gridAt(centre) {
  const win = grid.windowFor(centre, RADIUS);
  const read = async (img) => ({
    col0: win[0],
    row0: win[1],
    width: win[2] - win[0],
    height: win[3] - win[1],
    bands: await img.readRasters({ window: win, interleave: false }),
  });
  return {
    people: grid.summarisePeople(await read(tifs.people), centre, RADIUS),
    land: grid.summariseLand(await read(tifs.land), centre, RADIUS),
  };
}
const rows = [];
let done = 0;
async function worker(queue) {
  for (let s = queue.shift(); s; s = queue.shift()) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const [o, g] = await Promise.all([overture.lookupNearby(s, RADIUS, { release }), gridAt(s)]);
        if (!o.places || !o.buildings || !o.streets) throw new Error("a theme failed");
        const land = Object.fromEntries(g.land.shares.map((x) => [x.band, x.share]));
        rows.push({
          places: o.places.total,
          buildings: o.buildings.count,
          perHectare: o.buildings.perHectare,
          medianM2: o.buildings.medianM2,
          coveredShare: o.buildings.coveredShare,
          streetKmPerKm2: o.streets.streetKmPerKm2,
          junctionsPerKm2: o.streets.junctionsPerKm2,
          footKm: o.streets.footKm,
          people: g.people.people,
          peoplePerKm2: g.people.perKm2,
          under5: g.people.under5,
          age15to24: g.people.age15to24,
          age60plus: g.people.age60plus,
          trees: land.trees,
          shrubs_grass: land.shrubs_grass,
          cropland: land.cropland,
          built: land.built,
          water_wetland: land.water_wetland,
          bare: land.bare,
        });
        break;
      } catch (e) {
        if (attempt === 2) console.warn(`skipped ${s.lat.toFixed(4)},${s.lon.toFixed(4)}: ${e.message}`);
      }
    }
    if (++done % 25 === 0) console.log(`${done}/${N}`);
  }
}
const queue = [...spots];
await Promise.all(Array.from({ length: 6 }, () => worker(queue)));

const quantile = (xs, q) => {
  const s = xs.filter((x) => x !== null && Number.isFinite(x)).sort((a, b) => a - b);
  if (!s.length) return null;
  const i = (s.length - 1) * q;
  const f = Math.floor(i);
  return s[f] + (s[Math.min(f + 1, s.length - 1)] - s[f]) * (i - f);
};
const metrics = {};
for (const key of Object.keys(rows[0])) {
  const xs = rows.map((r) => r[key]);
  metrics[key] = {
    p25: quantile(xs, 0.25),
    p50: quantile(xs, 0.5),
    p75: quantile(xs, 0.75),
    n: xs.filter((x) => x !== null && Number.isFinite(x)).length,
  };
}
const out = {
  built: new Date().toISOString().slice(0, 10),
  overtureRelease: release,
  radiusM: RADIUS,
  spots: rows.length,
  seed: SEED,
  method:
    "Spots drawn at random, weighted by the WorldPop population grid and kept inside South African police areas; each figure computed exactly as on the page.",
  metrics,
};
writeFileSync(`${root}src/lib/live/reference.json`, JSON.stringify(out, null, 2) + "\n");
console.log(`wrote reference.json from ${rows.length} spots`);
await vite.close();
files.close();
