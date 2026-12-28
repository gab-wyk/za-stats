import type { APIRoute } from "astro";
import { getIndex, getMeta, getStation } from "../../lib/data";
import { standing } from "../../lib/dist";
import { glanceTiles } from "../../lib/glance";
import { getScorecard } from "../../lib/scores";
import { areaTopics, type KeyNum } from "../../lib/topics";
import { monthLabel, num } from "../../lib/format";
import { groundOf } from "../../lib/living";

/**
 * Everything the map's panel shows for the police precinct a spot falls in, one small file each
 * (about 3 KB), so a tap reads only what it needs. The words and figures are the area page's own
 * (lib/topics.ts, lib/glance.ts): one source of truth, so the panel never says something the area
 * page doesn't.
 */
export function getStaticPaths() {
  return getIndex().map((row) => ({ params: { id: row.id } }));
}

/** A key figure, with where it stands among precincts (or councils) in words. */
function fig(k: KeyNum) {
  const standsAt = k.dist && k.v !== null && k.v !== undefined ? standing(k.dist, k.v) : null;
  return {
    value: k.value,
    label: k.what ?? k.label,
    ...(k.what && k.where ? { where: k.where } : {}),
    ...(k.note ? { note: k.note } : {}),
    ...(standsAt ? { standing: standsAt.text } : {}),
  };
}

const sentence = (t: string | null) => (t && !/[.!?]$/.test(t) ? `${t}.` : t);

/** What to know beside the precinct's school figures. */
function schoolNote(id: string, tile: string | null): string | null {
  const national = getMeta().area?.schools?.national_pass;
  return getScorecard(id).schools && national
    ? `Across South Africa ${num(national, 0)}% passed. A pass rate counts passes, not marks.`
    : sentence(tile);
}

/** Tap water: how many homes went without for two days or more, and the council's quality score. */
function water(s: ReturnType<typeof getStation>) {
  const r = s.municipality?.residents;
  const wq = s.municipality?.water_quality;
  return {
    cuts: r?.water_cut_48h ?? null,
    where: r ? groundOf(r) : null,
    quality: wq?.blue ?? null,
    qualityYear: getMeta().area?.water_quality?.blue_year ?? null,
  };
}

export const GET: APIRoute = ({ params }) => {
  const id = params["id"] as string;
  const s = getStation(id);
  const card = getScorecard(id);
  const t = areaTopics(s);
  const meta = getMeta();
  const tiles = glanceTiles(s, card).map((x) => ({
    key: x.key,
    label: x.label,
    word: x.word,
    tone: x.tone,
    level: x.level ?? null,
    note: x.note ?? null,
  }));
  const body = {
    id,
    name: s.name,
    province: s.province,
    muni: s.municipality?.name ?? null,
    population: s.area?.population ?? null,
    status: card.status.status,
    tiles,
    crime: {
      lede: t.safetyLede,
      visitors: t.visitorsLede,
      nums: t.safetyNums.map(fig),
      ratios: t.ratioRows.map((r) => ({
        key: r.key,
        label: r.label,
        ratio: r.ratio,
        count: r.count,
        few: r.few,
        change: r.change,
        rank: r.rank,
      })),
      to: t.dataTo,
      year: meta.latest_year,
    },
    schools: {
      nums: t.schoolFigs.map(fig),
      // The DBE list has no coordinates for this province: "0 schools nearby" would be wrong.
      unplaced: (getMeta().area?.schools?.unplaced_provinces ?? []).includes(s.province),
      word: schoolNote(id, tiles.find((x) => x.key === "schools")?.note ?? null),
    },
    living: { lede: t.livingLede, nums: t.livingNums.map(fig) },
    services: { lede: t.svcLede, nums: t.svcNums.map(fig) },
    environment: { lede: t.envLede, nums: t.envNums.map(fig) },
    // The panel's own lines for water and air: the figures, with the ground and the year they cover.
    water: water(s),
    air: s.living?.air?.pm25 ?? null,
    council: { lede: t.councilLede, nums: t.councilNums.map(fig), muni: t.muniName },
    updated: meta.partial ? monthLabel(meta.partial.last_month) : meta.latest_year,
  };
  return new Response(JSON.stringify(body), {
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
};
