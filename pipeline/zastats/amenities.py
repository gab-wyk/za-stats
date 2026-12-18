"""Everyday amenities in and around each precinct, from OpenStreetMap.

Schools, health facilities, pharmacies, food shops, public transport stops,
parks and libraries are read from Geofabrik's South Africa extract of
OpenStreetMap (one ~450 MB download; the public Overpass servers time out on
country-wide queries for bus stops). Each one is assigned to the precinct that contains it, and
counted again if it lies within ``NEAR_KM`` of the police station (a rough
"walkable centre").

OpenStreetMap coverage is uneven: dense in metros, thin in rural areas. The
site says so next to the numbers.

Data © OpenStreetMap contributors, ODbL 1.0. Extract: Geofabrik GmbH.

Writes ``data/canonical/amenities.csv`` (station_id, category, in_area, near)
and ``data/canonical/amenity_points.parquet`` (station_id, category, name,
lat, lon). Needs ``areas.geojson`` and the optional ``[areas]`` dependencies.
"""

from __future__ import annotations

import json
import math
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pandas as pd

GEOFABRIK_URL = "https://download.geofabrik.de/africa/south-africa-latest.osm.pbf"
NEAR_KM = 1.0
USER_AGENT = "za-stats-data-pipeline (+https://github.com/gab-wyk/za-stats)"

# category key -> (label, list of (tag, values)). No schools: the Department of Basic Education's
# list is the one source for schools (zastats.schools), so OpenStreetMap schools are not counted.
CATEGORIES: dict[str, tuple[str, list[tuple[str, tuple[str, ...]]]]] = {
    "health": ("Clinics and hospitals", [("amenity", ("clinic", "hospital", "doctors"))]),
    "pharmacies": ("Pharmacies", [("amenity", ("pharmacy",))]),
    "food": ("Food shops", [("shop", ("supermarket", "convenience", "greengrocer", "butcher"))]),
    "transport": ("Bus and taxi stops", [("highway", ("bus_stop",)), ("amenity", ("bus_station", "taxi"))]),
    "parks": ("Parks", [("leisure", ("park",))]),
    "libraries": ("Libraries", [("amenity", ("library",))]),
}
LABELS = {k: v[0] for k, v in CATEGORIES.items()}


def categorise(tags: dict[str, str]) -> str | None:
    for key, (_label, rules) in CATEGORIES.items():
        for tag, values in rules:
            if tags.get(tag) in values:
                return key
    return None


def parse(elements: list[dict[str, Any]]) -> pd.DataFrame:
    rows = []
    for el in elements:
        tags = el.get("tags") or {}
        cat = categorise(tags)
        lat = el.get("lat", (el.get("center") or {}).get("lat"))
        lon = el.get("lon", (el.get("center") or {}).get("lon"))
        if cat is None or lat is None or lon is None:
            continue
        rows.append({"category": cat, "name": tags.get("name", ""), "lat": float(lat), "lon": float(lon)})
    return pd.DataFrame(rows, columns=["category", "name", "lat", "lon"])


def download(raw_dir: Path) -> Path:  # pragma: no cover - network
    import requests

    raw_dir.mkdir(parents=True, exist_ok=True)
    dest = raw_dir / GEOFABRIK_URL.rsplit("/", 1)[1]
    tmp = dest.with_suffix(".part")
    with requests.get(GEOFABRIK_URL, stream=True, timeout=120, headers={"User-Agent": USER_AGENT}) as r:
        r.raise_for_status()
        with tmp.open("wb") as fh:
            for chunk in r.iter_content(1 << 20):
                fh.write(chunk)
    tmp.rename(dest)
    return dest


def read_pbf(path: Path) -> list[dict[str, Any]]:
    """Matching nodes, and ways reduced to the average of their node locations."""
    import osmium

    out: list[dict[str, Any]] = []
    keys = {tag for _label, rules in CATEGORIES.values() for tag, _values in rules}

    class Handler(osmium.SimpleHandler):
        def node(self, n):
            if not any(k in n.tags for k in keys):
                return
            tags = dict(n.tags)
            if categorise(tags) and n.location.valid():
                out.append({"lat": n.location.lat, "lon": n.location.lon, "tags": tags})

        def way(self, w):
            if not any(k in w.tags for k in keys):
                return
            tags = dict(w.tags)
            if not categorise(tags):
                return
            locs = [(nd.lat, nd.lon) for nd in w.nodes if nd.location.valid()]
            if locs:
                lat = sum(p[0] for p in locs) / len(locs)
                lon = sum(p[1] for p in locs) / len(locs)
                out.append({"center": {"lat": lat, "lon": lon}, "tags": tags})

    Handler().apply_file(str(path), locations=True, idx="flex_mem")
    return out


def km_between(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    p1, p2 = math.radians(lat1), math.radians(lat2)
    a = math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(math.radians(lon2 - lon1) / 2) ** 2
    return 6371.0 * 2 * math.asin(math.sqrt(a))


def assign(points: pd.DataFrame, fc: dict[str, Any], stations: pd.DataFrame) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Points tagged with their precinct, and per-precinct counts."""
    from shapely import STRtree
    from shapely.geometry import Point, shape

    ids = [f["properties"]["id"] for f in fc["features"]]
    polys = [shape(f["geometry"]) for f in fc["features"]]
    tree = STRtree(polys)
    owner = []
    for r in points.itertuples(index=False):
        hit = tree.query(Point(r.lon, r.lat), predicate="within")
        owner.append(ids[hit[0]] if len(hit) else None)
    pts = points.assign(station_id=owner).dropna(subset=["station_id"])

    where = stations.dropna(subset=["lat", "lon"]).set_index("id")[["lat", "lon"]]
    pts = pts.join(where.add_suffix("_st"), on="station_id")
    pts["near"] = [
        km_between(a, b, c, d) <= NEAR_KM for a, b, c, d in zip(pts.lat, pts.lon, pts.lat_st, pts.lon_st, strict=True)
    ]
    counts = (
        pts.groupby(["station_id", "category"])
        .agg(in_area=("name", "size"), near=("near", "sum"))
        .reset_index()
        .astype({"in_area": "int64", "near": "int64"})
    )
    keep = pts[["station_id", "category", "name", "lat", "lon"]].copy()
    keep["lat"], keep["lon"] = keep["lat"].round(5), keep["lon"].round(5)
    return keep.sort_values(["station_id", "category", "name"]).reset_index(drop=True), counts


def run(canonical_dir: Path, raw_dir: Path, reassign: bool = False) -> dict[str, Any]:  # pragma: no cover - network
    """Count amenities per precinct. ``reassign`` re-uses the saved points (after new boundaries)."""
    fc = json.loads((canonical_dir / "areas.geojson").read_text(encoding="utf-8"))
    stations = pd.read_csv(canonical_dir / "stations.csv")
    if reassign:
        points = pd.read_parquet(canonical_dir / "amenity_points.parquet")[["category", "name", "lat", "lon"]]
        fetched = str(pd.read_csv(canonical_dir / "amenities.csv")["fetched"].max())
    else:
        points = parse(read_pbf(download(raw_dir)))
        fetched = datetime.now(UTC).date().isoformat()
    pts, counts = assign(points, fc, stations)
    counts["fetched"] = fetched
    counts.to_csv(canonical_dir / "amenities.csv", index=False)
    pts.to_parquet(canonical_dir / "amenity_points.parquet", index=False)
    return {"points": len(points), "assigned": len(pts), "areas": counts["station_id"].nunique()}
