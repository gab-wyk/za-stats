import type { APIRoute } from "astro";
import { getIndex, getMeta } from "../lib/data";
import { dataDate, indexable } from "../lib/seo";

/** Pages whose content does not follow the data: no lastmod rather than a false one. */
const STATIC = new Set(["about/", "privacy/", "licences/"]);

/** Every page that is not an area; the other files in src/pages forward old addresses. */
const PAGES = ["", "analysis/", "about/", "licences/", "privacy/"];

export const GET: APIRoute = ({ site }) => {
  const base = import.meta.env.BASE_URL.replace(/\/?$/, "/");
  // The data's own date: it moves when new figures arrive, not on every deploy.
  const lastmod = dataDate(getMeta());
  const index = getIndex();
  const paths = [
    ...PAGES,
    // Areas SAPS publishes nothing for are noindex, so they stay out of the sitemap too.
    ...index.filter((r) => indexable(r as { data_status?: string })).map((r) => `area/${r.id}/`),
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
