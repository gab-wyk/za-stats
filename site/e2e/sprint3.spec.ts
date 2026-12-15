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
  await expect(page.locator("#finder-status")).not.toContainText("business");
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

const pdfPages = (pdf: Buffer) => (pdf.toString("latin1").match(/\/Type\s*\/Page(?![s\w])/g) ?? []).length;

test("reports with the longer F9 notes still print on exactly two A4 pages, branded or not", async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "PDF printing needs Chromium");
  // Hamburg: "murder 0 cases (province-weighted estimate 1,0×)"; Fraserburg and Van Reenen: "murder est." words
  // and the verdict's "an estimated ... leans on the province's rate".
  const ids = ["hamburg", "fraserburg", "van-reenen"];
  for (const id of ids) {
    await page.goto(`./area/${id}/report/`);
    await page.evaluate(() => window.dispatchEvent(new Event("beforeprint")));
    expect(pdfPages(await page.pdf({ format: "A4", printBackground: true })), `${id} unbranded`).toBe(2);
  }
  await page.addInitScript(() =>
    localStorage.setItem(
      "zastats-agent",
      JSON.stringify({
        name: "Pieter Vandermerwe-Testagent",
        agency: "Kliprivier Testhuis Eiendomme",
        phone: "082 555 0199",
      }),
    ),
  );
  for (const id of ids) {
    await page.goto(`./area/${id}/report/`);
    await expect(page.locator("[data-agent-line]").first()).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new Event("beforeprint")));
    expect(pdfPages(await page.pdf({ format: "A4", printBackground: true })), `${id} branded`).toBe(2);
  }
  // A pack of three back-filled business districts.
  await page.goto("./pack/?ids=sandton,bramley,brooklyn");
  await expect(page.locator("[data-agent-line]").first()).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event("beforeprint")));
  expect(pdfPages(await page.pdf({ format: "A4", printBackground: true })), "pack").toBe(2);
});
