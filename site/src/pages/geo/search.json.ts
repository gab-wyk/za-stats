import type { APIRoute } from "astro";
import { searchData } from "../../lib/areaspot";

/** Every city, precinct and named place the search box knows; read once, when someone starts typing. */
export const GET: APIRoute = () =>
  new Response(JSON.stringify(searchData()), {
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
