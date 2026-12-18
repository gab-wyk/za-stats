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

/** One spot, opened on the map (the home page); five decimals (about a metre) keep the link short. */
export function placeHref(p: { lat: number; lon: number }, label?: string): string {
  const round = (x: number) => String(Math.round(x * 1e5) / 1e5);
  const q = new URLSearchParams({ lat: round(p.lat), lon: round(p.lon) });
  if (label) q.set("label", label);
  return url(`?${q}`);
}

/** Two spots side by side on the map: /?lat=..&lon=..&label=..&lat2=..&lon2=..&label2=.. */
export function spotsHref(
  a: { lat: number; lon: number },
  aLabel: string | undefined,
  b: { lat: number; lon: number },
  bLabel?: string,
): string {
  const round = (x: number) => String(Math.round(x * 1e5) / 1e5);
  const q = new URLSearchParams({ lat: round(a.lat), lon: round(a.lon) });
  if (aLabel) q.set("label", aLabel);
  q.set("lat2", round(b.lat));
  q.set("lon2", round(b.lon));
  if (bLabel) q.set("label2", bLabel);
  return url(`?${q}`);
}
