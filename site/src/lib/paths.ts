/** Base-aware URLs: the site is served under a sub-path on GitHub Pages. */

const BASE = import.meta.env.BASE_URL.replace(/\/?$/, "/");

export function url(path = ""): string {
  return BASE + path.replace(/^\//, "");
}

export function areaUrl(id: string): string {
  return url(`area/${encodeURIComponent(id)}/`);
}

export function provinceUrl(slug: string): string {
  return url(`province/${slug}/`);
}

export function dataUrl(file: string): string {
  return url(`data/${file}`);
}

/** The place page for one point; five decimals (about a metre) keep the link short. */
export function placeHref(p: { lat: number; lon: number }, label?: string): string {
  const round = (x: number) => String(Math.round(x * 1e5) / 1e5);
  const q = new URLSearchParams({ lat: round(p.lat), lon: round(p.lon) });
  if (label) q.set("label", label);
  return url(`place/?${q}`);
}
