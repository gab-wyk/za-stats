// Screenshots of the map app with the real basemap, for the LinkedIn carousels.
// Run after `npm run build`, with `npx astro preview` serving the site:
//   node scripts/linkedin-shots.mjs http://localhost:4321/za-stats/ ../docs/screenshots/linkedin
import { chromium, devices } from "@playwright/test";
import { mkdirSync } from "node:fs";

const base = process.argv[2] ?? "http://localhost:4321/za-stats/";
const out = process.argv[3] ?? "shots";
mkdirSync(out, { recursive: true });

const SP = "lat=-33.9175&lon=18.387&label=Regent%20Road%2C%20Sea%20Point";
const SOW = "lat=-26.238&lon=27.908&label=Vilakazi%20Street%2C%20Soweto";
const HOU = "lat=-26.1585&lon=28.0605&label=Houghton%20Drive%2C%20Houghton";
const SHOTS = [
  ["start", ""],
  ["spot-sea-point", `?${SP}`],
  ["spot-soweto", `?${SOW}`],
  ["spot-houghton", `?${HOU}`],
  ["crime-sea-point", `?${SP}&t=crime`],
  ["around-sea-point", `?${SP}&t=around`],
  ["schools-soweto", `?${SOW}&t=schools`],
  ["profile-sea-point", `?${SP}&t=profile`],
  ["two-spots", `?${SP}&lat2=-33.9806&lon2=18.4653&label2=Main%20Road%2C%20Claremont`],
  ["all-areas", "?all=1"],
  ["group-johannesburg", "?g=johannesburg"],
  ["compare-layer", "?layer=compare"],
];
const SIZES = [
  ["desktop", { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 }],
  ["phone", { ...devices["iPhone 13"] }],
];

const browser = await chromium.launch({
  args: ["--use-gl=angle", "--use-angle=swiftshader", "--ignore-gpu-blocklist"],
});
for (const [size, opts] of SIZES) {
  const ctx = await browser.newContext(opts);
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.log(size, "error:", e.message));
  for (const [name, q] of SHOTS) {
    try {
      await page.goto(base + q);
      await page.waitForSelector("canvas.maplibregl-canvas", { timeout: 30_000 });
      await page.waitForTimeout(15_000); // style, tiles, fonts, live routes and places
      await page.screenshot({ path: `${out}/${name}-${size}.png` });
      console.log("saved", name, size);
    } catch (e) {
      console.log("failed", name, size, e.message);
    }
  }
  await ctx.close();
}
await browser.close();
