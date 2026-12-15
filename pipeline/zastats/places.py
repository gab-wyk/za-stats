"""Named places (towns, suburbs, villages) inside each area.

The site is organised around places, not police stations: an area page says
which towns and suburbs it takes in, and search finds an area by any of them
("Fresnaye" opens Sea Point). Three free sources, best first:

1. OpenStreetMap place points (``place=city|town|suburb|...``) inside the area.
2. OpenStreetMap place outlines (a suburb or village drawn as a shape): listed
   in the area holding most of the shape, and in any area it mostly covers.
3. GeoNames populated places (feature class P) inside the area. GeoNames has
   many rural villages that OpenStreetMap only has as unnamed houses.

An area that still has nothing (or has no outline) gets the places closest to
its main centre (within 8 km, or 30 km in remote areas), marked ``how=near`` so the site says
"around", not "takes in".

Data © OpenStreetMap contributors, ODbL 1.0 (extract: Geofabrik GmbH) and
GeoNames (geonames.org), CC BY 4.0.

Writes ``data/canonical/places.csv`` (station_id, name, kind, population, how,
source, lat, lon), biggest places first within each area. Needs
``areas.geojson`` and the optional ``[areas]`` dependencies.
"""

from __future__ import annotations

import io
import json
import math
import zipfile
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pandas as pd

# Most significant first: the order places are listed in on an area page.
KINDS = ("city", "town", "suburb", "village", "quarter", "neighbourhood", "hamlet")
RANK = {k: i for i, k in enumerate(KINDS)}
COLUMNS = ["station_id", "name", "kind", "population", "how", "source", "lat", "lon"]
NEAR_KM = (8.0, 30.0)
TWIN_KM = 1.5
NEAR_MAX = 4
# A place outline is listed in every area that holds this share of it, or that it covers this share of.
SHARE_OF_PLACE = 0.25
SHARE_OF_AREA = 0.5

GEONAMES_URL = "https://download.geonames.org/export/dump/ZA.zip"
USER_AGENT = "za-stats-data-pipeline (+https://github.com/gab-wyk/za-stats)"
# GeoNames feature codes -> our kinds (PPL is a generic populated place: a village in practice).
GEONAMES_KINDS = {
    "PPLC": "city",
    "PPLA": "city",
    "PPLA2": "town",
    "PPLA3": "town",
    "PPLA4": "town",
    "PPL": "village",
    "PPLX": "suburb",
    "PPLL": "hamlet",
    "PPLF": "hamlet",
    "PPLS": "village",
}


def _population(value: Any) -> int | None:
    if value is None or (isinstance(value, float) and math.isnan(value)):
        return None
    digits = "".join(ch for ch in str(value).split(";")[0] if ch.isdigit())
    return int(digits) if digits and int(digits) > 0 else None


def parse(elements: list[dict[str, Any]]) -> pd.DataFrame:
    """Place points from OSM-style elements: {lat, lon, tags}."""
    rows = []
    for el in elements:
        tags = el.get("tags") or {}
        kind = tags.get("place")
        name = (tags.get("name") or "").strip()
        if kind not in RANK or not name or el.get("lat") is None or el.get("lon") is None:
            continue
        rows.append(
            {
                "name": name,
                "kind": kind,
                "population": _population(tags.get("population")),
                "lat": float(el["lat"]),
                "lon": float(el["lon"]),
            }
        )
    return pd.DataFrame(rows, columns=["name", "kind", "population", "lat", "lon"])


def read_pbf(path: Path) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Place points, and place outlines as {wkb, tags}."""
    import osmium

    points: list[dict[str, Any]] = []
    shapes: list[dict[str, Any]] = []
    wkb = osmium.geom.WKBFactory()
    fp = (
        osmium.FileProcessor(str(path))
        .with_areas(osmium.filter.KeyFilter("place"))
        .with_filter(osmium.filter.KeyFilter("place"))
    )
    for obj in fp:
        kind = obj.tags.get("place")
        if kind not in RANK or not obj.tags.get("name"):
            continue
        if obj.is_node() and obj.location.valid():
            points.append({"lat": obj.location.lat, "lon": obj.location.lon, "tags": dict(obj.tags)})
        elif obj.is_area():
            try:
                shapes.append({"wkb": wkb.create_multipolygon(obj), "tags": dict(obj.tags)})
            except RuntimeError:  # broken outline
                continue
    return points, shapes


def _tree(fc: dict[str, Any]):
    from shapely import STRtree
    from shapely.geometry import shape

    ids = [f["properties"]["id"] for f in fc["features"]]
    polys = [shape(f["geometry"]) for f in fc["features"]]
    return ids, polys, STRtree(polys)


def _inside(points: pd.DataFrame, fc: dict[str, Any]) -> pd.DataFrame:
    from shapely.geometry import Point

    ids, _polys, tree = _tree(fc)
    owner = []
    for r in points.itertuples(index=False):
        hit = tree.query(Point(r.lon, r.lat), predicate="within")
        owner.append(ids[hit[0]] if len(hit) else None)
    return points.assign(station_id=owner).dropna(subset=["station_id"])


def assign_shapes(shapes: list[dict[str, Any]], fc: dict[str, Any]) -> pd.DataFrame:
    """Place outlines: listed in the area holding most of them, and in areas they mostly cover."""
    from shapely import wkb as shp_wkb

    ids, polys, tree = _tree(fc)
    rows = []
    for s in shapes:
        geom = shp_wkb.loads(s["wkb"], hex=isinstance(s["wkb"], str))
        if geom.is_empty or not geom.is_valid:
            geom = geom.buffer(0)
        if geom.is_empty or geom.area == 0:
            continue
        tags = s["tags"]
        pt = geom.representative_point()
        best, best_share, listed = None, 0.0, set()
        for i in tree.query(geom, predicate="intersects"):
            inter = polys[i].intersection(geom).area
            share = inter / geom.area
            if share > best_share:
                best, best_share = ids[i], share
            if share >= SHARE_OF_PLACE or inter / polys[i].area >= SHARE_OF_AREA:
                listed.add(ids[i])
        if best is not None:
            listed.add(best)
        for sid in sorted(listed):
            rows.append(
                {
                    "station_id": sid,
                    "name": tags["name"].strip(),
                    "kind": tags["place"],
                    "population": _population(tags.get("population")),
                    "lat": pt.y,
                    "lon": pt.x,
                }
            )
    return pd.DataFrame(rows, columns=["station_id", "name", "kind", "population", "lat", "lon"])


def parse_geonames(text: str) -> pd.DataFrame:
    """Populated places from a GeoNames country dump (tab-separated, no header)."""
    rows = []
    for line in text.splitlines():
        f = line.split("\t")
        if len(f) < 15 or f[6] != "P" or f[7] not in GEONAMES_KINDS or not f[1].strip():
            continue
        rows.append(
            {
                "name": f[1].strip(),
                "kind": GEONAMES_KINDS[f[7]],
                "population": _population(f[14]),
                "lat": float(f[4]),
                "lon": float(f[5]),
            }
        )
    return pd.DataFrame(rows, columns=["name", "kind", "population", "lat", "lon"])


def download_geonames(raw_dir: Path) -> str:  # pragma: no cover - network
    import requests

    r = requests.get(GEONAMES_URL, timeout=120, headers={"User-Agent": USER_AGENT})
    r.raise_for_status()
    raw_dir.mkdir(parents=True, exist_ok=True)
    (raw_dir / "geonames-ZA.zip").write_bytes(r.content)
    with zipfile.ZipFile(io.BytesIO(r.content)) as z:
        return z.read("ZA.txt").decode("utf-8")


def _km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    p1, p2 = math.radians(lat1), math.radians(lat2)
    a = math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(math.radians(lon2 - lon1) / 2) ** 2
    return 6371.0 * 2 * math.asin(math.sqrt(a))


def near_centre(candidates: pd.DataFrame, stations: pd.DataFrame, missing: set[str]) -> pd.DataFrame:
    """For areas with nothing inside them (or no outline): the closest places to the main centre.

    The centre is the police station's location; a station without coordinates is placed at a
    town of the same name, if one exists. The search widens once for remote rural areas.
    """
    rows = []
    xy = stations.set_index("id")
    keys = candidates["name"].str.casefold()
    for sid in sorted(missing):
        if sid not in xy.index:
            continue
        lat, lon = xy.at[sid, "lat"], xy.at[sid, "lon"]
        if pd.isna(lat) or pd.isna(lon):
            same = candidates[keys == str(xy.at[sid, "name"]).casefold()]
            if same.empty:
                continue
            lat, lon = same["lat"].iloc[0], same["lon"].iloc[0]
        lat, lon = float(lat), float(lon)
        for radius in NEAR_KM:
            box = candidates[
                (candidates.lat - lat).abs().lt(radius / 100) & (candidates.lon - lon).abs().lt(radius / 90)
            ]
            if box.empty:
                continue
            d = box.assign(km=[_km(lat, lon, a, b) for a, b in zip(box.lat, box.lon, strict=True)])
            d = d[d.km <= radius].sort_values("km")
            d = d[~d["name"].str.casefold().duplicated()].head(NEAR_MAX)
            if len(d):
                break
        else:
            continue
        for r in d.itertuples(index=False):
            rows.append(
                {
                    "station_id": sid,
                    "name": r.name,
                    "kind": r.kind,
                    "population": r.population,
                    "how": "near",
                    "source": r.source,
                    "lat": r.lat,
                    "lon": r.lon,
                }
            )
    return pd.DataFrame(rows, columns=COLUMNS)


def drop_geonames_twins(pts: pd.DataFrame) -> pd.DataFrame:
    """GeoNames often has a second spelling of a place OSM already names (Drieankerbaai, Winterveldt):
    drop a GeoNames place within ``TWIN_KM`` of an OSM place in the same area."""
    keep = []
    for _sid, g in pts.groupby("station_id", sort=False):
        osm = g[g.source == "osm"]
        for idx, r in g.iterrows():
            if r.source == "geonames" and any(
                _km(r.lat, r.lon, a, b) <= TWIN_KM for a, b in zip(osm.lat, osm.lon, strict=True)
            ):
                continue
            keep.append(idx)
    return pts.loc[keep]


def owner_only(places: pd.DataFrame, fc: dict[str, Any]) -> pd.DataFrame:
    """A place listed in several areas (a big town outline spilling over its neighbours) stays only in the
    area that holds its centre point: "Includes Bellville" belongs on Bellville, not on Durbanville too."""
    from shapely.geometry import Point

    ids, polys, _tree_ = _tree(fc)
    poly = dict(zip(ids, polys, strict=True))
    key = ["name", "lat", "lon"]
    dup = places.duplicated(key, keep=False) & (places["how"] == "inside")
    keep = pd.Series(True, index=places.index)
    for _, g in places[dup].groupby(key):
        r = g.iloc[0]
        pt = Point(float(r["lon"]), float(r["lat"]))
        owners = [i for i, sid in g["station_id"].items() if sid in poly and poly[sid].covers(pt)]
        if owners:
            keep[[i for i in g.index if i not in owners[:1]]] = False
    return places[keep].reset_index(drop=True)


def combine(
    fc: dict[str, Any],
    stations: pd.DataFrame,
    osm_points: pd.DataFrame,
    osm_shapes: pd.DataFrame | None = None,
    geonames: pd.DataFrame | None = None,
) -> pd.DataFrame:
    """All sources, one row per name per area: OSM places, biggest first, then GeoNames ones."""
    parts = [_inside(osm_points, fc).assign(source="osm")]
    if osm_shapes is not None and len(osm_shapes):
        parts.append(osm_shapes.assign(source="osm"))
    if geonames is not None and len(geonames):
        parts.append(_inside(geonames, fc).assign(source="geonames"))
    pts = pd.concat(parts, ignore_index=True).assign(how="inside")
    pts["rank"] = pts["kind"].map(RANK)
    pts["pop_sort"] = pts["population"].astype(float).fillna(-1)
    pts["src_sort"] = (pts["source"] != "osm").astype(int)
    pts["key"] = pts["name"].str.casefold()
    # OpenStreetMap's names first (they are the ones people use), GeoNames' after.
    pts = pts.sort_values(
        ["station_id", "src_sort", "rank", "pop_sort", "name"], ascending=[True, True, True, False, True]
    ).drop_duplicates(["station_id", "key"])
    pts = drop_geonames_twins(pts)

    missing = set(stations["id"]) - set(pts["station_id"])
    pool = [osm_points.assign(source="osm")]
    if geonames is not None and len(geonames):
        pool.append(geonames.assign(source="geonames"))
    allpts = pd.concat(pool, ignore_index=True)
    near = near_centre(allpts, stations, missing) if len(allpts) else pd.DataFrame(columns=COLUMNS)
    out = pd.concat([pts[COLUMNS], near], ignore_index=True).astype({"population": "Int64"})
    out["lat"], out["lon"] = out["lat"].astype(float).round(5), out["lon"].astype(float).round(5)
    return owner_only(out.reset_index(drop=True), fc)


def run(canonical_dir: Path, raw_dir: Path) -> dict[str, Any]:  # pragma: no cover - network
    from .amenities import GEOFABRIK_URL, download

    fc = json.loads((canonical_dir / "areas.geojson").read_text(encoding="utf-8"))
    stations = pd.read_csv(canonical_dir / "stations.csv")
    pbf = raw_dir / GEOFABRIK_URL.rsplit("/", 1)[1]
    if not pbf.exists():
        pbf = download(raw_dir)
    points, shapes = read_pbf(pbf)
    osm_points = parse(points)
    osm_shapes = assign_shapes(shapes, fc)
    report: dict[str, Any] = {"osm_points": len(osm_points), "osm_outlines": len(shapes)}
    try:
        geonames = parse_geonames(download_geonames(raw_dir))
        report["geonames"] = len(geonames)
    except Exception as exc:  # GeoNames down: OSM alone still lands
        geonames = None
        report["geonames_error"] = str(exc)
    out = combine(fc, stations, osm_points, osm_shapes, geonames)
    out["fetched"] = datetime.now(UTC).date().isoformat()
    out.to_csv(canonical_dir / "places.csv", index=False)
    report.update(
        {
            "rows": len(out),
            "areas_with_places_inside": out[out.how == "inside"]["station_id"].nunique(),
            "areas_with_nearby_only": out[out.how == "near"]["station_id"].nunique(),
            "areas_with_nothing": sorted(set(stations["id"]) - set(out["station_id"])),
        }
    )
    return report
