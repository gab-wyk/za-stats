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
const shades = ["#e4dfd3", "#d9cfbd", "#cdbfa5", "#c0ab8b", "#b39672"];
const paths = areas.features
  .filter((f) => f.geometry)
  .map((f) => {
    const g = f.geometry;
    const rings = g.type === "Polygon" ? g.coordinates : g.coordinates.flat();
    const r = f.properties.rate;
    const fill = r >= 0 ? shades[Math.min(4, Math.floor(r / 20))] : "#ece7da";
    return `<path d="${rings.map(ring).join("")}" fill="${fill}"/>`;
  })
  .join("");

const html = `<!doctype html><html><head><style>
@font-face{font-family:N;src:url(data:font/woff2;base64,${font("newsreader.woff2")}) format("woff2");font-weight:400 600}
@font-face{font-family:F;src:url(data:font/woff2;base64,${font("libre-franklin.woff2")}) format("woff2");font-weight:400 700}
html,body{margin:0;width:${W}px;height:${H}px;overflow:hidden;background:#fbfaf6;color:#1a1a17}
.card{position:relative;width:${W}px;height:${H}px;box-sizing:border-box;border-top:14px solid #1a1a17}
svg{position:absolute;inset:0}
.text{position:absolute;left:72px;top:92px;width:520px}
.brand{font:700 30px F;letter-spacing:.02em}
.brand small{font:500 20px F;color:#5f5a50;margin-left:.5rem;letter-spacing:.08em;text-transform:uppercase}
h1{font:600 64px/1.05 N;margin:46px 0 24px}
p{font:400 26px/1.35 F;color:#4f4b43;margin:0}
.foot{position:absolute;left:72px;bottom:56px;font:600 20px F;letter-spacing:.08em;text-transform:uppercase;color:#5f5a50}
</style></head><body><div class="card">
<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}"><g stroke="#fbfaf6" stroke-width=".6" stroke-linejoin="round">${paths}</g></svg>
<div class="text"><div class="brand">za-stats <small>Area profiles</small></div>
<h1>Understand any area in South Africa.</h1>
<p>Crime per resident, schools, services and the council, from official public data.</p></div>
<div class="foot">Public data · Plain words</div>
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
