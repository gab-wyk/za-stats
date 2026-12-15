/**
 * Per-area share pictures. After `astro build`, photographs every dist/area/<id>/share/ page
 * (1200 × 630) to dist/area/<id>/og.jpg and removes the share pages, which are not for people.
 * Area pages point their og:image at og.jpg when the build ran with PUBLIC_AREA_CARDS=1.
 * Usage: node scripts/og-cards.mjs   (needs Playwright's Chromium)
 */
import { createServer } from "node:http";
import { readFile, readdir, rm, stat } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { chromium } from "@playwright/test";

const DIST = new URL("../dist/", import.meta.url).pathname;
const base = (process.env.BASE_PATH ?? "/za-stats").replace(/\/$/, "");
const TYPES = {
  ".html": "text/html",
  ".css": "text/css",
  ".js": "text/javascript",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".json": "application/json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
};

const server = createServer(async (req, res) => {
  let path = decodeURIComponent((req.url ?? "/").split("?")[0]);
  if (path.startsWith(base)) path = path.slice(base.length) || "/";
  let file = normalize(join(DIST, path));
  if (!file.startsWith(DIST)) return res.writeHead(403).end();
  try {
    if ((await stat(file)).isDirectory()) file = join(file, "index.html");
    res.writeHead(200, { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream" });
    res.end(await readFile(file));
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;

const ids = (await readdir(join(DIST, "area"), { withFileTypes: true }))
  .filter((d) => d.isDirectory())
  .map((d) => d.name)
  .filter((id) => id.length > 0);
// CHROMIUM_PATH: use an already installed browser instead of Playwright's own download.
const browser = await chromium.launch(
  process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {},
);
const ctx = await browser.newContext({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
let done = 0;
const queue = [...ids];
await Promise.all(
  Array.from({ length: 6 }, async () => {
    const page = await ctx.newPage();
    for (let id = queue.shift(); id; id = queue.shift()) {
      const share = join(DIST, "area", id, "share");
      try {
        await stat(join(share, "index.html"));
      } catch {
        continue; // a redirect stub for a renamed area
      }
      await page.goto(`http://127.0.0.1:${port}${base}/area/${encodeURIComponent(id)}/share/`, {
        waitUntil: "load",
      });
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: join(DIST, "area", id, "og.jpg"), type: "jpeg", quality: 82 });
      await rm(share, { recursive: true, force: true });
      done++;
    }
    await page.close();
  }),
);
await browser.close();
server.close();
console.log(`Share pictures: ${done} areas`);
