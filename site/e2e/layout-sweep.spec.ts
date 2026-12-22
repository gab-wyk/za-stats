import { existsSync, readFileSync, readdirSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { findLayoutProblems } from "./layout-check";

/**
 * The layout check (layout.spec.ts) over every built area page on a 360 px phone, and every tenth area at
 * 1280 px with its printable report: what one area's data does to a page (a long school name, a long
 * rating, a wide neighbour's label) only shows on that area. Slow, so it runs in its own CI job
 * (LAYOUT_SWEEP=1, .github/workflows/ci.yml) next to the main test run.
 */
const dist = new URL("../dist/area/", import.meta.url).pathname;
const ids = existsSync(dist)
  ? readdirSync(dist, { withFileTypes: true })
      .filter((d) => d.isDirectory() && existsSync(`${dist}${d.name}/report`))
      // Renamed areas are stubs that forward to the new page, which is swept under its own id.
      .filter((d) => !/http-equiv="refresh"/i.test(readFileSync(`${dist}${d.name}/index.html`, "utf8")))
      .map((d) => d.name)
      .sort()
  : [];

const jobs: { path: string; width: number }[] = [
  ...ids.map((id) => ({ path: `./area/${id}/?t=profile`, width: 360 })),
  ...ids.filter((_, i) => i % 10 === 0).map((id) => ({ path: `./area/${id}/`, width: 1280 })),
  ...ids.filter((_, i) => i % 10 === 5).map((id) => ({ path: `./area/${id}/report/`, width: 1280 })),
];
const CHUNK = 60;

test.beforeEach(async ({ page }) => {
  await page.route(/openfreemap|nominatim|elevation-tiles-prod|goatcounter/, (route) => route.abort());
  await page.addInitScript(() => {
    (globalThis as unknown as { __name: (f: unknown) => unknown }).__name = (f) => f;
  });
});

for (let c = 0; c * CHUNK < Math.max(jobs.length, 1); c++) {
  test(`every area page lays out cleanly, part ${c + 1}`, async ({ page }, info) => {
    test.skip(!process.env.LAYOUT_SWEEP || info.project.name !== "desktop", "Set LAYOUT_SWEEP=1 to run.");
    expect(ids.length, "Build the site first: dist/area is empty").toBeGreaterThan(1000);
    test.setTimeout(10 * 60_000);
    const failures: string[] = [];
    for (const { path, width } of jobs.slice(c * CHUNK, (c + 1) * CHUNK)) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(path);
      await page.evaluate(() => document.fonts.ready);
      if (!path.endsWith("/report/")) await expect(page.locator("#mx[data-view]")).toBeAttached();
      await page.evaluate(() => document.querySelectorAll("details").forEach((d) => (d.open = true)));
      for (const p of await page.evaluate(findLayoutProblems)) {
        failures.push(`${path} ${width}px ${p.kind}: ${p.a}${p.b ? ` × ${p.b}` : ""}`);
      }
    }
    expect(failures, failures.join("\n")).toEqual([]);
  });
}
