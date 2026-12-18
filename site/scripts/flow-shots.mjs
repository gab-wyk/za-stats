// Screenshots of the map-first pages (home, one spot, two spots) with the real basemap, at the
// widths the layout checks use, for review by eye. Run after `npm run build`, with
// `npx astro preview` serving the site:
//   node scripts/flow-shots.mjs http://localhost:4321/za-stats/ ../docs/screenshots/map-first
import { chromium } from "@playwright/test";
import { mkdirSync } from "node:fs";

const base = process.argv[2] ?? "http://localhost:4321/za-stats/";
const out = process.argv[3] ?? "shots";
mkdirSync(out, { recursive: true });

const A = "lat=-33.9175&lon=18.387&label=Regent%20Road%2C%20Sea%20Point";
const B = "lat2=-33.9806&lon2=18.4653&label2=Main%20Road%2C%20Claremont";
const PAGES = [
  ["home", ""],
  ["spot", `place/?${A}`],
  ["spot-soweto", "place/?lat=-26.238&lon=27.908&label=Vilakazi%20Street%2C%20Soweto"],
  ["two-spots", `spots/?${A}&${B}`],
];
const WIDTHS = [360, 768, 1280, 1800];

const browser = await chromium.launch({
  args: ["--use-gl=angle", "--use-angle=swiftshader", "--ignore-gpu-blocklist"],
});
for (const width of WIDTHS) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.log(width, "error:", e.message));
  for (const [name, path] of PAGES) {
    await page.goto(base + path);
    await page.waitForSelector("canvas.maplibregl-canvas", { timeout: 30_000 });
    await page.waitForTimeout(14_000); // style, tiles, fonts and the live places lookup
    await page.screenshot({ path: `${out}/${name}-${width}.png` });
    if (name !== "home") await page.screenshot({ path: `${out}/${name}-${width}-full.png`, fullPage: true });
    console.log("saved", name, width);
  }
  await ctx.close();
}
await browser.close();
