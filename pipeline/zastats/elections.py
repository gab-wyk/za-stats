"""Local government election results per station ward, from the IEC.

The IEC publishes one CSV per province and election on its results site
(results.elections.org.za, "Downloadable detailed results"): one row per voting
district, ballot type and party, with registered voters and spoilt votes. Each
ward is summed from its voting districts.

A station's ward is the ward its building falls in, found with the IEC's own
ward outlines for that election (``ElectionMap/MapData/<year>/nationalWard.js``),
because the Municipal Demarcation Board redraws wards before every local election.

Per ward and election this keeps:
  registered_voters    sum over the ward's voting districts
  turnout_pct          the larger of the ward and PR ballots' votes cast (valid +
                       spoilt) over registered voters, as the IEC defines turnout
                       (the IEC also adds special votes to the denominator; the
                       CSV doesn't carry them, so this can read slightly high)
  top_party            leading party on the PR (party list) ballot, which is
                       comparable with the national elections' ballot
  top_party_share_pct  its share of valid PR votes
  ward_winner          party (or independent) that won the ward councillor seat

Rows land in ``data/canonical/electoral.csv`` next to the national results seeded
from v1, with ``election`` = ``local``. Earlier local rows are replaced.
"""

from __future__ import annotations

import io
import json
from pathlib import Path
from typing import Any

import pandas as pd

BASE = "https://results.elections.org.za"
# Electoral event ids, from the IEC downloads page. 2016 is known but not fetched by
# default: its downloads page did not answer when tried (2026-12).
ELECTIONS = {2016: 402, 2021: 1091, 2026: 1887}
DEFAULT_YEARS = [2021, 2026]
# File names on the IEC site (its old province codes), as its downloads page links them.
PROVINCES = {
    "Eastern Cape": ["EC"],
    "Free State": ["FS"],
    "Gauteng": ["GP"],
    "KwaZulu-Natal": ["KN"],
    "Limpopo": ["NP"],
    "Mpumalanga": ["MP"],
    "North West": ["NW"],
    "Northern Cape": ["NC"],
    "Western Cape": ["WP"],
}
USER_AGENT = "za-stats-data-pipeline (+https://github.com/gab-wyk/za-stats)"
COLUMNS = [
    "station_id",
    "ward_id",
    "year",
    "election",
    "registered_voters",
    "turnout_pct",
    "top_party",
    "top_party_share_pct",
    "ward_winner",
]


def csv_url(event: int, code: str) -> str:
    from urllib.parse import quote

    return f"{BASE}/home/LGEPublicReports/{event}/Downloadable%20Party%20Results/{quote(code)}.csv"


def ward_map_url(year: int) -> str:
    return f"{BASE}/ElectionMap/MapData/{year}/nationalWard.js"


def _ballot(kind: str) -> str | None:
    k = str(kind).strip().lower()
    if k.startswith("ward"):
        return "ward"
    if k.startswith("pr"):
        return "pr"
    return None  # district council (DC 40%) ballots are not per ward


def ward_results(rows: pd.DataFrame) -> pd.DataFrame:
    """One row per ward from the IEC voting-district CSV."""
    df = rows.rename(columns=lambda c: str(c).strip().lstrip("﻿")).copy()
    df["ballot"] = df["BallotType"].map(_ballot)
    df = df.dropna(subset=["ballot"])
    df["ward_id"] = df["Ward"].astype(str).str.extract(r"(\d{8})", expand=False)
    df = df.dropna(subset=["ward_id"])
    df["ward_id"] = df["ward_id"].astype(int)
    for c in ("RegisteredVoters", "SpoiltVotes", "TotalValidVotes"):
        df[c] = pd.to_numeric(df[c], errors="coerce").fillna(0)

    # Voting-district figures repeat on every party row: take them once.
    vd = df.drop_duplicates(["ward_id", "VotingDistrict", "ballot"])
    registered = vd.drop_duplicates(["ward_id", "VotingDistrict"]).groupby("ward_id")["RegisteredVoters"].sum()
    spoilt = vd.groupby(["ward_id", "ballot"])["SpoiltVotes"].sum()
    party = df.groupby(["ward_id", "ballot", "PartyName"])["TotalValidVotes"].sum()
    valid = party.groupby(level=["ward_id", "ballot"]).sum()
    cast = (valid + spoilt.reindex(valid.index).fillna(0)).unstack("ballot")

    out = []
    for ward, reg in registered.items():
        if reg <= 0:
            continue
        c = cast.loc[ward] if ward in cast.index else pd.Series(dtype=float)
        top = _leader(party, ward, "pr")
        win = _leader(party, ward, "ward")
        out.append(
            {
                "ward_id": int(ward),
                "registered_voters": int(reg),
                "turnout_pct": round(100 * float(c.max()) / reg, 2) if len(c) else None,
                "top_party": top[0] if top else None,
                "top_party_share_pct": top[1] if top else None,
                "ward_winner": win[0] if win else None,
            }
        )
    return pd.DataFrame(out)


def _leader(party: pd.Series, ward: int, ballot: str) -> tuple[str, float] | None:
    try:
        votes = party.loc[(ward, ballot)]
    except KeyError:
        return None
    total = float(votes.sum())
    if total <= 0:
        return None
    name = str(votes.idxmax()).strip()
    return " ".join(name.split()), round(100 * float(votes.max()) / total, 2)


def station_wards(stations: pd.DataFrame, wards_geo: dict[str, Any]) -> pd.DataFrame:
    """The ward each station building falls in (station_id, ward_id)."""
    from shapely import STRtree, points
    from shapely.geometry import shape

    geoms, ids = [], []
    for f in wards_geo["features"]:
        wid = f["properties"].get("PklWardID")
        if wid is None or not f.get("geometry"):
            continue
        geoms.append(shape(f["geometry"]))
        ids.append(int(wid))
    tree = STRtree(geoms)
    st = stations.dropna(subset=["lat", "lon"])
    pts = points(st["lon"].to_numpy(), st["lat"].to_numpy())
    src, dst = tree.query(pts, predicate="within")
    df = pd.DataFrame({"station_id": st["id"].to_numpy()[src], "ward_id": [ids[i] for i in dst]})
    return df.drop_duplicates("station_id")


def merge(electoral: pd.DataFrame, local: pd.DataFrame) -> pd.DataFrame:
    """Replace the local rows of electoral.csv for the years in ``local``; keep the rest."""
    e = electoral.copy()
    if "election" not in e.columns:
        e["election"] = "national"
    if "ward_winner" not in e.columns:
        e["ward_winner"] = None
    e = e[~((e["election"] == "local") & e["year"].isin(local["year"].unique()))]
    out = pd.concat([e, local], ignore_index=True)[COLUMNS]
    return out.sort_values(["station_id", "year"]).reset_index(drop=True)


def local_rows(stations: pd.DataFrame, year: int, wards: pd.DataFrame, wards_geo: dict[str, Any]) -> pd.DataFrame:
    sw = station_wards(stations, wards_geo)
    df = sw.merge(wards, on="ward_id", how="inner")
    df["year"] = year
    df["election"] = "local"
    return df.dropna(subset=["turnout_pct", "top_party"])[COLUMNS]


def _get(url: str, timeout: int = 900, tries: int = 3) -> bytes:  # pragma: no cover - network
    """The IEC server is slow at times (minutes for one file): wait long and retry."""
    import time

    import requests

    for attempt in range(tries):
        t = time.monotonic()
        try:
            r = requests.get(url, timeout=(20, timeout), headers={"User-Agent": USER_AGENT})
            r.raise_for_status()
            break
        except requests.HTTPError:
            raise
        except requests.RequestException as e:
            print(f"  retry {attempt + 1}: {str(e)[:120]}", flush=True)
            if attempt == tries - 1:
                raise
            time.sleep(10)
    print(f"  {len(r.content) / 1e6:.1f} MB in {time.monotonic() - t:.0f}s  {url}", flush=True)
    return r.content


def fetch_wards(event: int) -> pd.DataFrame:  # pragma: no cover - network
    parts = []
    for province, codes in PROVINCES.items():
        errors = []
        for code in codes:
            try:
                raw = _get(csv_url(event, code))
            except Exception as e:  # noqa: BLE001 - try the next code
                errors.append(f"{code}: {str(e)[:120]}")
                continue
            parts.append(ward_results(pd.read_csv(io.BytesIO(raw), encoding="utf-8-sig", dtype=str)))
            break
        else:
            raise RuntimeError(f"no IEC results file found for {province} (event {event}): {errors}")
    return pd.concat(parts, ignore_index=True)


def run(out: Path, years: list[int] | None = None) -> dict[str, Any]:  # pragma: no cover - network
    stations = pd.read_csv(out / "stations.csv")
    electoral = pd.read_csv(out / "electoral.csv")
    frames, report = [], {}
    for year in years or DEFAULT_YEARS:
        try:
            wards = fetch_wards(ELECTIONS[year])
            geo = json.loads(_get(ward_map_url(year)).decode("utf-8-sig"))
        except Exception as e:  # noqa: BLE001 - one election failing keeps the others
            report[year] = {"error": str(e)[:300]}
            continue
        rows = local_rows(stations, year, wards, geo)
        frames.append(rows)
        report[year] = {"wards": len(wards), "stations_matched": len(rows)}
    if not frames:
        raise RuntimeError(f"no local election could be fetched: {report}")
    merged = merge(electoral, pd.concat(frames, ignore_index=True))
    merged.to_csv(out / "electoral.csv", index=False)
    return report
