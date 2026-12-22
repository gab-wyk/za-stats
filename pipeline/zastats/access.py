"""How far each area's main centre is from the places people travel to, from OpenStreetMap.

Uses the same Geofabrik South Africa extract as ``amenities``. For every area
it finds the nearest:

- train station (``railway=station``, not heritage or disused lines)
- hospital (``amenity=hospital``)
- shopping centre (``shop=mall``)
- university or college (``amenity=university|college``)
- airport with scheduled flights (``aeroway=aerodrome`` with one of the IATA codes listed below)
- beach (``natural=beach``) and the coastline (``natural=coastline``)

Distances are straight lines from the area's main centre (the police station's
location), in km. Straight-line distance understates travel, so the site
words it as "about X km away".

Data © OpenStreetMap contributors, ODbL 1.0.

Writes ``data/canonical/access.csv``.
"""

from __future__ import annotations

import re
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pandas as pd

from .osm_places import hospital_kind

KINDS = ("rail", "hospital", "mall", "university", "airport", "beach", "coast")
LABELS = {
    "rail": "Passenger train station",
    "hospital": "Hospital",
    "mall": "Shopping centre",
    "university": "University or college",
    "airport": "Airport",
    "beach": "Beach",
    "coast": "Coast",
}


# Airports with scheduled passenger flights (IATA codes); many private and military fields
# also carry an IATA code in OpenStreetMap.
SCHEDULED_AIRPORTS = {
    "JNB",
    "HLA",
    "CPT",
    "DUR",
    "PLZ",
    "ELS",
    "BFN",
    "GRJ",
    "KIM",
    "MQP",
    "PTG",
    "UTN",
    "PZB",
    "RCB",
    "HDS",
    "MBD",
    "PHW",
    "SZK",
    "UTT",
}
PASSENGER = re.compile(r"metrorail|prasa|passenger rail|gautrain|shosholoza|premier classe|metro rail")


def classify(tags: dict[str, str]) -> str | None:
    """Which destination kind an OSM object is, if any."""
    if tags.get("railway") == "station" and tags.get("usage") != "tourism":
        if tags.get("disused") == "yes" or tags.get("railway:historic") or tags.get("heritage"):
            return None
        # Tram and funicular stops, and restaurants or attractions in old carriages, are not rail travel.
        if tags.get("station") in ("tram", "funicular", "miniature") or any(
            k in tags for k in ("amenity", "tourism", "shop", "historic")
        ):
            return None
        # Many stations on freight-only or closed lines are still mapped; keep those with a
        # passenger operator (Metrorail/PRASA, Gautrain, Shosholoza Meyl) or tagged for passengers.
        who = " ".join(tags.get(k, "") for k in ("operator", "network", "brand", "name")).lower()
        if PASSENGER.search(who) or tags.get("public_transport") == "station" or tags.get("train") == "yes":
            return "rail"
        return None
    if tags.get("amenity") == "hospital":
        # Clinics, laboratories and care homes are often tagged as hospitals too, and one without a name
        # can't be told apart (nor is it in the places file the spot panel reads).
        name = tags.get("name", "").strip()
        return "hospital" if name and hospital_kind(name) == "Hospital" else None
    if tags.get("shop") == "mall":
        return "mall"
    if tags.get("amenity") in ("university", "college"):
        return "university"
    if tags.get("aeroway") == "aerodrome" and tags.get("iata", "").upper() in SCHEDULED_AIRPORTS:
        return "airport"
    if tags.get("natural") == "beach":
        return "beach"
    return None


def read_pbf(path: Path) -> tuple[pd.DataFrame, pd.DataFrame]:  # pragma: no cover - needs the extract
    """Destinations (kind, name, lat, lon) and a thinned set of coastline points."""
    import osmium

    dest: list[dict[str, Any]] = []
    coast: list[tuple[float, float]] = []

    class Handler(osmium.SimpleHandler):
        def node(self, n):
            if not n.tags:
                return
            kind = classify(dict(n.tags))
            if kind and n.location.valid():
                dest.append(
                    {"kind": kind, "name": n.tags.get("name", ""), "lat": n.location.lat, "lon": n.location.lon}
                )

        def way(self, w):
            tags = dict(w.tags)
            if tags.get("natural") == "coastline":
                for i, nd in enumerate(w.nodes):
                    if i % 4 == 0 and nd.location.valid():
                        coast.append((nd.location.lat, nd.location.lon))
                return
            kind = classify(tags)
            if not kind:
                return
            locs = [(nd.lat, nd.lon) for nd in w.nodes if nd.location.valid()]
            if locs:
                dest.append(
                    {
                        "kind": kind,
                        "name": tags.get("name", ""),
                        "lat": sum(p[0] for p in locs) / len(locs),
                        "lon": sum(p[1] for p in locs) / len(locs),
                    }
                )

    Handler().apply_file(str(path), locations=True, idx="flex_mem")
    return (
        pd.DataFrame(dest, columns=["kind", "name", "lat", "lon"]),
        pd.DataFrame(coast, columns=["lat", "lon"]),
    )


def nearest(origins: pd.DataFrame, points: pd.DataFrame) -> tuple[list[float | None], list[int | None]]:
    """Great-circle km from each origin to its nearest point, and that point's row position."""
    import numpy as np

    if points.empty:
        return [None] * len(origins), [None] * len(origins)
    plat = np.radians(points["lat"].to_numpy())
    plon = np.radians(points["lon"].to_numpy())
    cos_plat = np.cos(plat)
    km: list[float | None] = []
    idx: list[int | None] = []
    for lat, lon in zip(origins["lat"], origins["lon"], strict=True):
        if pd.isna(lat) or pd.isna(lon):
            km.append(None)
            idx.append(None)
            continue
        la, lo = np.radians(lat), np.radians(lon)
        a = np.sin((plat - la) / 2) ** 2 + np.cos(la) * cos_plat * np.sin((plon - lo) / 2) ** 2
        d = 6371.0 * 2 * np.arcsin(np.sqrt(np.minimum(1.0, a)))
        i = int(np.argmin(d))
        km.append(round(float(d[i]), 1))
        idx.append(i)
    return km, idx


def table(stations: pd.DataFrame, dest: pd.DataFrame, coast: pd.DataFrame) -> pd.DataFrame:
    """One row per area: distance (and name) of the nearest destination of each kind."""
    origins = stations[["id", "lat", "lon"]].reset_index(drop=True)
    out = pd.DataFrame({"station_id": origins["id"]})
    for kind in KINDS:
        pts = coast if kind == "coast" else dest[dest["kind"] == kind].reset_index(drop=True)
        km, idx = nearest(origins, pts)
        out[f"{kind}_km"] = km
        if kind != "coast":
            out[f"{kind}_name"] = [pts.iloc[i]["name"] if i is not None else "" for i in idx]
    return out


def run(canonical_dir: Path, raw_dir: Path) -> dict[str, Any]:  # pragma: no cover - network
    from .amenities import download

    pbf = raw_dir / "south-africa-latest.osm.pbf"
    if not pbf.exists():
        pbf = download(raw_dir)
    dest, coast = read_pbf(pbf)
    stations = pd.read_csv(canonical_dir / "stations.csv")
    out = table(stations, dest, coast)
    out["fetched"] = datetime.now(UTC).date().isoformat()
    out.to_csv(canonical_dir / "access.csv", index=False)
    return {"destinations": dest["kind"].value_counts().to_dict(), "coast_points": len(coast), "areas": len(out)}
