/** Base-aware URLs: the site is served under a sub-path on GitHub Pages. */

const BASE = import.meta.env.BASE_URL.replace(/\/?$/, "/");

export function url(path = ""): string {
  return BASE + path.replace(/^\//, "");
}

export function areaUrl(id: string): string {
  return url(`area/${encodeURIComponent(id)}/`);
}

/**
 * An area's address in the reader's address bar and in links. The review copy (lib/review.ts) holds
 * only some area pages, so there every area opens on the one map page instead.
 */
export function areaHref(id: string): string {
  return import.meta.env.PUBLIC_REVIEW_COPY === "1" ? url(`?area=${encodeURIComponent(id)}`) : areaUrl(id);
}

export function dataUrl(file: string): string {
  return url(`data/${file}`);
}

/** One spot, opened on the map (the home page); five decimals (about a metre) keep the link short. */
export function placeHref(p: { lat: number; lon: number }, label?: string): string {
  const round = (x: number) => String(Math.round(x * 1e5) / 1e5);
  const q = new URLSearchParams({ lat: round(p.lat), lon: round(p.lon) });
  if (label) q.set("label", label);
  return url(`?${q}`);
}
