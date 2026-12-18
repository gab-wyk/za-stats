"""Bring the reference data that only v1 has into the canonical tables.

v1 (github.com/gab-wyk/zonal_intel, commit 1168c43) shipped derived data
only; its build scripts were never committed. From its ``stations.json`` we
keep what SAPS workbooks do not carry:

* station coordinates
* IEC ward results (2019 and 2024) matched to each station
* station totals and 12 categories for 2008/09-2014/15, older than any
  SAPS workbook we ingest

v1 station ids that SAPS has since renamed (Grahamstown -> Makhanda, ...)
are matched to current stations by identical yearly totals.
"""

from __future__ import annotations

import json
from pathlib import Path

import pandas as pd

from . import config
from .ingest import Canonical

V1_COMMIT = "1168c43"
V1_URL = f"https://github.com/gab-wyk/zonal_intel/blob/{V1_COMMIT}/data/stations.json"
MIN_MATCH_TOTAL = 100
MATCH_YEARS = ["2015/16", "2016/17", "2017/18", "2018/19", "2019/20", "2020/21", "2021/22", "2022/23"]


def load_v1(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def match_v1_ids(canon: Canonical, v1: dict) -> dict[str, str]:
    """v1 id -> current station id."""
    current = set(canon.stations["id"])
    years = v1["meta"]["trend_full_years"]
    fy = canon.counts[(canon.counts["category"] == config.TOTAL) & (canon.counts["period_type"] == "fy")]
    sig_to_id: dict[tuple, str] = {}
    seen: dict[tuple, int] = {}
    for sid, grp in fy[fy["period"].isin(MATCH_YEARS)].groupby("station_id"):
        sig = tuple(grp.set_index("period")["count"].reindex(MATCH_YEARS).tolist())
        # Too few crimes to tell stations apart (all-zero histories match each other: a Cape Town
        # airport station once matched Weza in KwaZulu-Natal), so such histories never match.
        if not any(pd.isna(v) for v in sig) and sum(sig) >= MIN_MATCH_TOTAL:
            sig_to_id[sig] = str(sid)
            seen[sig] = seen.get(sig, 0) + 1
    sig_to_id = {k: v for k, v in sig_to_id.items() if seen[k] == 1}  # ambiguous: no match

    mapping: dict[str, str] = {}
    for st in v1["stations"]:
        vid = st["id"]
        resolved = canon.resolve(vid)
        if resolved in current:
            mapping[vid] = resolved
            continue
        series = dict(zip(years, st["trend_full"], strict=True))
        sig = tuple(series.get(y) for y in MATCH_YEARS)
        if None not in sig and sig in sig_to_id:
            mapping[vid] = sig_to_id[sig]
    return mapping


def apply(canon: Canonical, v1_path: Path) -> dict:
    v1 = load_v1(v1_path)
    mapping = match_v1_ids(canon, v1)
    years: list[str] = v1["meta"]["trend_full_years"]

    # Aliases for renamed stations, so old links keep working.
    new_alias = [
        {"alias": vid, "station_id": cid, "reason": "v1 id, matched by yearly totals"}
        for vid, cid in mapping.items()
        if vid != cid and vid not in set(canon.aliases["alias"])
    ]
    if new_alias:
        canon.aliases = pd.concat([canon.aliases, pd.DataFrame(new_alias)], ignore_index=True)

    # Coordinates: prefer the v1 record whose id is the current id.
    st = canon.stations.set_index("id")
    by_vid = {s["id"]: s for s in v1["stations"]}
    for vid, cid in sorted(mapping.items(), key=lambda kv: kv[0] != kv[1]):
        s = by_vid[vid]
        if s.get("lat") is None or not pd.isna(st.at[cid, "lat"]):
            continue
        st.loc[cid, ["lat", "lon"]] = [s["lat"], s["lon"]]
    canon.stations = st.reset_index()

    # Older history only: years before the first SAPS annual year we hold.
    # (v1's last year was a 9-month partial; never treat it as a full year.)
    sap_years = canon.counts.loc[canon.counts["period_type"] == "fy", "period"]
    first_saps = sap_years.min() if len(sap_years) else "9999/99"
    rows = []
    for vid, cid in mapping.items():
        s = by_vid[vid]
        series = {config.TOTAL: s["trend_full"]}
        for c in s["categories"]:
            series[config.V1_NAMES[c["name"]]] = c["trend_full"]
        for cat, values in series.items():
            for y, v in zip(years, values, strict=True):
                if v is None or y >= first_saps:
                    continue
                rows.append((cid, cat, y, "fy", int(v), "v1-seed"))
    seed = pd.DataFrame(rows, columns=["station_id", "category", "period", "period_type", "count", "release"])
    seed = seed.drop_duplicates(["station_id", "category", "period"], keep="first")
    canon.counts = pd.concat([canon.counts[canon.counts["release"] != "v1-seed"], seed], ignore_index=True)

    canon.sources = [s for s in canon.sources if s.get("id") != "v1-seed"] + [
        {
            "id": "v1-seed",
            "file": "stations.json",
            "url": V1_URL,
            "kind": "derived",
            "first_period": min(seed["period"]) if len(seed) else None,
            "last_period": max(seed["period"]) if len(seed) else None,
            "note": "Coordinates, IEC ward results and pre-2015/16 history.",
        }
    ]
    return {
        "v1_stations": len(v1["stations"]),
        "matched": len(mapping),
        "renamed": {k: v for k, v in mapping.items() if k != v},
        "unmatched": sorted(set(by_vid) - set(mapping)),
        "seed_rows": len(seed),
    }


def electoral(v1_path: Path, mapping_canon: Canonical) -> pd.DataFrame:
    """Turnout and leading party per ward. 2014 matched only ~6% of stations in v1: dropped."""
    v1 = load_v1(v1_path)
    mapping = match_v1_ids(mapping_canon, v1)
    rows = []
    for st in v1["stations"]:
        e = st.get("electoral")
        cid = mapping.get(st["id"])
        if not e or not cid:
            continue
        for year, y in e.get("years", {}).items():
            if int(year) < 2019 or y.get("voter_turnout_pct") is None:
                continue
            rows.append(
                {
                    "station_id": cid,
                    "ward_id": int(e["ward_id"]),
                    "year": int(year),
                    "registered_voters": int(y["registered_voters"]),
                    "turnout_pct": float(y["voter_turnout_pct"]),
                    "top_party": y["top_party"],
                    "top_party_share_pct": float(y["top_party_vote_share"]),
                }
            )
    df = pd.DataFrame(rows).drop_duplicates(["station_id", "year"])
    return df.sort_values(["station_id", "year"]).reset_index(drop=True)
