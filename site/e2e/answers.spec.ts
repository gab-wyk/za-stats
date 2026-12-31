/**
 * Right and clear answers: every line of a spot says what it measures, a figure never changes between
 * two screens, and a spot is read without scrolling.
 */
import { expect, test, type Page } from "@playwright/test";

/** A stand-in for the routing server: straight lines at 50 km/h, so times differ by spot and centre. */
test.beforeEach(async ({ page }) => {
  await page.route(/openfreemap|nominatim|elevation-tiles-prod/, (r) => r.abort());
  await page.route(/routing\.openstreetmap/, (route) => {
    const [x1, y1, x2, y2] = /driving\/([-\d.]+),([-\d.]+);([-\d.]+),([-\d.]+)/
      .exec(route.request().url())!
      .slice(1)
      .map(Number) as [number, number, number, number];
    const km = Math.hypot((x1 - x2) * 92, (y1 - y2) * 111);
    return route.fulfill({
      json: {
        code: "Ok",
        routes: [
          {
            distance: km * 1000,
            duration: km * 72,
            geometry: {
              coordinates: [
                [x1, y1],
                [x2, y2],
              ],
            },
          },
        ],
      },
    });
  });
});

const spot = (page: Page) => page.locator('.mx-view[data-v="spot"]');
const line = (page: Page, label: string | RegExp) => spot(page).locator(".mx-fact", { hasText: label });
const value = async (page: Page, label: string | RegExp) =>
  (await line(page, label).locator(".mx-fact-value").innerText()).trim();
const ready = async (page: Page) => {
  await expect(line(page, "Violent crime")).toBeVisible({ timeout: 15_000 });
  await expect(spot(page).locator(".is-loading")).toHaveCount(0, { timeout: 15_000 });
};

/** On a phone, all the way open: a row can be below the half-open sheet. */
const openSheet = async (page: Page) => {
  const grip = page.locator("#mx-grip-btn");
  if (await grip.isVisible()) await grip.click();
};

test("crime is three lines, each with its own figure, and every line says what it measures", async ({
  page,
}) => {
  await page.goto("area/sea-point/");
  await ready(page);
  expect(await value(page, "Violent crime")).toBe("Below SA rate");
  expect(await value(page, "Theft from cars")).toMatch(/^\d+× SA rate$/);
  expect(await value(page, "Home burglary")).toMatch(/^[\d,]+× SA rate$/);
  // What a line measures is under its own name, or once in its group's heading.
  await expect(spot(page).locator(".mx-group h3")).toHaveText([
    "Crime",
    "Nearby",
    "Daily life",
    "Ward and council",
  ]);
  const group = (name: string) => spot(page).locator(".mx-group", { hasText: name }).first();
  await expect(group("Crime").locator(".mx-group-note")).toHaveText("Sea Point precinct, 2025/26");
  await expect(group("Nearby").locator(".mx-group-note")).toHaveText("Within 500 m");
  for (const name of ["Daily life", "Ward and council"])
    await expect(group(name).locator(".mx-fact-sub")).toHaveCount(
      await group(name).locator(".mx-fact").count(),
    );
  // The scale says the same as the figure: below, far above, above the middle step.
  const step = (label: string) =>
    line(page, label)
      .locator(".mx-steps > i")
      .evaluateAll((all) => all.findIndex((x) => x.className === "on"));
  expect(await step("Violent crime")).toBe(1);
  expect(await step("Theft from cars")).toBe(4);
  expect(await step("Home burglary")).toBe(3);
});

test("water leads with homes that went without, not with the quality score", async ({ page }) => {
  await page.goto("area/moroka/");
  await ready(page);
  const water = line(page, "Homes without water");
  await expect(water.locator(".mx-fact-value")).toHaveText(/^\d+ in 100$/);
  await expect(water.locator(".mx-fact-sub")).toHaveText("In a year, all of Johannesburg");
  // The score is in the topic.
  await openSheet(page);
  await water.click();
  await expect(page.locator('.mx-view[data-v="topic"]')).toContainText("Drinking-water score");
});

test("the drive is the same on the spot, its topic, the full profile and the comparison", async ({
  page,
}) => {
  await page.goto("area/sea-point/");
  await ready(page);
  const min = await value(page, "Drive to Cape Town CBD");
  await openSheet(page);
  await line(page, "Drive to").click();
  await expect(page.locator('.mx-view[data-v="topic"]')).toContainText(`${min} drive`);
  await page.goto("area/sea-point/?t=profile");
  const profile = page.locator('.mx-view[data-v="profile"]');
  await expect(profile).toContainText("from this spot, without traffic", { timeout: 15_000 });
  const times = (await profile.innerText()).match(/\b\d+ min\b/g) ?? [];
  expect(new Set(times)).toEqual(new Set([min]));

  await page.goto("compare/?ids=sea-point,claremont");
  const cmp = page.locator('.mx-view[data-v="compare"]');
  const row = cmp.locator("tr", { hasText: "Drive to Cape Town CBD" });
  await expect(row.locator("td")).toHaveText([min, /^\d+ min$/], { timeout: 15_000 });
  // Both spots are timed to both centres, never each to its own on one row.
  await expect(cmp.locator("tr", { hasText: "Drive to Claremont" }).locator("td")).toHaveText([
    /^\d+ min$/,
    /^\d+ min$/,
  ]);
  await expect(cmp).not.toContainText(/better/i);
});

test("Johannesburg lists the precincts its residents live in, with each crime named", async ({ page }) => {
  await page.goto("./?g=johannesburg");
  const list = page.locator('.mx-view[data-v="group"]');
  for (const name of ["Ivory Park", "Rabie Ridge", "Orange Farm"])
    await expect(list.locator(".mx-area-name", { hasText: name })).toHaveCount(1);
  const alex = list.locator(".mx-area", { hasText: "Alexandra" });
  await expect(alex).toContainText(
    /Violent crime .+ SA rate.* · home burglary [\d,]+× · theft from cars [\d,]+×/,
  );
});

for (const [w, h] of [
  [1280, 720],
  [360, 740],
] as const)
  for (const id of ["sea-point", "moroka", "devon", "middelburg-mpumalang"])
    test(`${id} is read without scrolling at ${w}x${h}`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: h });
      await page.goto(`area/${id}/`);
      await ready(page);
      const over = await page.locator("#mx-scroll").evaluate((e) => e.scrollHeight - e.clientHeight);
      expect(over).toBeLessThanOrEqual(1);
    });

test("the line about a slow connection fits too: devon is still read without scrolling", async ({ page }) => {
  await page.route(/osm-places|\/places\//, () => {}); // never answers
  for (const [width, height] of [
    [1280, 720],
    [360, 740],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.goto("area/devon/");
    await expect(line(page, "Violent crime")).toBeVisible({ timeout: 15_000 });
    await expect(spot(page).locator(".mx-late")).toBeVisible({ timeout: 15_000 });
    const over = await page.locator("#mx-scroll").evaluate((e) => e.scrollHeight - e.clientHeight);
    expect(over).toBeLessThanOrEqual(1);
  }
});

test("a crime reads the same on the spot, its topic, the full profile and the comparison", async ({
  page,
}) => {
  await page.goto("area/sea-point/");
  await ready(page);
  const cars = (await value(page, "Theft from cars")).replace(" SA rate", "");
  for (const view of ["crime", "profile"]) {
    await page.goto(`area/sea-point/?t=${view}`);
    // Its own screen only: the page’s static text, hidden once the map is up, holds the same list.
    const list = page.locator(`.mx-view[data-v="${view === "crime" ? "topic" : view}"] .mx-ratios > li`);
    await expect(list).toHaveCount(7, { timeout: 15_000 });
    await expect(list.filter({ hasText: "Theft from cars" }).locator(".mx-ratio-x")).toHaveText(cars);
    // One case is a count, not a multiple.
    await expect(list.filter({ hasText: "Carjacking" }).locator(".mx-ratio-x")).toHaveText("1 case");
    await expect(list.filter({ hasText: "Carjacking" }).locator(".mx-ratio-fill")).toHaveCount(0);
  }
  await page.goto("compare/?ids=sea-point,claremont");
  const row = page.locator(".mx-cmp tr", { hasText: "Theft from cars" });
  await expect(row.locator("td").first()).toHaveText(cars, { timeout: 15_000 });
});
