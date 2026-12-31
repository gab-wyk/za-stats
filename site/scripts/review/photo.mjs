#!/usr/bin/env node
/**
 * Aerial photos for the review copy, which may not load them from their own server: the country from
 * afar, and up close only the example spots on the start panel, to stay under the copy's 256 MiB.
 * A few hundred tiles, a few at a time: the server is run by volunteers.
 *
 *   node scripts/review/photo.mjs <assets dir>    writes <assets dir>/photo/{z}/{x}/{y}.jpg
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const out = join(process.argv[2], "photo");
const SPOTS = [
  [-33.91722, 18.39222], // Sea Point
  [-26.22278, 27.89], // Soweto
  [-29.73, 31.08278], // Umhlanga Rocks
  [-31.58959, 28.78777], // Mthatha
];
/** How far around a spot each zoom reaches, in metres. */
const REACH = {
  9: 40000,
  10: 25000,
  11: 14000,
  12: 8000,
  13: 4500,
  14: 2500,
  15: 1500,
  16: 1000,
  17: 650,
  18: 350,
};

const at = (lat, lon, z) => {
  const n = 2 ** z;
  const s = Math.asinh(Math.tan((lat * Math.PI) / 180));
  return [Math.floor(((lon + 180) / 360) * n), Math.floor(((1 - s / Math.PI) / 2) * n)];
};
const want = new Set();
const box = (z, n, w, s, e) => {
  const [x0, y0] = at(n, w, z);
  const [x1, y1] = at(s, e, z);
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) want.add(`${z}/${x}/${y}`);
};
for (let z = 0; z <= 8; z++) box(z, -22.05, 16.3, -34.95, 33);
for (const [lat, lon] of SPOTS)
  for (const [z, m] of Object.entries(REACH)) {
    const dy = m / 111000;
    const dx = dy / Math.cos((lat * Math.PI) / 180);
    box(Number(z), lat + dy, lon - dx, lat - dy, lon + dx);
  }

const queue = [...want].filter((t) => !existsSync(join(out, `${t}.jpg`)));
let bytes = 0;
await Promise.all(
  Array.from({ length: 4 }, async () => {
    for (let t = queue.pop(); t; t = queue.pop()) {
      const r = await fetch(`https://aerial.openstreetmap.org.za/ngi-aerial/${t}.jpg`);
      if (r.status === 204) continue;
      if (!r.ok) throw new Error(`${t}: HTTP ${r.status}`);
      const b = Buffer.from(await r.arrayBuffer());
      mkdirSync(dirname(join(out, t)), { recursive: true });
      writeFileSync(join(out, `${t}.jpg`), b);
      bytes += b.length;
    }
  }),
);
console.log(`${want.size} tiles wanted, ${(bytes / 2 ** 20).toFixed(1)} MiB fetched`);
