/**
 * Round 3 acceptance, in a real browser: lived-in business districts back in the area finder with their visitor
 * caveat (judge Sprint 2, next step), the murder estimate beside few cases labelled (F9), and refused agent
 * details neither printed nor kept (F8 and follow-up 4).
 */
import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.route(/openfreemap|nominatim|elevation-tiles-prod/, (route) => route.abort());
});

test("A4: the finder lists Sandton, Bramley and Randburg, each with the visitor caveat beside it", async ({
  page,
}) => {
  await page.goto(`./finder/?in=${encodeURIComponent("metro:Johannesburg District")}&amenities=3`);
  await expect(page.locator("#finder-status")).toContainText(/out of \d+ areas/);
  for (const name of ["Sandton", "Bramley", "Randburg"]) {
    const row = page.locator("#finder-results li", {
      has: page.locator("strong", { hasText: new RegExp(`^${name}$`) }),
    });
    await expect(row).toHaveCount(1);
    await expect(row.locator("[data-visitor]")).toContainText(
      "far more people work, shop or travel through it than live in it",
    );
  }
  await expect(page.locator("#finder-status")).toContainText(/a harbour or airport/);
});

test("F9: Hamburg's murder line says its ratio is a province-weighted estimate", async ({ page }) => {
  await page.goto("./area/hamburg/");
  const body = await page.locator("main").innerText();
  expect(body).not.toMatch(/murder [0-4] cases? \([\d\s,]+×\)/);
  expect(body).toMatch(/murder \d cases? \(province-weighted estimate [\d\s,]+×\)/);
});

test("F8: refused agent details are removed on load, and a typed one prints nothing", async ({ page }) => {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem("seeded")) {
      sessionStorage.setItem("seeded", "1");
      localStorage.setItem(
        "zastats-agent",
        JSON.stringify({ name: "Sandton SAPS Crime Intelligence", agency: "", phone: "10111" }),
      );
    }
  });
  await page.goto("./area/douglasdale/report/");
  await expect.poll(() => page.evaluate(() => localStorage.getItem("zastats-agent"))).toBeNull();
  const panel = page.locator("[data-agent-panel]");
  if ((await panel.count()) === 0) return; // branding off: nothing to type into
  await panel.locator("summary").click();
  await panel.locator('[data-agent-field="name"]').fill("Thandi Nkosi");
  await panel.locator('[data-agent-field="agency"]').fill("SafeHomes Realty");
  await expect(panel.locator("[data-agent-error]")).toBeVisible();
  await expect(page.locator("[data-agent-line]:not([hidden])")).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("zastats-agent"))).toBeNull();
});
