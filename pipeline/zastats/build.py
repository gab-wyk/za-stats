"""Turn the canonical tables into the JSON the website reads.

Outputs (under ``site/public/data``):

* ``meta.json``            dataset-wide facts: years, partial year, model, sources
* ``index.json``           one compact row per station, for search and lists
* ``stations/<id>.json``   full detail for one station

Every number the site shows is computed here, once, so pages only render.

Years
-----
A fiscal year (April-March) is *complete* when SAPS published an annual
figure for it or when all twelve months are present in quarterly releases.
The newest year with fewer months is the *partial* year: it is only ever
compared with the same months of the year before.
"""

from __future__ import annotations

import json
import math
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Any

import pandas as pd

from . import analysis, config, flags, pilots
from .saps import fiscal_year_of

TREND_WINDOW = 5
MONTHS_SHOWN = 24


def _num(value: Any, digits: int = 1) -> float | None:
    if value is None or (isinstance(value, float) and math.isnan(value)) or value is pd.NA:
        return None
    return round(float(value), digits)


def _int(value: Any) -> int | None:
    if value is None or value is pd.NA or (isinstance(value, float) and math.isnan(value)):
        return None
    return int(value)


def _change(new: Any, old: Any) -> float | None:
    new, old = _int(new), _int(old)
    if new is None or old is None or old == 0:
        return None
    return round((new - old) / old, 4)


# First digit of an IEC ward id: the province it is in.
# The police district each metro is, and back: the site names and lists areas by these.
METRO_DISTRICTS = {
    "CPT": "City of Cape Town District",
    "JHB": "Johannesburg District",
    "ETH": "eThekwini District",
    "TSH": "Tshwane District",
    "EKU": "Ekurhuleni District",
    "NMA": "Nelson Mandela District",
    "BUF": "Buffalo City District",
    "MAN": "Mangaung District",
}


def shown_district(district: str, muni: dict[str, Any] | None, home: dict[str, str] | None = None) -> str:
    """The district an area is shown and listed under.

    Police districts don't follow the metros' borders: Ivory Park, Rabie Ridge and Orange Farm are in
    Johannesburg but policed from other districts, and Devon is the other way round. The municipality
    most residents live in decides; airports and harbours keep their own groups. ``home`` is the police
    district of each municipality outside the metros, for a precinct like Devon.
    """
    if "ports of entry" in district.lower() or not muni:
        return district
    code = muni.get("code")
    if code in METRO_DISTRICTS:
        return METRO_DISTRICTS[code]
    if district in METRO_DISTRICTS.values():
        return (home or {}).get(str(code)) or district
    return district


def home_districts(districts: pd.Series, munis: dict[str, dict[str, Any] | None]) -> dict[str, str]:
    """The police district most precincts of each municipality are in, leaving the metros' own out."""
    seen: dict[str, dict[str, int]] = {}
    for sid, district in districts.items():
        code = (munis.get(str(sid)) or {}).get("code")
        if code and code not in METRO_DISTRICTS and district not in METRO_DISTRICTS.values():
            seen.setdefault(str(code), {}).setdefault(str(district), 0)
            seen[str(code)][str(district)] += 1
    return {code: max(n, key=lambda d: n[d]) for code, n in seen.items()}


def district_population(src: Path, stations: pd.DataFrame) -> pd.DataFrame:
    """Residents per SAPS police district: the sum of its precincts' Census 2022 counts.

    One source per topic: the same precinct counts (Stats SA, area_population.csv) give every
    precinct rate and every district and province total, so they always add up.
    """
    cols = ["district", "province", "population", "source"]
    path = src / "area_population.csv"
    if not path.exists():
        return pd.DataFrame(columns=cols)
    ap = pd.read_csv(path).merge(stations[["id", "district", "province"]], left_on="station_id", right_on="id")
    out = ap.groupby(["district", "province"], as_index=False)["population"].sum()
    return out.assign(source="Census 2022 (Stats SA), sum of police precincts")[cols]


def load_canonical(src: Path = config.CANONICAL_DIR) -> dict[str, Any]:
    stations = pd.read_csv(src / "stations.csv")
    return {
        "counts": pd.read_parquet(src / "counts.parquet"),
        "stations": stations,
        "aliases": pd.read_csv(src / "aliases.csv"),
        "population": district_population(src, stations),
        "electoral": pd.read_csv(src / "precinct_votes.csv")
        if (src / "precinct_votes.csv").exists()
        else pd.DataFrame(columns=["station_id", "year", "election", "ward_id", "turnout_pct"]),
        "sources": json.loads((src / "sources.json").read_text(encoding="utf-8")),
        "nightlights": pd.read_csv(src / "nightlights.csv") if (src / "nightlights.csv").exists() else None,
        **load_area_data(src),
    }


def _schools(df: pd.DataFrame | None) -> pd.DataFrame | None:
    """The canonical schools, with DBE names re-decoded (a canonical file ingested before the fix keeps them)."""
    if df is None:
        return None
    from .schools import fix_mojibake

    return df.assign(name=df["name"].map(fix_mojibake))


def load_area_data(src: Path) -> dict[str, Any]:
    """Optional area-profile tables. Each is None until its pipeline step has run."""

    def csv(name: str) -> pd.DataFrame | None:
        return pd.read_csv(src / name) if (src / name).exists() else None

    geo = src / "areas.geojson"
    pts = src / "amenity_points.parquet"
    return {
        "areas_geo": json.loads(geo.read_text(encoding="utf-8")) if geo.exists() else None,
        "areas": csv("areas.csv"),
        "area_munis": csv("area_munis.csv"),
        "area_population": csv("area_population.csv"),
        "amenities": csv("amenities.csv"),
        "amenity_points": pd.read_parquet(pts) if pts.exists() else None,
        "municipal_audit": csv("municipal_audit.csv"),
        "places": with_curated_places(csv("places.csv")),
        "schools": _schools(csv("schools.csv")),
        "access": csv("access.csv"),
        "census_muni": csv("census_muni.csv"),
        "muni_finance": csv("muni_finance.csv"),
        "internet": csv("internet.csv"),
        "air": csv("air.csv"),
        "climate": csv("climate.csv"),
        "flood": csv("flood.csv"),
        "commute": csv("commute.csv"),
        "clinics": csv("clinics.csv"),
        "water_quality": csv("water_quality.csv"),
        "sewage_quality": csv("sewage_quality.csv"),
        "water_systems": csv("water_systems.csv"),
        "clinics_24h": csv("clinics_24h.csv"),
        "satisfaction": csv("satisfaction.csv"),
    }


def _month_year(period: str) -> str:
    return fiscal_year_of(date(int(period[:4]), int(period[5:7]), 1))


def fiscal_years(counts: pd.DataFrame) -> tuple[pd.DataFrame, dict[str, Any]]:
    """Station x category x fiscal-year counts, plus which years are complete."""
    fy = counts.loc[counts["period_type"] == "fy", ["station_id", "category", "period", "count"]]
    fy = fy.rename(columns={"period": "year"})

    months = counts.loc[counts["period_type"] == "month"].copy()
    months["year"] = months["period"].map(_month_year)
    months_in_year = months.groupby("year")["period"].nunique().to_dict()
    derived = months.groupby(["station_id", "category", "year"], as_index=False).agg(
        count=("count", "sum"), n=("period", "nunique")
    )
    complete_from_months = [y for y, n in months_in_year.items() if n == 12]
    # A station's year counts only if that station has all twelve months.
    derived = derived[derived["year"].isin(complete_from_months) & (derived["n"] == 12)].drop(columns="n")

    have = set(zip(fy["station_id"], fy["category"], fy["year"], strict=True))
    keys = list(zip(derived["station_id"], derived["category"], derived["year"], strict=True))
    derived = derived[[k not in have for k in keys]]
    table = pd.concat([fy, derived], ignore_index=True)

    full_years = sorted(set(fy["year"]) | set(complete_from_months))
    partial = None
    later = sorted(y for y, n in months_in_year.items() if n < 12 and y > full_years[-1])
    if later:
        y = later[-1]
        in_year = sorted(months.loc[months["year"] == y, "period"].unique())
        partial = {"year": y, "months": len(in_year), "first_month": in_year[0], "last_month": in_year[-1]}
    # Like-for-like comparison: when the newest year exists only as monthly
    # (preliminary) figures, compare it with the monthly figures for the year
    # before rather than with that year's audited annual total.
    annual_years = set(fy["year"])
    latest = full_years[-1]
    compare = None
    if latest not in annual_years and len(full_years) > 1:
        prev = full_years[-2]
        d = months.groupby(["station_id", "category", "year"], as_index=False).agg(
            count=("count", "sum"), n=("period", "nunique")
        )
        d = d[(d["year"] == prev) & (d["n"] == 12)]
        compare = d.set_index(["station_id", "category"])["count"]
    basis = {
        "latest": "annual" if latest in annual_years else "quarterly",
        "yoy": "quarterly" if compare is not None else "annual",
    }
    return table, {
        "full_years": full_years,
        "partial": partial,
        "months": months,
        "compare_prev": compare,
        "basis": basis,
    }


def percentile_scores(values: pd.Series) -> pd.Series:
    """0-100: share of other stations with a strictly lower value. Ties share a score."""
    valid = values.dropna()
    if len(valid) < 2:
        return pd.Series(0, index=valid.index, dtype="int64").reindex(values.index)
    lower = valid.rank(method="min") - 1
    return (lower * 100 / (len(valid) - 1)).round().astype("int64").reindex(values.index)


def desc_rank(values: pd.Series) -> pd.Series:
    """1 = highest. Ties share the better rank."""
    return values.rank(method="min", ascending=False).astype("Int64")


# Misspellings in the OpenStreetMap place names.
PLACE_NAME_FIXES = {"Aukland Park": "Auckland Park"}
# GeoNames still lists farms and hamlets under names that carry a racial slur: they are left out.
SLUR = r"kaff[ei]r"
CURATED_PLACES = Path(__file__).resolve().parents[1] / "curated" / "places.csv"


def with_curated_places(places: pd.DataFrame | None, path: Path = CURATED_PLACES) -> pd.DataFrame | None:
    """Well-known suburbs OpenStreetMap places in the wrong area or misses, checked against the official
    outlines (``pipeline/curated/places.csv``), listed first in their area."""
    if places is None:
        return None
    places = places[~places["name"].str.contains(SLUR, case=False, regex=True, na=False)]
    if not path.exists():
        return places
    places = places.assign(name=places["name"].replace(PLACE_NAME_FIXES))
    extra = pd.read_csv(path)
    rest = places[~places["name"].str.casefold().isin(set(extra["name"].str.casefold()))]
    return pd.concat([extra, rest], ignore_index=True)


OPENINGS = Path(__file__).resolve().parents[1] / "curated" / "precinct_openings.csv"


def apply_curated_openings(
    boundaries: dict[str, dict[str, Any]],
    totals: dict[str, list[float | None]],
    years: list[str],
    path: Path = OPENINGS,
) -> None:
    """Add precinct openings the automatic detection misses (a new station with no outline yet, or one carved
    out part-way through a year), from ``pipeline/curated/precinct_openings.csv``."""
    if not path.exists():
        return
    for r in pd.read_csv(path, dtype=str).itertuples(index=False):
        o = analysis.opened(totals.get(r.station_id) or [])
        if o is None:
            o = len(years) - 1
        start = min(o + 1, len(years) - 1)
        parents = [p for p in str(r.parents).split("|") if p and p in totals]
        boundaries[r.station_id] = {"start": start, "year": years[start], "kind": "opened", "with": parents}
        for p in parents:
            cur = boundaries.get(p)
            if cur is None or start >= cur["start"]:
                boundaries[p] = {"start": start, "year": years[start], "kind": "carved", "with": [r.station_id]}


def build(canonical: dict[str, Any]) -> dict[str, Any]:
    counts: pd.DataFrame = canonical["counts"]
    stations = canonical["stations"].set_index("id").sort_index()
    population: pd.DataFrame = canonical["population"]
    electoral: pd.DataFrame = canonical["electoral"]

    table, cov = fiscal_years(counts)
    years: list[str] = cov["full_years"]
    latest, prev = years[-1], (years[-2] if len(years) > 1 else None)
    window = years[-TREND_WINDOW:]
    partial = cov["partial"]
    months: pd.DataFrame = cov["months"]

    # Only stations SAPS still reports in the newest full year are scored.
    wide = table.pivot_table(index=["station_id", "category"], columns="year", values="count", aggfunc="sum")
    wide = wide.reindex(columns=years)
    ids = stations.index.tolist()
    # What every page shows (``shown``, ``months_shown``, ``total_shown``):
    # - The headline total leaves out commercial crime: fraud dockets arrive in batches at a few stations
    #   (Mmametlake: 358 in the annual 2024/25 file, 32 in the quarterly ones) and say nothing about the street.
    # - One basis per year: when the newest year exists only as quarterly sums, the year before is shown on the
    #   same quarterly basis, so a year's figure, its change and the peak agree.
    # The trend tests and 12-month momentum use exactly the series the chart beside them draws (``shown`` and
    # ``months_shown``). Rates per resident and the flags keep SAPS's published 17-crime total.
    head_table, head_cov = fiscal_years(headline_counts(counts[counts["category"].isin([config.TOTAL, COMMERCIAL])]))
    head_wide = head_table.pivot_table(index=["station_id", "category"], columns="year", values="count", aggfunc="sum")
    head_wide = head_wide.reindex(columns=years)
    shown = swap_total(wide, head_wide)
    head_prev = head_cov["compare_prev"]
    compare_shown = swap_total(cov["compare_prev"], head_prev) if cov["compare_prev"] is not None else None
    shown = shown_basis(shown, compare_shown, prev, cov["basis"])
    months_shown = pd.concat(
        [
            months[months["category"] != config.TOTAL],
            head_cov["months"][head_cov["months"]["category"] == config.TOTAL],
        ],
        ignore_index=True,
    )

    def latest_series(cat: str, year: str | None = latest) -> pd.Series:
        if year is None:
            return pd.Series(index=ids, dtype="float64")
        try:
            s = wide.xs(cat, level="category")[year]
        except KeyError:
            return pd.Series(index=ids, dtype="float64")
        return s.reindex(ids)

    def prev_like(cat: str) -> pd.Series:
        """Previous-year values on the same basis as the latest year (the headline total for ``total``)."""
        if compare_shown is None:
            return shown[prev].xs(cat, level="category").reindex(ids) if prev else latest_series(cat, prev)
        try:
            return compare_shown.xs(cat, level="category").reindex(ids).astype("float64")
        except KeyError:
            return latest_series(cat, prev)

    total = latest_series(config.TOTAL)
    total_shown = shown[latest].xs(config.TOTAL, level="category").reindex(ids)
    # Shown: every station with a full latest year, plus new stations that
    # only have recent months (listed, but not scored or ranked).
    recent = set(months.loc[months["period"] >= sorted(months["period"].unique())[-3], "station_id"])
    active = total.notna() | pd.Series(total.index.isin(list(recent)), index=total.index)

    # ---- partial year: same months, this year vs last year -----------------
    part_now = part_prev = None
    if partial:
        y = partial["year"]
        tot = months_shown[months_shown["category"] == config.TOTAL]
        cover = tot[tot["year"] == y].groupby("period")["station_id"].nunique()
        mm = sorted(cover[cover >= 0.98 * tot.groupby("period")["station_id"].nunique().max()].index)
        prev_mm = [f"{int(m[:4]) - 1:04d}{m[4:]}" for m in mm]
        # Like for like per station: only stations that report every one of these months in both years
        # are compared, so a month a few stations have and others lack never creates a fake change.
        has = tot.groupby("station_id")["period"].agg(set)
        both = {sid for sid, ps in has.items() if set(mm) <= ps and set(prev_mm) <= ps}
        sel = months_shown[months_shown["period"].isin(mm)]
        part_now = sel.groupby(["station_id", "category"])["count"].sum()
        selp = months_shown[months_shown["period"].isin(prev_mm) & months_shown["station_id"].isin(both)]
        part_prev = selp.groupby(["station_id", "category"])["count"].sum() if len(selp) else None
        partial = {
            **partial,
            "months": len(mm),
            "first_month": mm[0],
            "last_month": mm[-1],
            "previous_first_month": prev_mm[0],
            "previous_last_month": prev_mm[-1],
        }

    # ---- risk model: severity-weighted volume (kept for reference) ----------
    composite = sum(latest_series(c).fillna(0) * w for c, w in config.RISK_WEIGHTS.items())
    composite = composite.where(total.notna())

    prov_of = stations["province"]
    nat_rank = desc_rank(total_shown)
    prov_rank = total_shown.groupby(prov_of).rank(method="min", ascending=False).astype("Int64")
    prov_size = total_shown.notna().groupby(prov_of).sum()

    bench: dict[str, dict[str, Any]] = {}
    for cat in config.CATEGORY_KEYS:
        s = total_shown if cat == config.TOTAL else latest_series(cat)
        bench[cat] = {
            "s": s,
            "nat_avg": s.mean(),
            "prov_avg": s.groupby(prov_of).mean(),
            "rank": desc_rank(s),
            "n": int(s.notna().sum()),
            "prev": prev_like(cat),
        }

    # ---- population-based rates (district level; no station-level census) ----
    # Census and SAPS spell some districts differently ("Or Tambo" / "OR Tambo").
    by_fold = {d.casefold(): d for d in stations["district"].unique()}
    population = population.assign(district=population["district"].map(lambda d: by_fold.get(d.casefold(), d)))
    pop = population.set_index("district")["population"]
    district_tot = total.groupby(stations["district"]).sum(min_count=1)
    has_pop = district_tot.index.intersection(pop.index)
    district_rate = (district_tot[has_pop] / pop[has_pop] * 100_000).dropna()
    district_rank = district_rate.rank(method="min", ascending=False).astype("int64")
    in_pop = stations["district"].isin(has_pop)
    prov_rate = (
        total[in_pop].groupby(prov_of[in_pop]).sum() / population.groupby("province")["population"].sum() * 100_000
    )
    nat_rate = float(total[in_pop].sum() / pop[has_pop].sum() * 100_000) if len(has_pop) else None

    # ---- national / provincial series ---------------------------------------
    tot_wide = shown.xs(config.TOTAL, level="category").reindex(ids)
    national = {
        "total": [_int(tot_wide[y].sum(min_count=1)) for y in years],
        "avg_per_station": [_num(tot_wide[y].mean()) for y in years],
        "murder": [_int(v) for v in shown.xs("murder", level="category").reindex(ids)[years].sum().tolist()],
    }
    provinces = {
        p: [_num(v) for v in grp.mean().tolist()] for p, grp in tot_wide.groupby(prov_of.reindex(tot_wide.index))
    }

    # ---- monthly totals for the last two years -------------------------------
    month_periods = sorted(months["period"].unique())[-MONTHS_SHOWN:]
    monthly_total = (
        months_shown[(months_shown["category"] == config.TOTAL) & months_shown["period"].isin(month_periods)]
        .pivot_table(index="station_id", columns="period", values="count", aggfunc="sum")
        .reindex(columns=month_periods)
    )

    # ---- night-time light (optional SUPR-NTL summary) -----------------------
    lights: dict[str, dict[str, Any]] = {}
    lights_meta = None
    nl = canonical.get("nightlights")
    if nl is not None and len(nl):
        nl_year = int(nl["year"].max())
        cur = nl[nl["year"] == nl_year].set_index("station_id")
        pct = percentile_scores(cur["mean_5km"].astype("float64"))
        for sid, r in cur.iterrows():
            lights[str(sid)] = {
                "year": nl_year,
                "mean_1km": _num(r.get("mean_1km"), 2),
                "mean_5km": _num(r.get("mean_5km"), 2),
                "lit_share_1km": _num(r.get("lit_share_1km"), 3),
                "lit_share_5km": _num(r.get("lit_share_5km"), 3),
                "percentile_5km": _int(pct.get(sid)),
            }
        from .nightlights import CITATION, LIT_THRESHOLD

        lights_meta = {"year": nl_year, "citation": CITATION, "lit_threshold": LIT_THRESHOLD, "license": "CC BY 4.0"}

    profile = area_profiles(canonical, ids)
    home = home_districts(stations["district"], profile["municipality"])

    elec = {sid: grp for sid, grp in electoral.groupby("station_id")}

    # ---- analysis: rates per resident, models, peers, trends, clusters ------
    turnout, turnout_label = analysis_turnout(electoral)
    feats = analysis.features(stations, profile, lights, turnout, ses_by_muni(canonical.get("census_muni")))

    def station_series(sid: str, cat: str) -> list[float | None]:
        if (sid, cat) not in wide.index:
            return [None] * len(years)
        return [None if pd.isna(v) else float(v) for v in wide.loc[(sid, cat)].tolist()]

    # ---- flags: who has data, who is too small to rate, who is not residential ----
    total_series = {sid: station_series(sid, config.TOTAL) for sid in ids}
    area_pop = pd.Series({sid: (profile["area"].get(sid) or {}).get("population") for sid in ids}, dtype="float64")
    status = {
        sid: flags.data_status(
            [_int(v) for v in total_series[sid]],
            None if pd.isna(area_pop.get(sid)) else int(area_pop[sid]),
        )
        for sid in ids
    }
    light_pct = pd.Series({sid: (lights.get(sid) or {}).get("percentile_5km") for sid in ids}, dtype="float64")
    density_pct = pd.Series({sid: (profile["area"].get(sid) or {}).get("density_pct") for sid in ids}, dtype="float64")
    nonres = flags.nonresidential(ids, total=total, population=area_pop, light_pct=light_pct, density_pct=density_pct)
    coords = {
        sid: (
            None if pd.isna(stations.at[sid, "lat"]) else float(stations.at[sid, "lat"]),
            None if pd.isna(stations.at[sid, "lon"]) else float(stations.at[sid, "lon"]),
        )
        for sid in ids
    }
    neighbour = flags.nearest_with_data(status, coords)

    # ---- trends: missing before a precinct opened, newest year on the annual basis, boundary changes ----
    near_for_splits = {sid: profile["neighbours"].get(sid) or nearest_points(sid, coords, k=6) for sid in ids}
    boundaries = analysis.boundary_changes(total_series, years, near_for_splits)
    apply_curated_openings(boundaries, total_series, years)
    # Every neighbour of a station that opened inside the trend window lost territory to it: its trend
    # restarts after the opening, and it stays out of the rise/fall lists until then.
    new_stations = opening_neighbours(boundaries, total_series, years, profile["neighbours"], analysis.TREND_YEARS)
    # Areas whose boundaries changed in the last two years: their recent changes compare different areas.
    recently_split = {sid for sid, b in boundaries.items() if b["start"] >= len(years) - 2}
    # The series the trend is tested on is the one the chart draws (``shown``): commercial crime out of the
    # total, and the year before a quarterly-only year on the same quarterly basis. No rescaling, so the
    # printed slope is recomputable from the drawn points.
    trend_wide = shown

    def trend_series(sid: str, cat: str) -> list[float | None]:
        if (sid, cat) not in trend_wide.index:
            s: list[float | None] = [None] * len(years)
        else:
            s = [None if pd.isna(v) else float(v) for v in trend_wide.loc[(sid, cat)].tolist()]
        o = analysis.opened(total_series[sid])
        if o is not None:
            s = [None if i < o else v for i, v in enumerate(s)]
        return s

    def national_series(cat: str) -> list[float | None]:
        try:
            w = trend_wide.xs(cat, level="category").reindex(ids)
        except KeyError:
            return [None] * len(years)
        # Only stations reported in every year, so new stations do not add a false rise. Years with no figure
        # for any station (the headline total before SAPS split out commercial crime) stay empty.
        cols = [y for y in years if w[y].notna().any()]
        w = w.dropna(subset=cols)
        return [float(w[y].sum()) if y in cols else None for y in years]

    # Analysed: stations that recorded crime this year and a comparable amount
    # last year. Stations that record nothing (satellite offices) or opened
    # recently would read as extreme outliers in every model.
    prev_total = latest_series(config.TOTAL, prev)
    scored_ids = [
        sid
        for sid in ids
        if status[sid] != "no_data"
        and (total.get(sid) or 0) > 0
        and (prev_total.get(sid) or 0) >= 0.25 * (total.get(sid) or 0)
    ]
    result = analysis.analyse(
        stations=stations,
        latest=latest_series,
        series=trend_series,
        years=years,
        national_series=national_series,
        months=months_shown,
        f=feats,
        neighbours=profile["neighbours"],
        active=scored_ids,
        turnout_label=turnout_label,
        nonresidential=nonres,
        boundaries=boundaries,
    )
    score = result["score"].reindex(ids)
    rated = {sid: status[sid] == "ok" and bool((result["stations"].get(sid) or {}).get("rated")) for sid in ids}
    score = score.where(pd.Series(rated).reindex(ids).fillna(False).astype(bool))
    ratio = per_resident_ratios(
        latest_series, area_pop, stations["province"].reindex(ids), rated, nonres, result["smoothed"]
    )
    per_analysis = result["stations"]
    aliases = canonical["aliases"].groupby("station_id")["alias"].apply(sorted).to_dict()

    docs: dict[str, dict[str, Any]] = {}
    index_rows: list[dict[str, Any]] = []
    for sid in ids:
        if not active[sid]:
            continue
        meta = stations.loc[sid]
        sc = _int(score.get(sid))
        tier = config.tier_for(sc) if sc is not None else None
        t_series = [
            _int(shown.at[(sid, config.TOTAL), y]) if (sid, config.TOTAL) in shown.index else None for y in years
        ]
        pairs = [(y, v) for y, v in zip(years, t_series, strict=True) if v is not None]
        peak = max(pairs, key=lambda p: p[1]) if pairs else None

        cats = []
        for c in config.CATEGORIES:
            key = str(c["key"])
            b = bench[key]
            now = _int(b["s"].get(sid))
            series = [_int(shown.at[(sid, key), y]) if (sid, key) in shown.index else None for y in years]
            if now is None and all(v is None for v in series):
                continue
            nat_avg = b["nat_avg"]
            entry = {
                "key": key,
                "count": now,
                "prev": _int(b["prev"].get(sid)),
                "yoy": _change(now, b["prev"].get(sid)),
                "nat_avg": _num(nat_avg),
                "prov_avg": _num(b["prov_avg"].get(meta["province"])),
                # Per resident: this area's smoothed rate over the national rate. None when not rated.
                "vs_nat": _num(ratio.get(key, {}).get(sid), 2),
                "nat_rank": _int(b["rank"].get(sid)),
                "nat_total": b["n"],
                "series": series,
            }
            if part_now is not None:
                entry["partial"] = _int(part_now.get((sid, key)))
                entry["partial_prev"] = (
                    _int(part_prev.get((sid, key))) if part_prev is not None and sid not in recently_split else None
                )
            cats.append(entry)

        district = meta["district"]
        rates = None
        if district in district_rate.index:
            rates = {
                "district_population": int(pop[district]),
                "district_rate": _num(district_rate[district]),
                "district_rank": int(district_rank[district]),
                "district_count": len(district_rate),
                "province_rate": _num(prov_rate.get(meta["province"])),
                "national_rate": _num(nat_rate),
                "population_source": "Census 2022 (Stats SA)",
            }

        electoral_doc = None
        if sid in elec:
            g = elec[sid].sort_values("year")
            electoral_doc = {
                "ward_id": int(g["ward_id"].iloc[-1]),
                "results": [
                    {
                        "year": int(r.year),
                        "registered_voters": int(r.registered_voters),
                        "turnout_pct": float(r.turnout_pct),
                        "top_party": str(r.top_party).title(),
                        "top_party_share_pct": float(r.top_party_share_pct),
                        "election": _election(r),
                        "ward_id": int(r.ward_id),
                        "ward_winner": _text(getattr(r, "ward_winner", None)),
                    }
                    for r in g.itertuples()
                ],
            }

        has_xy = not (pd.isna(meta["lat"]) or pd.isna(meta["lon"]))
        partial_doc = None
        if part_now is not None:
            pn = _int(part_now.get((sid, config.TOTAL)))
            pp = _int(part_prev.get((sid, config.TOTAL))) if part_prev is not None else None
            if sid in recently_split:
                pp = None
            partial_doc = {"total": pn, "previous": pp, "change": _change(pn, pp)}

        doc = {
            "id": sid,
            "name": meta["name"],
            "data_status": status[sid],
            "nonresidential": nonres.get(sid),
            "neighbour": neighbour.get(sid),
            "province": meta["province"],
            "district": shown_district(district, profile["municipality"].get(sid), home),
            "lat": _num(meta["lat"], 5) if has_xy else None,
            "lon": _num(meta["lon"], 5) if has_xy else None,
            "aliases": aliases.get(sid, []),
            "score": sc,
            "tier": tier["key"] if tier else None,
            "composite": _num(composite.get(sid)),
            "score_rate": per_analysis.get(sid, {}).get("score_rate"),
            "analysis": per_analysis.get(sid),
            "total": _int(total_shown[sid]),
            "total_prev": _int(bench[config.TOTAL]["prev"].get(sid)),
            "yoy": _change(total_shown[sid], bench[config.TOTAL]["prev"].get(sid)),
            "change_window": _change(total_shown[sid], shown.at[(sid, config.TOTAL), window[0]])
            if (sid, config.TOTAL) in shown.index
            else None,
            "nat_rank": _int(nat_rank.get(sid)),
            "nat_total": int(total_shown.notna().sum()),
            "prov_rank": _int(prov_rank.get(sid)),
            "prov_total": int(prov_size.get(meta["province"], 0)),
            "peak": {"year": peak[0], "total": peak[1]} if peak else None,
            "series": t_series,
            "partial": partial_doc,
            "monthly": [_int(v) for v in monthly_total.loc[sid].tolist()] if sid in monthly_total.index else None,
            "categories": cats,
            "rates": rates,
            "lights": lights.get(sid),
            "electoral": electoral_doc,
            "area": profile["area"].get(sid),
            "amenities": profile["amenities"].get(sid),
            "municipality": profile["municipality"].get(sid),
            "places": profile["places"].get(sid, []),
            "schools": profile["schools"].get(sid),
            "access": profile["access"].get(sid),
            "living": profile["living"].get(sid),
            "neighbours": [],
        }
        docs[sid] = doc
        index_rows.append(
            {
                "id": sid,
                "name": doc["name"],
                "province": doc["province"],
                "district": doc["district"],
                "lat": doc["lat"],
                "lon": doc["lon"],
                "score": sc,
                "tier": doc["tier"],
                "data_status": doc["data_status"],
                "nonresidential": doc["nonresidential"],
                "neighbour": doc["neighbour"],
                "total": doc["total"],
                "total_prev": doc["total_prev"],
                "yoy": doc["yoy"],
                "rate": _num(result["score_rate"].get(sid), 0) if rated.get(sid) else None,
                "aliases": doc["aliases"],
                # Town and suburb names, so search finds an area by any of them.
                "places": [
                    p["name"]
                    for p in doc["places"]
                    if p["how"] == "inside" and p["name"].casefold() != str(doc["name"]).casefold()
                ],
            }
        )

    def like_for_like(cat: str) -> dict[str, int | None]:
        now, before = bench[cat]["s"], bench[cat]["prev"]
        both = now.notna() & before.notna()
        return {"latest": _int(now[both].sum()), "previous": _int(before[both].sum())}

    headline_national = {k: like_for_like(k) for k in [config.TOTAL, "murder", "robbery-aggravating", "carjacking"]}
    if part_now is not None:
        pn = part_now.xs(config.TOTAL, level="category")
        pp = part_prev.xs(config.TOTAL, level="category") if part_prev is not None else pd.Series(dtype="float64")
        idx = pn.index.intersection(pp.index)
        headline_national["partial_total"] = {"latest": _int(pn[idx].sum()), "previous": _int(pp[idx].sum())}

    meta_doc = {
        "generated_at": datetime.now(UTC).replace(microsecond=0).isoformat(),
        "years": years,
        "latest_year": latest,
        "previous_year": prev,
        "trend_window": window,
        "partial": partial,
        "basis": cov["basis"],
        "months": month_periods,
        "station_count": len(docs),
        "national": {**national, "headline": headline_national},
        "provinces": provinces,
        "model": {
            "weights": config.RISK_WEIGHTS,
            "tiers": config.TIERS,
            "headline": config.HEADLINE,
        },
        "categories": config.CATEGORIES,
        "groups": config.GROUPS,
        "nightlights": lights_meta,
        "flags": flags.summary(status, nonres),
        # The newest data in the canonical tables (not the build time): last SAPS month or newest fetch.
        "data_updated": data_updated(canonical, month_periods),
        "denominator_note": (
            "Rates use Census 2022 residents per precinct. Census 2022 had a large undercount that Stats SA "
            "adjusted for nationally, so small-area counts carry uncertainty these intervals do not include; "
            "fast-growing areas have more residents now than in 2022, and precincts created after 2022 have no "
            "population, so their crime is counted but not rated, and their parent precincts keep the 2022 "
            "population."
        ),
        # Stations that opened inside the trend window; their neighbours' trends restart after the opening.
        "openings": {
            "stations": new_stations,
            "neighbours": sorted({nb for sid in new_stations for nb in profile["neighbours"].get(sid, [])}),
        },
        "trend_basis": {
            "latest_adjusted": False,
            "note": (
                "Trends are tested on the series the charts draw: serious crime less commercial crime, with "
                f"{prev} on the same quarterly basis as {latest}."
            )
            if cov["basis"].get("latest") == "quarterly"
            else None,
        },
        "area": profile["meta"],
        "sources": canonical["sources"],
    }
    add_neighbours(docs, profile["neighbours"])
    # The suburb pilot (zastats/pilots.py): at most 50 suburb pages, by a fixed, published rule.
    suburb_pilots = pilots.select(
        canonical.get("places"),
        canonical.get("schools"),
        canonical.get("amenity_points"),
        canonical["stations"],
        canonical["aliases"],
        rated={
            sid: d["data_status"] == "ok" and bool((d.get("analysis") or {}).get("rated")) for sid, d in docs.items()
        },
        population={sid: (d.get("area") or {}).get("population") for sid, d in docs.items()},
        geo=canonical.get("areas_geo"),
    )
    return {
        "pilots": suburb_pilots,
        "places": place_index(canonical.get("places")),
        "meta": meta_doc,
        "index": index_rows,
        "stations": docs,
        "analysis": {**result["national"], "names": {sid: d["name"] for sid, d in docs.items()}},
        "areas_geo": area_layer(canonical.get("areas_geo"), docs),
        "amenity_points": profile["points"],
    }


def ses_by_muni(census: pd.DataFrame | None) -> pd.DataFrame | None:
    """Municipal Census 2022 shares used as socio-economic covariates, one row per municipality code."""
    if census is None or census.empty:
        return None
    if not {"matric", "formal_dwelling"} <= set(census.columns):
        return None
    c = census.drop_duplicates("code").set_index("code")
    # Census "matric" is the share whose highest level is matric; add post-school for "matric or more".
    matric = c["matric"] + c.get("higher", 0)
    return pd.DataFrame({"matric": matric, "formal_dwelling": c["formal_dwelling"]}).astype("float64")


def data_updated(canonical: dict[str, Any], month_periods: list[str]) -> str | None:
    """The newest date in the data itself: the last SAPS month, or a newer 'fetched' date on any table."""
    dates = [f"{month_periods[-1]}-01"] if month_periods else []
    for v in canonical.values():
        if isinstance(v, pd.DataFrame) and "fetched" in v.columns and v["fetched"].notna().any():
            dates.append(str(v["fetched"].dropna().astype(str).max())[:10])
    return max(dates) if dates else None


def nearest_points(sid: str, coords: dict[str, tuple[float | None, float | None]], k: int = 6) -> list[str]:
    """The k stations nearest by point: neighbours for precincts that have no outline yet."""
    lat, lon = coords.get(sid, (None, None))
    if lat is None or lon is None:
        return []
    others = [(o, la, lo) for o, (la, lo) in coords.items() if o != sid and la is not None and lo is not None]
    others.sort(key=lambda o: (o[1] - lat) ** 2 + ((o[2] - lon) * math.cos(math.radians(lat))) ** 2)
    return [o[0] for o in others[:k]]


COMMERCIAL = "commercial-crime"


def headline_counts(counts: pd.DataFrame) -> pd.DataFrame:
    """The counts with the headline total net of commercial crime.

    For every station and period that has a commercial-crime figure, ``total`` becomes total minus
    commercial crime. Annual periods with no commercial figure at all (SAPS split it out from 2015/16) lose
    their total, so no series mixes the two definitions. Monthly periods always carry it.
    """
    key = ["station_id", "period_type", "period"]
    tot = counts[counts["category"] == config.TOTAL]
    com = counts[counts["category"] == COMMERCIAL].set_index(key)["count"]
    com = com[~com.index.duplicated(keep="last")]
    has_period = set(zip(com.index.get_level_values(1), com.index.get_level_values(2), strict=True))
    idx = pd.MultiIndex.from_frame(tot[key])
    sub = com.reindex(idx)
    keep = [(pt, p) in has_period for pt, p in zip(tot["period_type"], tot["period"], strict=True)]
    new = tot.assign(count=(tot["count"].to_numpy() - sub.fillna(0).to_numpy()).astype("int64"))[keep]
    return pd.concat([counts[counts["category"] != config.TOTAL], new], ignore_index=True)


def swap_total(table: Any, head: Any) -> Any:
    """``table`` (indexed by station and category) with its ``total`` rows taken from ``head``."""
    if head is None:
        return table
    keep = table[table.index.get_level_values("category") != config.TOTAL]
    tot = head[head.index.get_level_values("category") == config.TOTAL]
    return pd.concat([keep, tot]).sort_index()


def shown_basis(
    wide: pd.DataFrame, compare_prev: pd.Series | None, prev: str | None, basis: dict[str, str]
) -> pd.DataFrame:
    """The year table every page shows: the year before a quarterly-only newest year on the quarterly basis.

    A station without twelve quarterly months for that year shows no figure for it rather than the annual one.
    """
    if prev is None or compare_prev is None or basis.get("latest") != "quarterly":
        return wide
    out = wide.copy()
    out[prev] = compare_prev.reindex(out.index).astype("float64")
    return out


def opening_neighbours(
    boundaries: dict[str, dict[str, Any]],
    totals: dict[str, list[float | None]],
    years: list[str],
    neighbours: dict[str, list[str]],
    trend_years: int,
) -> list[str]:
    """Restart the trend of every neighbour of a station that opened inside the trend window.

    A new station takes territory from the stations around it, and the counts cannot say how much, so each
    neighbour is trended only from the first full year after the opening (``kind: "neighbour-opened"``),
    unless a later boundary change already applies. Returns the stations that opened.
    """
    off = max(0, len(years) - trend_years)
    new = []
    for sid, s in totals.items():
        o = analysis.opened(s)
        if o is None or o < off:
            continue
        new.append(sid)
        start = min(o + 1, len(years) - 1)
        for nb in neighbours.get(sid, []):
            cur = boundaries.get(nb)
            if cur is None:
                boundaries[nb] = {"start": start, "year": years[start], "kind": "neighbour-opened", "with": [sid]}
            elif start >= cur["start"]:
                if start > cur["start"]:
                    cur.update({"start": start, "year": years[start], "kind": "neighbour-opened", "with": []})
                if sid not in cur["with"]:
                    cur["with"].append(sid)
    return sorted(new)


def per_resident_ratios(
    latest: Any,
    population: pd.Series,
    province: pd.Series,
    rated: dict[str, bool],
    nonres: dict[str, str | None],
    smoothed: dict[str, pd.Series],
) -> dict[str, dict[str, float]]:
    """For every crime category: each rated area's smoothed rate per resident over the national rate."""
    ids = population.index
    ok = pd.Series(rated).reindex(ids).fillna(False).astype(bool)
    residential = ok & pd.Series([not nonres.get(s) for s in ids], index=ids)
    out: dict[str, dict[str, float]] = {}
    for c in config.CATEGORIES:
        key = str(c["key"])
        counts = latest(key).reindex(ids).astype("float64")
        has = counts.notna() & population.notna() & (population > 0)
        if not has.any() or counts[has].sum() <= 0:
            continue
        nat = counts[has].sum() / population[has].sum() * analysis.PER
        sm = smoothed.get(key)
        if sm is None:
            sm, _ = analysis.smoothed_rates(counts, population, province, residential)
        ratio = (sm.reindex(ids) / nat).where(ok)
        out[key] = {sid: float(v) for sid, v in ratio.dropna().items()}
    return out


PLACES_PER_AREA = 100


def place_index(places: pd.DataFrame | None) -> list[list[Any]]:
    """Every named place for the site's search: name, kind, lat, lon, the area it lies in (None for a place
    only near one) and residents where a source gives them."""
    if places is None or not len(places):
        return []
    return [
        [
            str(r.name),
            str(r.kind),
            round(float(r.lat), 5),
            round(float(r.lon), 5),
            str(r.station_id) if r.how == "inside" else None,
            None if pd.isna(r.population) else int(r.population),
        ]
        for r in places.dropna(subset=["lat", "lon"]).itertuples(index=False)
    ]


def area_profiles(canonical: dict[str, Any], ids: list[str]) -> dict[str, Any]:
    """Per-station area, population, amenities and municipality, from the optional tables."""
    areas: pd.DataFrame | None = canonical.get("areas")
    popn: pd.DataFrame | None = canonical.get("area_population")
    amen: pd.DataFrame | None = canonical.get("amenities")
    audit: pd.DataFrame | None = canonical.get("municipal_audit")
    geo = canonical.get("areas_geo")
    out: dict[str, Any] = {
        "area": {},
        "amenities": {},
        "municipality": {},
        "neighbours": {},
        "points": {},
        "places": {},
        "schools": {},
        "access": {},
        "living": {},
    }
    meta: dict[str, Any] = {
        "method": None,
        "source": None,
        "population": None,
        "amenities": None,
        "municipal": None,
        "places": None,
    }
    from . import extras

    out["schools"], meta["schools"] = extras.schools_by_area(canonical.get("schools"))
    out["access"], meta["access"] = extras.access_by_area(
        canonical.get("access"), canonical.get("stations"), canonical.get("amenity_points")
    )
    from . import living

    out["living"], meta["living"] = living.by_area(canonical)
    services, meta["services"] = extras.services_by_muni(canonical.get("census_muni"))
    finance, meta["finance"] = extras.finance_by_muni(canonical.get("muni_finance"))

    places: pd.DataFrame | None = canonical.get("places")
    if places is not None and len(places):
        meta["places"] = {
            "fetched": str(places["fetched"].max()) if "fetched" in places else None,
            "license": "ODbL 1.0; GeoNames CC BY 4.0",
        }
        for sid, g in places.groupby("station_id", sort=False):
            out["places"][sid] = [
                {"name": str(r.name), "kind": str(r.kind), "how": str(getattr(r, "how", "inside"))}
                for r in g.head(PLACES_PER_AREA).itertuples(index=False)
            ]

    if areas is not None and len(areas):
        a = areas.set_index("station_id")
        meta["method"] = str(a["method"].iloc[0])
        meta["source"] = (geo or {}).get("source")
        pop = popn.set_index("station_id") if popn is not None and len(popn) else None
        density = None
        if pop is not None:
            density = (pop["population"] / a["area_km2"].reindex(pop.index)).where(lambda d: d.notna())
            meta["population"] = {"year": int(pop["year"].max()), "citation": str(pop["source"].iloc[0])}
        dens_pct = percentile_scores(density) if density is not None else None
        for sid in a.index:
            r = a.loc[sid]
            people = _int(pop["population"].get(sid)) if pop is not None else None
            out["area"][sid] = {
                "method": r["method"],
                "area_km2": _num(r["area_km2"], 1),
                "population": people,
                "population_year": meta["population"]["year"] if people is not None else None,
                "density": _num(density.get(sid), 0) if density is not None else None,
                "density_pct": _int(dens_pct.get(sid)) if dens_pct is not None else None,
            }
            nb = r["neighbours"]
            out["neighbours"][sid] = [] if pd.isna(nb) or not nb else str(nb).split("|")

    if amen is not None and len(amen):
        from .amenities import LABELS, NEAR_KM

        meta["amenities"] = {
            "fetched": str(amen["fetched"].max()) if "fetched" in amen else None,
            "near_km": NEAR_KM,
            "categories": [{"key": k, "label": v} for k, v in LABELS.items()],
            "license": "ODbL 1.0",
        }
        for sid, g in amen.groupby("station_id"):
            by = g.set_index("category")
            out["amenities"][sid] = {
                "counts": [
                    {
                        "key": k,
                        "in_area": _int(by["in_area"].get(k)) or 0,
                        "near": _int(by["near"].get(k)) or 0,
                    }
                    for k in LABELS
                ]
            }
        pts: pd.DataFrame | None = canonical.get("amenity_points")
        if pts is not None and len(pts):
            keys = list(LABELS)
            for sid, g in pts.groupby("station_id"):
                out["points"][sid] = [
                    [float(r.lon), float(r.lat), keys.index(r.category), str(r.name or "")]
                    for r in g.itertuples(index=False)
                    if r.category in keys
                ]

    from .municipal import METRO_NAMES, plain_label

    # The municipality most of a precinct's residents live in (area_munis.py); the precinct file's own
    # code only where nobody is mapped.
    codes = pd.Series(dtype=str)
    if areas is not None and "muni_code" in areas:
        own = areas.dropna(subset=["muni_code"]).set_index("station_id")["muni_code"].astype(str)
        codes = own[own != ""]
    lived: pd.DataFrame | None = canonical.get("area_munis")
    if lived is not None and len(codes):
        codes = lived.set_index("station_id")["muni_code"].astype(str).combine_first(codes)
    from .living import residents_for, residents_lookup

    resident_rows, meta["residents"] = residents_lookup(canonical.get("satisfaction"))
    from .living import clinics_24h_lookup, sewage_lookup, water_for, water_lookup

    open_24h = clinics_24h_lookup(canonical.get("clinics_24h"))
    water_rows, meta["water_quality"] = water_lookup(canonical.get("water_quality"), canonical.get("water_systems"))
    sewage_rows, meta["sewage_quality"] = sewage_lookup(canonical.get("sewage_quality"))
    province_of = canonical["stations"].set_index("id")["province"].to_dict() if "stations" in canonical else {}
    if len(codes):
        by_code = {c: g.sort_values("year") for c, g in audit.groupby("code")} if audit is not None else {}
        if audit is not None and len(audit):
            meta["municipal"] = {
                "latest_year": int(audit["year"].max()),
                "source": "Municipal Money (National Treasury)",
            }
        for sid, code in codes.items():
            g = by_code.get(code)
            out["municipality"][sid] = {
                "code": code,
                "name": str(g["name"].iloc[-1]) if g is not None else METRO_NAMES.get(code),
                "audit": [
                    {
                        "year": int(r.year),
                        "label": plain_label(r.opinion_label),
                        "code": str(r.opinion_code),
                        "url": str(r.report_url) if isinstance(r.report_url, str) else "",
                    }
                    for r in g.itertuples(index=False)
                ]
                if g is not None
                else [],
                "services": services.get(code),
                "finance": finance.get(code),
                "residents": residents_for(resident_rows, code, province_of.get(sid, "")),
                "water_quality": water_for(water_rows, code),
                "sewage_quality": water_for(sewage_rows, code),
                "clinics_24h": open_24h.get(code, []),
            }
    out["meta"] = meta if any(meta.values()) else None
    return out


def analysis_turnout(electoral: pd.DataFrame) -> tuple[pd.Series, str]:
    """One election's turnout for every precinct, so the analysis compares like with like.

    The newest local election when there is one, else the newest national election.
    """
    e = electoral.assign(election=electoral.get("election", pd.Series("national", index=electoral.index)))
    e["election"] = e["election"].fillna("national")
    kind = "local" if (e["election"] == "local").any() else "national"
    e = e[e["election"] == kind]
    if e.empty:
        return pd.Series(dtype=float), "Voter turnout"
    year = int(e["year"].max())
    t = e[e["year"] == year].drop_duplicates("station_id").set_index("station_id")["turnout_pct"]
    return t, f"Voter turnout ({year} {kind} election)"


def _election(r: Any) -> str:
    e = getattr(r, "election", None)
    return e if isinstance(e, str) and e else "national"


def _text(v: Any) -> str | None:
    return str(v).title() if isinstance(v, str) and v.strip() else None


def _vote(doc: dict[str, Any]) -> dict[str, Any] | None:
    """The station's most recent ward result, local or national."""
    e = doc.get("electoral")
    return e["results"][-1] if e and e["results"] else None


def _turnout(doc: dict[str, Any]) -> float | None:
    v = _vote(doc)
    return v["turnout_pct"] if v else None


def add_neighbours(docs: dict[str, dict[str, Any]], near: dict[str, list[str]]) -> None:
    for sid, doc in docs.items():
        rows = []
        for nid in near.get(sid, []):
            n = docs.get(nid)
            if n is None:
                continue
            area = n.get("area") or {}
            lights = n.get("lights") or {}
            rows.append(
                {
                    "id": nid,
                    "name": n["name"],
                    "tier": n["tier"],
                    "lights_pct": lights.get("percentile_5km"),
                    "population": area.get("population"),
                    "density": area.get("density"),
                }
            )
        doc["neighbours"] = sorted(rows, key=lambda r: r["name"])


PARTIES = {
    "AFRICAN NATIONAL CONGRESS": "anc",
    "DEMOCRATIC ALLIANCE": "da",
    "UMKHONTO WESIZWE PARTY": "mk",
    "INKATHA FREEDOM PARTY": "ifp",
    "ACTIONSA": "asa",
    "PATRIOTIC ALLIANCE": "pa",
    "ECONOMIC FREEDOM FIGHTERS": "eff",
}


def _party(doc: dict[str, Any]) -> str:
    """Short key of the party that won the area's ward in the latest local vote."""
    e = doc.get("electoral")
    local = [r for r in (e or {}).get("results", []) if r.get("election") == "local"]
    if not local:
        return "none"
    r = local[-1]
    name = (r.get("ward_winner") or r.get("top_party") or "").upper().strip()
    return PARTIES.get(name, "other") if name else "none"


def _topic_props(doc: dict[str, Any]) -> dict[str, Any]:
    """Per-area figures the topic maps on an area page colour neighbours by (-1: none)."""
    living = doc.get("living") or {}
    air = living.get("air") or {}
    flood = living.get("flood") or {}
    muni = doc.get("municipality") or {}
    return {
        "pm25": air["pm25"] if air.get("pm25") is not None else -1,
        "flood": flood["share"] if flood.get("share") is not None else -1,
        "party": _party(doc),
        "muni": muni.get("code") or "",
    }


def _analysis_props(a: dict[str, Any] | None) -> dict[str, Any]:
    """Map figures from the analysis: rate percentile, actual/expected and cluster type."""
    if not a:
        return {"rate": -1, "excess": -99, "cluster": "none"}
    rate = next((r for r in a["rates"] if r["key"] == config.TOTAL), None)
    exp = next((e for e in a["expected"] if e["key"] == config.TOTAL), None)
    clus = next((c for c in a["clusters"] if c["key"] == config.TOTAL), None)
    excess = -99.0
    if exp and exp["ratio"]:
        excess = round(math.log2(exp["ratio"]), 2) if exp["ratio"] > 0 else -3.0
    return {
        "rate": rate["pct"] if rate and rate["pct"] is not None else -1,
        "excess": excess,
        "cluster": clus["type"] if clus else "none",
    }


def area_layer(geo: dict[str, Any] | None, docs: dict[str, dict[str, Any]]) -> dict[str, Any] | None:
    """The map layer: precinct polygons carrying the figures each map colours by."""
    if not geo:
        return None
    feats = []
    for f in geo["features"]:
        sid = f["properties"]["id"]
        d = docs.get(sid)
        if d is None:
            continue
        area = d.get("area") or {}
        amen = d.get("amenities")
        feats.append(
            {
                "type": "Feature",
                "geometry": f["geometry"],
                "properties": {
                    "id": sid,
                    "name": d["name"],
                    "tier": d["tier"] or "none",
                    "score": d["score"] if d["score"] is not None else -1,
                    "lights": (d.get("lights") or {}).get("percentile_5km", -1)
                    if (d.get("lights") or {}).get("percentile_5km") is not None
                    else -1,
                    "density": area.get("density") if area.get("density") is not None else -1,
                    "turnout": _turnout(d) if _turnout(d) is not None else -1,
                    "turnout_year": _vote(d)["year"] if _vote(d) else -1,
                    "amenities": sum(c["in_area"] for c in amen["counts"]) if amen else -1,
                    **_analysis_props(d.get("analysis")),
                    **_topic_props(d),
                },
            }
        )
    return {"type": "FeatureCollection", "method": geo.get("method"), "features": feats}


def write(result: dict[str, Any], out: Path = config.PUBLIC_DATA_DIR) -> None:
    st_dir = out / "stations"
    am_dir = out / "amenities"
    for d in (st_dir, am_dir):
        d.mkdir(parents=True, exist_ok=True)
        for old in d.glob("*.json"):
            old.unlink()
    geo_out = out / "areas.geojson"
    if geo_out.exists():
        geo_out.unlink()

    def dump(path: Path, obj: Any) -> None:
        path.write_text(json.dumps(obj, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")

    dump(out / "meta.json", result["meta"])
    dump(out / "index.json", result["index"])
    dump(out / "pilots.json", result.get("pilots") or [])
    dump(out / "places.json", result.get("places") or [])
    if result.get("analysis"):
        dump(out / "analysis.json", result["analysis"])
    for sid, doc in result["stations"].items():
        dump(st_dir / f"{sid}.json", doc)
    if result.get("areas_geo"):
        dump(geo_out, result["areas_geo"])
    for sid, pts in (result.get("amenity_points") or {}).items():
        if sid in result["stations"]:
            dump(am_dir / f"{sid}.json", pts)
