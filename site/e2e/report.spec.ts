/** The printable summary as paper: two sheets the width of A4, hardly ever scaled, with nothing set too small. */
import { expect, test } from "@playwright/test";

test("a printed sheet is A4 wide, at full size, in type no smaller than 7 pt", async ({ page }) => {
  // A long lede, a big city centre, a rural precinct, one with a long name, one without figures.
  for (const id of ["bramley", "durban-central", "acornhoek", "steve-vukile-tshwete", "weza"]) {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`./area/${id}/report/`);
    await page.evaluate(() => document.fonts.ready);
    await page.emulateMedia({ media: "print" });
    const sheets = await page.$$eval(".rp-page", (els) =>
      els.map((e) => ({
        mm: (e.getBoundingClientRect().width / 96) * 25.4,
        fit: Number((e as HTMLElement).style.getPropertyValue("--fit") || 1),
        smallest: Math.min(
          ...[...e.querySelectorAll("*")]
            .filter((x) => [...x.childNodes].some((n) => n.nodeType === 3 && n.textContent?.trim()))
            .filter((x) => x.getClientRects().length)
            .map((x) => {
              const svg = x.closest("svg");
              const unit = svg ? svg.getBoundingClientRect().width / svg.viewBox.baseVal.width : 1;
              return Number.parseFloat(getComputedStyle(x).fontSize) * unit * 0.75;
            }),
        ),
      })),
    );
    expect(sheets, id).toHaveLength(2);
    for (const s of sheets) {
      expect(s.mm, id).toBeCloseTo(210, 0);
      expect(s.fit, id).toBeGreaterThanOrEqual(0.97);
      expect(s.smallest, id).toBeGreaterThanOrEqual(7);
    }
  }
});

test("the summary's name makes a clean file name, and its addresses are links", async ({ page }) => {
  await page.goto("./area/sea-point/report/");
  await expect(page).toHaveTitle(/^Sea Point police precinct summary, \w{3} \d{4}, za-stats$/);
  await expect(page.locator(".rp-foot a")).toHaveCount(3);
});
