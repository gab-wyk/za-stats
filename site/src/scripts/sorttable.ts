/**
 * Click a column heading to sort a table by it; click again to reverse. Cells sort by their data-sort
 * value: numbers numerically (highest first on the first click), text A to Z, empty values always last.
 */
export function initSortableTables(): void {
  for (const table of document.querySelectorAll<HTMLTableElement>("table[data-sortable]")) {
    const body = table.tBodies[0];
    if (!body) continue;
    const heads = [...table.querySelectorAll<HTMLTableCellElement>("thead th")];
    heads.forEach((th, col) => {
      const btn = th.querySelector<HTMLButtonElement>("button[data-sort-col]");
      if (!btn) return;
      const asText = btn.dataset.sortType === "text";
      btn.addEventListener("click", () => {
        const now = th.getAttribute("aria-sort");
        const first = asText ? "ascending" : "descending";
        const next = now === first ? (first === "ascending" ? "descending" : "ascending") : first;
        for (const h of heads) h.removeAttribute("aria-sort");
        th.setAttribute("aria-sort", next);
        const sign = next === "ascending" ? 1 : -1;
        const key = (r: HTMLTableRowElement) => r.cells[col]?.dataset.sort ?? "";
        const rows = [...body.rows].sort((a, b) => {
          const x = key(a);
          const y = key(b);
          if (x === "" || y === "") return x === y ? 0 : x === "" ? 1 : -1;
          return sign * (asText ? x.localeCompare(y, "en-ZA") : Number(x) - Number(y));
        });
        body.append(...rows);
      });
    });
  }
}

/**
 * Filters above a sortable table: each select keeps rows whose column value is at most (or at least) the
 * chosen figure. A row with no figure for an active filter (no data, or too few cases for a rate) is
 * hidden, and the status line says how many were hidden that way. Choices live in the URL.
 */
export function initTableFilters(): void {
  const form = document.querySelector<HTMLFormElement>("form[data-filters]");
  const table = document.querySelector<HTMLTableElement>("table[data-sortable]");
  const status = form?.querySelector<HTMLElement>("[data-filter-status]");
  if (!form || !table || !status) return;
  const selects = [...form.querySelectorAll<HTMLSelectElement>("select[data-filter-col]")];
  const q = new URLSearchParams(location.search);
  for (const s of selects) {
    const v = q.get(s.name);
    if (v && [...s.options].some((o) => o.value === v)) s.value = v;
  }
  const apply = () => {
    const rows = [...(table.tBodies[0]?.rows ?? [])];
    let shown = 0;
    let missing = 0;
    for (const r of rows) {
      let ok = true;
      let lacks = false;
      for (const s of selects) {
        if (!s.value) continue;
        const raw = r.cells[Number(s.dataset.filterCol)]?.dataset.sort ?? "";
        if (raw === "") {
          ok = false;
          lacks = true;
          continue;
        }
        const x = Number(raw);
        const lim = Number(s.value);
        if (s.dataset.filterOp === "max" ? x > lim : x < lim) ok = false;
      }
      r.hidden = !ok;
      if (ok) shown++;
      else if (lacks) missing++;
    }
    const active = selects.some((s) => s.value);
    status.textContent = !active
      ? `Showing all ${rows.length} areas.`
      : `Showing ${shown} of ${rows.length} areas.` +
        (missing
          ? ` ${missing} more have no figure for a filter you chose, or too few cases for a rate, so they are hidden too.`
          : "");
    const next = new URLSearchParams(location.search);
    for (const s of selects) {
      if (s.value) next.set(s.name, s.value);
      else next.delete(s.name);
    }
    const qs = next.toString();
    history.replaceState(null, "", qs ? `?${qs}` : location.pathname);
  };
  form.addEventListener("change", apply);
  form.addEventListener("submit", (e) => e.preventDefault());
  if (selects.some((s) => s.value)) apply();
}
