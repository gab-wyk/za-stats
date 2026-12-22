"""Command line entry point: ``python -m zastats <command>``.

bootstrap  rebuild canonical tables from SAPS workbooks (then run station-points for the pins)
update     ingest any new workbooks in a folder (skips ones already ingested)
fetch      download the newest SAPS workbooks into data/raw
build      write site/public/data from the canonical tables
nightlights  summarise SUPR-NTL night-time light around each station
nightlight-tiles  map tiles of SUPR-NTL light over South Africa
population-tiles  map tiles of where people live (WorldPop 100 m)
grid       people by age and land cover, as COGs the site range-reads (WorldPop, ESA WorldCover)
areas      precinct boundaries and Census 2022 population (Stats SA police districts)
area-munis  the municipality most of each precinct's residents live in (needs areas and grid)
amenities  OpenStreetMap amenities per precinct (needs areas; --reassign reuses saved points)
places     towns and suburbs inside each area (OpenStreetMap; needs areas)
municipal  Auditor-General outcomes per municipality (Municipal Money)
wards      every ward's results and outline per election, as FlatGeobuf for the site (IEC)
osm-places  every named shop, service and amenity in OpenStreetMap, as FlatGeobuf for the spot pages
station-points  police station pins from OpenStreetMap, else inside the official precinct (needs osm-places)
precinct-votes  each precinct's election figures, shared out from those ward files by area
schools    schools per area and their matric results (Department of Basic Education; needs areas)
access     distance to the nearest train station, hospital, mall, university, airport and beach (OSM)
census-muni  Census 2022 services, housing and education per municipality (Stats SA factsheet)
munifinance  collection rate, cash coverage and wasteful spending per municipality (Municipal Money)
internet   fixed and mobile speed-test averages per area (Ookla open data, non-commercial licence)
air        satellite PM2.5 air pollution per area (WashU ACAG SatPM2.5)
climate    summer highs, winter lows and rainfall per area (CHELSA 1981-2010)
flood      share of each area in the 1-in-100-year river flood zone (JRC GloFAS)
commute    driving time to the nearest job centre (OSRM on OpenStreetMap; needs OSRM_URL)
clinics    mapped clinics per area (OpenStreetMap) and 24-hour clinics per municipality (Department of Health)
water-quality  2023 Blue Drop scores per water authority (Department of Water and Sanitation)
green-drop     2025 Green Drop sewage scores per water authority (DWS; --pdf for a hand-downloaded copy)
satisfaction   how residents rate services, per province and metro (Stats SA General Household Survey)
check      run sanity checks on the canonical tables and the source registry
sources    print the source registry (one source per topic) as a Markdown table
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from . import build, checks, config, fetch, ingest, municipal, nightlights, saps, sources


def _workbooks(folder: Path) -> list[Path]:
    return sorted(p for p in folder.iterdir() if p.suffix.lower() in {".xlsx", ".xlsm"})


MANUAL_ALIASES = Path(__file__).resolve().parents[1] / "manual_aliases.csv"


def _ingest_folder(canon: ingest.Canonical, folder: Path) -> list[dict]:
    fresh = [p for p in _workbooks(folder) if not ingest.already_ingested(canon, p)]
    releases = sorted((saps.read_release(p) for p in fresh), key=ingest.release_order)
    reports = []
    for r in releases:
        reports.append(ingest.ingest(canon, r))
        ingest.apply_manual_aliases(canon, MANUAL_ALIASES)
    return reports


def cmd_bootstrap(args: argparse.Namespace) -> int:
    canon = ingest.Canonical.empty()
    reports = _ingest_folder(canon, args.raw)
    canon.save(args.out)
    print(json.dumps({"releases": reports}, indent=2, default=str))
    return 0


def cmd_update(args: argparse.Namespace) -> int:
    canon = ingest.Canonical.load(args.out)
    reports = _ingest_folder(canon, args.raw)
    if reports:
        canon.save(args.out)
    print(json.dumps({"releases": reports}, indent=2, default=str))
    return 0


def cmd_fetch(args: argparse.Namespace) -> int:
    canon = ingest.Canonical.load(args.out)
    got = fetch.download_new(args.raw, known={s.get("file") for s in canon.sources})
    print(json.dumps({"downloaded": [str(p) for p in got]}, indent=2))
    return 0


def cmd_build(args: argparse.Namespace) -> int:
    result = build.build(build.load_canonical(args.out))
    build.write(result, args.site)
    (args.site / "sources.json").write_text(json.dumps(sources.export(), ensure_ascii=False), encoding="utf-8")
    m = result["meta"]
    print(f"Built {m['station_count']} stations; latest full year {m['latest_year']}; partial {m['partial']}")
    return 0


def cmd_nightlights(args: argparse.Namespace) -> int:
    out = nightlights.run(args.out)
    print(f"Wrote {out}")
    return 0


def cmd_nightlight_tiles(args: argparse.Namespace) -> int:
    from . import nightlight_tiles

    meta = nightlight_tiles.run(args.tiles)
    print(json.dumps(meta["tiles"]), meta["year"])
    return 0


def cmd_population_tiles(args: argparse.Namespace) -> int:
    from . import population_tiles

    meta = population_tiles.run(args.raw, args.tiles)
    print(json.dumps(meta["tiles"]), meta["year"])
    return 0


def cmd_grid(args: argparse.Namespace) -> int:
    from . import grid

    meta = grid.run(args.out, args.areas)
    print(json.dumps({k: meta[k] for k in ("built", "bytes")}), meta["people"]["total_people"])
    return 0


def cmd_wards(args: argparse.Namespace) -> int:
    from . import wards

    print(json.dumps(wards.run(args.out, args.only or None))[:4000])
    return 0


def cmd_areas(args: argparse.Namespace) -> int:
    from . import areas

    print(json.dumps(areas.run(args.out, args.raw, gpkg=args.gpkg), indent=2))
    return 0


def cmd_area_munis(args: argparse.Namespace) -> int:
    from . import area_munis

    print(json.dumps(area_munis.run(args.out), indent=2))
    return 0


def cmd_amenities(args: argparse.Namespace) -> int:
    from . import amenities

    print(json.dumps(amenities.run(args.out, args.raw, reassign=args.reassign), indent=2))
    return 0


def cmd_places(args: argparse.Namespace) -> int:
    from . import places

    print(json.dumps(places.run(args.out, args.raw), indent=2))
    return 0


def cmd_municipal(args: argparse.Namespace) -> int:
    print(json.dumps(municipal.run(args.out), indent=2))
    return 0


def cmd_green_drop(args: argparse.Namespace) -> int:
    from . import green_drop

    print(json.dumps(green_drop.run(args.out, args.raw, pdf=args.pdf), indent=2))
    return 0


def cmd_schools(args: argparse.Namespace) -> int:
    from . import schools

    print(json.dumps(schools.run(args.out, args.raw), indent=2))
    return 0


def cmd_access(args: argparse.Namespace) -> int:
    from . import access

    print(json.dumps(access.run(args.out, args.raw), indent=2, default=str))
    return 0


def cmd_census_muni(args: argparse.Namespace) -> int:
    from . import census_muni

    print(json.dumps(census_muni.run(args.out, args.raw), indent=2))
    return 0


def cmd_munifinance(args: argparse.Namespace) -> int:
    from . import munifinance

    print(json.dumps(munifinance.run(args.out), indent=2, default=str))
    return 0


def _runner(module: str, func: str = "run"):
    def cmd(args: argparse.Namespace) -> int:
        import importlib

        mod = importlib.import_module(f".{module}", __package__)
        print(json.dumps(getattr(mod, func)(args.out, args.raw), indent=2, default=str))
        return 0

    return cmd


NEW_STEPS = {
    "internet": ("internet", "run"),
    "air": ("environment", "run_air"),
    "climate": ("environment", "run_climate"),
    "flood": ("environment", "run_flood"),
    "commute": ("commute", "run"),
    "clinics": ("clinics", "run"),
    "water-quality": ("water_quality", "run"),
    "satisfaction": ("satisfaction", "run"),
    "precinct-votes": ("precinct_votes", "run"),
    "osm-places": ("osm_places", "run"),
    "school-points": ("schools", "points"),
    "station-points": ("osm_places", "station_points"),
}


def cmd_check(args: argparse.Namespace) -> int:
    problems = checks.run(ingest.Canonical.load(args.out), args.out)
    if args.out.resolve() == config.CANONICAL_DIR.resolve():
        problems += sources.problems()
    for p in problems:
        print(f"{p['level'].upper()}: {p['message']}")
    return 1 if any(p["level"] == "error" for p in problems) else 0


def cmd_sources(args: argparse.Namespace) -> int:
    table = sources.markdown()
    if args.readme:
        readme = config.REPO_ROOT / "README.md"
        readme.write_text(sources.readme_with_table(readme.read_text(encoding="utf-8"), table), encoding="utf-8")
    else:
        print(table)
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="zastats")
    parser.add_argument("--out", type=Path, default=config.CANONICAL_DIR, help="canonical data folder")
    sub = parser.add_subparsers(dest="command", required=True)

    p = sub.add_parser("bootstrap")
    p.add_argument("--raw", type=Path, default=config.RAW_DIR)
    p.set_defaults(func=cmd_bootstrap)

    p = sub.add_parser("update")
    p.add_argument("--raw", type=Path, default=config.RAW_DIR)
    p.set_defaults(func=cmd_update)

    p = sub.add_parser("fetch")
    p.add_argument("--raw", type=Path, default=config.RAW_DIR)
    p.set_defaults(func=cmd_fetch)

    p = sub.add_parser("build")
    p.add_argument("--site", type=Path, default=config.PUBLIC_DATA_DIR)
    p.set_defaults(func=cmd_build)

    p = sub.add_parser("nightlights")
    p.set_defaults(func=cmd_nightlights)

    p = sub.add_parser("nightlight-tiles")
    p.add_argument("--tiles", type=Path, default=config.REPO_ROOT / "site" / "public" / "tiles" / "ntl")
    p.set_defaults(func=cmd_nightlight_tiles)

    p = sub.add_parser("population-tiles")
    p.add_argument("--raw", type=Path, default=config.RAW_DIR)
    p.add_argument("--tiles", type=Path, default=config.REPO_ROOT / "site" / "public" / "tiles" / "pop")
    p.set_defaults(func=cmd_population_tiles)

    p = sub.add_parser("grid")
    p.add_argument("--out", type=Path, default=config.REPO_ROOT / "site" / "public" / "grid")
    p.add_argument("--areas", type=Path, default=config.CANONICAL_DIR / "areas.geojson")
    p.set_defaults(func=cmd_grid)

    p = sub.add_parser("wards")
    p.add_argument("--out", type=Path, default=config.REPO_ROOT / "site" / "public" / "wards")
    p.add_argument("--only", nargs="*", help="election keys, e.g. 2024-national (default: all)")
    p.set_defaults(func=cmd_wards)

    p = sub.add_parser("areas")
    p.add_argument("--gpkg", type=Path, help="use this police_stations.gpkg instead of downloading it")
    p.add_argument("--raw", type=Path, default=config.RAW_DIR)
    p.set_defaults(func=cmd_areas)

    p = sub.add_parser("area-munis", help="municipality most residents of each precinct live in")
    p.set_defaults(func=cmd_area_munis)
    p = sub.add_parser("amenities")
    p.add_argument("--raw", type=Path, default=config.RAW_DIR)
    p.add_argument("--reassign", action="store_true", help="re-count saved points against new areas, no download")
    p.set_defaults(func=cmd_amenities)

    p = sub.add_parser("places")
    p.add_argument("--raw", type=Path, default=config.RAW_DIR)
    p.set_defaults(func=cmd_places)

    p = sub.add_parser("municipal")
    p.set_defaults(func=cmd_municipal)

    for name, func in (("schools", cmd_schools), ("access", cmd_access), ("census-muni", cmd_census_muni)):
        p = sub.add_parser(name)
        p.add_argument("--raw", type=Path, default=config.RAW_DIR)
        p.set_defaults(func=func)

    for name, (module, func) in NEW_STEPS.items():
        p = sub.add_parser(name)
        p.add_argument("--raw", type=Path, default=config.RAW_DIR)
        p.set_defaults(func=_runner(module, func))

    p = sub.add_parser("green-drop")
    p.add_argument("--raw", type=Path, default=config.RAW_DIR)
    p.add_argument("--pdf", type=Path, default=None, help="a copy of WEB_GD_Nat_2025.pdf downloaded by hand")
    p.set_defaults(func=cmd_green_drop)

    p = sub.add_parser("munifinance")
    p.set_defaults(func=cmd_munifinance)

    p = sub.add_parser("check")
    p.set_defaults(func=cmd_check)

    p = sub.add_parser("sources")
    p.add_argument("--readme", action="store_true", help="write the table into README.md")
    p.set_defaults(func=cmd_sources)

    args = parser.parse_args(argv)
    return int(args.func(args))


if __name__ == "__main__":
    sys.exit(main())
