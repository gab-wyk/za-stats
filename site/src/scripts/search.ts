/**
 * The search box. Names answer as you type, from the site's own list; a street address is looked up
 * only on Enter. Every answer is handed to the map (scripts/mapapp.ts): nothing here opens a page.
 * All DOM is built with textContent: no HTML strings, nothing to inject.
 */
import { areaHref, placeHref, url } from "../lib/paths";
import { addressLike, norm, search, type Hit } from "../lib/search";
import { geocode } from "./geocode";
import { loadSearchData } from "./searchdata";

export interface SearchOptions {
  /** A name was chosen from the list. */
  onHit: (hit: Hit) => void;
  /** An address or the reader's own location was found. */
  onSpot: (p: { lat: number; lon: number }, label: string) => void;
  /** Known to be in the sea or another country. */
  isElsewhere: (p: { lat: number; lon: number }) => boolean;
}
export interface SearchBox {
  /** Show what is open on the map in the box, and close the list. */
  show: (name: string) => void;
  /** A line under the box. */
  say: (msg: string) => void;
}

const hrefOf = (h: Hit) =>
  h.type === "group" ? url(`?g=${h.slug}`) : h.type === "area" ? areaHref(h.id) : placeHref(h, h.name);

export function initSearch({ onHit, onSpot, isElsewhere }: SearchOptions): SearchBox {
  const get = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const form = get<HTMLFormElement>("mx-search");
  const input = get<HTMLInputElement>("mx-q");
  const list = get<HTMLUListElement>("mx-results");
  const status = get("mx-status");
  const locate = get<HTMLButtonElement>("mx-locate");

  // Announce how many results there are once typing pauses, not on every keystroke.
  let sayTimer: number | undefined;
  const say = (msg: string, wait = 0) => {
    window.clearTimeout(sayTimer);
    if (wait) sayTimer = window.setTimeout(() => (status.textContent = msg), wait);
    else status.textContent = msg;
  };
  const close = () => {
    list.replaceChildren();
    say("");
  };
  const choose = (hit: Hit) => {
    close();
    input.value = hit.name;
    input.blur();
    onHit(hit);
  };
  const item = (hit: Hit) => {
    const li = document.createElement("li");
    const a = document.createElement("a");
    a.className = "result";
    a.href = hrefOf(hit);
    for (const [cls, text] of [
      ["result-name", hit.name],
      ["where", hit.sub],
    ] as const) {
      const s = document.createElement("span");
      s.className = cls;
      s.textContent = text;
      a.append(s);
    }
    a.addEventListener("click", (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey) return; // a new tab, as for any link
      e.preventDefault();
      choose(hit);
    });
    li.append(a);
    return li;
  };
  const hitsFor = async (q: string): Promise<Hit[] | null> => {
    try {
      return search(await loadSearchData(), q);
    } catch {
      say("The list of places didn't load. Check your connection and try again.");
      return null;
    }
  };

  input.addEventListener("focus", () => input.select());
  input.addEventListener("input", async () => {
    const q = input.value;
    if (q.trim().length < 2) {
      close();
      return;
    }
    const hits = await hitsFor(q);
    if (!hits || input.value !== q || document.activeElement !== input) return; // a newer keystroke, or gone
    list.replaceChildren(...hits.map(item));
    if (hits.length) {
      say("");
      // For screen readers: the list itself is on screen.
      list.setAttribute("aria-label", `${hits.length} search results`);
    } else {
      say(
        addressLike(q)
          ? "Press Enter to look up this address."
          : "No place by that name. Press Enter to look it up as an address.",
        400,
      );
    }
  });

  // Arrow keys move from the box into the list and along it; Escape goes back, then closes.
  const links = () => [...list.querySelectorAll<HTMLAnchorElement>("a.result")];
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" && links().length) {
      e.preventDefault();
      links()[0]?.focus();
    } else if (e.key === "Escape") close();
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
  document.addEventListener("pointerdown", (e) => {
    const t = e.target as Node;
    if (list.childElementCount && !list.contains(t) && !form.contains(t)) close();
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const q = input.value.trim();
    if (q.length < 2) return;
    const hits = await hitsFor(q);
    const first = hits?.[0];
    // Enter is the first answer on screen, unless the words read as a street address.
    if (first && (!addressLike(q) || norm(first.name) === norm(q))) {
      choose(first);
      return;
    }
    if (!navigator.onLine) {
      say("You seem to be offline, so addresses can't be looked up. Suburb and town names still work.");
      return;
    }
    say("Looking up the address…");
    try {
      const hit = await geocode(q);
      if (!hit) {
        say(`No address matching “${q}” in South Africa. Try the street with its suburb or town.`);
        return;
      }
      const label = hit.label.split(",").slice(0, 3).join(",");
      close();
      input.value = label;
      input.blur();
      onSpot(hit, label);
    } catch (err) {
      console.warn("Address lookup failed", err);
      say("Addresses can't be looked up right now. Try the suburb or town, or tap the map.");
    }
  });

  locate.addEventListener("click", () => {
    if (!("geolocation" in navigator)) {
      say("Your browser can't share its location. Search for your suburb instead.");
      return;
    }
    locate.disabled = true;
    say("Finding your location…");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        locate.disabled = false;
        const p = { lat: pos.coords.latitude, lon: pos.coords.longitude };
        if (isElsewhere(p)) {
          say("You seem to be outside South Africa. Search for a suburb or town instead.");
          return;
        }
        close();
        onSpot(p, "Your location");
      },
      (err) => {
        locate.disabled = false;
        say(
          err.code === err.PERMISSION_DENIED
            ? "Your browser is set not to share your location with this site. Search for your suburb instead."
            : "Your location couldn't be found. Search for your suburb instead.",
        );
      },
      { timeout: 10_000, maximumAge: 300_000 },
    );
  });

  // Links from other pages and sites can carry the words: /?q=Sea+Point
  const initial = new URLSearchParams(window.location.search).get("q");
  if (initial) {
    input.value = initial;
    input.focus({ preventScroll: true });
    input.dispatchEvent(new Event("input"));
  }

  return {
    say,
    show: (name) => {
      // Figures keep arriving while someone types the next name: leave their words and the list alone.
      const at = document.activeElement;
      if (at === input || list.contains(at)) return;
      close();
      input.value = name;
    },
  };
}
