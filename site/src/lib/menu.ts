/** The site's one menu: the same names in the same order on the map and on the pages of text. */
import { url } from "./paths";

export const SITE_MENU = [
  { href: url(""), label: "Map", open: "start" },
  { href: url("?all=1"), label: "All areas", open: "browse" },
  { href: url("?layer=compare"), label: "Compare areas on the map", open: "compare-layer" },
  { href: url("analysis/"), label: "How crime varies", open: null },
  { href: url("about/"), label: "About the data", open: null },
] as const;
