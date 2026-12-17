import { existsSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { findLayoutProblems } from "./layout-check";

/**
 * The live "within 500 m" section (components/LiveNearby.astro) on its preview page, which is built only
 * with ZASTATS_LAB=1 (CI sets it). ?fixture=1 feeds it a recorded Overture lookup, so these tests never
 * reach S3; reading Overture itself is covered by tests/live.test.ts on recorded tiles.
 */
const built = existsSync(new URL("../dist/lab/nearby/index.html", import.meta.url));
const PAGE = "./lab/nearby/?fixture=1";

test.beforeEach(async ({ page }) => {
  test.skip(!built, "Build with ZASTATS_LAB=1 to include the preview page.");
  await page.route(/openfreemap|nominatim|elevation-tiles-prod|goatcounter|overturemaps/, (route) =>
    route.abort(),
  );
  await page.addInitScript(() => {
    (globalThis as unknown as { __name: (f: unknown) => unknown }).__name = (f) => f;
  });
});

test("shows the recorded figures with their source, and no verdict words", async ({ page }) => {
  await page.goto(PAGE);
  const section = page.locator("[data-live-nearby]");
  await section.scrollIntoViewIfNeeded();
  await expect(page.locator('[data-ln="credit"]')).toBeVisible();
  await expect(page.locator('[data-ln="places-total"]')).toHaveText("416");
  await expect(page.locator('[data-ln="b-count"]')).toHaveText("676");
  await expect(page.locator('[data-ln="p-total"]')).toHaveText(/^6\s000$/);
  await expect(page.locator('[data-ln="l-shares"] li')).toHaveCount(5);
  await expect(page.locator('[data-ln="places-near"] li')).toHaveCount(8);
  await expect(page.locator('[data-ln="credit"]')).toContainText("Overture Maps Foundation");
  await expect(page.locator('[data-ln="credit"]')).toContainText("Dec 2026");
  const text = (await section.innerText()).toLowerCase();
  for (const word of ["walkable", "lively", "leafy", "vibrant", "score", "rating", "safe"])
    expect(text, `verdict word "${word}"`).not.toContain(word);
});

test("switches the circle to 1 km", async ({ page }) => {
  await page.goto(PAGE);
  await page.locator("[data-live-nearby]").scrollIntoViewIfNeeded();
  await expect(page.locator('[data-ln="credit"]')).toBeVisible();
  await page.getByRole("button", { name: "1 km" }).click();
  await expect(page.getByRole("button", { name: "1 km" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#live-nearby-h")).toHaveText("Within 1 km of this spot");
});

test("shows how the ward voted in each election, figures only", async ({ page }) => {
  await page.goto(PAGE);
  const section = page.locator("[data-ward-at-spot]");
  await section.scrollIntoViewIfNeeded();
  await expect(page.locator('[data-wd="credit"]')).toBeVisible();
  const cards = section.locator(".wd-card");
  await expect(cards).toHaveCount(3);
  await expect(cards.nth(0)).toContainText("2026 local election");
  await expect(cards.nth(0)).toContainText("Ward 54, City of Cape Town");
  await expect(cards.nth(0).locator('[data-fact="winner"]')).toContainText("Democratic Alliance");
  await expect(cards.nth(1)).toContainText("2024 national election");
  await expect(cards.nth(1)).toContainText("2021 outline");
  await expect(cards.nth(1).locator('[data-fact="winner"]')).toHaveCount(0);
  await expect(cards.nth(2)).toContainText("2021 local election");
  const text = (await section.innerText()).toLowerCase();
  for (const word of ["stronghold", "swing", "safe seat", "score", "rating", "best", "worst"])
    expect(text, `verdict word "${word}"`).not.toContain(word);
});

test("finds the ward by range-reading the site's own ward files", async ({ page }) => {
  await page.goto("./lab/nearby/?lat=-33.9175&lon=18.387");
  const section = page.locator("[data-ward-at-spot]");
  await section.scrollIntoViewIfNeeded();
  await expect(page.locator('[data-wd="credit"]')).toBeVisible({ timeout: 20_000 });
  await expect(section.locator(".wd-card").nth(0)).toContainText("Ward 54, City of Cape Town");
  await expect(section.locator(".wd-card").nth(1)).toContainText("IEC ward 19100054");
});

test("nothing overlaps or overflows at any width", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Widths are set below; one browser is enough.");
  const failures: string[] = [];
  for (const width of [360, 768, 1280, 1800]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(PAGE);
    await page.locator("[data-live-nearby]").scrollIntoViewIfNeeded();
    await expect(page.locator('[data-ln="credit"]')).toBeVisible();
    await page.locator("[data-ward-at-spot]").scrollIntoViewIfNeeded();
    await expect(page.locator('[data-wd="credit"]')).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    for (const p of await page.evaluate(findLayoutProblems)) {
      failures.push(`${width}px ${p.kind}: ${p.a}${p.b ? ` × ${p.b}` : ""}`);
    }
  }
  expect(failures, failures.join("\n")).toEqual([]);
});
