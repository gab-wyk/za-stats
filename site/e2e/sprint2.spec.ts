/** Sprint 2 acceptance, in a real browser: reports print on exactly two A4 pages. */
import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.route(/openfreemap|nominatim|elevation-tiles-prod/, (route) => route.abort());
});

/** Pages in a PDF: one "/Type /Page" object per page ("/Type /Pages" is the tree, not a page). */
const pdfPages = (pdf: Buffer) => (pdf.toString("latin1").match(/\/Type\s*\/Page(?![s\w])/g) ?? []).length;

test("reports still print on exactly two A4 pages, with the new notes", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "PDF printing needs Chromium");
  // Bramley: the F1 clinic line; Point: the F2 theft-from-cars note; Rondebosch: the F4 fragile label.
  // Steenberg and Calitzdorp: the F5 "About the SA rate, but ..." words (Red Team Sprint 2, S3).
  for (const id of [
    "bramley",
    "point",
    "rondebosch",
    "sea-point",
    "douglasdale",
    "steenberg",
    "calitzdorp",
  ]) {
    await page.goto(`./area/${id}/report/`);
    await page.evaluate(() => window.dispatchEvent(new Event("beforeprint")));
    expect(pdfPages(await page.pdf({ format: "A4", printBackground: true })), id).toBe(2);
  }
});
