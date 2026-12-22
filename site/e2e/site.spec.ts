import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

// Third-party services are not part of these tests.
test.beforeEach(async ({ page }) => {
  await page.route(/openfreemap|nominatim|elevation-tiles-prod/, (route) => route.abort());
});

test("national analysis page renders its charts and tables", async ({ page }) => {
  await page.goto("./analysis/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("How crime varies across South Africa");
  await expect(page.locator("canvas#lorenz")).toBeVisible();
  await expect(page.locator("canvas#scatter-light")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Correlations", exact: true })).toBeVisible();
  const season = page.locator("canvas#season");
  await expect(season).toBeHidden();
  await page.getByText("Months of the year").click();
  await expect(season).toBeVisible();
  expect((await season.boundingBox())!.height).toBeGreaterThan(100);
});

for (const path of [
  "./",
  "./?all=1",
  "./?g=cape-town",
  "./area/sandton/",
  "./area/sea-point/?t=profile",
  "./area/weza/",
  "./analysis/",
  "./about/",
  "./area/sea-point/report/",
  "./area/sea-point/embed/",
  "./privacy/",
  "./licences/",
]) {
  test(`no serious accessibility issues on ${path}`, async ({ page }) => {
    await page.goto(path);
    // Check the page as people use it: scrolled through, with lazy charts drawn and a live map open.
    await page.evaluate(async () => {
      for (let y = 0; y < document.body.scrollHeight; y += 600) {
        window.scrollTo(0, y);
        await new Promise((r) => setTimeout(r, 50));
      }
    });
    if (await page.locator("#mx").count())
      await expect(page.locator("#mx[data-view]")).toBeAttached({ timeout: 15_000 });
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa"])
      .disableRules(["region"])
      .analyze();
    const serious = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
    expect(serious.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);
  });
}

test("renamed areas keep their old URLs, embeds and reports", async ({ page }) => {
  for (const [from, to] of [
    ["./area/bityi/", /area\/bhityi\/$/],
    ["./area/bityi/embed/", /area\/bhityi\/embed\/$/],
    ["./area/bityi/report/", /area\/bhityi\/report\/$/],
    ["./station/bityi/", /area\/bhityi\/$/],
  ] as const) {
    await page.goto(from);
    await expect(page).toHaveURL(to);
  }
});

test("the report fits a phone screen without cutting off its right side", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("./area/sea-point/report/");
  const right = await page
    .locator(".rp-page")
    .first()
    .evaluate((e) => e.getBoundingClientRect().right);
  expect(right).toBeLessThanOrEqual(390);
  await page.emulateMedia({ media: "print" });
  const width = await page
    .locator(".rp-page")
    .first()
    .evaluate((e) => [getComputedStyle(e).zoom, (e as HTMLElement).style.getPropertyValue("--fit") || "1"]);
  // In print only the fit-to-A4 scale applies, never the screen's.
  expect(Number(width[0])).toBeCloseTo(Number(width[1]), 3);
  expect(Number(width[0])).toBeGreaterThan(0.9);
});

test("no sign-up box and no placeholder address until a sign-up target is set", async ({ page }) => {
  // CI builds with no PUBLIC_SIGNUP_URL / _EMAIL: the site collects nothing (lib/signup.ts).
  for (const path of ["./", "./area/sea-point/"]) {
    await page.goto(path);
    await expect(page.locator(".signup")).toHaveCount(0);
    await expect(page.locator('a[href^="mailto:"][href*=".invalid"]')).toHaveCount(0);
  }
  await page.goto("./privacy/");
  await expect(page.locator("[data-no-collection]")).toBeVisible();
});

test("pages carry share cards and the right index rules", async ({ page }) => {
  await page.goto("./area/sea-point/");
  await expect(page.locator('meta[name="twitter:card"]')).toHaveAttribute("content", "summary_large_image");
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
    "content",
    /\/(og\.png|area\/sea-point\/og\.jpg)$/,
  );
  await expect(page.locator('meta[name="robots"]')).toHaveCount(0);
  await page.goto("./area/sea-point/report/");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex");
  await expect(page.locator('link[rel="canonical"]')).toHaveCount(0);
  const res = await page.request.get("./og.png");
  expect(res.headers()["content-type"]).toContain("image/png");
  const sitemap = await (await page.request.get("./sitemap.xml")).text();
  expect(sitemap).toContain("/analysis/</loc>");
  expect(sitemap).toContain("/privacy/</loc>");
});

test("analysis tables fit their cards on laptop and desktop screens", async ({ page }) => {
  for (const width of [1280, 1800]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("./analysis/");
    const scrolling = await page.$$eval(".table-wrap", (els) =>
      els.filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.getAttribute("aria-label")),
    );
    expect(scrolling, `tables that scroll sideways at ${width} px`).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
});

test("the embed sizes itself to its content on a 320 px phone", async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("./area/sea-point/report/");
  const code = await page.locator("#embed-code").inputValue();
  // Point the snippet at this server instead of the live site.
  const local = code.replace(/https:\/\/[^/"]+/g, new URL(baseURL as string).origin);
  await page.goto("./privacy/");
  await page.setContent(
    `<!doctype html><meta name="viewport" content="width=device-width"><body style="margin:0">${local}</body>`,
  );
  const frame = page.locator("iframe[data-za-stats]");
  await expect
    .poll(async () => {
      const inner = await frame
        .contentFrame()
        .locator("html")
        .evaluate((e) => e.scrollHeight);
      const outer = await frame.evaluate((e) => e.getBoundingClientRect().height);
      return inner > 0 && Math.abs(outer - inner) <= 2;
    })
    .toBe(true);
});
