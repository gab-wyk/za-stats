// Screenshots of the maps with the real basemap, for map design review.
// Run after `npm run build`, with `npx astro preview` serving the site:
//   node scripts/map-shots.mjs http://localhost:4321/za-stats/ ../docs/screenshots/maps
import { chromium, devices } from "@playwright/test";
import { mkdirSync } from "node:fs";

const base = process.argv[2] ?? "http://localhost:4321/za-stats/";
const out = process.argv[3] ?? "shots";
mkdirSync(out, { recursive: true });

const SHOTS = [
  // name, path, map selector, options
  ["home-national", "map/", ".zmap-explore", { hover: [0.62, 0.42] }],
  ["home-cape-town-density", "map/#by=density&area=sea-point", ".zmap-explore", {}],
  ["home-johannesburg-crime", "map/#by=rate&area=hillbrow", ".zmap-explore", {}],
  ["home-hotspots", "map/#by=cluster", ".zmap-explore", { hover: [0.7, 0.3] }],
  ["area-sea-point", "area/sea-point/", ".zmap-profile", { hover: [0.75, 0.3] }],
  ["area-soweto-people", "area/moroka/", ".zmap-profile", { shade: "pop" }],
  ["area-rural-makhanda", "area/makhanda/", ".zmap-profile", {}],
  ["home-national-dark", "map/", ".zmap-explore", { dark: true }],
  ["area-westville", "area/westville/", ".zmap-profile", {}],
  ["area-westville-zoomed", "area/westville/", ".zmap-profile", { zoomIn: 2 }],
  ["area-westville-zoomed-dark", "area/westville/", ".zmap-profile", { zoomIn: 2, dark: true }],
  ["area-westville-people", "area/westville/", ".zmap-profile", { shade: "pop" }],
  ["area-westville-street", "area/westville/", ".zmap-profile", { zoomIn: 3 }],
  ["area-sea-point-street", "area/sea-point/", ".zmap-profile", { zoomIn: 2 }],
  ["home-lights", "map/#by=lights", ".zmap-explore", { hover: [0.62, 0.42] }],
  ["home-lights-johannesburg", "map/#by=lights&area=hillbrow", ".zmap-explore", {}],
  ["home-lights-cape-town", "map/#by=lights&area=sea-point", ".zmap-explore", {}],
  ["area-westville-lights", "area/westville/", ".zmap-profile", { shade: "ntl" }],
  ["area-sea-point-phone", "area/sea-point/", ".zmap-profile", { phone: true }],
];

const browser = await chromium.launch({
  args: ["--use-gl=angle", "--use-angle=swiftshader", "--ignore-gpu-blocklist"],
});
for (const [name, path, sel, o] of SHOTS) {
  const ctx = await browser.newContext(
    o.phone
      ? { ...devices["iPhone 13"] }
      : {
          viewport: { width: 1360, height: 900 },
          deviceScaleFactor: 2,
          colorScheme: o.dark ? "dark" : "light",
        },
  );
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.log(name, "error:", e.message));
  await page.goto(base + path);
  // Since the answer-first redesign the area map sits in a folded row: open it first.
  await page.evaluate(() => document.querySelectorAll("details#sec-map").forEach((d) => (d.open = true)));
  const map = page.locator(sel);
  await map.scrollIntoViewIfNeeded();
  // Narrow maps wait for a tap on "Show the live map".
  const load = map.locator("[data-load-map]:visible");
  if (await load.count())
    await load
      .first()
      .click({ timeout: 5_000 })
      .catch(() => {}); // desktop maps load by themselves
  await page.waitForSelector(`${sel} canvas.maplibregl-canvas`, { timeout: 30_000 });
  await page.waitForTimeout(6_000); // map style and layers
  if (o.measure) await map.locator("select[data-measure]").selectOption(o.measure);
  if (o.shade) await map.locator("select[data-shade]").selectOption(o.shade);
  for (let i = 0; i < (o.zoomIn ?? 0); i++) {
    await map.getByRole("button", { name: "Zoom in" }).click();
    await page.waitForTimeout(700);
  }
  await page.waitForTimeout(8_000); // tiles, relief, fonts
  if (o.hover) {
    const box = await map.locator(".zmap-canvas").boundingBox();
    await page.mouse.move(box.x + box.width * o.hover[0], box.y + box.height * o.hover[1]);
    await page.waitForTimeout(600);
  }
  await (o.phone
    ? page.screenshot({ path: `${out}/${name}.png`, fullPage: false })
    : map.screenshot({ path: `${out}/${name}.png` }));
  console.log("saved", name);
  await ctx.close();
}
await browser.close();
