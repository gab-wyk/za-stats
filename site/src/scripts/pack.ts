/**
 * The 3-area pack (pages/pack.astro): loads each area's card.json (the compare page's data, same origin) and
 * lays the areas side by side on two A4 sheets. Requests carry only area ids: never the agent's details,
 * which scripts/agent.ts writes onto the sheets from local storage. DOM built with textContent only.
 */
import { whatsappHref } from "../lib/agent";
import { num } from "../lib/format";
import type { AreaCard } from "../lib/glance";
import { url } from "../lib/paths";
import { cases, FEW_CASES_NOTE, fewMurders, ratioText } from "../lib/scale";
import { initAgentPanel } from "./agent";
import { fitPages, fitReport } from "./reportscale";

const MAX = 3;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

export function packIds(search: string): string[] {
  const raw = new URLSearchParams(search).get("ids") ?? "";
  return [
    ...new Set(
      raw
        .split(",")
        .map((s) => s.trim())
        .filter((s) => /^[a-z0-9-]+$/.test(s)),
    ),
  ].slice(0, MAX);
}

export async function initPack(): Promise<void> {
  const cfg = JSON.parse(document.getElementById("pack-config")?.textContent ?? "{}") as {
    latest: string;
    site: string;
  };
  const one = document.getElementById("pack-one")!;
  const two = document.getElementById("pack-two")!;
  const sheets = document.querySelector<HTMLElement>(".rp");
  const status = document.getElementById("pack-status");
  const ids = packIds(window.location.search);
  document.getElementById("print")?.addEventListener("click", () => window.print());
  const refit = () => sheets && fitPages(sheets);
  if (document.querySelector("[data-agent-line]")) initAgentPanel(refit);

  if (!ids.length) {
    one.replaceChildren(el("p", undefined, "No areas picked. Choose up to three on the compare page."));
    const a = el("a", undefined, "Open compare");
    a.href = url("compare/");
    one.append(a);
    return;
  }
  let cards: AreaCard[];
  try {
    cards = await Promise.all(
      ids.map((id) =>
        fetch(url(`area/${encodeURIComponent(id)}/card.json`)).then((r) => {
          if (!r.ok) throw new Error(id);
          return r.json() as Promise<AreaCard>;
        }),
      ),
    );
  } catch {
    one.replaceChildren(el("p", undefined, "Couldn't load these areas. Check the link and try again."));
    return;
  }
  const names = cards.map((c) => c.name);
  document.getElementById("pack-title")!.textContent =
    names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0]!;
  document.title = `${names.join(", ")}: area pack | za-stats`;
  if (status)
    status.textContent = "Prints on two A4 pages. To keep a PDF, choose “Save as PDF” in the print dialog.";

  // WhatsApp: the pack's own address (area ids only) and a fixed line. Never the agent's details.
  const share = document.querySelector<HTMLAnchorElement>("[data-whatsapp]");
  if (share) {
    share.href = whatsappHref(`${names.join(", ")}: area pack`, `${cfg.site}pack/?ids=${ids.join(",")}`);
    share.hidden = false;
  }
  const urls = document.getElementById("pack-urls");
  if (urls) {
    const home = cfg.site.replace(/^https?:\/\//, "").replace(/\/$/, "");
    urls.replaceChildren(
      document.createTextNode(`Full profiles at ${home}/area/: `),
      el("b", undefined, cards.map((c) => c.id).join(", ")),
    );
  }

  // ---- page one: the ratings side by side ----
  const table = el("table", "pack-table");
  const head = el("tr");
  head.append(el("td"));
  for (const c of cards) {
    const th = el("th", undefined, c.name);
    th.scope = "col";
    th.append(el("span", "pd small", c.where));
    head.append(th);
  }
  const thead = el("thead");
  thead.append(head);
  const body = el("tbody");
  const row = (label: string, cell: (c: AreaCard) => Node[]) => {
    const tr = el("tr");
    const th = el("th", undefined, label);
    th.scope = "row";
    tr.append(th);
    for (const c of cards) {
      const td = el("td");
      td.append(...cell(c));
      tr.append(td);
    }
    body.append(tr);
  };
  row("Residents", (c) => [el("span", "pw num", num(c.population))]);
  for (const [i, t0] of (cards[0]?.tiles ?? []).entries())
    row(t0.label, (c) => {
      const t = c.tiles[i]!;
      return [
        el("span", `pw tone-${t.tone}`, t.word),
        ...(t.note ? [el("span", "pd", t.note)] : []),
        ...(t.lines ?? []).map((l) => el("span", "pd muted", l)),
      ];
    });
  row("Crime trend", (c) =>
    c.trend
      ? [el("span", `pw tone-${c.trend.tone}`, c.trend.word), el("span", "pd", c.trend.detail)]
      : [el("span", "muted", "Not rated")],
  );
  if (cards.some((c) => c.caveatText || c.carNote))
    row("Notes", (c) => [el("span", "pd", [c.caveatText, c.carNote].filter(Boolean).join(" ") || "–")]);
  table.append(thead, body);
  one.replaceChildren(table);

  // ---- page two: crime per resident, and each area in a sentence ----
  const rates = el("table", "pack-table");
  const h2 = el("tr");
  h2.append(el("td"));
  for (const c of cards) {
    const th = el("th", undefined, c.name);
    th.scope = "col";
    h2.append(th);
  }
  const t2 = el("thead");
  t2.append(h2);
  const b2 = el("tbody");
  for (const [i, r0] of (cards[0]?.rates ?? []).entries()) {
    const tr = el("tr");
    const th = el("th", undefined, r0.label);
    th.scope = "row";
    tr.append(th);
    for (const c of cards) {
      const r = c.rates[i]!;
      const td = el("td");
      if (r.rate === null || !r.national)
        td.append(el("span", "muted", c.status === "ok" ? "–" : "Not rated"));
      // F9: 0 to 4 murders are a count with plain words, never a smoothed rate or ratio.
      else if (fewMurders(r.key, r.count))
        td.append(el("span", "pw num", cases(r.count!)), el("span", "pd", FEW_CASES_NOTE));
      else
        td.append(
          el("span", "pw num", `${num(r.rate, r.rate < 10 ? 1 : 0)} per 100 000`),
          el(
            "span",
            "pd",
            `${ratioText(r.rate / r.national)} the SA rate; ${num(r.count)} ${r.count === 1 ? "case" : "cases"}`,
          ),
        );
      tr.append(td);
    }
    b2.append(tr);
  }
  rates.append(t2, b2);
  const verdicts = el("div", "pack-verdicts");
  for (const c of cards) {
    const p = el("p");
    p.append(el("b", undefined, `${c.name}. `), document.createTextNode(c.verdict));
    verdicts.append(p);
  }
  two.replaceChildren(
    el("h2", "pack-h2", `Recorded crime per resident, ${cfg.latest}`),
    rates,
    el(
      "p",
      "small muted",
      "Rates are smoothed where counts are small, so one or two cases do not swing them.",
    ),
    el("h2", "pack-h2", "Each area in brief"),
    verdicts,
  );
  if (sheets) fitReport(sheets);
}
