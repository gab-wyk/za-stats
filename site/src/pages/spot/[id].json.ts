import type { APIRoute } from "astro";
import { getIndex, getMeta, getStation } from "../../lib/data";
import { standing, shareBelow, spreadOf, measureOf } from "../../lib/dist";
import { glanceTiles } from "../../lib/glance";
import { getScorecard } from "../../lib/scores";
import { areaTopics, type KeyNum } from "../../lib/topics";
import { monthLabel } from "../../lib/format";
import { residentsWhere } from "../../lib/living";

/**
 * Everything the map's panel shows for the police area a spot falls in, one small file per area
 * (about 3 KB), so a tap reads only what it needs. The words and figures are the area page's own
 * (lib/topics.ts, lib/glance.ts): one source of truth, so the panel never says something the area
 * page doesn't. Each figure carries where it stands among all areas for the strip beside it.
 */
export function getStaticPaths() {
  return getIndex().map((row) => ({ params: { id: row.id } }));
}

/** A key figure, with where it stands among areas (0 = worst or lowest, 100 = best or highest). */
function fig(k: KeyNum) {
  const out: Record<string, unknown> = { value: k.value, label: k.label };
  if (k.note) out["note"] = k.note;
  if (k.dist && k.v !== null && k.v !== undefined) {
    const st = standing(k.dist, k.v);
    const sp = spreadOf(k.dist);
    if (st && sp) {
      const m = measureOf(k.dist);
      const below = shareBelow(sp, k.v);
      out["standing"] = st.text;
      out["tone"] = st.tone;
      // The strip reads left to right, worse to better; neutral measures low to high.
      out["at"] = Math.round(m.better === "low" ? 100 - below : below);
      out["scale"] = m.better === null ? "lowhigh" : "worsebetter";
    }
  }
  return out;
}

/** Tap water: how many homes went without for two days or more, and the council's quality score. */
function water(s: ReturnType<typeof getStation>) {
  const r = s.municipality?.residents;
  const wq = s.municipality?.water_quality;
  return {
    cuts: r?.water_cut_48h ?? null,
    where: r ? residentsWhere(r).replace(/^the /, "") : null,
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
      nums: t.safetyNums.map(fig),
      ratios: t.ratioRows.map((r) => ({
        key: r.key,
        label: r.label,
        ratio: r.ratio,
        count: r.count,
        few: r.few,
      })),
      to: t.dataTo,
      year: meta.latest_year,
    },
    schools: { nums: t.schoolFigs.map(fig), word: tiles.find((x) => x.key === "schools")?.note ?? null },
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
