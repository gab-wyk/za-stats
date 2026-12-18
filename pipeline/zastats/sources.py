"""The source registry: one entry per topic, one source per entry.

Every dataset za-stats shows is listed here exactly once, with the topic it answers, who publishes
it, its licence, the pipeline step that fetches it, the workflow that runs that step and the files
the step writes. Nothing else keeps a list of sources:

* ``zastats build`` writes this registry, with each source's data year read from its own files, to
  ``site/public/data/sources.json``; the licences page and the data-year captions read that file.
* ``zastats check`` fails when a topic has two sources, when a file in ``data/canonical/`` or a
  published data folder belongs to no source (or to two), or when a listed file is missing.
* ``zastats sources`` prints the registry as a Markdown table for the README.

Rule (Gabriel, 2026-12-18): one source of truth per topic, no mixing. A new dataset either answers
a topic nobody answers yet, or it replaces that topic's source.
"""

from __future__ import annotations

import json
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any

import pandas as pd

from . import config

PUBLISHED = config.REPO_ROOT / "site" / "public"


@dataclass(frozen=True)
class Vintage:
    """Where a source's data year is read from: the newest value of ``key`` in ``file``.

    ``file`` is relative to the repository root. A CSV is read with pandas; a JSON file is read and
    ``key`` is a dotted path into it. ``fixed`` is used for sources whose year is in no file.
    """

    file: str | None = None
    key: str | None = None
    fixed: str | None = None

    def read(self, root: Path = config.REPO_ROOT) -> str | None:
        if self.fixed is not None:
            return self.fixed
        assert self.file and self.key
        path = root / self.file
        if not path.exists():
            return None
        if path.suffix == ".csv":
            col = pd.read_csv(path, usecols=[self.key])[self.key].dropna()
            if col.empty:
                return None
            value = col.max()
            return str(int(value)) if isinstance(value, float) and value.is_integer() else str(value)
        doc: Any = json.loads(path.read_text(encoding="utf-8"))
        for part in self.key.split("."):
            if isinstance(doc, list):
                doc = doc[int(part)] if part.lstrip("-").isdigit() else [d.get(part) for d in doc]
            elif isinstance(doc, dict) and part not in doc:
                # a dict of records ({"2021-local": {...}, ...}): read the key from every record
                doc = [v.get(part) for v in doc.values() if isinstance(v, dict)]
            else:
                doc = doc.get(part) if isinstance(doc, dict) else None
        if isinstance(doc, list):
            doc = max((d for d in doc if d is not None), default=None)
        return None if doc is None else str(doc)


@dataclass(frozen=True)
class Source:
    key: str
    topic: str  # the question it answers; unique across the registry
    what: str  # what the site shows from it, in plain words
    publisher: str
    url: str
    licence: str
    vintage: Vintage
    step: str | None = None  # `python -m zastats <step>`; None when read live in the browser
    workflow: str | None = None  # .github/workflows/<file> that runs the step
    refresh: str = "when the publisher releases"
    outputs: tuple[str, ...] = ()  # files and folders the step writes, relative to the repo root
    live: bool = False  # read by the visitor's browser on the spot
    noncommercial: bool = False
    extra: dict[str, str] = field(default_factory=dict)


C = "data/canonical/"
P = "site/public/"

REGISTRY: tuple[Source, ...] = (
    # ---------------------------------------------------------------- safety
    Source(
        key="saps",
        topic="Recorded crime",
        what="Crime statistics per police precinct, annual and quarterly",
        publisher="South African Police Service",
        url="https://www.saps.gov.za/services/crimestats.php",
        licence="Official public statistics; attribution to SAPS",
        vintage=Vintage(C + "sources.json", "last_period"),
        step="fetch",
        workflow="data-refresh.yml",
        refresh="weekly check",
        outputs=(C + "counts.parquet", C + "sources.json", C + "aliases.csv", C + "stations.csv"),
    ),
    Source(
        key="precincts",
        topic="Precinct boundaries and residents",
        what="Police precinct boundaries and Census 2022 population per precinct",
        publisher="Statistics South Africa, cleaned by afrith/crime-stats",
        url="https://github.com/afrith/crime-stats",
        licence="Stats SA public data; cleaning PDDL (public domain)",
        vintage=Vintage(C + "area_population.csv", "year"),
        step="areas",
        workflow="area-data.yml",
        refresh="yearly",
        outputs=(C + "areas.csv", C + "areas.geojson", C + "area_population.csv"),
    ),
    # ---------------------------------------------------------------- people and land
    Source(
        key="worldcover",
        topic="Land cover",
        what="What covers the ground near a spot",
        publisher="ESA WorldCover v200 (10 m)",
        url="https://esa-worldcover.org/en/data-access",
        licence="CC BY 4.0",
        vintage=Vintage(fixed="2021"),
        step="grid",
        workflow="grid.yml",
        refresh="when ESA releases a new year",
        outputs=(P + "grid/land.tif",),  # written with the people grid
    ),
    Source(
        key="worldpop",
        topic="Where people live",
        what="The population density map (people near a spot move here once WorldPop's server answers again)",
        publisher="WorldPop (R2025A constrained estimates, 100 m)",
        url="https://www.worldpop.org",
        licence="CC BY 4.0",
        vintage=Vintage(P + "tiles/pop/meta.json", "year"),
        step="grid",
        workflow="grid.yml",
        refresh="yearly",
        outputs=(P + "tiles/pop/",),
        extra={"steps": "grid, population-tiles"},
    ),
    Source(
        key="hrsl",
        topic="People near a spot",
        what="People and age groups within 500 m of a spot (temporary: WorldPop replaces it at the next grid run)",
        publisher="Meta High Resolution Settlement Layer (Data for Good, 30 m)",
        url="https://dataforgood.facebook.com/dfg/tools/high-resolution-population-density-maps",
        licence="CC BY 4.0",
        vintage=Vintage(P + "grid/meta.json", "built"),
        step="grid",
        workflow="grid.yml",
        refresh="replaced by WorldPop at the next grid run",
        outputs=(P + "grid/people.tif", P + "grid/meta.json"),
    ),
    Source(
        key="supr-ntl",
        topic="Night-time activity",
        what="Night-time light around each spot and the night-light map",
        publisher="MindEarth SUPR-NTL",
        url="https://mindearth.ch",
        licence="CC BY 4.0",
        vintage=Vintage(C + "nightlights.csv", "year"),
        step="nightlights",
        workflow="nightlights.yml",
        refresh="yearly",
        outputs=(C + "nightlights.csv", P + "tiles/ntl/"),
    ),
    # ---------------------------------------------------------------- places
    Source(
        key="osm",
        topic="Amenities and services nearby",
        what="Shops, services and amenities near a spot and per area, police station pins, distances and drive times",
        publisher="© OpenStreetMap contributors (extract by Geofabrik)",
        url="https://www.openstreetmap.org/copyright",
        licence="ODbL 1.0",
        vintage=Vintage(P + "places/meta.json", "fetched"),
        step="amenities",
        workflow="area-data.yml",
        refresh="yearly",
        outputs=(
            P + "places/",
            C + "osm_police.csv",
            C + "station_points.csv",
            C + "amenities.csv",
            C + "amenity_points.parquet",
            C + "access.csv",
            C + "clinics.csv",
            C + "commute.csv",
        ),
        extra={"steps": "osm-places, station-points, amenities, access, clinics, commute"},
    ),
    Source(
        key="place-names",
        topic="Place names",
        what=(
            "Town, suburb and village names in each area: OpenStreetMap first, GeoNames for the villages "
            "OpenStreetMap lacks (the one topic with two sources, by Gabriel's choice on 2026-12-18)"
        ),
        publisher="© OpenStreetMap contributors and GeoNames",
        url="https://www.geonames.org",
        licence="OpenStreetMap: ODbL 1.0. GeoNames: CC BY 4.0",
        vintage=Vintage(C + "places.csv", "fetched"),
        step="places",
        workflow="area-data.yml",
        refresh="yearly",
        outputs=(C + "places.csv",),
    ),
    Source(
        key="overture",
        topic="Buildings and streets",
        what="Buildings and streets near a spot, read live",
        publisher="Overture Maps Foundation",
        url="https://docs.overturemaps.org/attribution/",
        licence="ODbL 1.0",
        vintage=Vintage(fixed="newest monthly release"),
        live=True,
        refresh="monthly, picked up live",
    ),
    Source(
        key="nominatim",
        topic="Address search",
        what="Turning a typed address into a spot on the map",
        publisher="OpenStreetMap Nominatim",
        url="https://nominatim.org",
        licence="ODbL 1.0; usage policy of nominatim.openstreetmap.org",
        vintage=Vintage(fixed="live"),
        live=True,
        refresh="live",
    ),
    Source(
        key="basemap",
        topic="Base map",
        what="Streets, labels and terrain shading under every map",
        publisher="OpenFreeMap / OpenMapTiles on OpenStreetMap; terrain tiles on AWS Open Data",
        url="https://openfreemap.org",
        licence="ODbL 1.0 (data); OpenMapTiles and terrain tiles under their own open terms",
        vintage=Vintage(fixed="live"),
        live=True,
        refresh="live",
    ),
    # ---------------------------------------------------------------- schools and health
    Source(
        key="dbe",
        topic="Schools",
        what="Schools per area and their matric results",
        publisher="Department of Basic Education, EMIS masterlist and NSC school performance report",
        url="https://www.education.gov.za/Programmes/EMIS/EMISDownloads.aspx",
        licence="Government public data; attribution to DBE",
        vintage=Vintage(C + "schools.csv", "nsc_year"),
        step="schools",
        workflow="area-data.yml",
        refresh="yearly, after matric results",
        outputs=(C + "schools.csv",),
    ),
    Source(
        key="doh",
        topic="24-hour clinics",
        what="Which clinics are open 24 hours",
        publisher="National Department of Health",
        url="https://www.health.gov.za",
        licence="Government public data",
        vintage=Vintage(fixed="2026"),
        step="clinics",
        workflow="area-data.yml",
        refresh="yearly",
        outputs=(C + "clinics_24h.csv",),
    ),
    # ---------------------------------------------------------------- councils and services
    Source(
        key="census-muni",
        topic="Household services and education",
        what="Water, toilets, refuse, electricity, housing and education per municipality",
        publisher="Statistics South Africa, Census 2022 municipal factsheet",
        url="https://census.statssa.gov.za",
        licence="Stats SA public data; attribution to Stats SA",
        vintage=Vintage(fixed="2022"),
        step="census-muni",
        workflow="area-data.yml",
        refresh="next census",
        outputs=(C + "census_muni.csv",),
    ),
    Source(
        key="ghs",
        topic="What residents report",
        what="How residents rate their area, per province and metro",
        publisher="Statistics South Africa, General Household Survey",
        url="https://www.statssa.gov.za/?page_id=1854&PPN=P0318",
        licence="Stats SA public data; attribution to Stats SA",
        vintage=Vintage(C + "satisfaction.csv", "year"),
        step="satisfaction",
        workflow="area-data.yml",
        refresh="yearly, each May",
        outputs=(C + "satisfaction.csv",),
    ),
    Source(
        key="municipal-money",
        topic="Council audits and finances",
        what="Auditor-General outcomes and council finances",
        publisher="National Treasury, Municipal Money (Auditor-General outcomes)",
        url="https://municipaldata.treasury.gov.za",
        licence="Government open data; attribution to National Treasury",
        vintage=Vintage(C + "municipal_audit.csv", "year"),
        step="municipal",
        workflow="area-data.yml",
        refresh="yearly, after the AG report",
        outputs=(C + "municipal_audit.csv", C + "muni_finance.csv"),
        extra={"steps": "municipal, munifinance"},
    ),
    Source(
        key="iec",
        topic="Elections",
        what="Ward results for local and national elections, and each precinct's share of them",
        publisher="Electoral Commission of South Africa (IEC)",
        url="https://www.elections.org.za",
        licence="Public results; attribution to the IEC",
        vintage=Vintage(P + "wards/meta.json", "elections.year"),
        step="wards",
        workflow="elections.yml",
        refresh="after each election",
        outputs=(P + "wards/", C + "precinct_votes.csv"),
        extra={"steps": "wards, precinct-votes"},
    ),
    Source(
        key="blue-drop",
        topic="Tap water quality",
        what="Blue Drop score of the council that supplies the water",
        publisher="Department of Water and Sanitation, Blue Drop report",
        url="https://ws.dws.gov.za",
        licence="Government public report; attribution to DWS",
        vintage=Vintage(C + "water_quality.csv", "year"),
        step="water-quality",
        workflow="area-data.yml",
        refresh="each full Blue Drop audit (the 2025 progress check is not a full audit; next full audit 2027)",
        outputs=(C + "water_quality.csv", C + "water_systems.csv"),
    ),
    Source(
        key="green-drop",
        topic="Sewage treatment",
        what="Green Drop score of the council that runs the sewage works (2023/24 audit)",
        publisher="Department of Water and Sanitation, 2025 Green Drop report",
        url="https://ws.dws.gov.za/IRIS/latestresults.aspx",
        licence="Government public report; attribution to DWS",
        vintage=Vintage(C + "sewage_quality.csv", "year"),
        step="green-drop",
        workflow="area-data.yml",
        refresh="each Green Drop report (next full audit 2027); DWS refuses foreign connections, so run with --pdf",
        outputs=(C + "sewage_quality.csv",),
    ),
    # ---------------------------------------------------------------- environment and internet
    Source(
        key="satpm",
        topic="Air pollution",
        what="Fine-particle (PM2.5) air pollution per area",
        publisher="Washington University ACAG, SatPM2.5",
        url="https://www.satpm.org",
        licence="CC BY 4.0",
        vintage=Vintage(C + "air.csv", "year"),
        step="air",
        workflow="area-data.yml",
        refresh="yearly",
        outputs=(C + "air.csv",),
    ),
    Source(
        key="chelsa",
        topic="Climate",
        what="Summer highs, winter lows and rainfall, 1981 to 2010 averages",
        publisher="CHELSA V2.1",
        url="https://chelsa-climate.org",
        licence="CC BY 4.0",
        vintage=Vintage(C + "climate.csv", "period"),
        step="climate",
        workflow="area-data.yml",
        refresh="fixed climate normals",
        outputs=(C + "climate.csv",),
    ),
    Source(
        key="jrc-flood",
        topic="River flooding",
        what="Share of each area in the 1-in-100-year river flood zone",
        publisher="JRC Global River Flood Hazard Maps v2.1, Copernicus Emergency Management Service",
        url="https://data.jrc.ec.europa.eu",
        licence="Copernicus / JRC open licence (attribution)",
        vintage=Vintage(fixed="v2.1"),
        step="flood",
        workflow="area-data.yml",
        refresh="when JRC releases a new version",
        outputs=(C + "flood.csv",),
    ),
    Source(
        key="ookla",
        topic="Internet speed",
        what="Fixed and mobile internet speeds per area",
        publisher="Speedtest® by Ookla® Global Fixed and Mobile Network Performance Maps",
        url="https://github.com/teamookla/ookla-open-data",
        licence="CC BY-NC-SA 4.0: non-commercial use only",
        vintage=Vintage(C + "internet.csv", "period"),
        step="internet",
        workflow="area-data.yml",
        refresh="quarterly",
        outputs=(C + "internet.csv",),
        noncommercial=True,
    ),
    # ---------------------------------------------------------------- the site itself
    Source(
        key="goatcounter",
        topic="Visit counts",
        what="Cookie-free page view counts (not shown on area pages)",
        publisher="GoatCounter",
        url="https://www.goatcounter.com",
        licence="Open source service; counting script ISC",
        vintage=Vintage(fixed="live"),
        live=True,
        workflow="visits.yml",
        refresh="hourly",
    ),
)

# Legacy inputs that still feed the site but have no source of their own yet. Each one is a topic
# that is mixed today; the cleanup removes them one by one. `check` warns about every entry here.
LEGACY: dict[str, str] = {}

# Files that belong to the pipeline itself rather than to any one source.
INTERNAL: tuple[str, ...] = ()


def by_key() -> dict[str, Source]:
    return {s.key: s for s in REGISTRY}


def problems(root: Path = config.REPO_ROOT) -> list[dict[str, str]]:
    """Registry problems in the style of ``checks.run``: errors fail the build."""
    found: list[dict[str, str]] = []

    def error(msg: str) -> None:
        found.append({"level": "error", "message": f"sources: {msg}"})

    def warn(msg: str) -> None:
        found.append({"level": "warning", "message": f"sources: {msg}"})

    seen_topic: dict[str, str] = {}
    seen_key: set[str] = set()
    owner: dict[str, str] = {}
    for s in REGISTRY:
        if s.key in seen_key:
            error(f"source key {s.key!r} is listed twice")
        seen_key.add(s.key)
        if s.topic in seen_topic:
            error(f"topic {s.topic!r} has two sources: {seen_topic[s.topic]} and {s.key}")
        seen_topic[s.topic] = s.key
        if s.workflow and not (root / ".github" / "workflows" / s.workflow).exists():
            error(f"{s.key}: workflow {s.workflow} does not exist")
        if not s.live and s.step is None:
            error(f"{s.key}: neither read live nor made by a pipeline step")
        for out in s.outputs:
            if out in owner:
                error(f"{out} is claimed by both {owner[out]} and {s.key}")
            owner[out] = s.key
            if not (root / out).exists():
                warn(f"{s.key}: {out} is listed but not there yet (run `zastats {s.step}`)")

    for legacy in LEGACY:
        if legacy in owner:
            error(f"{legacy} is both legacy and claimed by {owner[legacy]}")
        if (root / legacy).exists():
            warn(f"{legacy} has no source of its own: {LEGACY[legacy]}")

    if readme_stale(root):
        warn("README data sources table is out of date: run `python -m zastats sources --readme`")

    claimed = set(owner) | set(LEGACY) | set(INTERNAL)
    canonical = root / "data" / "canonical"
    if canonical.exists():
        for f in sorted(canonical.iterdir()):
            rel = C + f.name
            if rel not in claimed:
                error(f"{rel} belongs to no source in zastats/sources.py")
    for folder in ("grid", "tiles", "wards"):
        base = root / P / folder
        if not base.exists():
            continue
        if folder == "grid":  # one file per source (people, land)
            subs = sorted(f for f in base.iterdir() if f.is_file())
        elif folder == "tiles":
            subs = sorted(d for d in base.iterdir() if d.is_dir())
        else:
            subs = [base]
        for d in subs:
            rel = str(d.relative_to(root)) + ("/" if d.is_dir() else "")
            if rel not in claimed and str(d.parent.relative_to(root)) + "/" not in claimed:
                error(f"{rel} belongs to no source in zastats/sources.py")
    return found


def export(root: Path = config.REPO_ROOT) -> list[dict[str, Any]]:
    """The registry as the site reads it: every field plus the data year read from the data."""
    rows = []
    for s in REGISTRY:
        row = asdict(s)
        row.pop("vintage")
        row["as_of"] = s.vintage.read(root)
        rows.append(row)
    return rows


README_START, README_END = "<!-- sources:start -->", "<!-- sources:end -->"


def readme_with_table(text: str, table: str) -> str:
    a, b = text.index(README_START) + len(README_START), text.index(README_END)
    return text[:a] + "\n" + table + "\n" + text[b:]


def readme_stale(root: Path = config.REPO_ROOT) -> bool:
    readme = root / "README.md"
    if not readme.exists() or README_START not in (text := readme.read_text(encoding="utf-8")):
        return False
    return readme_with_table(text, markdown(root)) != text


def markdown(root: Path = config.REPO_ROOT) -> str:
    lines = [
        "| Topic | Source | Data year | Licence | Step | Workflow | Refresh |",
        "| --- | --- | --- | --- | --- | --- | --- |",
    ]
    for r in export(root):
        step = "live in the browser" if r["live"] else f"`{r['step']}`" if r["step"] else ""
        wf = f"`{r['workflow']}`" if r["workflow"] else ""
        lines.append(
            f"| {r['topic']} | [{r['publisher']}]({r['url']}) | {r['as_of'] or ''} | {r['licence']} | {step} | {wf} "
            f"| {r['refresh']} |"
        )
    return "\n".join(lines)
