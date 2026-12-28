/**
 * Round 3 acceptance, in a real browser: the murder estimate beside few cases is
 * labelled (F9), on the map and in print.
 */
import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.route(/openfreemap|nominatim|elevation-tiles-prod/, (route) => route.abort());
});

test("F9: Hamburg's 0 murders read as a count with plain words, never a rank or a ratio", async ({
  page,
}) => {
  await page.goto("./area/hamburg/?t=profile");
  const panel = page.locator('.mx-view[data-v="profile"]');
  const row = panel.locator(".mx-ratios > li", { hasText: /^Murder/ });
  await expect(row).toContainText("Too few to compare", { timeout: 15_000 });
  await expect(row).toContainText("0 cases");
  await expect(row).not.toContainText(/×|%/);
  await page.goto("./area/hamburg/?t=crime");
  const topic = page.locator('.mx-view[data-v="topic"]');
  await expect(topic.locator(".mx-ratios > li", { hasText: /^Murder/ })).toContainText("Too few to compare", {
    timeout: 15_000,
  });
});

const pdfPages = (pdf: Buffer) => (pdf.toString("latin1").match(/\/Type\s*\/Page(?![s\w])/g) ?? []).length;

test("reports with the longer F9 notes still print on exactly two A4 pages", async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "PDF printing needs Chromium");
  // Hamburg, Fraserburg and Van Reenen: 0, 4 and 3 murders, each "too few to compare".
  const ids = ["hamburg", "fraserburg", "van-reenen"];
  for (const id of ids) {
    await page.goto(`./area/${id}/report/`);
    await page.evaluate(() => window.dispatchEvent(new Event("beforeprint")));
    expect(pdfPages(await page.pdf({ format: "A4", printBackground: true })), id).toBe(2);
  }
});
