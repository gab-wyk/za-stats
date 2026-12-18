"""Day-to-day living conditions for each area's page.

Turns the optional canonical tables from the ``internet``, ``air``,
``climate``, ``flood``, ``commute`` and ``clinics`` steps into
one small ``living`` block per area. Each part is left out when its table is
missing, so the site builds before a step has run.

Sources under a non-commercial licence (Ookla's speed tests, CC BY-NC-SA) are
only included when ``ZASTATS_NONCOMMERCIAL=1`` is set. The deploy workflow
sets it while za-stats is free; switch it off before charging for the site.
"""

from __future__ import annotations

import math
import os
from typing import Any

import pandas as pd

NONCOMMERCIAL_ENV = "ZASTATS_NONCOMMERCIAL"


def noncommercial_allowed() -> bool:
    return os.environ.get(NONCOMMERCIAL_ENV, "0").strip().lower() in ("1", "true", "yes")


def _num(v: Any, digits: int = 1) -> float | None:
    if v is None or v is pd.NA or (isinstance(v, float) and math.isnan(v)):
        return None
    return round(float(v), digits)


def _int(v: Any) -> int | None:
    if v is None or v is pd.NA or (isinstance(v, float) and math.isnan(v)):
        return None
    return int(v)


def _str(v: Any) -> str | None:
    return v if isinstance(v, str) and v else None


def share_below(values: pd.Series) -> pd.Series:
    """Percent of other areas with a lower value (0 = lowest, 100 = highest)."""
    valid = values.dropna()
    if len(valid) < 2:
        return pd.Series(dtype="float64")
    return ((valid.rank(method="min") - 1) * 100 / (len(valid) - 1)).round()


def _rows(df: pd.DataFrame | None) -> dict[str, dict[str, Any]]:
    if df is None or df.empty:
        return {}
    return {str(r["station_id"]): r for r in df.to_dict("records")}


def by_area(canonical: dict[str, Any]) -> tuple[dict[str, dict[str, Any]], dict[str, Any] | None]:
    out: dict[str, dict[str, Any]] = {}
    meta: dict[str, Any] = {}

    def put(sid: str, key: str, value: dict[str, Any] | None) -> None:
        if value is not None:
            out.setdefault(sid, {})[key] = value

    net = canonical.get("internet")
    if net is not None and len(net) and noncommercial_allowed():
        pct = share_below(net.set_index("station_id")["fixed_down"])
        for sid, r in _rows(net).items():
            if _num(r.get("fixed_down")) is None and _num(r.get("mobile_down")) is None:
                continue
            put(
                sid,
                "internet",
                {
                    "fixed_down": _num(r.get("fixed_down"), 0),
                    "fixed_up": _num(r.get("fixed_up"), 0),
                    "fixed_latency": _num(r.get("fixed_latency"), 0),
                    "fixed_tests": _int(r.get("fixed_tests")),
                    "mobile_down": _num(r.get("mobile_down"), 0),
                    "mobile_tests": _int(r.get("mobile_tests")),
                    "fixed_pct": _int(pct.get(sid)),
                },
            )
        meta["internet"] = {
            "period": str(net["period"].iloc[0]),
            "median_fixed": _num(net["fixed_down"].median(), 0),
            "median_mobile": _num(net["mobile_down"].median(), 0),
            "source": "Speedtest by Ookla Global Fixed and Mobile Network Performance Maps",
            "license": "CC BY-NC-SA 4.0",
        }

    air = canonical.get("air")
    if air is not None and len(air):
        pct = share_below(air.set_index("station_id")["pm25"])
        for sid, r in _rows(air).items():
            if _num(r.get("pm25")) is None:
                continue
            put(sid, "air", {"pm25": _num(r["pm25"]), "pm25_base": _num(r.get("pm25_base")), "pct": _int(pct.get(sid))})
        meta["air"] = {
            "year": _int(air["year"].max()),
            "base_year": _int(air["base_year"].max()),
            "median": _num(air["pm25"].median()),
            "who": 5.0,
            "source": "Washington University ACAG SatPM2.5 V6.GL.03",
            "license": "CC BY 4.0",
        }

    clim = canonical.get("climate")
    if clim is not None and len(clim):
        for sid, r in _rows(clim).items():
            if _num(r.get("summer_high")) is None:
                continue
            put(
                sid,
                "climate",
                {
                    "summer_high": _num(r["summer_high"]),
                    "winter_low": _num(r.get("winter_low")),
                    "rain_mm": _int(r.get("rain_mm")),
                },
            )
        meta["climate"] = {"period": str(clim["period"].iloc[0]), "source": "CHELSA V2.1", "license": "CC BY 4.0"}

    flood = canonical.get("flood")
    if flood is not None and len(flood):
        for sid, r in _rows(flood).items():
            if _num(r.get("flood_share")) is None:
                continue
            put(sid, "flood", {"share": _num(r["flood_share"]), "km2": _num(r.get("flood_km2"), 2)})
        meta["flood"] = {
            "return_period": _int(flood["return_period"].max()),
            "source": "JRC Global River Flood Hazard Maps v2.1 (Copernicus Emergency Management Service)",
            "license": "CC BY 4.0",
        }

    com = canonical.get("commute")
    if com is not None and len(com):
        for sid, r in _rows(com).items():
            if _int(r.get("hub_min")) is None:
                continue
            put(sid, "commute", {"hub": _str(r.get("hub")), "min": _int(r["hub_min"]), "km": _num(r.get("hub_km"))})
        meta["commute"] = {"source": "OSRM on OpenStreetMap roads", "license": "ODbL 1.0"}

    cli = canonical.get("clinics")
    if cli is not None and len(cli):
        from .clinics import is_test_site

        for sid, r in _rows(cli).items():
            # A COVID-19 testing site or laboratory is not a clinic anyone can walk into: never named as one.
            name = _str(r.get("nearest_name"))
            test_site = bool(name) and is_test_site(name)
            put(
                sid,
                "clinics",
                {
                    "count": _int(r.get("clinics_in_area")) or 0,
                    "near": _int(r.get("clinics_near")) or 0,
                    "nearest": None if test_site else name,
                    "nearest_km": None if test_site else _num(r.get("nearest_km")),
                },
            )
        meta["clinics"] = {"near_km": 5, "source": "OpenStreetMap", "license": "ODbL 1.0"}

    return out, (meta or None)


RESIDENT_KEYS = (
    "litter",
    "water_pollution",
    "land_degradation",
    "noise",
    "public_clinic",
    "medical_aid",
    "water_cut_48h",
)


def residents_lookup(sat: pd.DataFrame | None) -> tuple[dict[tuple[str, str], dict[str, Any]], dict[str, Any] | None]:
    """GHS indicators keyed by (level, code), with the national and all-metro rows for comparison."""
    if sat is None or sat.empty:
        return {}, None
    rows: dict[tuple[str, str], dict[str, Any]] = {}
    for r in sat.to_dict("records"):
        rows[(str(r["level"]), str(r["code"]))] = {
            "level": str(r["level"]),
            "name": str(r["name"]),
            **{k: _num(r.get(k)) for k in RESIDENT_KEYS},
        }
    meta = {
        "year": _int(sat["year"].max()),
        "national": rows.get(("province", "RSA")),
        "metros": rows.get(("metro", "ALL")),
        "source": "Stats SA, General Household Survey: selected development indicators (P0318.2, P0318.3)",
    }
    return rows, meta


def residents_for(rows: dict[tuple[str, str], dict[str, Any]], muni_code: str | None, province: str) -> dict | None:
    from .satisfaction import PROVINCES

    if muni_code and ("metro", muni_code) in rows:
        return rows[("metro", muni_code)]
    code = next((k for k, v in PROVINCES.items() if v == province), None)
    return rows.get(("province", code)) if code else None


def water_lookup(
    wq: pd.DataFrame | None, systems: pd.DataFrame | None
) -> tuple[dict[str, dict[str, Any]], dict[str, Any] | None]:
    """Blue Drop block per water services authority code, with its supply systems."""
    if wq is None or wq.empty:
        return {}, None
    sys_by: dict[str, list[dict[str, Any]]] = {}
    if systems is not None and len(systems):
        for r in systems.dropna(subset=["code"]).to_dict("records"):
            sys_by.setdefault(str(r["code"]), []).append(
                {"name": str(r["system"]), "kind": "blue", "score": _num(r.get("blue")), "risk": _num(r.get("bdrr"))}
            )
    out = {}
    for r in wq.dropna(subset=["code"]).to_dict("records"):
        out[str(r["code"])] = {
            "wsa": str(r["wsa"]),
            "blue": _num(r.get("blue_2023")),
            "blue_2014": _num(r.get("blue_2014")),
            "blue_risk": None,
            "systems": sorted(sys_by.get(str(r["code"]), []), key=lambda x: -(x["score"] or 0)),
        }
    meta = {
        "blue_year": _int(wq["year"].max()),
        "median_blue": _num(wq["blue_2023"].median()),
        "source": "Department of Water and Sanitation, 2023 Blue Drop report",
    }
    return out, meta


def sewage_lookup(gd: pd.DataFrame | None) -> tuple[dict[str, dict[str, Any]], dict[str, Any] | None]:
    """Green Drop block per water services authority code."""
    if gd is None or gd.empty:
        return {}, None
    out = {
        str(r["code"]): {
            "wsa": str(r["wsa"]),
            "green": _num(r.get("green_2024")),
            "green_2021": _num(r.get("green_2021")),
        }
        for r in gd.dropna(subset=["code"]).to_dict("records")
    }
    meta = {
        "year": _int(gd["year"].max()),
        "audit": str(gd["audit"].iloc[0]),
        "median_green": _num(gd["green_2024"].median()),
        "source": "Department of Water and Sanitation, 2025 Green Drop report",
    }
    return out, meta


def water_for(rows: dict[str, dict[str, Any]], muni_code: str | None) -> dict[str, Any] | None:
    """The WSA that runs an area's water or sewage: its own municipality, else its district."""
    from .water_quality import district_of

    if not muni_code:
        return None
    if muni_code in rows:
        return rows[muni_code]
    d = district_of(muni_code)
    return rows.get(d) if d else None


def clinics_24h_lookup(listed: pd.DataFrame | None) -> dict[str, list[str]]:
    """Names of the 24-hour public clinics and CHCs per municipality code."""
    if listed is None or listed.empty:
        return {}
    out: dict[str, list[str]] = {}
    for r in listed.dropna(subset=["code"]).to_dict("records"):
        out.setdefault(str(r["code"]), []).append(str(r["name"]))
    return {k: sorted(v) for k, v in out.items()}
