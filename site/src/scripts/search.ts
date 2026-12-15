/** Home page search. All DOM is built with textContent: no HTML strings, nothing to inject. */
import { containingArea, nearest } from "../lib/geo";
import {
  inUmbrella,
  matchedPlace,
  searchAreas,
  suburbPageFor,
  umbrellaFor,
  type SuburbPage,
} from "../lib/search";
import { areaUrl, url } from "../lib/paths";
import type { FinderRow } from "../lib/finder";
import { bandTone, bandWord, districtLabel } from "../lib/scale";
import type { IndexRow } from "../lib/types";
import { geocode } from "./geocode";
import { loadAreas } from "./areamap";
import { loadIndex } from "./stations";
import { loadRows } from "./rows";
import { initSaveButtons, saveButton } from "./saved";

type Row = IndexRow & { population: number | null; reading: FinderRow | undefined };

/** The index with each area's residents and readings, for ranking and for the words on each result. */
let merged: Promise<Row[]> | undefined;
function loadSearchRows(): Promise<Row[]> {
  const p =
    merged ??
    Promise.all([loadIndex(), loadRows().catch(() => [] as FinderRow[])]).then(([index, rows]): Row[] => {
      const byId = new Map(rows.map((r) => [r.id, r]));
      return index.map((r) => ({
        ...r,
        population: byId.get(r.id)?.population ?? null,
        reading: byId.get(r.id),
      }));
    });
  merged = p;
  p.catch(() => (merged = undefined));
  return p;
}

/** The same words as the area page's first two ratings. */
function words(row: Row): HTMLSpanElement {
  const span = el("span", "result-words small");
  const r = row.reading;
  if (!r) return span;
  if (r.status === "no_data") {
    span.append(el("span", "muted", "No SAPS figures"));
    return span;
  }
  if (r.status === "too_small" || r.violent === null) {
    span.append(el("span", "muted", "Too few residents to rate"));
    return span;
  }
  if (r.vband === null || r.vband === undefined) return span;
  // The same words as the area page: recorded violent crime against the SA rate.
  const w = bandWord(r.vband);
  span.append(
    el(
      "span",
      `tone-${bandTone(r.vband)}`,
      `Recorded violent crime ${w.charAt(0).toLowerCase()}${w.slice(1)}`,
    ),
  );
  return span;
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

function resultItem(row: Row, extra?: string): HTMLLIElement {
  const li = el("li");
  const a = el("a", "result");
  a.href = areaUrl(row.id);
  const left = el("div");
  left.append(
    el("div", undefined, row.name),
    el("div", "where", extra ?? `${districtLabel(row.district)}, ${row.province}`),
  );
  a.append(left, words(row));
  li.className = "result-row";
  li.append(
    a,
    saveButton({ id: row.id, name: row.name, where: `${districtLabel(row.district)}, ${row.province}` }),
  );
  return li;
}

/** The suburb pilot pages inlined in the page (pages/index.astro), or none. */
function suburbPages(): SuburbPage[] {
  try {
    return JSON.parse(document.getElementById("suburb-pages")?.textContent ?? "[]") as SuburbPage[];
  } catch {
    return [];
  }
}

function suburbItem(p: SuburbPage): HTMLLIElement {
  const li = el("li", "result-row");
  const a = el("a", "result");
  a.href = url(`suburb/${p.slug}/`);
  const left = el("div");
  left.append(
    el("div", undefined, p.name),
    el("div", "where", `Suburb page · crime for the ${p.precinct} police area`),
  );
  a.append(left);
  li.append(a);
  return li;
}

export function initSearch(): void {
  const pages = suburbPages();
  const form = document.getElementById("search-form") as HTMLFormElement | null;
  const input = document.getElementById("q") as HTMLInputElement | null;
  const list = document.getElementById("results") as HTMLUListElement | null;
  const status = document.getElementById("status");
  const locate = document.getElementById("locate") as HTMLButtonElement | null;
  if (!form || !input || !list || !status) return;

  const say = (msg: string) => (status.textContent = msg);
  const show = (items: HTMLLIElement[]) => {
    list.replaceChildren(...items);
    initSaveButtons(list);
  };
  // Announce how many results there are, once typing pauses, not on every keystroke.
  let sayTimer: number | undefined;
  const sayLater = (msg: string) => {
    window.clearTimeout(sayTimer);
    sayTimer = window.setTimeout(() => say(msg), 400);
  };

  const showNearest = async (lat: number, lon: number, label: string) => {
    const rows = await loadSearchRows();
    const areas = await loadAreas().catch(() => undefined);
    const inside = areas ? containingArea({ lat, lon }, areas.features) : undefined;
    const home = inside ? rows.find((r) => r.id === inside.properties.id) : undefined;
    const hits = nearest({ lat, lon }, rows, home ? 4 : 3)
      .filter((h) => h.item.id !== home?.id)
      .slice(0, 3);
    const items = hits.map((h) => resultItem(h.item, `Nearby area · ${districtLabel(h.item.district)}`));
    const where = `${label.charAt(0).toUpperCase()}${label.slice(1)}`;
    if (home) {
      say(`${where} is in the ${home.name} area. Nearby areas follow.`);
      show([resultItem(home, `The area this address is in · ${districtLabel(home.district)}`), ...items]);
    } else {
      say(`${where} is outside every mapped area. The closest ones:`);
      show(items);
    }
  };

  // Area, town and suburb names: instant, local.
  input.addEventListener("input", async () => {
    const q = input.value;
    if (q.trim().length < 2) {
      show([]);
      say("");
      return;
    }
    let rows: Row[];
    try {
      rows = await loadSearchRows();
    } catch {
      say("The list of areas didn't load. Check your connection and reload the page.");
      return;
    }
    if (input.value !== q) return; // a newer keystroke is on its way
    const hits = searchAreas(rows, q, 6);
    const u = umbrellaFor(q);
    const covered = u ? rows.filter((r) => inUmbrella(u, r)).length : 0;
    const group: HTMLLIElement[] = [];
    if (u && covered > 1) {
      const li = el("li", "result-group");
      li.append(el("b", undefined, `${u.label} is covered by ${covered} areas. `));
      if (u.rankings) {
        const a = el("a", undefined, `See them ranked`);
        a.href = url(`rankings/${u.rankings}/`);
        li.append(a, document.createTextNode(" or "));
      }
      const f = el("a", undefined, u.rankings ? "use the area finder" : "Use the area finder");
      f.href = url("finder/");
      li.append(f, document.createTextNode(". The biggest areas:"));
      group.push(li);
    }
    const sub = suburbPageFor(pages, q);
    show([
      ...group,
      ...(sub ? [suburbItem(sub.page)] : []),
      ...hits.map((r) => {
        const place = matchedPlace(r, q);
        return resultItem(r, place ? `Takes in ${place} · ${districtLabel(r.district)}` : undefined);
      }),
    ]);
    if (hits.length || sub) {
      say("");
      sayLater(
        `${hits.length + (sub ? 1 : 0)} ${hits.length + (sub ? 1 : 0) === 1 ? "result" : "results"} found. Press the down arrow to choose, or Enter for the first.`,
      );
    } else {
      window.clearTimeout(sayTimer);
      say("No area, town or suburb by that name. Press Search to look up the address.");
    }
  });

  // Arrow keys move from the box into the suggestions and between them; Escape goes back.
  const links = () => [...list.querySelectorAll<HTMLAnchorElement>("a.result")];
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" && links().length) {
      e.preventDefault();
      links()[0]?.focus();
    }
  });
  list.addEventListener("keydown", (e) => {
    const all = links();
    const i = all.indexOf(document.activeElement as HTMLAnchorElement);
    if (i < 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      all[Math.min(all.length - 1, i + 1)]?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (i === 0) input.focus();
      else all[i - 1]?.focus();
    } else if (e.key === "Escape") {
      e.preventDefault();
      input.focus();
    }
  });

  // Addresses: only on submit (Nominatim policy).
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const q = input.value.trim();
    if (q.length < 2) return;
    let rows: Row[];
    try {
      rows = await loadSearchRows();
    } catch {
      say("The list of areas didn't load. Check your connection and reload the page.");
      return;
    }
    const first = searchAreas(rows, q, 1)[0];
    const named = (n: string) => n.toLowerCase() === q.toLowerCase();
    // A suburb with its own pilot page, named exactly: that page, unless an area has the very same name.
    const sub = suburbPageFor(pages, q);
    if (sub?.exact && !(first && named(first.name))) {
      window.location.assign(url(`suburb/${sub.page.slug}/`));
      return;
    }
    const exact = first && (named(first.name) || (first.places ?? []).some(named));
    // A city name: its ranking, not the city-centre precinct that happens to share the name.
    const u = umbrellaFor(q);
    if (u?.rankings && !(first && named(first.name))) {
      window.location.assign(url(`rankings/${u.rankings}/`));
      return;
    }
    // Anything that doesn't look like a street address goes to the first suggestion on screen.
    const addressLike = /\d|,/.test(q);
    if (first && (exact || !addressLike)) {
      window.location.assign(areaUrl(first.id));
      return;
    }
    if (!navigator.onLine) {
      say("You seem to be offline, so we can't look up addresses. Area, town and suburb names still work.");
      return;
    }
    say("Looking up the address with OpenStreetMap…");
    try {
      const hit = await geocode(q);
      if (!hit) {
        say(
          `OpenStreetMap found no address matching "${q}" in South Africa. Try the street with its suburb or town, or type just the suburb.`,
        );
        return;
      }
      await showNearest(hit.lat, hit.lon, hit.label);
    } catch (err) {
      console.warn("Address lookup failed", err);
      say(
        first
          ? `We couldn't look up that address right now. The closest name match is ${first.name}: it is in the list below.`
          : "We couldn't look up that address right now (OpenStreetMap isn't answering). Try the suburb or town name.",
      );
    }
  });

  locate?.addEventListener("click", () => {
    if (!("geolocation" in navigator)) {
      say("Your browser can't share its location.");
      return;
    }
    locate.disabled = true;
    say("Finding your location…");
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        locate.disabled = false;
        await showNearest(pos.coords.latitude, pos.coords.longitude, "your location");
      },
      (err) => {
        locate.disabled = false;
        say(
          err.code === err.PERMISSION_DENIED
            ? "Location permission was denied."
            : "Couldn't get your location.",
        );
      },
      { timeout: 10_000, maximumAge: 300_000 },
    );
  });

  const initial = new URLSearchParams(window.location.search).get("q");
  if (initial) {
    input.value = initial;
    input.dispatchEvent(new Event("input"));
  }
}
