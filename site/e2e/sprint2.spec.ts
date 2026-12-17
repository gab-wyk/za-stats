/**
 * Sprint 2 acceptance, in a real browser: A2 (a suburb search lands on its pilot page), and reports printing on
 * exactly two A4 pages.
 */
import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.route(/openfreemap|nominatim|elevation-tiles-prod/, (route) => route.abort());
});

/** Pages in a PDF: one "/Type /Page" object per page ("/Type /Pages" is the tree, not a page). */
const pdfPages = (pdf: Buffer) => (pdf.toString("latin1").match(/\/Type\s*\/Page(?![s\w])/g) ?? []).length;

test("A2: searching 'Bryanston' lands on its suburb page, which names its precinct first", async ({
  page,
}) => {
  await page.goto("./");
  const box = page.getByLabel("Type a suburb, town or street address");
  await box.fill("Bryanston");
  await expect(page.getByRole("link", { name: /Bryanston.*Suburb page/ })).toBeVisible();
  await box.press("Enter");
  await expect(page).toHaveURL(/\/suburb\/bryanston\/$/);
  const h1 = page.getByRole("heading", { level: 1 });
  await expect(h1).toHaveText("Bryanston: crime for the Randburg police area");
  const lead = (await page.locator("[data-pilot-lead]").innerText()).split(". ")[0]!;
  expect(lead).toMatch(
    /^Bryanston is in the Randburg police area, and the crime figures on this page are for the whole Randburg police area/,
  );
  // Every police area Bryanston spans is named, with its share (Red Team Sprint 2, minor 1).
  await expect(page.locator("[data-pilot-spans]")).toContainText(/Randburg police area \(\d+%\)/);
  await expect(page.locator("[data-pilot-spans]")).toContainText(/Sandton \(\d+%\)/);
  await expect(page.locator("[data-pilot-spans]")).toContainText(/Douglasdale \(\d+%\)/);
  expect(await page.title()).not.toMatch(/safe/i);
  // Something of Bryanston's own: its schools (gate applied) and nearest places.
  await expect(page.locator("[data-pilot-schools]")).toContainText(/not rated/);
  await expect(page.locator(".pilot-schools li", { hasText: "Bryanston High School" })).toBeVisible();
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", /\/suburb\/bryanston\/$/);
});

test("reports still print on exactly two A4 pages, with the new notes", async ({
  page,
  browserName,
}) => {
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
