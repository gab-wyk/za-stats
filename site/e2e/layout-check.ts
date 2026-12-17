/**
 * Finds text that sits on top of other text or a control, and anything wider than the screen, from the
 * boxes the browser actually drew. Runs inside the page (page.evaluate), so it must stay self-contained.
 *
 * Text is measured per line (Range.getClientRects on each text node), clipped to every ancestor that hides
 * or scrolls its overflow, so a wide table inside its own scroller is fine but a name drawn over a rating is
 * not. Map canvases are pictures, not text, and are skipped.
 */
export interface LayoutProblem {
  kind:
    | "text-over-text"
    | "text-over-control"
    | "control-over-control"
    | "page-too-wide"
    | "off-screen"
    | "text-cut-off"
    | "text-outside-cell"
    | "text-squeezed";
  a: string;
  b?: string;
}

export function findLayoutProblems(): LayoutProblem[] {
  const SLACK = 2; // px of overlap allowed: glyph boxes of neighbouring lines touch by a pixel or so.

  const vw = document.documentElement.clientWidth;
  type Box = { l: number; t: number; r: number; b: number; el: Element; label: string };

  const describe = (el: Element, text?: string) => {
    const cls =
      typeof el.className === "string" && el.className ? "." + el.className.trim().split(/\s+/)[0] : "";
    const what = (text ?? el.getAttribute("aria-label") ?? el.textContent ?? "").replace(/\s+/g, " ").trim();
    return `${el.tagName.toLowerCase()}${cls} "${what.slice(0, 60)}"`;
  };
  const skip = (el: Element) =>
    !!el.closest(".maplibregl-map, .maplibregl-canvas-container, [data-layout-ignore]");
  const visible = (el: Element) =>
    el.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true });

  // The visible part of a rect: cut by the element itself and every ancestor that clips its overflow.
  const clip = (el: Element, r: { l: number; t: number; r: number; b: number }) => {
    const box = { ...r };
    let horizontallyScrolled = false;
    let cut = false; // part of the text hidden by a box that neither scrolls nor ends it with "…"
    for (let p: Element | null = el; p && p !== document.documentElement; p = p.parentElement) {
      const cs = getComputedStyle(p);
      if (cs.clip && cs.clip !== "auto")
        return { box: { l: 0, t: 0, r: 0, b: 0 }, horizontallyScrolled, cut };
      if (cs.overflowX !== "visible" || cs.overflowY !== "visible") {
        const pr = p.getBoundingClientRect();
        const scrolls = (o: string) => o === "auto" || o === "scroll";
        const before = { ...box };
        if (cs.overflowX !== "visible") {
          box.l = Math.max(box.l, pr.left);
          box.r = Math.min(box.r, pr.right);
          if (scrolls(cs.overflowX) && p.scrollWidth > p.clientWidth + 1) horizontallyScrolled = true;
        }
        if (cs.overflowY !== "visible") {
          box.t = Math.max(box.t, pr.top);
          box.b = Math.min(box.b, pr.bottom);
        }
        const lost =
          (!scrolls(cs.overflowX) && (box.l - before.l > SLACK || before.r - box.r > SLACK)) ||
          (!scrolls(cs.overflowY) && (box.t - before.t > SLACK || before.b - box.b > SLACK));
        if (lost && box.r > box.l && box.b > box.t && cs.textOverflow !== "ellipsis") cut = true;
      }
      if (cs.position === "fixed") break;
    }
    return { box, horizontallyScrolled, cut };
  };

  // The nearest ancestor laid out as a cell of a grid; none for text placed absolutely on purpose.
  const gridItem = (el: Element) => {
    for (let q: Element | null = el; q && q.parentElement; q = q.parentElement) {
      const pos = getComputedStyle(q).position;
      if (pos === "absolute" || pos === "fixed") return null; // placed by hand, like a chart's end label
      const pd = getComputedStyle(q.parentElement).display;
      if (pd === "grid" || pd === "inline-grid") return q;
    }
    return null;
  };

  const texts: Box[] = [];
  const problems: LayoutProblem[] = [];
  const offscreen = new Set<string>();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const el = n.parentElement;
    if (!el || !n.textContent?.trim()) continue;
    if (["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "TITLE", "OPTION"].includes(el.tagName)) continue;
    if (skip(el) || !visible(el)) continue;
    const range = document.createRange();
    range.selectNodeContents(n);
    // Text squeezed into a column a few letters wide ("Key figures" one letter per line, Dec 2026):
    // nothing overlaps, but a sentence that wraps every three letters or fewer is unreadable.
    const words = n.textContent.trim();
    if (words.length >= 30) {
      const lines = [...range.getClientRects()].filter((r) => r.width >= 2 && r.height >= 2).length;
      if (lines >= 8 && words.length / lines < 4) {
        const label = describe(el, n.textContent);
        if (!offscreen.has("squeezed|" + label)) {
          offscreen.add("squeezed|" + label);
          problems.push({ kind: "text-squeezed", a: label });
        }
      }
    }
    for (const r of range.getClientRects()) {
      if (r.width < 2 || r.height < 2) continue; // visually hidden text, collapsed spaces
      const { box, horizontallyScrolled, cut } = clip(el, { l: r.left, t: r.top, r: r.right, b: r.bottom });
      if (box.r - box.l < 2 || box.b - box.t < 2) continue;
      if (box.r <= 0 || box.l >= vw) continue; // parked off-screen on purpose, like the skip link
      if (cut) {
        const label = describe(el, n.textContent);
        if (!offscreen.has("cut|" + label)) {
          offscreen.add("cut|" + label);
          problems.push({ kind: "text-cut-off", a: label });
        }
      }
      if (!horizontallyScrolled && (box.r > vw + SLACK || box.l < -SLACK)) {
        const label = describe(el, n.textContent);
        if (!offscreen.has(label)) {
          offscreen.add(label);
          problems.push({ kind: "off-screen", a: label });
        }
      }
      // Text wider than its table cell or grid cell spills into the next one ("ClaremontViolent crime"),
      // even where the neighbour's words are drawn by CSS and have no box of their own to collide with.
      const cell = gridItem(el) ?? el.closest("td, th");
      if (cell && !horizontallyScrolled) {
        const cr = cell.getBoundingClientRect();
        if (cr.width > 2 && (box.r > cr.right + SLACK || box.l < cr.left - SLACK)) {
          const label = describe(el, n.textContent);
          if (!offscreen.has("cell|" + label)) {
            offscreen.add("cell|" + label);
            problems.push({ kind: "text-outside-cell", a: label });
          }
        }
      }
      texts.push({ ...box, el, label: describe(el, n.textContent) });
    }
  }

  const controls: Box[] = [];
  for (const el of document.querySelectorAll("button, input, select, textarea, [role=button]")) {
    if (skip(el) || !visible(el) || (el as HTMLInputElement).type === "hidden") continue;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    const { box } = clip(el, { l: r.left, t: r.top, r: r.right, b: r.bottom });
    if (box.r - box.l < 2 || box.b - box.t < 2) continue;
    controls.push({ ...box, el, label: describe(el) });
  }

  const overlap = (a: Box, b: Box) =>
    Math.min(a.r, b.r) - Math.max(a.l, b.l) > SLACK && Math.min(a.b, b.b) - Math.max(a.t, b.t) > SLACK;
  const seen = new Set<string>();
  const report = (kind: LayoutProblem["kind"], a: Box, b: Box) => {
    const key = `${kind}|${a.label}|${b.label}`;
    if (seen.has(key)) return;
    seen.add(key);
    problems.push({ kind, a: a.label, b: b.label });
  };

  // Sweep by top edge so the pair check stays fast on long pages.
  const sweep = (
    list: Box[],
    other: Box[] | null,
    kind: LayoutProblem["kind"],
    ok: (a: Box, b: Box) => boolean,
  ) => {
    const all = [...list.map((x) => ({ x, mine: true })), ...(other ?? []).map((x) => ({ x, mine: false }))];
    all.sort((p, q) => p.x.t - q.x.t);
    for (let i = 0; i < all.length; i++) {
      const p = all[i]!;
      for (let j = i + 1; j < all.length && all[j]!.x.t < p.x.b; j++) {
        const q = all[j]!;
        if (other ? p.mine === q.mine : false) continue;
        if (!overlap(p.x, q.x) || !ok(p.x, q.x)) continue;
        const [a, b] = other && !p.mine ? [q.x, p.x] : [p.x, q.x];
        report(kind, a, b);
      }
    }
  };
  sweep(texts, null, "text-over-text", (a, b) => a.el !== b.el || a.label !== b.label);
  sweep(texts, controls, "text-over-control", (t, c) => !c.el.contains(t.el) && !t.el.contains(c.el));
  sweep(controls, null, "control-over-control", (a, b) => !a.el.contains(b.el) && !b.el.contains(a.el));

  if (document.documentElement.scrollWidth > vw + 1) {
    problems.push({
      kind: "page-too-wide",
      a: `${document.documentElement.scrollWidth}px wide in a ${vw}px window`,
    });
  }
  return problems;
}
