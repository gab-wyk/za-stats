/**
 * The moments when things go wrong: a tap in the sea, a figure that doesn't load, a broken link, a
 * slow line, a reader with only a keyboard. Each must say what happened and offer a way on.
 */
import { expect, test, type Page } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.route(/openfreemap|nominatim|elevation-tiles-prod|routing\.openstreetmap/, (r) => r.abort());
});

const SEA_POINT = "./?lat=-33.915&lon=18.387";
const spot = (page: Page) => page.locator('.mx-view[data-v="spot"]');
const status = (page: Page) => page.locator("#mx-status");
const fact = (page: Page, name: string) => spot(page).locator(".mx-fact", { hasText: name });
const wait = { timeout: 15_000 };

for (const [where, at] of [
  ["the sea", "lat=-34.5&lon=17.2"],
  ["Lesotho", "lat=-29.31&lon=27.48"],
  ["London", "lat=51.5&lon=-0.12&label=London"],
] as const) {
  test(`a spot in ${where} says there are no figures, instead of listing zeros`, async ({ page }) => {
    await page.goto(`./?${at}`);
    await expect(spot(page).getByRole("heading", { level: 2 })).toHaveText("No figures here", wait);
    await expect(spot(page).locator(".mx-fact")).toHaveCount(0);
    await spot(page).getByRole("button", { name: "Pick another spot" }).click();
    await expect(page.locator("#mx")).toHaveAttribute("data-view", "start");
  });
}

test("a tap in the sea says so and leaves the open spot alone", async ({ page, isMobile }) => {
  test.skip(isMobile, "the same handler; the point below is for the wide layout");
  await page.goto(SEA_POINT);
  await expect(fact(page, "Violent crime")).toContainText("SA rate", wait);
  await expect(page.locator(".mx-views")).toBeVisible(wait);
  const { width, height } = page.viewportSize()!;
  await page.mouse.click(width * 0.42, height / 2);
  await expect(page.locator("#mx-note")).toContainText("this is the sea", wait);
  await expect(page).toHaveURL(/lat=-33\.915&lon=18\.387$/);
});

test("figures that don't load are named as such, and Try again brings them back", async ({ page }) => {
  let broken = true;
  await page.route(/\/spot\/[^/]+\.json/, (r) => (broken ? r.abort() : r.continue()));
  await page.goto(SEA_POINT);
  await expect(spot(page)).toContainText("Some figures didn’t load.", wait);
  await expect(spot(page)).not.toContainText("not in a police precinct");
  await expect(fact(page, "Schools")).toHaveCount(0);
  broken = false;
  await spot(page).getByRole("button", { name: "Try again" }).click();
  await expect(fact(page, "Violent crime")).toContainText("SA rate", wait);
  await expect(spot(page)).not.toContainText("didn’t load");
});

test("coming back online reads the missing figures by itself", async ({ page }) => {
  let broken = true;
  await page.route(/\/spot\/[^/]+\.json/, (r) => (broken ? r.abort() : r.continue()));
  await page.goto(SEA_POINT);
  await expect(spot(page)).toContainText("Some figures didn’t load.", wait);
  broken = false;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(fact(page, "Violent crime")).toContainText("SA rate", wait);
});

test("a slow line keeps every fact's place and says why it waits", async ({ page }) => {
  let free = () => {};
  const held = new Promise<void>((r) => (free = r));
  await page.route(/\/spot\/[^/]+\.json/, async (r) => {
    await held;
    await r.continue();
  });
  await page.goto(SEA_POINT);
  await expect(spot(page)).toContainText("The connection is slow", wait);
  // Nothing is claimed before it is known.
  await expect(fact(page, "Schools").locator(".mx-fact-value")).toHaveText(/…|[1-9]/);
  free();
  await expect(fact(page, "Violent crime")).toContainText("SA rate", wait);
  await expect(spot(page)).not.toContainText("The connection is slow");
});

test("the list of precincts can be asked for again", async ({ page }) => {
  let broken = true;
  await page.route(/browse\.json/, (r) => (broken ? r.abort() : r.continue()));
  await page.goto("./?all=1");
  const view = page.locator('.mx-view[data-v="browse"]');
  await expect(view).toContainText("The list of precincts didn’t load.", wait);
  broken = false;
  await view.getByRole("button", { name: "Try again" }).click();
  await expect(view).toContainText("Cape Town", wait);
});

test("a link to nowhere says it opened nothing", async ({ page }) => {
  await page.goto("./?area=no-such-place");
  await expect(status(page)).toContainText("This link didn’t open a spot", wait);
  await page.goto("./?g=no-such-city");
  await expect(page.locator('.mx-view[data-v="group"]')).toContainText("doesn’t match a city", wait);
});

test("a location abroad is not opened as a spot", async ({ page, context }) => {
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({ latitude: 51.5, longitude: -0.12 });
  await page.goto("./");
  await expect(page.locator("#mx[data-view]")).toBeAttached(wait);
  await page.getByRole("button", { name: "Use my location" }).click();
  await expect(status(page)).toContainText("outside South Africa", wait);
  await expect(page.locator("#mx")).toHaveAttribute("data-view", "start");
});

test("without a map the figures still come, and nothing asks for a tap", async ({ page }) => {
  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.getContext = () => null;
  });
  await page.goto("./");
  await expect(page.locator("#mx-map")).toContainText("The map didn’t load", wait);
  await expect(page.locator(".mx-start-p")).toContainText("Search for a suburb or town", {
    useInnerText: true,
  });
  await expect(page.locator(".mx-start-p")).not.toContainText("Tap", { useInnerText: true });
  await page.goto(SEA_POINT);
  await expect(fact(page, "Violent crime")).toContainText("SA rate", wait);
});

test("the back arrow of a linked topic goes up to its spot, not off the site", async ({ page }) => {
  await page.goto(`${SEA_POINT}&t=crime`);
  await page.getByRole("button", { name: "Back to this spot" }).click();
  await expect(page.locator("#mx")).toHaveAttribute("data-view", "spot");
  await expect(page).toHaveURL(/lat=-33\.915&lon=18\.387$/);
});

test("a spot can be picked with the keyboard alone, and Back returns to the last one", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "keyboards are for the wide layout");
  await page.goto(SEA_POINT);
  await expect(fact(page, "Violent crime")).toContainText("SA rate", wait);
  await expect(page.locator(".mx-views")).toBeVisible(wait);
  const canvas = page.locator("#mx-map canvas");
  // By way of the zoom button after it, so that the browser counts it as keyboard focus.
  await page.getByRole("button", { name: "Zoom in" }).focus();
  await page.keyboard.press("Shift+Tab");
  await expect(canvas).toBeFocused();
  await expect(page.locator(".mx-aim span")).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(800);
  await page.keyboard.press("Enter");
  await expect(page).not.toHaveURL(/lon=18\.387$/);
  await expect(spot(page).getByRole("heading", { level: 2 })).toBeFocused();
  await page.goBack();
  await expect(page).toHaveURL(/lat=-33\.915&lon=18\.387$/);
});

test("closing a spot puts the focus on the start panel", async ({ page }) => {
  await page.goto(SEA_POINT);
  await expect(page.locator("#mx")).toHaveAttribute("data-view", "spot", wait);
  await page.getByRole("button", { name: "Close and start again" }).click();
  await expect(page.locator(".mx-start-h")).toBeFocused();
});

/** What the map is drawing, read from its own sources (the map is only reachable with ?debugmap). */
type DebugMap = {
  getSource(id: string): { serialize(): { data: { features?: unknown[] } } };
  getZoom(): number;
  isMoving(): boolean;
};
const drawn = (page: Page) =>
  page.evaluate(() => {
    const m = (window as unknown as { zaMap: DebugMap }).zaMap;
    return {
      circles: m.getSource("buffer").serialize().data.features?.length ?? 0,
      zoom: Math.round(m.getZoom()),
      still: !m.isMoving(),
    };
  });

test("on a slow line, Back before an outline arrives leaves no trace of it on the map", async ({ page }) => {
  let free = () => {};
  const held = new Promise<void>((r) => (free = r));
  await page.route(/geo\/municipalities/, async (r) => {
    await held;
    await r.continue();
  });
  await page.goto("./area/sea-point/?debugmap=1");
  await expect(fact(page, "Violent crime")).toContainText("SA rate", wait);
  await page.waitForFunction(() => "zaMap" in window, null, wait);
  await expect.poll(() => drawn(page), wait).toMatchObject({ circles: 1, still: true });
  const before = await drawn(page);
  const asked = page.waitForRequest(/geo\/municipalities/);
  await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.mx-view[data-v="spot"] .mx-fact')]
      .find((x) => x.textContent?.includes("Council’s accounts"))!
      .click(),
  );
  await asked;
  await page.goBack();
  await expect(page.locator("#mx")).toHaveAttribute("data-view", "spot");
  const came = page.waitForResponse(/geo\/municipalities/);
  free();
  await (await came).finished();
  await page.waitForTimeout(1000);
  await expect.poll(() => drawn(page), wait).toEqual(before);
});

test("on a small phone both pins of a comparison stay in sight when a colouring opens its key", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("./?lat=-33.9175&lon=18.387&label=A&lat2=-33.9806&lon2=18.4653&label2=B");
  await expect(page.locator(".spot-pin")).toHaveCount(2, wait);
  for (const view of ["Crime", "People", "Night lights", "Places"]) {
    await page.getByRole("button", { name: view, exact: true }).click(wait);
    await expect(async () => {
      const over = (await page.locator("#mx-over").boundingBox())!;
      const credits = (await page.locator(".mx-attrib").boundingBox())!;
      for (const pin of await page.locator(".spot-pin").all()) {
        const b = (await pin.boundingBox())!;
        expect(b.y).toBeGreaterThan(over.y + over.height);
        expect(b.y + b.height).toBeLessThan(credits.y);
      }
    }).toPass({ timeout: 10_000 });
  }
});
