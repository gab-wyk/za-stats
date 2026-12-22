/**
 * Two jobs, both after layout:
 * 1. Each A4 sheet whose content runs past one page (a long list of places, many council figures) is
 *    scaled down until it fits, so the report always prints on exactly two pages.
 * 2. Nothing is scaled down on screen: narrow screens get the content reflowed as one column
 *    (report-screen.css), so it stays readable and grows with the browser's zoom.
 * Without JavaScript a long sheet flows onto a third page instead.
 */
const PAGE_PX = (296 * 96) / 25.4; // a hair under A4, as in report.css

/** About 4 mm kept free: printers and browsers break lines a little differently, and one more line must still fit. */
const ROOM_PX = 16;

export function fitPages(root: HTMLElement): void {
  // Measure the A4 layout even on a phone, where the screen shows the reflowed column.
  root.classList.add("rp-measure");
  for (const page of root.querySelectorAll<HTMLElement>(".rp-page")) {
    page.style.setProperty("--fit", "1");
    page.classList.remove("rp-shrunk");
    // The content's own height, not the sheet's minimum (297 mm on screen).
    page.style.minHeight = "0";
    const h = page.scrollHeight;
    page.style.minHeight = "";
    const fit = h > PAGE_PX - ROOM_PX ? Math.floor(((PAGE_PX - ROOM_PX) / h) * 1000) / 1000 : 1;
    page.style.setProperty("--fit", String(fit));
    page.classList.toggle("rp-shrunk", fit < 1);
  }
  root.classList.remove("rp-measure");
}

export function fitReport(root: HTMLElement | null): void {
  if (!root) return;
  const fit = () => fitPages(root);
  fit();
  window.addEventListener("beforeprint", fit);
  // Fonts can change line breaks after first layout.
  void document.fonts?.ready.then(fit);
}
