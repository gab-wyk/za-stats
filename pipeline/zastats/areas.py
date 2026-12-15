"""Police precinct shapes: the area every profile page describes.

**Official** (default): Stats SA's police district boundaries, the precincts
used for Census 2022, as cleaned into a gap-free coverage by Adrian Frith
(github.com/afrith/crime-stats, cleaning dedicated to the public domain under
PDDL 1.0; original file statssa.gov.za/wp-content/uploads/2025/08/PoliceDistrict.zip).
The same file carries each precinct's Census 2022 population and its local
municipality code.

Each polygon is matched to a station by name (checked against the station's
location), or failing that by which polygon holds the station's coordinates.

**Approximate** (``--approximate``, offline only): one cell per station
containing every point closer to it than to any other station, clipped to
South Africa's outline. Kept for testing and as a last resort.

Writes ``data/canonical/areas.geojson`` (simplified polygons, property ``id``),
``data/canonical/areas.csv`` (station_id, method, code, muni_code, area_km2,
neighbours) and, for official areas, ``data/canonical/area_population.csv``.

Requires the optional dependencies: ``pip install -e ".[areas]"``.
"""

from __future__ import annotations

import json
import math
import re
import sqlite3
import unicodedata
from pathlib import Path
from typing import Any

import pandas as pd

GPKG_URL = "https://media.githubusercontent.com/media/afrith/crime-stats/main/police_stations.gpkg"
OFFICIAL_SOURCE = (
    "Stats SA police district boundaries (Census 2022), cleaned by Adrian Frith (github.com/afrith/crime-stats)"
)
POPULATION_SOURCE = "Census 2022 (Stats SA), counted by police district"
APPROX_SOURCE = "Approximate: nearest-station areas (Voronoi) clipped to South Africa's outline"
MAX_NAME_MATCH_KM = 5.0  # a name match must have the station inside, or this close to, the polygon
SIMPLIFY_DEG = 0.0005  # about 50 m; keeps areas.geojson under 1 MB gzipped
PRECISION = 4  # decimal places kept in coordinates (about 11 m)
USER_AGENT = "za-stats-data-pipeline (+https://github.com/gab-wyk/za-stats)"
SUFFIXES = r"(mp|ec|nc|wc|kzn|gp|fs|nw|lim|tvl|transvaal|mpumalang|mpumalanga|c|gp)"


def norm_name(name: str) -> str:
    """Comparable form of a station name: 'Kwa-Mashu SAPS' -> 'kwamashu'."""
    s = unicodedata.normalize("NFKD", str(name)).encode("ascii", "ignore").decode().casefold()
    s = re.sub(r"\b(saps|police station|police)\b", " ", s)
    return re.sub(r"[^a-z0-9]", "", s)


def name_keys(name: str) -> list[str]:
    """Ways a station name may be written: 'Balfour MP' -> ['balfourmp', 'balfour']."""
    ascii_name = unicodedata.normalize("NFKD", str(name)).encode("ascii", "ignore").decode().casefold()
    words = re.sub(r"[^a-z0-9 ]", " ", ascii_name).split()
    keys = [norm_name(name)]
    if len(words) > 1 and re.fullmatch(SUFFIXES, words[-1]):
        keys.append(norm_name(" ".join(words[:-1])))
    return keys


def download_gpkg(raw_dir: Path) -> Path:  # pragma: no cover - network
    import requests

    raw_dir.mkdir(parents=True, exist_ok=True)
    dest = raw_dir / "police_stations.gpkg"
    r = requests.get(GPKG_URL, timeout=300, headers={"User-Agent": USER_AGENT})
    r.raise_for_status()
    if not r.content.startswith(b"SQLite format 3"):
        raise RuntimeError(f"{GPKG_URL} did not return a GeoPackage")
    dest.write_bytes(r.content)
    return dest


def _gpkg_geometry(blob: bytes) -> Any:
    """Shapely geometry from a GeoPackage geometry blob (header + WKB)."""
    from shapely import from_wkb

    if blob[:2] != b"GP":
        raise ValueError("not a GeoPackage geometry")
    flags = blob[3]
    envelope = {0: 0, 1: 32, 2: 48, 3: 48, 4: 64}[(flags >> 1) & 0b111]
    return from_wkb(blob[8 + envelope :])


def read_gpkg(path: Path) -> list[tuple[dict[str, Any], Any]]:
    """(attributes, geometry) for every feature of the GeoPackage's first feature table."""
    con = sqlite3.connect(path)
    try:
        table, geom_col = con.execute(
            "SELECT c.table_name, g.column_name FROM gpkg_contents c "
            "JOIN gpkg_geometry_columns g ON g.table_name = c.table_name WHERE c.data_type = 'features' LIMIT 1"
        ).fetchone()
        cur = con.execute(f'SELECT * FROM "{table}"')
        cols = [d[0] for d in cur.description]
        out = []
        for row in cur:
            rec = dict(zip(cols, row, strict=True))
            blob = rec.pop(geom_col)
            if blob:
                out.append((rec, _gpkg_geometry(blob)))
        return out
    finally:
        con.close()


def _km_outside(geom: Any, lon: float, lat: float) -> float:
    from shapely.geometry import Point

    return geom.distance(Point(lon, lat)) * 111.32


def match(
    features: list[tuple[dict[str, Any], Any]], stations: pd.DataFrame, aliases: pd.DataFrame
) -> tuple[dict[str, tuple[dict[str, Any], Any]], dict[str, Any]]:
    """station_id -> (attributes, geometry). Names first (checked by location), then location."""
    from shapely import STRtree
    from shapely.geometry import Point

    where = stations.set_index("id")[["lat", "lon"]]
    keys: dict[str, list[str]] = {}
    for r in stations.itertuples(index=False):
        for k in name_keys(r.name):
            keys.setdefault(k, []).append(r.id)
    for r in aliases.itertuples(index=False):
        for k in name_keys(r.alias):
            keys.setdefault(k, []).append(r.station_id)

    out: dict[str, tuple[dict[str, Any], Any]] = {}
    used: set[int] = set()
    far: list[str] = []
    for i, (attrs, geom) in enumerate(features):
        for k in name_keys(attrs.get("name", "")):
            cands = [
                sid
                for sid in dict.fromkeys(keys.get(k, []))
                if sid not in out
                and not pd.isna(where.at[sid, "lat"])
                and _km_outside(geom, where.at[sid, "lon"], where.at[sid, "lat"]) <= MAX_NAME_MATCH_KM
            ]
            everyone = [sid for sid in dict.fromkeys(keys.get(k, [])) if sid not in out]
            if len(cands) != 1 and len(everyone) == 1 and k == norm_name(attrs.get("name", "")):
                # The only station with exactly this name: trust the name over its coordinates.
                cands = everyone
                far.append(f"{everyone[0]} ({attrs.get('name')})")
            if len(cands) == 1:
                out[cands[0]] = (attrs, geom)
                used.add(i)
                break

    free = [i for i in range(len(features)) if i not in used]
    tree = STRtree([features[i][1] for i in free])
    by_location = 0
    for r in stations.dropna(subset=["lat", "lon"]).itertuples(index=False):
        if r.id in out:
            continue
        hits = [free[j] for j in tree.query(Point(r.lon, r.lat), predicate="within") if free[j] not in used]
        if len(hits) == 1:
            out[r.id] = features[hits[0]]
            used.add(hits[0])
            by_location += 1
    report = {
        "polygons": len(features),
        "matched": len(out),
        "matched_by_location": by_location,
        "name_matches_far_from_station_point": far,
        "unmatched_polygons": sorted(str(features[i][0].get("name")) for i in range(len(features)) if i not in used),
        "stations_without_area": sorted(set(stations["id"]) - set(out)),
    }
    return out, report


def approximate(stations: pd.DataFrame, outline_path: Path) -> dict[str, Any]:
    """Voronoi cells around each station with coordinates, clipped to the country outline."""
    from shapely import STRtree, voronoi_polygons
    from shapely.geometry import MultiPoint, Point, shape
    from shapely.ops import unary_union

    pts = stations.dropna(subset=["lat", "lon"]).drop_duplicates(subset=["lat", "lon"])
    outline = shape(json.loads(outline_path.read_text(encoding="utf-8"))["geometry"])
    # The 1:110m outline is coarse: pad it so coastal stations stay inside their own cell.
    land = unary_union(
        [outline.buffer(0.08), *(Point(x, y).buffer(0.03) for x, y in zip(pts.lon, pts.lat, strict=True))]
    )
    cells = voronoi_polygons(MultiPoint(list(zip(pts.lon, pts.lat, strict=True))), extend_to=land.envelope)
    points = [Point(x, y) for x, y in zip(pts.lon, pts.lat, strict=True)]
    tree = STRtree(points)
    ids = pts["id"].tolist()
    out: dict[str, Any] = {}
    for cell in cells.geoms:
        for i in tree.query(cell, predicate="contains"):
            out[ids[i]] = cell.intersection(land)
    return out


def area_km2(geom: Any) -> float:
    """Area on the ground, using an equal-area scale at the polygon's latitude."""
    lat = geom.centroid.y
    return geom.area * (111.32**2) * math.cos(math.radians(lat))


def neighbours(geoms: dict[str, Any]) -> dict[str, list[str]]:
    from shapely import STRtree

    ids = list(geoms)
    polys = [geoms[i] for i in ids]
    tree = STRtree(polys)
    out: dict[str, list[str]] = {}
    for i, sid in enumerate(ids):
        near = tree.query(polys[i].buffer(0.0005), predicate="intersects")
        out[sid] = sorted(ids[j] for j in near if j != i)
    return out


def to_outputs(
    geoms: dict[str, Any], method: str, attrs: dict[str, dict[str, Any]] | None = None
) -> tuple[dict[str, Any], pd.DataFrame]:
    from shapely import set_precision
    from shapely.geometry import mapping

    attrs = attrs or {}
    feats = []
    for sid in sorted(geoms):
        g = set_precision(geoms[sid].simplify(SIMPLIFY_DEG, preserve_topology=True), 10**-PRECISION)
        if g.is_empty:
            continue
        feats.append({"type": "Feature", "properties": {"id": sid}, "geometry": mapping(g)})
    near = neighbours(geoms)
    rows = []
    for sid in sorted(geoms):
        a = attrs.get(sid, {})
        rows.append(
            {
                "station_id": sid,
                "method": method,
                "code": a.get("code", ""),
                "muni_code": a.get("muni_code", ""),
                "area_km2": round(float(a["area_km2"]), 2) if a.get("area_km2") else round(area_km2(geoms[sid]), 2),
                "neighbours": "|".join(near.get(sid, [])),
            }
        )
    source = OFFICIAL_SOURCE if method == "official" else APPROX_SOURCE
    return {"type": "FeatureCollection", "method": method, "source": source, "features": feats}, pd.DataFrame(rows)


def run(canonical_dir: Path, raw_dir: Path, offline: bool = False, gpkg: Path | None = None) -> dict[str, Any]:
    stations = pd.read_csv(canonical_dir / "stations.csv")
    aliases = pd.read_csv(canonical_dir / "aliases.csv")
    report: dict[str, Any] = {}
    if offline and gpkg is None:
        fc, table = to_outputs(approximate(stations, canonical_dir / "za_outline.geojson"), "approximate")
        population = None
    else:
        path = gpkg or download_gpkg(raw_dir)  # pragma: no cover - network
        matched, report = match(read_gpkg(path), stations, aliases)
        geoms = {sid: g for sid, (_a, g) in matched.items()}
        attrs = {sid: a for sid, (a, _g) in matched.items()}
        fc, table = to_outputs(geoms, "official", attrs)
        population = pd.DataFrame(
            [
                {"station_id": sid, "population": int(a["population"]), "year": 2022, "source": POPULATION_SOURCE}
                for sid, a in sorted(attrs.items())
                if a.get("population") is not None
            ]
        )
    (canonical_dir / "areas.geojson").write_text(json.dumps(fc, separators=(",", ":")), encoding="utf-8")
    table.to_csv(canonical_dir / "areas.csv", index=False)
    if population is not None:
        population.to_csv(canonical_dir / "area_population.csv", index=False)
    return {**report, "method": fc["method"], "areas": len(table)}
