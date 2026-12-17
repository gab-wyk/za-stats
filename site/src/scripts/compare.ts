/**
 * Compare page: the area page's ratings side by side, then residents and crime per resident.
 * State lives in the URL (?ids=a,b,c). DOM built with textContent only.
 */
import { firstWithData, num, pct } from "../lib/format";
import type { AreaCard } from "../lib/glance";
import { areaUrl, url } from "../lib/paths";
import { matchedPlace, searchAreas } from "../lib/search";
import { cases, FEW_CASES_NOTE, fewMurders } from "../lib/scale";
import { lineChart } from "./charts";
import { loadIndex } from "./stations";
import { getSaved } from "./saved";

const MAX = 3;
const SERIES = ["--series-1", "--series-2", "--series-3"];

interface Config {
  years: string[];
  latest: string;
  previous: string | null;
  pairs: { label: string; ids: string }[];
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

const cardCache = new Map<string, Promise<AreaCard>>();
function loadCard(id: string): Promise<AreaCard> {
  if (!cardCache.has(id)) {
    const p = fetch(url(`area/${encodeURIComponent(id)}/card.json`)).then((r) => {
      if (!r.ok) throw new Error(`Unknown area "${id}"`);
      return r.json() as Promise<AreaCard>;
    });
    p.catch(() => cardCache.delete(id));
    cardCache.set(id, p);
  }
  return cardCache.get(id) as Promise<AreaCard>;
}

/** "3,4× SA" for a rate against the national rate. */
const times = (rate: number, national: number) => {
  const r = rate / national;
  return r >= 0.87 && r <= 1.15 ? "about the SA rate" : `${num(r, r < 10 ? 1 : 0)}× SA`;
};

function idsFromUrl(): string[] {
  const raw = new URLSearchParams(window.location.search).get("ids") ?? "";
  return [
    ...new Set(
      raw
        .split(",")
        .map((s) => s.trim())
        .filter((s) => /^[a-z0-9-]+$/.test(s)),
    ),
  ].slice(0, MAX);
}

function writeUrl(ids: string[]): void {
  const u = new URL(window.location.href);
  if (ids.length) u.searchParams.set("ids", ids.join(","));
  else u.searchParams.delete("ids");
  history.replaceState(null, "", u);
}

export async function initCompare(): Promise<void> {
  const cfg = JSON.parse(document.getElementById("compare-config")?.textContent ?? "{}") as Config;
  const input = document.getElementById("add") as HTMLInputElement;
  const suggestions = document.getElementById("add-results") as HTMLDivElement;
  const picked = document.getElementById("picked") as HTMLDivElement;
  const out = document.getElementById("out") as HTMLDivElement;
  const status = document.getElementById("compare-status");
  const say = (msg: string) => {
    if (status) status.textContent = msg;
  };
  const index = await loadIndex();
  const alias = new Map(index.flatMap((r) => r.aliases.map((a) => [a, r.id] as const)));
  const known = new Set(index.map((r) => r.id));
  const asked = idsFromUrl().map((id) => alias.get(id) ?? id);
  // Drop ids we don't have (an old or mistyped link) rather than blanking the whole comparison.
  const unknown = asked.filter((id) => !known.has(id));
  let ids = [...new Set(asked.filter((id) => known.has(id)))].slice(0, MAX);
  // No areas in the link: start from the shortlist.
  const fromShortlist = asked.length === 0 && getSaved().length > 0;
  if (fromShortlist)
    ids = getSaved()
      .map((x) => x.id)
      .filter((id) => known.has(id))
      .slice(0, MAX);
  const nameOf = (id: string) => index.find((r) => r.id === id)?.name ?? id;
  let chart: { destroy(): void } | undefined;

  const renderPicked = () => {
    picked.replaceChildren(
      ...ids.map((id, i) => {
        const row = index.find((r) => r.id === id);
        const b = el("button", "chip", `${row?.name ?? id} ✕`);
        b.type = "button";
        b.style.borderColor = `var(${SERIES[i]})`;
        b.setAttribute("aria-label", `Remove ${row?.name ?? id}`);
        b.addEventListener("click", () => {
          const at = ids.indexOf(id);
          ids = ids.filter((x) => x !== id);
          update();
          say(`${nameOf(id)} removed. Comparing ${ids.length} ${ids.length === 1 ? "area" : "areas"}.`);
          // Focus the next chip, or the box once none are left.
          const chips = picked.querySelectorAll<HTMLButtonElement>("button");
          (chips[Math.min(at, chips.length - 1)] ?? input).focus();
        });
        return b;
      }),
    );
    input.disabled = ids.length >= MAX;
    input.placeholder =
      ids.length >= MAX ? "Remove an area to add another" : "Start typing an area, town or suburb";
  };

  const render = async () => {
    chart?.destroy();
    const note = unknown.length
      ? el(
          "p",
          "small muted",
          `We don't have an area called ${unknown.map((u) => `"${u}"`).join(", ")}, so it was left out.`,
        )
      : null;
    if (!ids.length) {
      const empty = el("div", "compare-empty");
      empty.append(
        el(
          "p",
          "muted",
          "No areas picked yet. Add areas above, or shortlist them as you browse and they appear here. Or try one of these:",
        ),
      );
      const ul = el("ul", "plain-links");
      for (const p of cfg.pairs) {
        const li = el("li");
        const a = el("a", undefined, p.label);
        a.href = `?ids=${p.ids}`;
        li.append(a);
        ul.append(li);
      }
      empty.append(ul);
      out.replaceChildren(...(note ? [note] : []), empty);
      return;
    }
    let cards: AreaCard[];
    try {
      cards = await Promise.all(ids.map(loadCard));
    } catch {
      out.replaceChildren(el("p", undefined, "Couldn't load the figures for these areas. Please try again."));
      return;
    }

    const table = el("table", "compare-table");
    const thead = el("thead");
    const hr = el("tr");
    hr.append(el("td"));
    cards.forEach((c, i) => {
      const th = el("th");
      th.scope = "col";
      const a = el("a", undefined, c.name);
      a.href = areaUrl(c.id);
      th.append(a, el("div", "small muted", c.where));
      th.style.borderBottom = `3px solid var(${SERIES[i]})`;
      hr.append(th);
    });
    thead.append(hr);
    const tbody = el("tbody");
    const section = (label: string) => {
      stackSection(label);
      const tr = el("tr", "compare-section");
      const th = el("th", undefined, label);
      th.colSpan = cards.length + 1;
      th.scope = "colgroup";
      tr.append(th);
      tbody.append(tr);
    };
    // Phones get the same rows as stacked blocks: one per measure, one line per area.
    const stack = el("div", "compare-stack");
    const stackSection = (label: string) => stack.append(el("h3", "compare-stack-section", label));
    // On phones the table's column heads are gone: the areas, linked, at the top of the stack.
    const stackHead = el("ul", "compare-stack-head");
    cards.forEach((c, i) => {
      const li = el("li");
      const nm = el("span", "compare-stack-area");
      nm.style.setProperty("--swatch", `var(${SERIES[i]})`);
      const a = el("a", undefined, c.name);
      a.href = areaUrl(c.id);
      nm.append(a);
      li.append(nm, el("span", "small muted", ` ${c.where}`));
      stackHead.append(li);
    });
    stack.append(stackHead);
    const addRow = (
      label: string,
      cell: (c: AreaCard) => Node | string,
      cls = "",
      score?: (c: AreaCard) => number | undefined,
    ) => {
      // The best area on a rated row gets a mark, when the areas differ.
      const scores = score ? cards.map(score) : [];
      const top = Math.max(...scores.filter((x): x is number => x !== undefined));
      const rated = scores.filter((x) => x !== undefined).length;
      const isBest = (i: number) =>
        rated > 1 && scores[i] === top && scores.filter((x) => x === top).length < rated;
      const block = el("div", "compare-stack-row");
      block.append(el("div", "compare-stack-label", label));
      const dl = el("ul");
      cards.forEach((c, i) => {
        const li = el("li");
        const nm = el("span", "compare-stack-area", c.name);
        nm.style.setProperty("--swatch", `var(${SERIES[i]})`);
        const v = cell(c);
        const val = el("span", cls);
        val.append(typeof v === "string" ? document.createTextNode(v) : v.cloneNode(true));
        if (isBest(i)) val.append(el("span", "best-mark", " Best"));
        li.append(nm, val);
        dl.append(li);
      });
      block.append(dl);
      stack.append(block);
      const tr = el("tr");
      const th = el("th", undefined, label);
      th.scope = "row";
      tr.append(th);
      cards.forEach((c, i) => {
        const td = el("td", cls);
        const v = cell(c);
        td.append(typeof v === "string" ? document.createTextNode(v) : v);
        if (isBest(i)) {
          td.classList.add("is-best");
          td.append(el("span", "best-mark", "Best"));
        }
        tr.append(td);
      });
      tbody.append(tr);
    };
    const rating = (word: string, tone: string, note?: string, lines: string[] = []) => {
      const span = el("span");
      span.append(el("b", `tone-${tone}`, word));
      if (note) span.append(el("div", "small muted", note));
      for (const l of lines) span.append(el("div", "small muted", l));
      return span;
    };

    // The one-sentence verdicts, under the table and folded: the table is the answer.
    const short = el("ul", "compare-verdicts");
    cards.forEach((c, i) => {
      const li = el("li");
      const nm = el("b", "compare-stack-area");
      const link = el("a", undefined, c.name);
      link.href = url(`area/${c.id}/`);
      nm.append(link);
      nm.style.setProperty("--swatch", `var(${SERIES[i]})`);
      li.append(nm, document.createTextNode(` ${c.verdict}`));
      short.append(li);
    });
    addRow("Residents (Census 2022)", (c) => num(c.population), "num");
    section("Ratings, the same as on each area page");
    for (const [i, t0] of (cards[0]?.tiles ?? []).entries()) {
      addRow(
        t0.label,
        (c) => {
          const t = c.tiles[i]!;
          // Crime: the national position only; the per-crime figures are in the rows below.
          const crime = t.key === "violent" || t.key === "property";
          return crime && t.lines?.[0]
            ? rating(t.word, t.tone, t.lines[0].replace(/^Nationally: /, "Nationally "))
            : t.key === "schools" && t.word === "Not rated"
              ? rating(t.word, t.tone, "Too few high schools publish matric results to rate them")
              : rating(t.word, t.tone, t.note);
        },
        "",
        (c) => c.tiles[i]?.level,
      );
    }
    addRow("Crime trend", (c) =>
      c.trend ? rating(c.trend.word, c.trend.tone, c.trend.detail) : el("span", "muted", "Not rated"),
    );
    if (cards.some((c) => c.caveat))
      addRow("Visitors", (c) =>
        c.caveat
          ? el("span", "small", c.caveatText ?? "Many visitors or commuters: per-resident crime reads high")
          : "–",
      );
    if (cards.some((c) => c.carNote))
      addRow("Theft from cars", (c) => (c.carNote ? el("span", "small", c.carNote) : "–"));
    section(`Crime per 100 000 residents, ${cfg.latest} (smoothed where numbers are small)`);
    for (const [i, r0] of (cards[0]?.rates ?? []).entries()) {
      addRow(
        r0.label,
        (c) => {
          const r = c.rates[i]!;
          if (r.rate === null || !r.national)
            return el("span", "muted", c.status === "ok" ? "–" : "Not rated");
          // F9: 0 to 4 murders are a count with plain words, never a smoothed rate or ratio.
          if (fewMurders(r.key, r.count)) {
            const few = el("span");
            few.append(el("b", undefined, cases(r.count!)), el("div", "small muted", FEW_CASES_NOTE));
            return few;
          }
          const span = el("span");
          span.append(
            el("b", undefined, num(r.rate, r.rate < 10 ? 1 : 0)),
            el(
              "div",
              "small muted",
              `${times(r.rate, r.national)}; ${num(r.count)} ${r.count === 1 ? "case" : "cases"}`,
            ),
          );
          return span;
        },
        "num",
      );
    }
    addRow(`Serious crimes, ${cfg.latest}`, (c) => num(c.total), "num");
    addRow(
      `Change, financial year ${cfg.latest} on ${cfg.previous ?? "the year before"}`,
      (c) => pct(c.yoy),
      "num",
    );
    table.append(thead, tbody);

    const box = el("div", "chart-box");
    const canvas = el("canvas");
    canvas.setAttribute("role", "img");
    canvas.setAttribute(
      "aria-label",
      `Line chart of yearly serious crime per 100 000 residents at ${cards.map((c) => c.name).join(", ")}.`,
    );
    box.append(canvas);
    const card = el("div", "card");
    const h = el("h2", undefined, "Serious crime per 100 000 residents, each year");
    h.style.marginTop = "0";
    const legend = el("div", "legend");
    cards.forEach((c, i) => {
      const span = el("span", undefined, c.name);
      span.style.setProperty("--swatch", `var(${SERIES[i]})`);
      legend.append(span);
    });
    card.append(
      h,
      legend,
      box,
      el(
        "p",
        "small muted",
        "Every year is divided by the Census 2022 population, so this shows the shape over time, not exact past rates.",
      ),
    );

    const tableCard = el("div", "card table-wrap compare-table-card");
    tableCard.tabIndex = 0;
    tableCard.setAttribute("role", "region");
    tableCard.setAttribute("aria-label", "Comparison table");
    tableCard.append(table);
    const wrap = el("div");
    wrap.style.marginTop = "1.5rem";
    card.style.marginTop = "1rem";
    // The answer in a line: which area comes out better on each rated question.
    const takeaway = el("p", "compare-takeaway");
    const better: string[] = [];
    const phrase: Record<string, string> = {
      violent: "less violent crime",
      property: "fewer break-ins and less car crime",
      schools: "better matric results",
      convenience: "more shops and services close by",
    };
    for (const [i, t0] of (cards[0]?.tiles ?? []).entries()) {
      const p = phrase[t0.key];
      if (!p) continue;
      const lv = cards.map((c) => c.tiles[i]?.level);
      const have = lv.filter((x): x is number => x !== undefined);
      if (have.length < 2) continue;
      const top = Math.max(...have);
      const best = cards.filter((_, j) => lv[j] === top);
      if (best.length === have.length) continue;
      better.push(`${best.map((c) => c.name).join(" and ")} ${best.length > 1 ? "have" : "has"} ${p}`);
    }
    const unrated = cards.filter((c) => c.status === "no_data").map((c) => c.name);
    const tail = unrated.length
      ? ` ${unrated.join(" and ")} ${unrated.length > 1 ? "have" : "has"} no SAPS crime figures.`
      : "";
    takeaway.textContent =
      (better.length
        ? `${better.join("; ")}.`.replace(/^./, (x) => x.toUpperCase())
        : cards.length > 1
          ? "On the ratings these areas come out the same; the crime figures below show the differences."
          : "Add another area to compare.") + tail;
    const why = el("details", "row compare-why");
    const whySum = el("summary");
    whySum.append(el("span", "row-title", "What each area page says"));
    why.append(whySum, short);
    wrap.append(takeaway, tableCard, stack, why, card);
    const from =
      fromShortlist && !shownShortlistNote ? el("p", "small muted", "Comparing your shortlist.") : null;
    shownShortlistNote = true;
    out.replaceChildren(...(note ? [note] : []), ...(from ? [from] : []), wrap);
    // F3: start at the first year any of them has a figure, not over empty years.
    const start = firstWithData(...cards.map((c) => c.series));
    chart = lineChart(
      canvas,
      cfg.years.slice(start),
      cards.map((c, i) => ({
        label: c.name,
        data: c.series
          .slice(start)
          .map((v) =>
            v === null || !c.population || c.status !== "ok" ? null : Math.round((v / c.population) * 1e5),
          ),
        colorVar: SERIES[i] as string,
      })),
    );
  };

  let shownShortlistNote = false;
  const update = () => {
    writeUrl(ids);
    renderPicked();
    void render();
  };

  input.addEventListener("input", () => {
    const hits = searchAreas(
      index.filter((r) => !ids.includes(r.id)),
      input.value,
      6,
    );
    suggestions.replaceChildren(
      ...hits.map((r) => {
        const place = matchedPlace(r, input.value);
        const b = el("button", "chip", `${r.name}${place ? ` (takes in ${place})` : ""} · ${r.province}`);
        b.type = "button";
        b.addEventListener("click", () => {
          if (ids.length >= MAX) return;
          ids = [...ids, r.id];
          input.value = "";
          suggestions.replaceChildren();
          update();
          say(`${r.name} added. Comparing ${ids.length} ${ids.length === 1 ? "area" : "areas"}.`);
          (input.disabled ? picked.querySelector<HTMLButtonElement>("button:last-child") : input)?.focus();
        });
        return b;
      }),
    );
  });

  // Enter adds the first suggestion; the arrow keys move into the suggestions, as on the home page.
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") {
      const first = suggestions.querySelector<HTMLButtonElement>("button");
      if (first) {
        e.preventDefault();
        first.focus();
      }
      return;
    }
    if (e.key !== "Enter") return;
    e.preventDefault();
    suggestions.querySelector<HTMLButtonElement>("button")?.click();
  });
  suggestions.addEventListener("keydown", (e) => {
    const all = [...suggestions.querySelectorAll<HTMLButtonElement>("button")];
    const i = all.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0) return;
    if (e.key === "ArrowDown" || e.key === "ArrowRight") {
      e.preventDefault();
      all[Math.min(all.length - 1, i + 1)]?.focus();
    } else if (e.key === "ArrowUp" || e.key === "ArrowLeft") {
      e.preventDefault();
      (i === 0 ? input : all[i - 1])?.focus();
    } else if (e.key === "Escape") {
      e.preventDefault();
      input.focus();
    }
  });

  update();
}
