/**
 * One website: whatever is searched, tapped or linked opens on the map, and an area has one address
 * that works for people, search engines and readers without JavaScript.
 */
import { expect, test, type Page } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.route(/openfreemap|nominatim|elevation-tiles-prod|routing\.openstreetmap/, (r) => r.abort());
});

const box = (page: Page) => page.getByLabel("Type a suburb, town or street address");
const title = (page: Page, view = "spot") => page.locator(`.mx-view[data-v="${view}"] h2`).first();
const started = (page: Page) => expect(page.locator("#mx[data-view]")).toBeAttached({ timeout: 15_000 });

// Ten common searches: what is typed, and the name and view it opens.
for (const [typed, name, view] of [
  ["Sea Point", "Sea Point", "spot"],
  ["Soweto", "Soweto", "spot"],
  ["Melville", "Melville", "spot"],
  ["Rivonia", "Rivonia", "spot"],
  ["Bryanston", "Bryanston", "spot"],
  ["Umhlanga", "Umhlanga Rocks", "spot"],
  ["Grahamstown", "Makhanda", "spot"],
  ["Cape Town", "Cape Town", "group"],
  ["Joburg", "Johannesburg", "group"],
  ["Gauteng", "Gauteng", "group"],
] as const) {
  test(`"${typed}" opens ${name} on the map, typed or tapped`, async ({ page }) => {
    await page.goto("./");
    await started(page);
    await box(page).fill(typed);
    const first = page.locator("#mx-results a").first();
    await expect(first).toContainText(name);
    await first.click();
    await expect(title(page, view)).toHaveText(name);
    await expect(box(page)).toHaveValue(name);
    const tapped = page.url();

    await page.goto("./");
    await started(page);
    await box(page).fill(typed);
    await box(page).press("Enter");
    await expect(title(page, view)).toHaveText(name);
    expect(page.url()).toBe(tapped);
    await expect(page.locator("#mx-map")).toBeVisible();
    await expect(page.locator(".site-header")).toHaveCount(0);
  });
}

test("suggestions say what and where a place is, and nothing about crime", async ({ page }) => {
  await page.goto("./");
  await started(page);
  await box(page).fill("Claremont");
  const list = page.locator("#mx-results");
  await expect(list.locator("a")).toHaveCount(4);
  await expect(list).toContainText("Suburb, City of Cape Town");
  await expect(list).not.toContainText(/crime|rate/i);
  await expect(list.locator("button")).toHaveCount(0);
});

test("the list stays open while the open place's figures are still arriving", async ({ page }) => {
  await page.goto("./area/sea-point/");
  await box(page).fill("Clare");
  await expect(page.locator("#mx-results a").first()).toBeVisible();
  await page.waitForTimeout(2500);
  await expect(box(page)).toHaveValue("Clare");
  await expect(page.locator("#mx-results a").first()).toBeVisible();
});

test("an example opens the same spot as typing its name", async ({ page }) => {
  await page.goto("./");
  await started(page);
  await page.locator(".mx-try a", { hasText: "Soweto" }).click();
  await expect(title(page)).toHaveText("Soweto");
  await expect(page).toHaveURL(/lat=-26\.22278&lon=27\.89&label=Soweto$/);
});

test("Back steps through the places opened", async ({ page }) => {
  await page.goto("./area/sea-point/");
  await expect(title(page)).toHaveText("Sea Point");
  await box(page).fill("Gugulethu");
  await box(page).press("Enter");
  await expect(title(page)).toHaveText("Gugulethu");
  await page.goBack();
  await expect(title(page)).toHaveText("Sea Point");
  await expect(page).toHaveURL(/\/area\/sea-point\/$/);
  await expect(box(page)).toHaveValue("Sea Point");
});

for (const [from, url, view, name] of [
  ["suburb/bryanston/", /label=Bryanston$/, "spot", "Bryanston"],
  ["rankings/", /\?all=1$/, "browse", "All precincts"],
  ["province/", /\?all=1$/, "browse", "All precincts"],
  ["rankings/cape-town/?murder=20", /\?g=cape-town$/, "group", "Cape Town"],
  ["province/gauteng/", /\?g=gauteng$/, "group", "Gauteng"],
  ["finder/?in=metro:Johannesburg%20District&for=families", /\?g=johannesburg$/, "group", "Johannesburg"],
  ["place/?lat=-33.9175&lon=18.387&label=Regent%20Road", /label=Regent\+Road$/, "spot", "Regent Road"],
  ["station/sandton/", /area\/sandton\/$/, "spot", "Sandton"],
  ["report.html?id=grahamstown", /area\/makhanda\/$/, "spot", "Makhanda"],
] as const) {
  test(`the old address ${from} opens on the map`, async ({ page }) => {
    await page.goto(`./${from}`);
    await expect(page).toHaveURL(url);
    await expect(title(page, view)).toHaveText(name);
  });
}

test("old compare links open both areas side by side", async ({ page }) => {
  await page.goto("./compare/?ids=sea-point,moroka");
  await expect(page.locator(".mx-cmp thead")).toContainText("Sea Point");
  await expect(page.locator(".mx-cmp thead")).toContainText("Moroka");
});

test("the old national map opens the map's Crime view, with its key", async ({ page }) => {
  await page.goto("./map/");
  await expect(page.getByLabel("Colour police precincts by")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("button", { name: "Crime", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

for (const [layer, view, title] of [
  ["people", "People", "People per km²"],
  ["lights", "Night lights", "Night lights, "],
] as const)
  test(`?layer=${layer} opens the map in those colours, with their key and source`, async ({ page }) => {
    await page.goto(`./?layer=${layer}`);
    await expect(page.getByRole("button", { name: view, exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
      { timeout: 15_000 },
    );
    await expect(page.locator("#mx-key")).toContainText(title);
    await expect(page.locator("#mx-key .mx-key-source")).toContainText("CC BY 4.0");
  });

test("the map's views are named on it, and every layer is one tap away", async ({ page }) => {
  await page.goto("./");
  await started(page);
  const view = (name: string) => page.getByRole("button", { name, exact: true });
  const key = page.locator("#mx-key");
  await expect(view("Places")).toHaveAttribute("aria-pressed", "true", { timeout: 15_000 });
  await expect(key).toBeHidden();
  for (const [name, says] of [
    ["People", "per km²"],
    ["Night lights", "City centre"],
    ["Crime", "Highest fifth"],
  ] as const) {
    await view(name).click();
    await expect(view(name)).toHaveAttribute("aria-pressed", "true");
    await expect(view("Places")).toHaveAttribute("aria-pressed", "false");
    await expect(key).toContainText(says);
  }
  await view("Places").click();
  await expect(key).toBeHidden();
  await view("All layers").click();
  const list = page.locator("#mx-layer-list");
  await expect(list.getByRole("checkbox")).toHaveCount(7);
  // The places and a colouring take turns; ticked by hand, they show together.
  const places = list.getByLabel("Places", { exact: false });
  await expect(places).toBeChecked();
  // Ticking a layer in the list and naming a view are the same thing.
  await list.getByLabel("Night lights").check();
  await expect(view("Night lights")).toHaveAttribute("aria-pressed", "true");
  await expect(places).not.toBeChecked();
  await places.check();
  await expect(view("Night lights")).toHaveAttribute("aria-pressed", "true");
});

test("an area's page reads without JavaScript", async ({ browser, baseURL }) => {
  const c = await browser.newContext({ javaScriptEnabled: false, ...(baseURL ? { baseURL } : {}) });
  const page = await c.newPage();
  await page.goto("./area/sea-point/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Sea Point");
  const text = page.locator(".mx-static-more");
  await expect(text).toBeVisible();
  await expect(text).toContainText("Fresnaye");
  await expect(text.getByRole("table", { name: /Serious crime cases a year/ })).toBeVisible();
  await expect(text.getByRole("link", { name: "Camps Bay" })).toHaveAttribute("href", /area\/camps-bay\/$/);
  await c.close();
});

test("an area nobody maps keeps its text and points to its neighbour", async ({ page }) => {
  await page.goto("./area/weza/");
  await started(page);
  await expect(page.locator(".mx-static-more")).toContainText("SAPS publishes no crime figures for Weza");
  await expect(page.locator(".mx-static-more")).toContainText("not on the map");
});

test("the full profile keeps the depth of the old area page", async ({ page }) => {
  await page.goto("./area/sea-point/?t=profile");
  const panel = page.locator('.mx-view[data-v="profile"]');
  for (const name of [
    "Serious crime, year by year",
    "Every SAPS crime category",
    "Every school",
    "Places in the precinct",
    "Votes in the precinct",
    "Suburbs and towns in it",
    "Precincts next to it",
  ])
    await expect(panel.locator("summary", { hasText: name })).toBeVisible();
  await panel.locator("summary", { hasText: "Every school" }).click();
  await expect(panel.getByRole("row", { name: /Sea Point High School/ })).toContainText("%");
  await panel.locator("summary", { hasText: "Precincts next to it" }).click();
  await panel.getByRole("button", { name: "Camps Bay" }).click();
  await expect(page).toHaveURL(/area\/camps-bay\/$/);
  await expect(title(page)).toHaveText("Camps Bay");
});

test("the map and the pages of text share one menu", async ({ page }) => {
  await page.goto("./");
  await started(page);
  await page.getByRole("button", { name: "Menu" }).click();
  const names = await page.locator("#mx-menu a").allInnerTexts();
  expect(names).toEqual(["Map", "All precincts", "Crime map", "How crime varies", "About the data"]);
  await page.goto("./about/");
  expect((await page.locator("#main-nav a").allTextContents()).map((x) => x.trim())).toEqual(names);
});

test("crafted links cannot inject markup", async ({ page }) => {
  let dialog = false;
  page.on("dialog", (d) => {
    dialog = true;
    void d.dismiss();
  });
  for (const at of ["compare/?ids=<img src=x onerror=alert(1)>", "?q=<img src=x onerror=alert(1)>"]) {
    await page.goto(`./${at}`);
    await page.waitForTimeout(500);
  }
  expect(dialog).toBe(false);
});

test("the aerial photo is a base map of its own: it takes turns with the colourings and credits its maker", async ({
  page,
}) => {
  const jpg = Buffer.from(
    "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==",
    "base64",
  );
  let asked = 0;
  await page.route(/aerial\.openstreetmap\.org\.za/, (r) => {
    asked++;
    return r.fulfill({
      contentType: "image/jpeg",
      headers: { "access-control-allow-origin": "*" },
      body: jpg,
    });
  });
  await page.goto("./");
  const photo = page.getByRole("button", { name: "Aerial photo" });
  await expect(photo).toHaveAttribute("aria-pressed", "false");
  expect(asked).toBe(0);
  await photo.click();
  await expect(photo).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#mx-photo-credit")).toBeVisible();
  await expect.poll(() => asked).toBeGreaterThan(0);
  // Every control of the map stands on its right, clear of the panel.
  const right = async (sel: string) => {
    const b = (await page.locator(sel).boundingBox())!;
    return page.viewportSize()!.width - b.x - b.width;
  };
  for (const sel of [".mx-views", "#mx-photo-btn"]) expect(await right(sel)).toBeLessThan(20);
  // The list holds data only, and neither the photo nor what the base map is made of.
  await page.locator("#mx-layers-btn").click();
  await expect(page.locator("#mx-layer-list > li")).toHaveCount(7);
  await expect(page.locator("#mx-layers")).not.toContainText(/photo|Buildings|Roads/i);
  // A colouring needs the pale map under it; the photo is back when it goes.
  await page.locator('[data-show="people"]').click();
  await expect(page.locator("#mx-photo-credit")).toBeHidden();
  await expect(photo).toHaveAttribute("aria-pressed", "false");
  await page.locator('[data-show="places"]').click();
  await expect(page.locator("#mx-photo-credit")).toBeVisible();
  await photo.click();
  await expect(page.locator("#mx-photo-credit")).toBeHidden();
});

test("a photo that doesn’t load says so and gives the map back", async ({ page }) => {
  await page.route(/aerial\.openstreetmap\.org\.za/, (r) => r.abort());
  await page.goto("./?layer=photo");
  await expect(page.locator("#mx-note")).toHaveText("The aerial photo didn’t load.", { timeout: 15_000 });
  await expect(page.locator("#mx-photo-credit")).toBeHidden();
});

for (const [id, west, east] of [
  ["sea-point", [18.2, 18.5], [18.8, 19.1]], // all of Cape Town
  ["langebaan", [17.7, 17.9], [24, 24.4]], // all of the Western Cape
  ["mthatha", [22.5, 23], [30, 30.4]], // all of the Eastern Cape
] as const)
  test(`the water figure for ${id} outlines all the ground it covers`, async ({ page }) => {
    await page.goto(`area/${id}/?t=services&debugmap`);
    const span = () =>
      page.evaluate(() => {
        const m = (window as unknown as { zaMap?: { getSource(s: string): { serialize(): unknown } } }).zaMap;
        const lons: number[] = [];
        const dig = (o: unknown): void => {
          if (Array.isArray(o) && typeof o[0] === "number") lons.push(o[0]);
          else if (o && typeof o === "object") Object.values(o).forEach(dig);
        };
        dig((m?.getSource("cover").serialize() as { data?: { features?: unknown } })?.data?.features);
        return lons.reduce(([a, b], x) => [Math.min(a, x), Math.max(b, x)], [999, -999]) as [number, number];
      });
    const within = (x: number, [a, b]: readonly [number, number]) => x > a && x < b;
    await expect
      .poll(
        async () => {
          const [w, e] = await span();
          return within(w, west) && within(e, east);
        },
        { timeout: 15_000 },
      )
      .toBe(true);
  });
