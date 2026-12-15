/**
 * Round 3 acceptance, in a real browser: lived-in business districts back in the area finder with their visitor
 * caveat (judge Sprint 2, next step), the murder estimate beside few cases labelled (F9), and refused agent
 * details never printed, and never deleted unseen (F8; Red Team round 3, S1).
 */
import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.route(/openfreemap|nominatim|elevation-tiles-prod/, (route) => route.abort());
});

test("A4: the finder lists Sandton, Bramley and Randburg, each with the visitor caveat beside it", async ({
  page,
}) => {
  await page.goto(`./finder/?in=${encodeURIComponent("metro:Johannesburg District")}&amenities=3`);
  await expect(page.locator("#finder-status")).toContainText(/out of \d+ areas/);
  for (const name of ["Sandton", "Bramley", "Randburg"]) {
    const row = page.locator("#finder-results li", {
      has: page.locator("strong", { hasText: new RegExp(`^${name}$`) }),
    });
    await expect(row).toHaveCount(1);
    await expect(row.locator("[data-visitor]")).toContainText(
      "far more people work, shop or travel through it than live in it",
    );
  }
  await expect(page.locator("#finder-status")).not.toContainText("business");
});

test("S3: Pretoria Central's finder chip names its armed robbery; Brooklyn is in no preset", async ({
  page,
}) => {
  await page.goto(`./finder/?in=${encodeURIComponent("metro:Tshwane District")}&for=retirees`);
  await expect(page.locator("#finder-status")).toContainText(/out of \d+ areas/);
  const pc = page.locator("#finder-results li", {
    has: page.locator("strong", { hasText: /^Pretoria Central$/ }),
  });
  if (await pc.count()) {
    await expect(pc).toContainText(/Recorded violent crime: about the SA rate, but armed robbery [\d,]+×/);
    await expect(pc.locator("[data-visitor]")).toContainText(
      "Home burglary, murder, rape and assault are not discounted",
    );
  }
  for (const preset of ["families", "young-professionals", "retirees", "safety"]) {
    await page.goto(`./finder/?in=${encodeURIComponent("metro:Tshwane District")}&for=${preset}`);
    await expect(page.locator("#finder-status")).toContainText(/out of \d+ areas/);
    await expect(page.locator("#finder-results li strong", { hasText: /^Brooklyn/ }), preset).toHaveCount(0);
  }
});

test("F9: Hamburg's 0 murders read as a count with plain words everywhere on the page", async ({ page }) => {
  await page.goto("./area/hamburg/");
  const body = await page.locator("main").innerText();
  expect(body).not.toMatch(/murder [0-4] cases? \([\d\s,]+×\)/);
  expect(body).toMatch(/murder 0 cases \(too few cases to compare reliably\)/);
  // The key figure: no "Worse than 70% of areas" beside 0 murders (Red Team round 3, S2).
  const kf = page.locator(".key-figs li", { has: page.locator(".kf-label", { hasText: /^Murders in / }) });
  await expect(kf).toContainText("Too few cases to compare reliably with other areas");
  await expect(kf).not.toContainText(/than \d+% of areas/);
  // The ratio chart: no "Murder ≈1×" bar.
  const bar = page.locator(".rb li", { has: page.locator(".rb-label", { hasText: /^Murder$/ }) });
  await expect(bar).toContainText("0 cases: too few cases to compare reliably");
  await expect(bar).not.toContainText("×");
});

test("F8: refused stored details are kept but not printed, with a message; real names print", async ({
  page,
}) => {
  const saps = JSON.stringify({ name: "Sandton SAPS Crime Intelligence", agency: "", phone: "10111" });
  await page.addInitScript((v) => {
    if (!sessionStorage.getItem("seeded")) {
      sessionStorage.setItem("seeded", "1");
      localStorage.setItem("zastats-agent", v);
    }
  }, saps);
  await page.goto("./area/douglasdale/report/");
  const panel = page.locator("[data-agent-panel]");
  if ((await panel.count()) === 0) return; // branding off: nothing prints, nothing to type into
  // Never a silent deletion (Red Team round 3, S1): kept in storage, not printed, and the panel says why.
  await expect(panel.locator("[data-agent-error]")).toContainText(
    "still kept in this browser, but are not printed",
  );
  await expect(page.locator("[data-agent-line]:not([hidden])")).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("zastats-agent"))).toBe(saps);
  // A real name that the round 3 prefix screen refused now prints.
  await panel.locator('[data-agent-field="name"]').fill("Safeer Patel");
  await panel.locator('[data-agent-field="agency"]').fill("");
  // The seeded phone, 10111, is the police's: still refused.
  await expect(panel.locator("[data-agent-error]")).toContainText("police emergency number");
  await panel.locator('[data-agent-field="phone"]').fill("");
  await expect(panel.locator("[data-agent-error]")).toBeHidden();
  await expect(page.locator("[data-agent-line] [data-agent-text]").first()).toHaveText("“Safeer Patel”");
  // A typed claim prints nothing and is not saved; what was saved before stays.
  await panel.locator('[data-agent-field="agency"]').fill("SafeHomes Realty");
  await expect(panel.locator("[data-agent-error]")).toBeVisible();
  await expect(page.locator("[data-agent-line]:not([hidden])")).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("zastats-agent"))).not.toContain("SafeHomes");
  await panel.locator('[data-agent-field="agency"]').fill("Veilig Eiendomme");
  await expect(panel.locator("[data-agent-error]")).toBeVisible();
  await panel.locator('[data-agent-field="agency"]').fill("\ua731\u1d00\ua730\u1d07 Homes");
  await expect(panel.locator("[data-agent-error]")).toBeVisible();
  await expect(page.locator("[data-agent-line]:not([hidden])")).toHaveCount(0);
});

const pdfPages = (pdf: Buffer) => (pdf.toString("latin1").match(/\/Type\s*\/Page(?![s\w])/g) ?? []).length;

test("reports with the longer F9 notes still print on exactly two A4 pages, branded or not", async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "PDF printing needs Chromium");
  // Hamburg, Fraserburg and Van Reenen: 0, 4 and 3 murders, each "too few cases to compare reliably".
  const ids = ["hamburg", "fraserburg", "van-reenen"];
  for (const id of ids) {
    await page.goto(`./area/${id}/report/`);
    await page.evaluate(() => window.dispatchEvent(new Event("beforeprint")));
    expect(pdfPages(await page.pdf({ format: "A4", printBackground: true })), `${id} unbranded`).toBe(2);
  }
  await page.addInitScript(() =>
    localStorage.setItem(
      "zastats-agent",
      JSON.stringify({
        name: "Pieter Vandermerwe-Testagent",
        agency: "Kliprivier Testhuis Eiendomme",
        phone: "082 555 0199",
      }),
    ),
  );
  for (const id of ids) {
    await page.goto(`./area/${id}/report/`);
    await expect(page.locator("[data-agent-line]").first()).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new Event("beforeprint")));
    expect(pdfPages(await page.pdf({ format: "A4", printBackground: true })), `${id} branded`).toBe(2);
  }
  // A pack of three back-filled business districts.
  await page.goto("./pack/?ids=sandton,bramley,brooklyn");
  await expect(page.locator("[data-agent-line]").first()).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event("beforeprint")));
  expect(pdfPages(await page.pdf({ format: "A4", printBackground: true })), "pack").toBe(2);
});

test("Final pass: the finder says why Sandton is not in Families; its page says it is in the finder", async ({
  page,
}) => {
  await page.goto(`./finder/?in=${encodeURIComponent("metro:Johannesburg District")}&for=families`);
  await expect(page.locator("#finder-status")).toContainText(/out of \d+ areas/);
  await expect(page.locator("#finder-why")).toBeVisible();
  await expect(page.locator("#finder-why")).toContainText(
    /Sandton is left out of Families because home burglary is [\d,]+× the SA rate\./,
  );
  // No reason is given for an area the list shows.
  for (const name of await page.locator("#finder-results li strong").allInnerTexts())
    await expect(page.locator("#finder-why")).not.toContainText(`${name} is left out`);
  await page.goto("./area/sandton/");
  const note = page.locator("[data-visitor]");
  await expect(note).toContainText("It is in the area finder with this note");
  await expect(note).not.toContainText("left out of rankings and the finder");
});

test("J2: Hamburg's analysis section gives no murder rank, ratio or smoothed rate from 0 to 4 cases", async ({
  page,
}) => {
  await page.goto("./area/hamburg/");
  const section = page.locator("section.analysis");
  await expect(section).not.toContainText(/\d+ of \d+ on murder/);
  const exp = section.locator(".exp-row", { has: page.locator("span", { hasText: /^Murder$/ }) });
  await expect(exp).toContainText("0 cases: too few cases to compare reliably");
  await expect(exp).not.toContainText("×");
  const vr = section.locator("tr", { has: page.locator("a", { hasText: /^Van Reenen$/ }) });
  await expect(vr).toContainText("too few cases to compare reliably");
  await expect(vr).not.toContainText("55,4");
});
