// The two scripts Base.astro writes inline into every page. Astro's CSP hashes only the scripts it
// bundles, so astro.config.mjs hashes these from the same strings: change them here only.

/** Marks the page as scripted before it paints, so CSS can fold the phone menu. */
export const JS_FLAG = `document.documentElement.classList.add("js");`;

/** Opens and closes the phone menu. */
export const MENU = `(() => {
  const b = document.querySelector(".menu-btn");
  const h = document.querySelector(".site-header");
  if (!b || !h) return;
  b.addEventListener("click", () => {
    const open = b.getAttribute("aria-expanded") !== "true";
    b.setAttribute("aria-expanded", String(open));
    h.classList.toggle("menu-open", open);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && h.classList.contains("menu-open")) {
      h.classList.remove("menu-open");
      b.setAttribute("aria-expanded", "false");
      b.focus();
    }
  });
})();`;
