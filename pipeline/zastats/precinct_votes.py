"""Election results for each police precinct, from the IEC ward files the site already publishes.

One source per topic: the ward files made by ``zastats wards`` (``site/public/wards/*.fgb``, IEC
detailed results per voting district) are the only election data. The pin pages read the ward
under a pin from them; this step reads the same files for the precinct pages, so the two can never
disagree.

Wards and precincts do not nest, so each ward's figures are shared out by the part of the ward's
area that lies inside the precinct (areal weighting: voters are assumed to be spread evenly over
the ward). Per precinct and election:

- ``registered_voters`` and turnout from the weighted registered voters and votes cast,
- the leading party and its share of the weighted valid party-ballot votes ("Other" never leads),
- ``ward_id`` and ``ward_winner``: the ward covering most of the precinct, and who won its
  councillor seat (local elections only),
- ``wards``: how many wards cover at least 1% of the precinct.

Writes ``data/canonical/precinct_votes.csv``. Needs ``areas.geojson`` and the ``[areas]`` extras.
"""

from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any

import pandas as pd

from . import config

WARDS_DIR = config.REPO_ROOT / "site" / "public" / "wards"
MIN_SHARE = 0.01  # a ward must cover 1% of the precinct to count towards `wards`
COLUMNS = [
    "station_id",
    "year",
    "election",
    "registered_voters",
    "turnout_pct",
    "top_party",
    "top_party_share_pct",
    "ward_id",
    "ward_winner",
    "wards",
]


def read_wards(path: Path) -> tuple[list[Any], pd.DataFrame]:
    """Geometries and attribute table of one ward file (pyogrio raw read, no geopandas)."""
    from pyogrio.raw import read
    from shapely import from_wkb

    meta, _fids, geoms, fields = read(path)
    table = pd.DataFrame({name: col for name, col in zip(meta["fields"], fields, strict=True)})
    return list(from_wkb(geoms)), table


def _area(geom: Any) -> float:
    """Area in km² with an equal-area scale at the shape's latitude (as ``areas.area_km2``)."""
    return geom.area * (111.32**2) * math.cos(math.radians(geom.centroid.y))


def allocate(precincts: dict[str, Any], wards: list[Any]) -> pd.DataFrame:
    """(station_id, ward index, share of the ward inside the precinct, share of the precinct in the ward)."""
    from shapely import STRtree, make_valid

    tree = STRtree(wards)
    ward_area = [_area(w) for w in wards]
    rows = []
    for sid, poly in precincts.items():
        poly = make_valid(poly)
        p_area = _area(poly)
        if p_area <= 0:
            continue
        for i in tree.query(poly, predicate="intersects"):
            part = _area(make_valid(wards[i]).intersection(poly))
            if part <= 0 or ward_area[i] <= 0:
                continue
            rows.append((sid, int(i), part / ward_area[i], part / p_area))
    return pd.DataFrame(rows, columns=["station_id", "ward", "of_ward", "of_precinct"])


def summarise(alloc: pd.DataFrame, table: pd.DataFrame, year: int, kind: str) -> pd.DataFrame:
    out = []
    for sid, g in alloc.groupby("station_id"):
        w = table.iloc[g["ward"].to_numpy()].reset_index(drop=True)
        k = g["of_ward"].to_numpy()
        registered = float((w["registered"].astype(float) * k).sum())
        cast = float((w["cast"].astype(float) * k).sum())
        if registered <= 0:
            continue
        votes: dict[str, float] = {}
        for parties, weight in zip(w["parties"], k, strict=True):
            for party, n in json.loads(parties):
                votes[party] = votes.get(party, 0.0) + n * weight
        valid = sum(votes.values())
        leaders = {p: v for p, v in votes.items() if p != "Other"}
        top = max(leaders, key=leaders.get) if leaders else None
        main = g["of_precinct"].to_numpy().argmax()
        winner = w["winner"].iloc[main] if "winner" in w else None
        out.append(
            {
                "station_id": sid,
                "year": year,
                "election": kind,
                "registered_voters": round(registered),
                "turnout_pct": round(100 * cast / registered, 1),
                "top_party": top,
                "top_party_share_pct": round(100 * leaders[top] / valid, 1) if top and valid else None,
                "ward_id": int(w["ward_id"].iloc[main]),
                "ward_winner": winner if isinstance(winner, str) and winner else None,
                "wards": int((g["of_precinct"] >= MIN_SHARE).sum()),
            }
        )
    return pd.DataFrame(out, columns=COLUMNS)


def run(canonical_dir: Path, raw_dir: Path | None = None, wards_dir: Path = WARDS_DIR) -> dict[str, Any]:
    from shapely.geometry import shape

    meta = json.loads((wards_dir / "meta.json").read_text(encoding="utf-8"))["elections"]
    geo = json.loads((canonical_dir / "areas.geojson").read_text(encoding="utf-8"))
    precincts = {f["properties"]["id"]: shape(f["geometry"]) for f in geo["features"]}
    frames, report = [], {}
    for key, m in sorted(meta.items(), key=lambda kv: kv[1]["year"]):
        geoms, table = read_wards(wards_dir / m["file"])
        df = summarise(allocate(precincts, geoms), table, int(m["year"]), str(m["kind"]))
        frames.append(df)
        report[key] = len(df)
    out = pd.concat(frames, ignore_index=True) if frames else pd.DataFrame(columns=COLUMNS)
    out.to_csv(canonical_dir / "precinct_votes.csv", index=False)
    return {"precincts_per_election": report}
