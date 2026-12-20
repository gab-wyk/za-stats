import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

// Third-party services are not part of these tests.
test.beforeEach(async ({ page }) => {
  await page.route(/openfreemap|nominatim|elevation-tiles-prod/, (route) => route.abort());
});

test("search finds a renamed area by its old name", async ({ page }) => {
  await page.goto("./");
  await page.getByLabel("Type a suburb, town or street address").fill("Grahamstown");
  const result = page.getByRole("link", { name: /Makhanda/ }).first();
  await expect(result).toBeVisible();
  await result.click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Makhanda");
});

test("area profile shows key figures, map controls and a chart", async ({ page }) => {
  await page.goto("./area/sandton/");
  await expect(page.locator(".answer-tile").first()).toBeVisible();
  await expect(page.getByText("Violent crime", { exact: true }).first()).toBeVisible();
  await expect(page.getByLabel("Shade the map by")).toHaveValue("none");
  await expect(page.locator(".zmap-profile [data-measure]")).toHaveCount(0);
  await page.locator("#sec-around > summary").click();
  await expect(page.getByRole("heading", { name: "People and place" })).toBeVisible();
  await page.locator("#crime-more > summary").click();
  await expect(page.getByRole("table", { name: /Serious crimes each year/ })).toBeVisible();
});

test("key figures use the full width of their column", async ({ page }) => {
  await page.goto("./area/sea-point/");
  const item = page.locator(".stand-outs li > span").first();
  const list = page.locator(".stand-outs ul");
  const [w, lw] = await Promise.all([
    item.evaluate((e) => e.getBoundingClientRect().width),
    list.evaluate((e) => e.getBoundingClientRect().width),
  ]);
  expect(w).toBeGreaterThan(lw * 0.9);
});

test("area profile shows the analysis: findings and trends, no peers or model expectation", async ({
  page,
}) => {
  await page.goto("./area/gugulethu/");
  await page.locator("#crime-more > summary").click();
  await expect(page.getByRole("heading", { name: "What the numbers say" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Key findings" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Actual against expected" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Compared with the most similar areas" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Ten-year trends" })).toBeVisible();
  await expect(page.getByLabel("Shade the map by").locator('option[value="pop"]')).toHaveText(
    "Where people live",
  );
});

test("national analysis page renders its charts and tables", async ({ page }) => {
  await page.goto("./analysis/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("How crime varies across South Africa");
  await expect(page.locator("canvas#lorenz")).toBeVisible();
  await expect(page.locator("canvas#scatter-light")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Correlations" })).toBeVisible();
});

test("compare keeps its state in the URL", async ({ page }) => {
  await page.goto("./compare/?ids=sandton,makhanda");
  await expect(page.getByRole("link", { name: "Sandton" }).first()).toBeVisible();
  await page.getByRole("button", { name: "Remove Sandton" }).click();
  await expect(page).toHaveURL(/ids=makhanda$/);
});

test("v1 report links redirect to the v2 area page", async ({ page }) => {
  await page.goto("./report.html?id=grahamstown");
  await expect(page).toHaveURL(/area\/makhanda\/$/);
});

test("old station links forward to the area page", async ({ page }) => {
  await page.goto("./station/sandton/");
  await expect(page).toHaveURL(/area\/sandton\/$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Sandton");
});

test("search finds an area by a suburb inside it", async ({ page }) => {
  await page.goto("./");
  await page.getByLabel("Type a suburb, town or street address").fill("Fresnaye");
  const result = page.getByRole("link", { name: /Sea Point/ }).first();
  await expect(result).toBeVisible();
  await expect(result).toContainText("Takes in Fresnaye");
});

test("crafted links cannot inject markup", async ({ page }) => {
  let dialog = false;
  page.on("dialog", (d) => {
    dialog = true;
    void d.dismiss();
  });
  await page.goto("./compare/?ids=<img src=x onerror=alert(1)>");
  await page.goto("./?q=<img src=x onerror=alert(1)>");
  await page.waitForTimeout(500);
  expect(dialog).toBe(false);
});

for (const path of [
  "./",
  "./area/sandton/",
  "./analysis/",
  "./compare/?ids=sandton",
  "./about/",
  "./province/gauteng/",
  "./area/sea-point/report/",
  "./rankings/cape-town/",
  "./finder/",
  "./map/",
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
    const open = page.locator("[data-load-map]:visible").last();
    if (await open.count()) {
      await open.click();
      await expect(page.locator(".maplibregl-map").first()).toBeVisible({ timeout: 15_000 });
    } else if (await page.locator(".zmap-explore").count()) {
      await expect(page.locator(".maplibregl-map").first()).toBeVisible({ timeout: 15_000 });
    }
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

test("area maps are pictures until asked for, and only one is live at a time", async ({ page }) => {
  const national: string[] = [];
  page.on("request", (r) => {
    if (/areas\.(geo)?json|data\/index\.json/.test(r.url())) national.push(r.url());
  });
  await page.goto("./area/sea-point/");
  await expect(page.locator(".tmap .zmap-thumb").first()).toBeAttached();
  // The topic maps sit in folded rows: open them as a visitor would.
  await page.locator("#crime-more > summary").click();
  await page.locator("#sec-schools > summary").click();
  const button = (i: number) => page.locator(".tmap").nth(i).locator("[data-load-map]");
  await button(0).scrollIntoViewIfNeeded();
  await button(0).click();
  await expect(page.locator(".tmap .maplibregl-map")).toHaveCount(1, { timeout: 15_000 });
  await button(1).scrollIntoViewIfNeeded();
  await button(1).click();
  await expect(page.locator(".tmap").nth(1).locator(".maplibregl-map")).toHaveCount(1, { timeout: 15_000 });
  await expect(page.locator(".maplibregl-map")).toHaveCount(1);
  await expect(page.locator(".tmap").nth(0).locator(".zmap-thumb")).toBeVisible();
  // An area page loads its own small outline file, never the national one.
  expect(national).toEqual([]);
});

test("an area page with no outline never shows a blank map", async ({ page }) => {
  await page.goto("./area/tafalehashe/");
  // With no location at all the map is left out; with no outline it says so.
  const maps = page.locator(".zmap-profile");
  if ((await maps.count()) > 0) {
    await expect(maps.first().locator(".zmap-wait")).toContainText(/no location|No official outline/);
  }
  await expect(page.locator(".area-verdict")).toContainText(/SAPS publishes no crime figures/);
});

test("the embed sizes itself to its content on a 320 px phone", async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("./area/sea-point/");
  const code = await page.locator("#embed-code").inputValue();
  // Point the snippet at this server instead of the live site.
  const site = new URL(baseURL as string).origin;
  const local = code.replace(/https:\/\/[^/"]+/g, site);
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

test("area page answers the common questions and links to its report", async ({ page }) => {
  await page.goto("./area/sea-point/");
  await expect(page.getByRole("heading", { name: "Questions about Sea Point" })).toBeVisible();
  await page.getByText("How much crime is recorded in Sea Point?").click();
  await expect(page.getByText(/Recorded violent crime \(murder/)).toBeVisible();
  await page.getByRole("link", { name: "Print summary" }).click();
  await expect(page).toHaveURL(/area\/sea-point\/report\/$/);
  await expect(page.getByRole("button", { name: "Print / Save as PDF" })).toBeVisible();
});

test("the shortlist follows you from an area to compare", async ({ page }) => {
  await page.goto("./area/sandton/");
  const save = page.locator(".area-actions").getByRole("button", { name: "Save" });
  await save.click();
  await expect(save).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#shortlist-status")).toContainText(/Sandton/);
  await page.goto("./compare/");
  await expect(page).toHaveURL(/ids=sandton/);
});

test("area tables sort and filter by figures, and the agents pages are gone", async ({ page }) => {
  await page.goto("./rankings/cape-town/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Every area in Cape Town");
  await expect(page.locator("main")).not.toContainText(/Best for|% match/);
  const rows = page.locator("table.area-table tbody tr");
  const total = await rows.count();
  expect(total).toBeGreaterThan(30);
  // Sorting by murder rate puts the highest first; empty values go last.
  await page.locator('button[data-sort-col="3"]').click();
  await expect(page.locator('th[aria-sort="descending"]')).toHaveCount(1);
  const first = Number(await rows.first().locator("td").nth(2).getAttribute("data-sort"));
  const second = Number(await rows.nth(1).locator("td").nth(2).getAttribute("data-sort"));
  expect(first).toBeGreaterThanOrEqual(second);
  // A filter hides rows, says how many show and keeps the choice in the URL.
  await page.selectOption('select[name="murder"]', "20");
  await expect(page).toHaveURL(/murder=20/);
  await expect(page.locator("[data-filter-status]")).toContainText(new RegExp(`of ${total} areas`));
  for (const v of await page
    .locator("table.area-table tbody tr:not([hidden]) td:nth-of-type(3)")
    .evaluateAll((tds) => tds.map((td) => Number((td as HTMLElement).dataset.sort))))
    expect(v).toBeLessThanOrEqual(20);
  await expect(page.locator('a[href$="/agents/"], a[href*="/pack/"]')).toHaveCount(0);
});

test("the finder has no presets or match scores and sends old links to the area table", async ({ page }) => {
  await page.goto("./finder/");
  await expect(page.locator("main")).not.toContainText(/% match|Families|Retirees/);
  await page.goto(`./finder/?in=${encodeURIComponent("metro:Johannesburg District")}&for=families`);
  await expect(page).toHaveURL(/\/rankings\/johannesburg\/$/);
});

test("area page shows a plain summary, no less-crime suggestions and an embed", async ({ page }) => {
  await page.goto("./area/sea-point/");
  await expect(page.locator(".answer-tile")).toHaveCount(4);
  await expect(page.locator(".stand-outs li").first()).toBeVisible();
  await expect(
    page.getByText(/The biggest problem is theft from cars: [\d\s]+ per 100 000 residents/),
  ).toBeVisible();
  // Credibility audit: no page suggests other areas "with less crime".
  await page.goto("./area/brixton/");
  await expect(page.getByRole("heading", { name: /with less crime/ })).toHaveCount(0);
  await page.goto("./area/sea-point/embed/");
  await expect(page.getByRole("link", { name: /Full profile on za-stats/ })).toBeVisible();
});

test("area page shows schools, getting around and council services", async ({ page }) => {
  await page.goto("./area/sea-point/");
  await page.locator("#sec-schools > summary").click();
  await page.locator("#sec-around > summary").click();
  await page.locator("#sec-council > summary").click();
  const schools = page.locator("#schools");
  await expect(schools.getByRole("heading", { name: "Schools" })).toBeVisible();
  await expect(schools.getByRole("cell", { name: "Sea Point High School" })).toBeVisible();
  await expect(page.locator("#getting-around li", { hasText: /^Hospital/ })).toContainText("km");
  await expect(page.locator("#services").getByText("Piped water in the home or yard")).toBeVisible();
  await expect(page.locator("#services").getByText("Bills collected")).toBeVisible();
  await page.getByText("What are the schools like in Sea Point?").click();
  await expect(page.getByText(/Highest matric pass rates/)).toBeVisible();
});

test("an area SAPS publishes nothing for gets no safety rating and points to its neighbour", async ({
  page,
}) => {
  await page.goto("./area/weza/");
  await expect(page.locator(".area-verdict")).toContainText("SAPS publishes no crime figures for Weza");
  await expect(page.getByText(/Crime here is probably recorded at/).first()).toBeVisible();
  await expect(page.locator(".rb")).toHaveCount(0);
});

test("search finds every Soweto area and shows the area page's words", async ({ page }) => {
  await page.goto("./");
  await page.getByLabel("Type a suburb, town or street address").fill("Soweto");
  await expect(page.locator(".result-group")).toContainText("Soweto is covered by");
  await expect(page.locator(".results").getByRole("link", { name: /Moroka/ })).toBeVisible();
  await expect(page.locator(".result").first()).toContainText(
    /Recorded violent crime (well below|below|about|above|well above) the SA rate/,
  );
  await expect(page.locator(".results")).not.toContainText(/Critical|Elevated|Moderate/);
});

test("compare shows the ratings side by side, with residents and rates per resident", async ({ page }) => {
  await page.goto("./compare/?ids=sea-point,moroka");
  // A table on wide screens, one block per row on phones: the same rows either way.
  const out = page.locator("#out");
  for (const row of ["Residents (Census 2022)", "Violent crime", "Murder"]) {
    await expect(
      out
        .locator("th[scope=row], .compare-stack-label")
        .filter({ hasText: new RegExp(`^${row.replace(/[()]/g, "\\$&")}$`) })
        .locator("visible=true"),
    ).toHaveCount(1);
  }
  await expect(page.locator("#out")).not.toContainText(/National rank|Overall crime level/);
});

test("the map page has a measure picker and a key; the home map offers the same as a layer", async ({
  page,
}) => {
  await page.goto("./");
  await expect(page.locator(".zmap-explore")).toHaveCount(0);
  // The national map lives on the home map as the "Compare areas" layer, opened from the menu.
  await page.getByRole("button", { name: "Menu" }).click();
  await expect(page.locator('#mx-menu a[data-open="compare-layer"]')).toBeVisible();
  await expect(page.locator('#mx-menu a[data-open="browse"]')).toBeVisible();
  await page.goto("./map/");
  const pick = page.getByLabel("Colour areas by");
  await expect(pick).toHaveValue("rate");
  await expect(pick.locator("optgroup")).toHaveCount(2);
  await expect(page.locator(".zmap-explore [data-blurb]")).toContainText("Serious crime per resident");
});

test("the place page shows the police area's crime for a pin, clearly labelled", async ({ page }) => {
  await page.route(/openfreemap|nominatim|overturemaps/, (route) => route.abort());
  await page.goto("./place/?lat=-33.9175&lon=18.387&label=Regent%20Road");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Regent Road");
  const police = page.locator("#place-police");
  await expect(police).toBeVisible();
  await expect(police.getByRole("heading", { level: 2 })).toHaveText(
    "Recorded crime in the Sea Point police area",
  );
  await expect(police).toContainText("not for streets or addresses");
  await expect(police.getByRole("link", { name: /full Sea Point page/ })).toHaveAttribute(
    "href",
    /area\/sea-point\/$/,
  );
  // No pin: the page asks for one and shows no figures.
  await page.goto("./place/");
  await expect(page.locator("#place-police")).toBeHidden();
  await expect(page.locator("#place-live")).toBeHidden();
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
