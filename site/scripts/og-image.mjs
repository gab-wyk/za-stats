// Renders the site's share card, public/og.png (1200x630), with a headless Chromium.
// Re-run after a design change:  CHROME_PATH=/path/to/chrome node scripts/og-image.mjs
// (needs site/public/data from the pipeline for the area outlines).
import { readFileSync } from "node:fs";
import { chromium } from "@playwright/test";

const W = 1200;
const H = 630;
const areas = JSON.parse(readFileSync(new URL("../public/data/areas.geojson", import.meta.url), "utf-8"));
const font = (f) => readFileSync(new URL(`../public/fonts/${f}`, import.meta.url)).toString("base64");

// South Africa, projected into a box on the right of the card.
const [x0, y0, x1, y1] = [16.4, -34.9, 32.95, -22.1];
const k = Math.cos((-28.5 * Math.PI) / 180);
const box = { left: 560, top: 40, w: 600, h: 550 };
const s = Math.min(box.w / ((x1 - x0) * k), box.h / (y1 - y0));
const ox = box.left + (box.w - (x1 - x0) * k * s) / 2;
const oy = box.top + (box.h - (y1 - y0) * s) / 2;
const P = ([x, y]) => [ox + (x - x0) * k * s, oy + (y1 - y) * s];
const ring = (r) => {
  const pts = [];
  let last = null;
  for (const c of r) {
    const [x, y] = P(c);
    if (last && Math.abs(x - last[0]) < 1 && Math.abs(y - last[1]) < 1) continue;
    pts.push(`${x.toFixed(1)} ${y.toFixed(1)}`);
    last = [x, y];
  }
  return pts.length > 2 ? `M${pts.join("L")}Z` : "";
};
const shades = ["#e6e6e6", "#c4c4c4", "#9b9b9b", "#6b6b6b", "#3f3f3f"]; // the grey ramp in system.css
const logo = readFileSync(new URL("../public/favicon.svg", import.meta.url), "utf-8");
const paths = areas.features
  .filter((f) => f.geometry)
  .map((f) => {
    const g = f.geometry;
    const rings = g.type === "Polygon" ? g.coordinates : g.coordinates.flat();
    const r = f.properties.rate;
    const fill = r >= 0 ? shades[Math.min(4, Math.floor(r / 20))] : "#f1f1f1";
    return `<path d="${rings.map(ring).join("")}" fill="${fill}"/>`;
  })
  .join("");

const html = `<!doctype html><html><head><style>
@font-face{font-family:F;src:url(data:font/woff2;base64,${font("libre-franklin.woff2")}) format("woff2");font-weight:400 700}
html,body{margin:0;width:${W}px;height:${H}px;overflow:hidden;background:#fff;color:#141414;font-family:F}
.card{position:relative;width:${W}px;height:${H}px}
.map{position:absolute;inset:0}
.text{position:absolute;left:72px;top:72px;width:500px}
.brand{display:flex;align-items:center;gap:14px;font-weight:600;font-size:34px}
.brand svg{width:48px;height:48px}
h1{font-weight:600;font-size:60px;line-height:1.08;letter-spacing:-.01em;margin:64px 0 24px}
p{font-size:26px;line-height:1.4;color:#595959;margin:0}
</style></head><body><div class="card">
<svg class="map" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}"><g stroke="#fff" stroke-width=".6" stroke-linejoin="round">${paths}</g></svg>
<div class="text"><div class="brand">${logo} za-stats</div>
<h1>Understand any area in South Africa.</h1>
<p>Crime per resident, schools, services and the council, from official public data.</p></div>
</div></body></html>`;

const browser = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
);
const page = await browser.newPage({ viewport: { width: W, height: H } });
await page.setContent(html, { waitUntil: "load" });
await page.evaluate(() => document.fonts.ready);
await page.screenshot({ path: new URL("../public/og.png", import.meta.url).pathname, type: "png" });
await browser.close();
console.log("wrote public/og.png");
