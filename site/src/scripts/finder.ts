/** The area finder page. State lives in the URL; DOM is built with textContent only. */
import {
  FACTORS,
  PRESETS,
  presetRank,
  SHOWN,
  whyLeftOut,
  type Factor,
  type FinderRow,
  type Weights,
} from "../lib/finder";
import { areaUrl } from "../lib/paths";
import { lowerText } from "../lib/format";
import {
  amenityWord,
  bandWord,
  districtLabel,
  MIN_CASES_FOR_RATIO,
  ratioText,
  schoolWord,
} from "../lib/scale";

const lc = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
import { loadRows } from "./rows";
import { initSaveButtons, saveButton } from "./saved";

const LAST_REGION = "za-stats:finder-in";

const LEVELS = ["Doesn't matter", "Nice to have", "Important", "Essential"];

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

const LABEL = Object.fromEntries(FACTORS.map((f) => [f.key, lowerText(f.label)])) as Record<Factor, string>;

export async function initFinder(): Promise<void> {
  const form = document.getElementById("finder") as HTMLFormElement | null;
  const out = document.getElementById("finder-results");
  const status = document.getElementById("finder-status");
  if (!form || !out || !status) return;

  status.textContent = "Loading areas…";
  let rows: FinderRow[];
  try {
    rows = await loadRows();
  } catch (err) {
    console.warn("Finder data failed to load", err);
    status.textContent =
      "The area figures didn't load, so we can't rank areas right now. Check your connection and reload the page.";
    status.classList.add("error");
    return;
  }
  const region = form.querySelector<HTMLSelectElement>("#region")!;
  const sliders = new Map<Factor, HTMLInputElement>();
  for (const f of FACTORS) {
    const input = form.querySelector<HTMLInputElement>(`input[name="${f.key}"]`);
    if (input) sliders.set(f.key, input);
  }
  const presetButtons = [...form.querySelectorAll<HTMLButtonElement>("button[data-preset]")];

  const readUrl = () => {
    const q = new URLSearchParams(location.search);
    // Only a preset the page offers (a preset whose blurb failed its build-time check is not offered).
    const preset = PRESETS.find(
      (p) => p.key === q.get("for") && presetButtons.some((b) => b.dataset.preset === p.key),
    );
    let want = q.get("in");
    // No place in the link: the place chosen last time, if any.
    if (!want)
      try {
        want = localStorage.getItem(LAST_REGION);
      } catch {
        want = null;
      }
    if (want && [...region.options].some((o) => o.value === want)) region.value = want;
    // A custom set of weights in the link: show the sliders that made it.
    const tune = document.getElementById("finder-tune") as HTMLDetailsElement | null;
    if (tune && !preset && FACTORS.some((f) => q.has(f.key))) tune.open = true;
    // A shared custom link lists only the factors that matter; the rest are 0.
    const custom = !preset && FACTORS.some((f) => q.has(f.key));
    for (const [k, input] of sliders) {
      const v = q.has(k)
        ? Number(q.get(k))
        : (preset?.weights[k] ?? (preset || custom ? 0 : Number(input.value)));
      input.value = String(Math.max(0, Math.min(3, Number.isFinite(v) ? v : 0)));
    }
    markPreset(preset?.key ?? null);
  };

  const blurb = document.getElementById("preset-blurb");
  const markPreset = (key: string | null) => {
    presetButtons.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.preset === key)));
    if (blurb) blurb.textContent = presetButtons.find((b) => b.dataset.preset === key)?.dataset.blurb ?? "";
  };

  const weights = (): Weights => {
    const w: Weights = {};
    for (const [k, input] of sliders) w[k] = Number(input.value);
    return w;
  };

  const render = (push: boolean) => {
    for (const [k, input] of sliders) {
      const label = form.querySelector(`[data-level="${k}"]`);
      if (label) label.textContent = LEVELS[Number(input.value)] ?? "";
      input.setAttribute("aria-valuetext", LEVELS[Number(input.value)] ?? "");
    }
    const w = weights();
    const r = region.value;
    const pool = rows.filter((x) =>
      r === "" ? false : r.startsWith("metro:") ? x.district === r.slice(6) : x.province === r.slice(5),
    );
    const presetKey = presetButtons.find((b) => b.getAttribute("aria-pressed") === "true")?.dataset.preset;
    const preset = PRESETS.find((p) => p.key === presetKey);
    const all = presetRank(pool, w, preset);
    const ranked = all.slice(0, SHOWN);
    const any = Object.values(w).some(Boolean);
    const left = pool.length - pool.filter((x) => x.ok !== false).length;
    status.classList.remove("error");
    status.textContent =
      r === ""
        ? "Pick a city above to see its best areas."
        : !any
          ? "Pick at least one thing that matters."
          : `${ranked.length ? `Top ${ranked.length}` : "No"} matches out of ${pool.length} areas${
              left ? ` (${left} left out: too few residents, a harbour or airport, or no SAPS figures)` : ""
            }${preset ? `. ${all.length} meet the ${lowerText(preset.label)} minimums` : ""}.`;
    out.replaceChildren(
      ...(any && r !== "" ? ranked : []).map(({ r: x, m, missing, of }, i) => {
        const li = el("li", "finder-row");
        const a = el("a");
        a.href = areaUrl(x.id);
        a.append(el("span", "finder-rank", String(i + 1)), el("strong", undefined, x.name));
        const where = el(
          "span",
          "small muted",
          ` ${districtLabel(x.district).replace(/ District$/, "")}, ${x.province}`,
        );
        const meter = el("span", "finder-match");
        const bar = el("span", "finder-match-bar");
        bar.style.setProperty("--m", `${m}%`);
        bar.setAttribute("aria-hidden", "true");
        meter.append(el("span", undefined, `${m}% match`), bar);
        const chips = el("span", "finder-chips small");
        chips.append(
          el(
            "span",
            undefined,
            // The tile's own word, with its "but armed robbery 2,5×" (Red Team round 3, S3: Pretoria Central).
            `Recorded violent crime: ${x.vband === null || x.vband === undefined ? "no figure" : lc(x.vword ?? bandWord(x.vband))}`,
          ),
          el(
            "span",
            undefined,
            `Recorded home burglary: ${
              x.burglary === null || x.burglary === undefined
                ? "no figure"
                : // Below 10 cases a ratio is noise: the count, as on the area page (lib/scale.ts MIN_CASES_FOR_RATIO).
                  typeof x.burglaryCases === "number" && x.burglaryCases < MIN_CASES_FOR_RATIO
                  ? `${x.burglaryCases} ${x.burglaryCases === 1 ? "case" : "cases"}`
                  : `${ratioText(x.burglary)} the SA rate`
            }`,
          ),
          el(
            "span",
            undefined,
            `Shops and services: ${x.amenities === null ? "none mapped" : lowerText(amenityWord(x.amenities))}`,
          ),
          el(
            "span",
            undefined,
            `Schools: ${x.schools === null || x.schools === undefined ? "too few to rate" : lowerText(schoolWord(x.schools))}`,
          ),
        );
        li.append(
          a,
          where,
          meter,
          saveButton({ id: x.id, name: x.name, where: `${districtLabel(x.district)}, ${x.province}` }),
          chips,
        );
        // The visitor caveat beside the result, as on the area page (business districts that are lived in).
        if (x.caveat) {
          // A short tag that opens to the full caveat, as in the rankings (the text is always on the page).
          const cv = el("details", "rank-tag finder-caveat");
          cv.setAttribute("data-visitor", "");
          cv.append(el("summary", undefined, "Visitor area"), el("p", "small muted", x.caveat));
          li.append(cv);
        }
        if (preset && (preset.weights.schools ?? 0) > 0 && (x.schools === null || x.schools === undefined))
          li.append(el("span", "finder-missing small", "No school rating: check the schools yourself."));
        if (missing.length)
          li.append(
            el(
              "span",
              "finder-missing small muted",
              `Matched on ${of - missing.length} of ${of}: no figure for ${missing.map((f) => LABEL[f]).join(", ")}, so it was left out rather than counted against the area.`,
            ),
          );
        return li;
      }),
    );
    // "Why isn't Sandton here?": each business district this preset leaves out, with its reason (judge R3).
    const why = document.getElementById("finder-why");
    if (why) {
      const lines = preset && any && r !== "" ? whyLeftOut(pool, preset, all) : [];
      why.hidden = lines.length === 0;
      why.replaceChildren(
        ...(lines.length ? [el("strong", undefined, "Why isn't it here? ")] : []),
        ...lines.map((l) => el("span", "finder-why-line", `${l.text} `)),
      );
    }
    initSaveButtons(out);
    if (push) {
      try {
        if (r !== "") localStorage.setItem(LAST_REGION, r);
      } catch {
        /* private mode */
      }
      const q = new URLSearchParams();
      if (r !== "") q.set("in", r);
      const preset = presetButtons.find((b) => b.getAttribute("aria-pressed") === "true")?.dataset.preset;
      if (preset) q.set("for", preset);
      else for (const [k, v] of Object.entries(w)) if (v) q.set(k, String(v));
      history.replaceState(null, "", `${location.pathname}${q.size ? `?${q}` : ""}`);
    }
  };

  presetButtons.forEach((b) =>
    b.addEventListener("click", () => {
      const p = PRESETS.find((x) => x.key === b.dataset.preset);
      if (!p) return;
      for (const [k, input] of sliders) input.value = String(p.weights[k] ?? 0);
      markPreset(p.key);
      render(true);
    }),
  );
  for (const input of sliders.values())
    input.addEventListener("input", () => {
      markPreset(null);
      render(true);
    });
  region.addEventListener("change", () => render(true));
  // City buttons: a shortcut for the select, which stays the one source of the choice.
  const cities = [...document.querySelectorAll<HTMLButtonElement>("[data-city]")];
  const paintCities = () => {
    for (const c of cities) c.setAttribute("aria-pressed", String(c.dataset.city === region.value));
  };
  for (const c of cities)
    c.addEventListener("click", () => {
      region.value = c.dataset.city ?? "";
      region.dispatchEvent(new Event("change"));
    });
  region.addEventListener("change", paintCities);
  paintCities();
  form.addEventListener("submit", (e) => e.preventDefault());

  readUrl();
  render(false);
}
