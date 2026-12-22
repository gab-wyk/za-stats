// The Content-Security-Policy must allow every script the pages run: Base.astro's inline scripts
// are hashed in astro.config.mjs, and a missed hash silently breaks the phone menu.
import { expect, test } from "@playwright/test";

for (const path of ["", "area/sea-point/", "place/?lat=-33.9175&lon=18.387", "about/"]) {
  test(`no script on "${path || "home"}" is blocked by the CSP`, async ({ page }) => {
    const blocked: string[] = [];
    page.on("console", (m) => {
      if (m.type() === "error" && m.text().includes("Content Security Policy")) blocked.push(m.text());
    });
    await page.goto(path);
    await expect(page.locator("html")).toHaveClass(/\bjs\b/);
    expect(blocked).toEqual([]);
  });
}

test("the phone menu opens and closes", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("about/");
  const nav = page.locator(".site-header nav");
  await expect(nav).toBeHidden();
  await page.locator(".menu-btn").click();
  await expect(nav).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(nav).toBeHidden();
});
