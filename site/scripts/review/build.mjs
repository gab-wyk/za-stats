#!/usr/bin/env node
/**
 * Builds the review copy of the site: a version that runs inside a claude.ai artifact, so the
 * owner can click through it and leave comments. An artifact may load only its own files (no
 * OpenFreeMap, Nominatim or AWS), holds a limited number of files, and cannot serve some file
 * types, so this:
 *
 *  - builds the site with a placeholder base path and PUBLIC_REVIEW_COPY=1 (lib/review.ts), then
 *    makes every address relative, so it works wherever the artifact is served;
 *  - keeps the area pages in AREAS; every other area opens on the map from ?area=<id> (shim.js);
 *  - packs files that pages fetch (data, grids, ward and place files, raster tiles, and the
 *    offline basemap, relief and fonts from --assets) into 1 MiB chunks that shim.js serves
 *    back to fetch(), Range requests included;
 *  - writes a gazetteer for the address search.
 *
 * Usage (from site/):
 *   node scripts/review/build.mjs --assets <dir with basemap.pmtiles, terrain.pmtiles, fonts/> --out <dir>
 *   [--skip-build]  reuse dist/ from an earlier run of this script
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const site = join(here, "..", "..");
const args = Object.fromEntries(
  process.argv
    .slice(2)
    .map((a, i, all) =>
      a.startsWith("--") ? [a.slice(2), all[i + 1]?.startsWith("--") ? true : (all[i + 1] ?? true)] : [],
    )
    .filter((x) => x.length),
);
const ASSETS = args.assets;
const OUT = args.out;
if (!ASSETS || !OUT) throw new Error("usage: build.mjs --assets <dir> --out <dir> [--skip-build]");

/**
 * Area pages kept in the copy, with street detail and printable summaries: metros, townships, suburbs,
 * towns, rural, and every precinct that is nowhere on the map (its page is all there is).
 */
export const AREAS = [
  "sea-point",
  "claremont",
  "khayelitsha",
  "mitchells-plain",
  "stellenbosch",
  "bramley",
  "sandton",
  "hillbrow",
  "moroka",
  "randburg",
  "pretoria-central",
  "brooklyn",
  "mamelodi-east",
  "durban-central",
  "kugompo",
  "humewood",
  "mthatha",
  "acornhoek",
  "polokwane",
  "nelspruit",
  "kimberley",
  "weza",
  "tafalehashe",
  "koopmansfontein",
  "majola",
  "phaudi",
  "sonskyn",
  "sunrise-view",
];
const TOKEN = "__ZR__";
const LIVE = "https://gab-wyk.github.io/za-stats/";
const CHUNK = 1 << 20; // 1 MiB of bytes per pack file (1.33 MiB as base64)

const dist = join(site, "dist");
if (!args["skip-build"]) {
  rmSync(dist, { recursive: true, force: true });
  execFileSync("npx", ["astro", "build"], {
    cwd: site,
    stdio: "inherit",
    env: { ...process.env, BASE_PATH: `/${TOKEN}`, PUBLIC_REVIEW_COPY: "1", PUBLIC_GOATCOUNTER_CODE: "" },
  });
}

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

const walk = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
    d.isDirectory() ? walk(join(dir, d.name)) : [join(dir, d.name)],
  );
const all = walk(dist).map((f) => relative(dist, f).split("\\").join("/"));
const keepArea = new Set(AREAS);

/** Decide each built file: "page" (copied, rewritten), "file" (copied), "pack", or dropped. */
function classify(p) {
  const top = p.split("/")[0];
  if (top === "area") {
    const id = p.split("/")[1];
    return keepArea.has(id) ? (p.endsWith(".html") ? "page" : "pack") : null;
  }
  if (top === "station") return null; // old addresses that redirect to area pages
  if (top === "geo") return /^geo\/[\w-]+\.(json|geojson)$/.test(p) ? "pack" : null;
  if (top === "data") {
    const s = /^data\/(stations|amenities)\/([^/.]+)\./.exec(p);
    if (s) return keepArea.has(s[2]) ? "pack" : null;
    if (p === "data/places.json") return null; // geo/search.json carries the same names
    return "pack";
  }
  // Nothing reads land cover, and the copy has to stay under 256 MiB.
  if (p === "grid/land.tif") return null;
  if (["grid", "places", "wards", "tiles"].includes(top)) return top === "tiles" ? "tile" : "pack";
  if (p === "sitemap.xml" || p === "robots.txt" || p === "stats/count.js") return null;
  if (p.endsWith(".html")) return "page";
  if (/\.(json|geojson)$/.test(p)) return "pack";
  return "file";
}

// --- raster tiles (night lights, population): all of the country to z8, the kept areas beyond ---
const areas = JSON.parse(readFileSync(join(dist, "data/areas.geojson"), "utf8"));
const boxes = areas.features
  .filter((f) => keepArea.has(f.properties.id))
  .map((f) => {
    const pts = f.geometry.coordinates.flat(f.geometry.type === "Polygon" ? 1 : 2);
    const xs = pts.map((c) => c[0]);
    const ys = pts.map((c) => c[1]);
    const pad = 0.08; // ~8 km around the area
    return [Math.min(...xs) - pad, Math.min(...ys) - pad, Math.max(...xs) + pad, Math.max(...ys) + pad];
  });
const tileBox = (z, x, y) => {
  const n = 2 ** z;
  const lon = (t) => (t / n) * 360 - 180;
  const lat = (t) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * t) / n))) * 180) / Math.PI;
  return [lon(x), lat(y + 1), lon(x + 1), lat(y)];
};
const meets = (a, b) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];
function keepTile(p) {
  const t = /^tiles\/\w+\/(\d+)\/(\d+)\/(\d+)\.png$/.exec(p);
  if (!t) return true; // meta.json
  const [z, x, y] = t.slice(1).map(Number);
  return z <= 8 || boxes.some((b) => meets(b, tileBox(z, x, y)));
}

// --- copy and rewrite ---
const pages = [];
const packed = []; // [virtual path, absolute file]
let dropped = 0;
const relPrefix = (p) => "../".repeat(p.split("/").length - 1) || "./";

for (const p of all) {
  let kind = classify(p);
  if (kind === "tile") kind = keepTile(p) ? "pack" : null;
  if (!kind) {
    dropped++;
    continue;
  }
  const src = join(dist, p);
  if (kind === "pack") {
    packed.push([p, src]);
    continue;
  }
  const dest = join(OUT, p.replace(/^_astro\//, "assets/"));
  mkdirSync(dirname(dest), { recursive: true });
  if (kind === "page") {
    const rel = relPrefix(p);
    let html = readFileSync(src, "utf8").replaceAll("/_astro/", "/assets/");
    html = html
      .replace(/<meta http-equiv="content-security-policy"[^>]*>/gi, "")
      .replaceAll(`https://gab-wyk.github.io/${TOKEN}/`, LIVE)
      .replaceAll(`/${TOKEN}/`, rel)
      .replaceAll(`/${TOKEN}`, rel)
      .replaceAll(TOKEN, "za-stats"); // URL-encoded links to the live site
    html = html.replace(/<head>/i, `<head><script src="${rel}rc/shim.js"></script>`);
    if (p === "index.html")
      html = html.replace(
        /<\/title>/i,
        `</title><meta name="claude:search" content="A working copy of za-stats, a map-first site about South African areas built from official data. Search a suburb or tap the map to see what is around a spot, then open its full profile, compare two spots or list the areas of a city. Review copy.">`,
      );
    writeFileSync(dest, html);
    pages.push(p.replace(/index\.html$/, ""));
  } else if (p.endsWith(".js") || p.endsWith(".mjs")) {
    // Vite inlines the base path as a string; read the copy's real root at run time instead.
    // Vite writes it as "/base/" or `/base/`, or inside a longer template literal.
    const js = readFileSync(src, "utf8")
      .replaceAll(`"/${TOKEN}/"`, "(self.__ZROOT)")
      .replaceAll(`\`/${TOKEN}/\``, "(self.__ZROOT)")
      .replaceAll(`/${TOKEN}/`, "${self.__ZROOT}")
      .replaceAll("_astro/", "assets/");
    writeFileSync(dest, js);
  } else if (p.endsWith(".css")) {
    writeFileSync(
      dest,
      readFileSync(src, "utf8").replaceAll(`/${TOKEN}/`, relPrefix(p)).replaceAll("/_astro/", "/assets/"),
    );
  } else {
    cpSync(src, dest);
  }
}

// Leftover placeholders mean an address the rewrite missed.
const left = walk(OUT).filter((f) => /\.(html|js|css)$/.test(f) && readFileSync(f, "utf8").includes(TOKEN));
if (left.length)
  console.warn(
    "Placeholder base path left in:",
    left.map((f) => relative(OUT, f)),
  );

// --- offline basemap, relief, fonts ---
for (const f of ["basemap.pmtiles", "terrain.pmtiles"]) packed.push([`rc/${f}`, join(ASSETS, f)]);
// A plain file: the map's worker fetches it, and the worker's requests don't pass through shim.js.
mkdirSync(join(OUT, "rc"), { recursive: true });
copyFileSync(join(ASSETS, "ocean.json"), join(OUT, "rc/ocean.json"));
for (const f of walk(join(ASSETS, "fonts")))
  if (f.endsWith(".pbf"))
    packed.push([`rc/fonts/${relative(join(ASSETS, "fonts"), f).split("\\").join("/")}`, f]);

// --- gazetteer for the address search: towns and suburbs, then named places people search for ---
const gaz = [];
const csv = readFileSync(join(site, "..", "data/canonical/places.csv"), "utf8")
  .trim()
  .split("\n");
const head = csv[0].split(",");
const col = (n) => head.indexOf(n);
for (const line of csv.slice(1)) {
  const c = line.split(",");
  if (c.length !== head.length) continue;
  gaz.push([
    c[col("name")],
    +c[col("lat")],
    +c[col("lon")],
    c[col("kind")],
    1e6 + Number(c[col("population")] || 0),
  ]);
}
const { deserialize } = await import("flatgeobuf/lib/mjs/geojson.js");
const SEARCHED =
  /^(Mall|Hospital|University|College|School|Station|Park|Stadium|Attraction|Museum|Clinic|Police|Supermarket|Hotel|Golf course|Courthouse|Townhall|Library|Theatre)$/;
for await (const f of deserialize(new Uint8Array(readFileSync(join(dist, "places/osm-places.fgb"))))) {
  const { name, kind } = f.properties;
  if (name && SEARCHED.test(kind)) {
    const [lon, lat] = f.geometry.coordinates;
    gaz.push([name, +lat.toFixed(5), +lon.toFixed(5), kind.toLowerCase(), kind === "Mall" ? 5000 : 1000]);
  }
}
mkdirSync(join(OUT, "rc"), { recursive: true });
const gazFile = join(OUT, "rc", "gazetteer.tmp.json");
writeFileSync(gazFile, JSON.stringify(gaz));
packed.push(["rc/gazetteer.json", gazFile]);

// --- pack ---
// The basemap, relief and fonts first: they rarely change, so their chunks keep the same bytes from
// one build to the next and a republish only has to send the chunks after them.
// The photos last, so that adding them moves nothing else.
if (existsSync(join(ASSETS, "photo")))
  for (const f of walk(join(ASSETS, "photo")))
    packed.push([`rc/photo/${relative(join(ASSETS, "photo"), f).split("\\").join("/")}`, f]);
const still = (p) => /^rc\/(basemap|terrain)\.pmtiles$|^rc\/fonts\//.test(p);
const turn = (p) => (still(p) ? 0 : p.startsWith("rc/photo/") ? 2 : 1);
packed.sort((a, b) => turn(a[0]) - turn(b[0]));
const files = {};
let at = 0;
const bufs = [];
for (const [p, f] of packed) {
  const b = readFileSync(f);
  files[p] = [at, b.length];
  bufs.push(b);
  at += b.length;
}
const blob = Buffer.concat(bufs);
rmSync(gazFile);
mkdirSync(join(OUT, "rc/pack"), { recursive: true });
const n = Math.ceil(blob.length / CHUNK);
for (let i = 0; i < n; i++)
  // Raw bytes under a type the artifact host serves as-is (it refuses unknown extensions).
  writeFileSync(join(OUT, `rc/pack/${i}.woff2`), blob.subarray(i * CHUNK, (i + 1) * CHUNK));
const version = createHash("sha256").update(blob).digest("hex").slice(0, 12);
writeFileSync(join(OUT, "rc/pack.json"), JSON.stringify({ version, chunk: CHUNK, chunks: n, pages, files }));
cpSync(join(here, "shim.js"), join(OUT, "rc/shim.js"));

const out = walk(OUT);
const size = out.reduce((s, f) => s + statSync(f).size, 0);
console.log(
  `Review copy: ${pages.length} pages, ${Object.keys(files).length} packed files in ${n} chunks, ` +
    `${out.length} files, ${(size / 2 ** 20).toFixed(0)} MiB, ${dropped} built files left out.`,
);
if (!existsSync(join(OUT, "index.html"))) throw new Error("no index.html");
