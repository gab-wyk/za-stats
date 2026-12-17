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

test("nothing overlaps or overflows at any width", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Widths are set below; one browser is enough.");
  const failures: string[] = [];
  for (const width of [360, 768, 1280, 1800]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(PAGE);
    await page.locator("[data-live-nearby]").scrollIntoViewIfNeeded();
    await expect(page.locator('[data-ln="credit"]')).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    for (const p of await page.evaluate(findLayoutProblems)) {
      failures.push(`${width}px ${p.kind}: ${p.a}${p.b ? ` × ${p.b}` : ""}`);
    }
  }
  expect(failures, failures.join("\n")).toEqual([]);
});
