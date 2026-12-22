/**
 * The code a site owner pastes to embed an area's scorecard. The iframe starts tall enough for
 * a 320 px phone; the loader script then sizes it to its content, which the embed page
 * reports with postMessage (pages/area/[id]/embed.astro, public/embed.js). Unit-tested.
 */
import { areaUrl, url } from "./paths";

/** Tall enough for the scorecard at 320 px wide, so it never clips if the script is stripped. */
export const EMBED_FALLBACK_HEIGHT = 620;

export const HEIGHT_MESSAGE = "za-stats:height";

const attr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

export function embedSnippet(id: string, name: string, site: URL | string | undefined): string {
  const src = new URL(`${areaUrl(id)}embed/`, site).href;
  const loader = new URL(url("embed.js"), site).href;
  return (
    `<iframe src="${attr(src)}" title="${attr(name)} official figures by za-stats" width="100%" ` +
    `height="${EMBED_FALLBACK_HEIGHT}" style="border:0;width:100%;max-width:640px" loading="lazy" data-za-stats></iframe>\n` +
    `<script async src="${attr(loader)}"></script>`
  );
}
