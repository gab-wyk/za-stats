import type { APIRoute } from "astro";
import { areaRows, COLUMNS } from "../lib/areatable";
import { allStations } from "../lib/scores";

/**
 * The police-area figures shown on the place page: one row per area, the same cells as the
 * "Every area in X" tables, as text. The place page fetches it once (about 200 KB).
 */
export const GET: APIRoute = () => {
  const rows = areaRows([...allStations().keys()]).map((r) => ({
    id: r.id,
    name: r.name,
    flag: r.flag,
    cells: Object.fromEntries(COLUMNS.map((c) => [c.key, r.cells[c.key].text])),
  }));
  return new Response(JSON.stringify({ columns: COLUMNS, rows }), {
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
};
