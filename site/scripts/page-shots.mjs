// Full-page screenshots of every content page type at the four layout-check widths, for review by
// eye before merge. Folded rows are opened so their cards show. Run after `npm run build`, with
// `npx astro preview` serving the site:
//   node scripts/page-shots.mjs http://localhost:4321/za-stats/ ../docs/screenshots/pages
import { chromium } from "@playwright/test";
import { mkdirSync } from "node:fs";

const base = process.argv[2] ?? "http://localhost:4321/za-stats/";
const out = process.argv[3] ?? "shots";
mkdirSync(out, { recursive: true });

const PAGES = [
  ["area-sea-point", "area/sea-point/"],
  ["area-umlazi", "area/umlazi/"],
  ["report-sea-point", "area/sea-point/report/"],
  ["compare", "compare/?ids=sea-point,claremont"],
  ["province", "province/western-cape/"],
  ["rankings", "rankings/"],
  ["analysis", "analysis/"],
  ["licences", "licences/"],
  ["about", "about/"],
  ["corrections", "corrections/"],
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
    const res = await page.goto(base + path);
    if (!res || !res.ok()) {
      console.log("missing", name, res?.status());
      continue;
    }
    await page.evaluate(() => document.querySelectorAll("details").forEach((d) => (d.open = true)));
    await page.waitForTimeout(4_000);
    await page.screenshot({ path: `${out}/${name}-${width}.png`, fullPage: true });
    console.log("saved", name, width);
  }
  await ctx.close();
}
await browser.close();
