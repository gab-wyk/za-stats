import type { APIRoute } from "astro";
import { areaProfile } from "../../lib/areaprofile";
import { getIndex } from "../../lib/data";

/** The long part of an area's profile, read when someone opens "Full profile" in the map's panel. */
export function getStaticPaths() {
  return getIndex().map((row) => ({ params: { id: row.id } }));
}

export const GET: APIRoute = ({ params }) =>
  new Response(JSON.stringify(areaProfile(params["id"] as string)), {
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
