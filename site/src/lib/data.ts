/** Build-time access to the generated data. Never imported by client scripts. */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { displayName, named } from "./scale";
import type { DataSource, IndexRow, Meta, NationalAnalysis, Station } from "./types";

const DATA_DIR = join(process.cwd(), "public", "data");

function read<T>(file: string): T {
  return JSON.parse(readFileSync(join(DATA_DIR, file), "utf-8")) as T;
}

let meta: Meta | undefined;
let index: IndexRow[] | undefined;

export function getMeta(): Meta {
  return (meta ??= read<Meta>("meta.json"));
}

export function getIndex(): IndexRow[] {
  return (index ??= read<IndexRow[]>("index.json").map((r) => ({ ...r, name: displayName(r.id, r.name) })));
}

let sources: DataSource[] | undefined;
/** The pipeline's source registry (one source per topic), with each source's data year. */
export function getSources(): DataSource[] {
  return (sources ??= read<DataSource[]>("sources.json"));
}

/** One source by registry key, e.g. sourceYear("worldpop") for a map caption. */
export function getSource(key: string): DataSource | undefined {
  return getSources().find((s) => s.key === key);
}

let vote: string | undefined;
/** The election behind the map's voter turnout: "2026 local election". */
export function latestVote(): string {
  if (vote === undefined) {
    const at = getIndex().find((r) => getStation(r.id).electoral?.results?.length);
    const last = at && getStation(at.id).electoral!.results.at(-1);
    vote = last ? `${last.year} ${last.election} election` : "";
  }
  return vote;
}

let analysis: NationalAnalysis | undefined;
export function getAnalysis(): NationalAnalysis {
  if (!analysis) {
    analysis = read<NationalAnalysis>("analysis.json");
    for (const id of Object.keys(analysis.names ?? {}))
      analysis.names[id] = displayName(id, analysis.names[id]!);
  }
  return analysis;
}

export function getStation(id: string): Station {
  return named(read<Station>(join("stations", `${id}.json`)));
}

export function categoryLabel(key: string): string {
  return getMeta().categories.find((c) => c.key === key)?.label ?? key;
}

export function tierOf(key: string | null) {
  return getMeta().model.tiers.find((t) => t.key === key) ?? null;
}

/** JSON safe to inline inside <script type="application/json">. */
export function inlineJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026");
}

let pilots: import("./pilots").Pilot[] | undefined;
/** The suburb pilot pages (pipeline zastats/pilots.py); empty before the pipeline writes pilots.json. */
export function getPilots(): import("./pilots").Pilot[] {
  if (!pilots) {
    try {
      pilots = read<import("./pilots").Pilot[]>("pilots.json");
    } catch {
      pilots = [];
    }
  }
  return pilots;
}
