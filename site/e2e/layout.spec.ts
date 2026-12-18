import { expect, test } from "@playwright/test";
import { findLayoutProblems } from "./layout-check";

/**
 * No text drawn over other text or a control, and nothing wider than the screen, on every page type at the
 * widths people use: a small phone, a tablet, a laptop and a wide desktop. Folded sections are opened first,
 * so what a visitor sees after a tap is checked too. A failure lists each clash by element and text.
 */
const WIDTHS = [360, 768, 1280, 1800];

export const LAYOUT_PAGES = [
  "./",
  "./rankings/",
  "./rankings/east-london/",
  "./rankings/johannesburg/",
  "./rankings/gauteng/",
  "./area/sea-point/",
  "./area/moroka/",
  "./area/weza/", // SAPS publishes nothing for it
  "./area/hamburg/", // 0 murders
  "./area/steve-vukile-tshwete/", // a long name
  "./area/sea-point/report/",
  "./area/weza/report/",
  "./area/sea-point/embed/",
  "./suburb/bryanston/",
  "./province/",
  "./province/gauteng/",
  "./compare/",
  "./compare/?ids=sea-point,moroka,weza",
  "./finder/",
  "./rankings/cape-town/?murder=20&matric=80",
  "./map/",
  "./place/",
  "./place/?lat=-33.9175&lon=18.387&label=Regent%20Road%2C%20Sea%20Point",
  "./spots/?lat=-33.9175&lon=18.387&label=Regent%20Road%2C%20Sea%20Point&lat2=-33.9806&lon2=18.4653&label2=Main%20Road%2C%20Claremont",
  "./analysis/",
  "./about/",
  "./licences/",
  "./privacy/",
  "./corrections/",
  "./404.html",
];

test.beforeEach(async ({ page }) => {
  await page.route(/openfreemap|nominatim|elevation-tiles-prod|goatcounter/, (route) => route.abort());
  // Bundlers may wrap the checker's inner functions in __name(); give the page a no-op one.
  await page.addInitScript(() => {
    (globalThis as unknown as { __name: (f: unknown) => unknown }).__name = (f) => f;
  });
});

for (const path of LAYOUT_PAGES) {
  test(`nothing overlaps or overflows on ${path}`, async ({ page }, info) => {
    test.skip(info.project.name !== "desktop", "Widths are set below; one browser is enough.");
    const failures: string[] = [];
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(path);
      await page.evaluate(() => document.fonts.ready);
      await page.evaluate(() => document.querySelectorAll("details").forEach((d) => (d.open = true)));
      await page.waitForTimeout(150);
      for (const p of await page.evaluate(findLayoutProblems)) {
        failures.push(`${width}px ${p.kind}: ${p.a}${p.b ? ` × ${p.b}` : ""}`);
      }
    }
    expect(failures, failures.join("\n")).toEqual([]);
  });
}
