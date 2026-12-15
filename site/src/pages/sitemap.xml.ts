import type { APIRoute } from "astro";
import { getIndex, getMeta, getPilots } from "../lib/data";
import { pilotPath } from "../lib/pilots";
import { slug } from "../lib/format";
import { groups } from "../lib/rankings";
import { dataDate, indexable } from "../lib/seo";

/** Pages whose content does not follow the data: no lastmod rather than a false one. */
const STATIC = new Set(["about/", "agents/", "privacy/", "licences/"]);

/** Every top-level page in src/pages, so a new page is never left out of the sitemap. */
const PAGES = Object.keys(import.meta.glob("./*.astro"))
  .map((k) => k.replace(/^\.\//, "").replace(/\.astro$/, ""))
  // 404, and the area pack (a print tool, noindex).
  .filter((n) => n !== "404" && n !== "pack")
  .map((n) => (n === "index" ? "" : `${n}/`));

export const GET: APIRoute = ({ site }) => {
  const base = import.meta.env.BASE_URL.replace(/\/?$/, "/");
  // The data's own date: it moves when new figures arrive, not on every deploy.
  const lastmod = dataDate(getMeta());
  const index = getIndex();
  const paths = [
    ...PAGES,
    "province/",
    "rankings/",
    ...[...new Set(index.map((r) => r.province))].map((p) => `province/${slug(p)}/`),
    // Areas SAPS publishes nothing for are noindex, so they stay out of the sitemap too.
    ...index.filter((r) => indexable(r as { data_status?: string })).map((r) => `area/${r.id}/`),
    ...groups().map((g) => `rankings/${g.slug}/`),
    // The suburb pilot: self-canonical and indexable, so Search Console can compare it with area pages.
    ...getPilots().map((p) => pilotPath(p.slug)),
  ];
  const urls = [...new Set(paths)]
    .map(
      (p) =>
        `<url><loc>${new URL(base + p, site).href}</loc>${STATIC.has(p) ? "" : `<lastmod>${lastmod}</lastmod>`}</url>`,
    )
    .join("");
  return new Response(
    `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>`,
    {
      headers: { "Content-Type": "application/xml; charset=utf-8" },
    },
  );
};
