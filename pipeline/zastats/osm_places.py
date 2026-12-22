"""Every named shop, service and amenity in OpenStreetMap, as one FlatGeobuf the browser range-reads.

One source per topic: OpenStreetMap is the only source for places and amenities. The spot pages
used to read business listings from Overture; they now read this file, so the counts near a spot,
the pins on its map, the amenity counts per area and the distances and drive times all come from
the same map, and anyone can check or fix an entry on openstreetmap.org.

From the Geofabrik extract for South Africa, every node and way (reduced to the average of its node
locations) with a name and a tag that says what it is (``amenity``, ``shop``, ``healthcare``,
``leisure``, ``tourism``, ``office``, ``craft``, railway and bus stations) is kept and sorted into
the same everyday groups the site's map icons use (``site/src/lib/live/categories.ts``). Each
feature carries ``name``, ``group`` and ``kind`` (the tag value in plain words: "Supermarket").

Police stations are also written to ``data/canonical/osm_police.csv``. ``zastats station-points``
then places every police station: on its OpenStreetMap police station when one with a matching name
lies inside (or within 2 km of) its official precinct, else on a point inside the official precinct
outline; a new precinct without an official outline only gets a pin from a unique name match.
It writes ``lat``/``lon`` in ``stations.csv`` and how each was placed in
``data/canonical/station_points.csv``. No coordinates come from the first version of the site.

Writes ``site/public/places/osm-places.fgb`` (FlatGeobuf with its packed Hilbert R-tree, so a
500 m circle reads a few kilobytes) and ``meta.json`` beside it. Needs the ``[areas]`` extras.
"""

from __future__ import annotations

import json
import re
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pandas as pd

from . import config

OUT_DIR = config.REPO_ROOT / "site" / "public" / "places"
KEYS = ("amenity", "shop", "healthcare", "leisure", "tourism", "office", "craft", "railway", "public_transport")

# (group, tag, values): the first rule that matches wins, so specific rules come first.
# An empty values tuple matches any value of the tag.
RULES: list[tuple[str, str, tuple[str, ...]]] = [
    ("worship", "amenity", ("place_of_worship", "monastery")),
    ("health", "amenity", ("pharmacy", "hospital", "clinic", "doctors", "dentist", "veterinary")),
    ("health", "healthcare", ()),
    ("health", "shop", ("chemist", "optician", "medical_supply", "hearing_aids")),
    (
        "groceries",
        "shop",
        ("supermarket", "convenience", "greengrocer", "butcher", "bakery", "alcohol", "deli", "general", "farm"),
    ),
    ("groceries", "amenity", ("marketplace",)),
    ("money", "amenity", ("bank", "atm", "bureau_de_change", "money_transfer")),
    ("money", "office", ("financial", "insurance", "accountant", "tax_advisor")),
    ("cars", "amenity", ("fuel", "charging_station", "car_wash", "car_rental", "vehicle_inspection")),
    ("cars", "shop", ("car", "car_repair", "car_parts", "tyres", "motorcycle", "motorcycle_repair")),
    ("beauty", "shop", ("hairdresser", "beauty", "cosmetics", "massage", "perfumery", "tattoo")),
    ("beauty", "leisure", ("fitness_centre",)),
    ("shops", "shop", ()),
    (
        "food",
        "amenity",
        ("restaurant", "cafe", "fast_food", "bar", "pub", "food_court", "ice_cream", "biergarten", "nightclub"),
    ),
    (
        "learning",
        "amenity",
        # schools come from the DBE list (places/schools.fgb), not OpenStreetMap
        ("kindergarten", "college", "university", "childcare", "driving_school", "language_school"),
    ),
    (
        "public",
        "amenity",
        (
            "police",
            "townhall",
            "post_office",
            "courthouse",
            "fire_station",
            "community_centre",
            "social_facility",
            "library",
        ),
    ),
    ("public", "office", ("government", "ngo")),
    ("stay", "tourism", ("hotel", "guest_house", "hostel", "motel", "chalet", "apartment", "camp_site")),
    ("transport", "amenity", ("bus_station", "taxi", "ferry_terminal")),
    ("transport", "railway", ("station", "halt")),
    ("transport", "public_transport", ("station",)),
    ("leisure", "leisure", ("park", "sports_centre", "stadium", "golf_course", "swimming_pool", "nature_reserve")),
    ("leisure", "tourism", ("museum", "gallery", "zoo", "theme_park", "attraction", "aquarium")),
    ("leisure", "amenity", ("theatre", "cinema", "arts_centre")),
    ("other", "office", ()),
    ("other", "craft", ()),
]


# Tag values that say nothing to a reader, by group; and values that need their everyday name.
_VAGUE = {"yes", "unknown", "other", "2"}
_VAGUE_WORDS = {"shops": "Shop", "health": "Health service", "other": "Business"}
_WORDS = {
    "alcohol": "Liquor store",
    "atm": "ATM",
    "car": "Car dealer",
    "centre": "Health centre",
    "convenience": "Convenience store",
    "doityourself": "DIY and hardware",
    "general": "General store",
    "halt": "Train halt",
    "hifi": "Hi-fi shop",
    "hvac": "Heating and cooling",
    "it": "IT services",
    "ngo": "Non-profit",
    "townhall": "Town hall",
}

# OpenStreetMap tags many clinics, laboratories and care homes as amenity=hospital. A name that says it
# is something else wins, unless it is one of the private groups that call their hospitals clinics.
_HOSPITAL = re.compile(
    r"hospital|medi-? ?clinic|netcare|^life (?!recovery|health care group)|arwyp|private clinic|carstenhof", re.I
)
_CLINIC = re.compile(
    r"clinic|kliniek|medicross|\bchc\b|\bcdc\b|\bphc\b|community (health|helath|day)|health cent|surgery$", re.I
)
_NOT_HOSPITAL = re.compile(
    r"pharmacy|laborator|\blab\b|pathcare|ampath|\bgym\b|frail|old age|hospice|\boord\b|"
    r"youth care|rehab|recovery|treatment cent|covid|dental|orthotic|shop|first aid|not in use|\bsiek\b|"
    r"health services|health & wellness|health care group",
    re.I,
)


def hospital_kind(name: str) -> str:
    """What a feature tagged as a hospital is, going by its name: Hospital, Clinic, Veterinary or Health service."""
    if re.search(r"\bspca\b|\banimal\b", name, re.I):
        return "Veterinary"
    if re.search(r"\blab|pathcare|not in use", name, re.I):
        return "Health service"
    if _HOSPITAL.search(name):
        return "Hospital"
    if _CLINIC.search(name):
        return "Clinic"
    return "Health service" if _NOT_HOSPITAL.search(name) else "Hospital"


def plain_kind(group: str, value: str, name: str = "") -> str | None:
    """A tag value in plain words; None when the tag says the place is not one (shop=no)."""
    first = value.split(";")[0].strip().lower().replace("_", " ")
    if first in ("no", ""):
        return None
    if first == "hospital":
        return hospital_kind(name)
    if first in _VAGUE:
        return _VAGUE_WORDS.get(group, "Place")
    return _WORDS.get(first, first.capitalize())


def classify(tags: dict[str, str]) -> tuple[str, str] | None:
    """(group, kind) for an OSM feature, or None when it is not a place people go to."""
    for group, tag, values in RULES:
        v = tags.get(tag)
        if v and (not values or v in values):
            kind = plain_kind(group, v, tags.get("name", ""))
            return (group, kind) if kind else None
    return None


def read_pbf(path: Path) -> tuple[pd.DataFrame, pd.DataFrame]:  # pragma: no cover - needs a real extract
    """Named places (lon, lat, name, group, kind) and police stations (name, lon, lat)."""
    import osmium

    rows: list[tuple[float, float, str, str, str]] = []
    police: list[tuple[str, float, float]] = []

    def keep(tags: dict[str, str], lon: float, lat: float) -> None:
        name = tags.get("name", "").strip()
        if tags.get("amenity") == "police":
            police.append((name, lon, lat))
        if not name:
            return
        got = classify(tags)
        if got:
            rows.append((round(lon, 6), round(lat, 6), name, got[0], got[1]))

    class Handler(osmium.SimpleHandler):
        def node(self, n):
            if n.location.valid() and any(k in n.tags for k in KEYS):
                keep(dict(n.tags), n.location.lon, n.location.lat)

        def way(self, w):
            if not any(k in w.tags for k in KEYS):
                return
            locs = [(nd.lon, nd.lat) for nd in w.nodes if nd.location.valid()]
            if locs:
                keep(dict(w.tags), sum(p[0] for p in locs) / len(locs), sum(p[1] for p in locs) / len(locs))

    Handler().apply_file(str(path), locations=True, idx="flex_mem")
    places = pd.DataFrame(rows, columns=["lon", "lat", "name", "group", "kind"]).drop_duplicates()
    return places, pd.DataFrame(police, columns=["name", "lon", "lat"])


def write_fgb(path: Path, places: pd.DataFrame) -> int:
    import numpy as np
    from pyogrio.raw import write
    from shapely import points, to_wkb

    wkb = np.array(to_wkb(points(places["lon"].to_numpy(), places["lat"].to_numpy())), dtype=object)
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists():
        path.unlink()
    write(
        str(path),
        geometry=wkb,
        field_data=[places[c].astype(str).to_numpy(dtype=object) for c in ("name", "group", "kind")],
        fields=["name", "group", "kind"],
        geometry_type="Point",
        crs="EPSG:4326",
        driver="FlatGeobuf",
        layer_options={"SPATIAL_INDEX": "YES"},
    )
    return len(places)


def run(canonical_dir: Path, raw_dir: Path, out_dir: Path = OUT_DIR) -> dict[str, Any]:  # pragma: no cover
    from .amenities import download

    pbf = download(raw_dir)
    places, police = read_pbf(pbf)
    n = write_fgb(out_dir / "osm-places.fgb", places)
    police.to_csv(canonical_dir / "osm_police.csv", index=False)
    meta = {
        "file": "osm-places.fgb",
        "features": n,
        "groups": places["group"].value_counts().to_dict(),
        "source": "© OpenStreetMap contributors (Geofabrik extract), ODbL 1.0",
        "fetched": datetime.now(UTC).date().isoformat(),
    }
    (out_dir / "meta.json").write_text(json.dumps(meta, indent=1), encoding="utf-8")
    return {"places": n, "police": len(police)}


NEAR_KM = 2.0
_DROP = ("saps", "police station", "police", "station", "sps", "sap")


def norm(name: str) -> str:
    """Station names without the words every police station shares, lower case, letters only."""
    import unicodedata

    s = unicodedata.normalize("NFKD", str(name)).encode("ascii", "ignore").decode().lower()
    s = re.sub(r"[^a-z0-9 ]+", " ", s)
    for w in _DROP:
        s = re.sub(rf"\b{w}\b", " ", s)
    return " ".join(s.split())


def station_points(canonical_dir: Path, raw_dir: Path | None = None) -> dict[str, Any]:
    """Place every station on its OSM police station, else inside its official precinct."""
    from shapely.geometry import Point, shape

    stations = pd.read_csv(canonical_dir / "stations.csv")
    police = pd.read_csv(canonical_dir / "osm_police.csv").dropna(subset=["lon", "lat"])
    police = police.assign(key=police["name"].fillna("").map(norm))
    geo = json.loads((canonical_dir / "areas.geojson").read_text(encoding="utf-8"))
    polys = {f["properties"]["id"]: shape(f["geometry"]) for f in geo["features"]}
    pts = [Point(x, y) for x, y in zip(police["lon"], police["lat"], strict=True)]
    keys = police["key"].tolist()
    rows = []
    for st in stations.itertuples(index=False):
        poly = polys.get(st.id)
        key = norm(st.name)
        best = None
        if poly is not None:
            near = [i for i, p in enumerate(pts) if poly.distance(p) * 111.32 <= NEAR_KM]
            by_dist = sorted(near, key=lambda i: poly.distance(pts[i]))
            exact = [i for i in by_dist if key and keys[i] == key]
            # "Sea Point" and "Sea Point SAPS Station" or "Cape Town Central" and "Central"
            loose = [i for i in by_dist if key and keys[i] and (key in keys[i] or keys[i] in key)]
            inside = [i for i in near if poly.contains(pts[i])]
            pick = (exact or loose or (inside if len(inside) == 1 else []) or [None])[0]
            if pick is not None:
                best = (float(police["lat"].iloc[pick]), float(police["lon"].iloc[pick]), "openstreetmap")
        else:
            cands = [i for i, k in enumerate(keys) if key and k == key]
            if len(cands) == 1:
                # no official outline (a new precinct): only an unambiguous name match
                i = cands[0]
                best = (float(police["lat"].iloc[i]), float(police["lon"].iloc[i]), "openstreetmap")
        if best is None and poly is not None:
            p = poly.point_on_surface()
            best = (p.y, p.x, "inside official precinct")
        if best is None:
            best = (None, None, "no official precinct")
        rows.append({"id": st.id, "lat": best[0], "lon": best[1], "how": best[2]})
    pts = pd.DataFrame(rows)
    pts.to_csv(canonical_dir / "station_points.csv", index=False)
    stations = stations.drop(columns=["lat", "lon"]).merge(pts[["id", "lat", "lon"]], on="id", how="left")
    stations.sort_values("id").to_csv(canonical_dir / "stations.csv", index=False)
    return pts["how"].value_counts().to_dict()
