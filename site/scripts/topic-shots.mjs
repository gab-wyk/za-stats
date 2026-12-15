// Screenshots of each topic on a few area pages (topic map + charts), with the
// real basemap, for design review. Run after `npm run build`, with
// `npx astro preview` serving the site:
//   node scripts/topic-shots.mjs http://localhost:4321/za-stats/ ../docs/screenshots/topics
import { chromium, devices } from "@playwright/test";
import { mkdirSync } from "node:fs";

const base = process.argv[2] ?? "http://localhost:4321/za-stats/";
const out = process.argv[3] ?? "shots";
mkdirSync(out, { recursive: true });

const AREAS = ["sea-point", "moroka", "acornhoek"];
const browser = await chromium.launch({
  args: ["--use-gl=angle", "--use-angle=swiftshader", "--ignore-gpu-blocklist"],
});

async function shoot(ctxOpts, suffix) {
  for (const id of AREAS) {
    const ctx = await browser.newContext(ctxOpts);
    const page = await ctx.newPage();
    page.on("pageerror", (e) => console.log(id, "error:", e.message));
    await page.goto(`${base}area/${id}/`);
    const topics = page.locator("section.topic");
    const n = await topics.count();
    for (let i = 0; i < n; i++) {
      const t = topics.nth(i);
      await t.scrollIntoViewIfNeeded();
      if (await t.locator(".tmap-canvas").count()) {
        await t
          .locator(".tmap-canvas canvas.maplibregl-canvas")
          .waitFor({ timeout: 30_000 })
          .catch(() => {});
        await page.waitForTimeout(9_000); // style, tiles, relief, fonts
      }
      const key = (await t.getAttribute("aria-labelledby"))?.replace(/^h-/, "") ?? String(i);
      await t.screenshot({ path: `${out}/${id}-${String(i + 1).padStart(2, "0")}-${key}${suffix}.png` });
      console.log("shot", id, key, suffix);
    }
    await ctx.close();
  }
}

await shoot({ viewport: { width: 1360, height: 900 }, deviceScaleFactor: 2 }, "");
await shoot({ ...devices["iPhone 13"] }, "-phone");
await browser.close();
