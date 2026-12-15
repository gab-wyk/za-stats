import type { APIRoute, GetStaticPaths } from "astro";
import { categoryLabel, getIndex, getStation } from "../../../lib/data";
import { carNoteText, glanceTiles, visitorText, type AreaCard } from "../../../lib/glance";
import { shortLabel } from "../../../lib/labels";
import { districtLabel } from "../../../lib/scale";
import { getScorecard, verdict } from "../../../lib/scores";
import { RATIO_KEYS } from "../../../lib/topics";

export const getStaticPaths: GetStaticPaths = () => getIndex().map((r) => ({ params: { id: r.id } }));

/** One area's ratings, verdict and rates per resident, for the compare page (a few KB each). */
export const GET: APIRoute = ({ params }) => {
  const s = getStation(params.id as string);
  const c = getScorecard(s.id);
  const rated = c.status.status === "ok";
  const body: AreaCard = {
    id: s.id,
    name: s.name,
    where: `${districtLabel(s.district)}, ${s.province}`,
    status: c.status.status,
    nonres: c.status.nonres,
    population: s.area?.population ?? null,
    verdict: verdict(s, c),
    caveat: c.visitorCaveat,
    caveatText: c.visitor ? visitorText(s.name, c.visitor) : null,
    carNote: c.carNote ? carNoteText(s.name, c.carNote) : null,
    mixed: c.mixed,
    tiles: glanceTiles(s, c),
    trend: c.direction
      ? { word: c.direction.word, tone: c.direction.tone, detail: c.direction.detail }
      : null,
    rates: RATIO_KEYS.map((key) => {
      const r = s.analysis?.rates.find((x) => x.key === key);
      return {
        key,
        label: shortLabel(key, categoryLabel(key)),
        rate: rated ? (r?.eb ?? r?.rate ?? null) : null,
        national: r?.national ?? null,
        count: s.categories.find((x) => x.key === key)?.count ?? null,
      };
    }),
    total: c.status.status === "no_data" ? null : s.total,
    yoy: c.status.status === "no_data" ? null : s.yoy,
    series: s.series,
  };
  return new Response(JSON.stringify(body), {
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
};
