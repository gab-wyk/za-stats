"""The municipality each police precinct belongs to, by where its residents live.

The precinct file names one municipality per precinct, but not always the right one: it puts
Brackenfell in Stellenbosch, Kariega (Uitenhage) in Sundays River Valley and Orange Farm in
Emfuleni, so those areas showed another council's audit, water and finances. Precincts and
municipalities are drawn by different bodies and don't nest, so the honest rule is people: a precinct
belongs to the municipality where the largest share of its residents live.

Counts the WorldPop people grid (``site/public/grid/people.tif``, the same one the spot figures use)
inside each precinct outline (``areas.geojson``) and municipal outline (``site/public/geo/municipalities.geojson``,
official ward outlines dissolved by ``pipeline/scripts/borders.py``).

Writes ``data/canonical/area_munis.csv`` (station_id, muni_code, share). ``build`` reads it; a precinct
missing from it (nobody mapped there) keeps the precinct file's own code. Needs the ``[population]``
extras. Run with ``python -m zastats area-munis`` after ``areas`` and ``grid``.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

from . import config

SITE = config.REPO_ROOT / "site" / "public"


def assign(people: np.ndarray, precinct: np.ndarray, muni: np.ndarray) -> pd.DataFrame:
    """For each precinct number: the municipality number most of its people live in, and their share.

    The three arrays are one grid; 0 means "none" in the two numbered ones.
    """
    inside = (people > 0) & (precinct > 0) & (muni > 0)
    cells = pd.DataFrame(
        {"precinct": precinct[inside], "muni": muni[inside], "people": people[inside].astype("float64")}
    )
    counts = cells.groupby(["precinct", "muni"], as_index=False)["people"].sum()
    counts["share"] = counts["people"] / counts.groupby("precinct")["people"].transform("sum")
    first = counts.sort_values(["precinct", "share", "muni"], ascending=[True, False, True])
    return first.drop_duplicates("precinct")[["precinct", "muni", "share"]].reset_index(drop=True)


def run(canonical_dir: Path, site: Path = SITE) -> dict[str, Any]:  # pragma: no cover - needs rasterio
    import rasterio
    from rasterio.features import rasterize

    areas = json.loads((canonical_dir / "areas.geojson").read_text(encoding="utf-8"))["features"]
    munis = json.loads((site / "geo" / "municipalities.geojson").read_text(encoding="utf-8"))["features"]
    with rasterio.open(site / "grid" / "people.tif") as src:
        people = np.nan_to_num(src.read(1))
        where = {"out_shape": people.shape, "transform": src.transform, "dtype": "int32"}
        precinct = rasterize([(f["geometry"], i) for i, f in enumerate(areas, 1)], **where)
        muni = rasterize([(f["geometry"], i) for i, f in enumerate(munis, 1)], **where)
    got = assign(people, precinct, muni)
    out = pd.DataFrame(
        {
            "station_id": [areas[i - 1]["properties"]["id"] for i in got["precinct"]],
            "muni_code": [munis[i - 1]["properties"]["code"] for i in got["muni"]],
            "share": got["share"].round(3),
        }
    ).sort_values("station_id")
    out.to_csv(canonical_dir / "area_munis.csv", index=False)
    old = pd.read_csv(canonical_dir / "areas.csv").set_index("station_id")["muni_code"]
    moved = out[out["muni_code"] != out["station_id"].map(old)]
    return {
        "precincts": len(out),
        "differs_from_precinct_file": len(moved),
        "split_evenly": int((out["share"] < 0.6).sum()),
    }
