/**
 * Round 3 acceptance, in a real browser: lived-in business districts in the area tables with their visitor
 * caveat (judge Sprint 2, next step), and the murder estimate beside few cases labelled (F9).
 */
import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.route(/openfreemap|nominatim|elevation-tiles-prod/, (route) => route.abort());
});

test("A4: the Johannesburg table lists Sandton, Bramley and Randburg, each with the visitor note", async ({
  page,
}) => {
  await page.goto("./rankings/johannesburg/");
  for (const name of ["Sandton", "Bramley", "Randburg"]) {
    const row = page.locator("table.area-table tbody tr", {
      has: page.locator("th a", { hasText: new RegExp(`^${name}$`) }),
    });
    await expect(row).toHaveCount(1);
    await expect(row.locator(".row-flag")).toContainText(/per resident reads? high/);
  }
});

test("F9: Hamburg's 0 murders read as a count with plain words everywhere on the page", async ({ page }) => {
  await page.goto("./area/hamburg/");
  const body = await page.locator("main").innerText();
  expect(body).not.toMatch(/murder [0-4] cases? \([\d\s,]+×\)/);
  expect(body).toMatch(/murder 0 cases \(too few cases to compare reliably\)/);
  // The key figure: no "Worse than 70% of areas" beside 0 murders (Red Team round 3, S2).
  const kf = page.locator(".key-figs li", { has: page.locator(".kf-label", { hasText: /^Murders in / }) });
  await expect(kf).toContainText("Too few cases to compare reliably with other areas");
  await expect(kf).not.toContainText(/than \d+% of areas/);
  // The ratio chart: no "Murder ≈1×" bar.
  const bar = page.locator(".rb li", { has: page.locator(".rb-label", { hasText: /^Murder$/ }) });
  await expect(bar).toContainText("0 cases: too few cases to compare reliably");
  await expect(bar).not.toContainText("×");
});

const pdfPages = (pdf: Buffer) => (pdf.toString("latin1").match(/\/Type\s*\/Page(?![s\w])/g) ?? []).length;

test("reports with the longer F9 notes still print on exactly two A4 pages", async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "PDF printing needs Chromium");
  // Hamburg, Fraserburg and Van Reenen: 0, 4 and 3 murders, each "too few cases to compare reliably".
  const ids = ["hamburg", "fraserburg", "van-reenen"];
  for (const id of ids) {
    await page.goto(`./area/${id}/report/`);
    await page.evaluate(() => window.dispatchEvent(new Event("beforeprint")));
    expect(pdfPages(await page.pdf({ format: "A4", printBackground: true })), id).toBe(2);
  }
});

test("J2: Hamburg's analysis section gives no murder rank, ratio or smoothed rate from 0 to 4 cases", async ({
  page,
}) => {
  await page.goto("./area/hamburg/");
  const section = page.locator("section.analysis");
  await expect(section).not.toContainText(/\d+ of \d+ on murder/);
  const exp = section.locator(".exp-row", { has: page.locator("span", { hasText: /^Murder$/ }) });
  await expect(exp).toContainText("0 cases: too few cases to compare reliably");
  await expect(exp).not.toContainText("×");
  const vr = section.locator("tr", { has: page.locator("a", { hasText: /^Van Reenen$/ }) });
  await expect(vr).toContainText("too few cases to compare reliably");
  await expect(vr).not.toContainText("55,4");
});
