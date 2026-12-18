# za-stats

**A profile of every area in South Africa**, one for each of the 1,174 police precincts, built from free public data and kept up to date automatically.

Search an address or explore the national map, and see an area's night-time activity, residents and density, everyday amenities, local government (ward results and audit outcomes) and safety: recorded violent crime and break-ins per resident against the South African rate, crime by crime, a crime trend from 2015/16, the first year in SAPS's own workbooks, and every SAPS category.

Crime is compared **per resident**, with small-area noise smoothed towards the province's typical area. Areas with fewer than 2,000 residents, and areas SAPS publishes no figures for, get no rating. Airports, harbours and business districts are flagged, because far more people pass through them than live there.

v2 is a ground-up rebuild of [zonal_intel](https://github.com/gab-wyk/zonal_intel) (v1).

## What's in it

|                         |                                                                                                                                                        |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **1,174 area profiles** | Static pages with a layered map (night lights, density, safety, turnout, amenity pins), people, amenities, local government and crime detail           |
| **Analysis**            | Per area and nationally: crime per resident, what a model expects for an area like it, similar areas, tested trends, hotspots, crime mix, correlations |
| **Explore map**         | Every precinct on one national map, coloured by the measure you pick                                                                                   |
| **Search**              | Station names (including former names like Grahamstown) match instantly offline; addresses are geocoded with OpenStreetMap only when submitted         |
| **Compare**             | Up to three stations side by side; the URL holds the selection so it can be shared                                                                     |
| **Provinces**           | Every station in a province, ranked and filterable                                                                                                     |
| **Methodology**         | Generated from the same model the pipeline uses, so the page can't drift from the numbers                                                              |

## Architecture

```
SAPS workbooks (.xlsx) ──► pipeline/ (Python) ──► data/canonical/ ──► site/public/data/*.json ──► site/ (Astro) ──► GitHub Pages
        ▲                    read · merge ·          committed,           one small file              static HTML,
        │                    detect renames ·        reviewable           per station                 ~0 JS on most pages
 weekly GitHub Action        check                   in pull requests
```

- **`pipeline/`**: a small Python package (`python -m zastats …`).
  - `saps.py` reads the `RAW Data` sheet that every SAPS release since 2023 carries.
  - `ingest.py` merges releases into canonical tables. The newest release wins where figures overlap, and SAPS station renames are detected from identical history.
  - `analysis.py` does the statistics: rates per resident, expected-vs-actual models, peer areas, trend tests, hotspots and crime mix.
  - `flags.py` decides who can be rated: `data_status` (ok, no data, too small), `nonresidential` (port, airport, CBD, commercial) and, for no-data areas, the `neighbour` that probably records their crime.
  - `build.py` computes every figure the site shows. `checks.py` validates the data and fails the build on errors: aggregates must add up, no duplicates or unknown categories, every station point inside its own area, no implausible council collection rate, no council listed twice.
- **`data/canonical/`**: the reviewed source of truth, about 3 MB: counts (Parquet), stations, aliases, population, electoral and source hashes.
- **`site/`**: Astro + TypeScript, built to static HTML.
  - Charts use tree-shaken Chart.js and are only loaded on pages that have them.
  - The map uses MapLibre, downloaded only when it scrolls into view.
  - No HTML strings are built from data on the client: everything uses `textContent`.

Design decisions and trade-offs are in [docs/DECISIONS.md](docs/DECISIONS.md).

## Keeping the data current

| Workflow               | When                      | What                                                                                                                                  |
| ---------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `data-refresh.yml`     | Mondays, or by hand       | SAPS: downloads new workbooks, ingests and checks them                                                                                 |
| `area-data.yml`        | Yearly, or by hand        | Precinct boundaries and Census 2022, OpenStreetMap places, police pins, amenities and distances, schools, councils, environment       |
| `nightlights.yml`      | Yearly, or by hand        | SUPR-NTL: the per-area summary and the map tiles, from the same year                                                                   |
| `grid.yml`             | By hand                   | WorldPop people and age groups and ESA WorldCover land cover on the 0.0025-degree grid the spot pages read                            |
| `population-tiles.yml` | By hand                   | WorldPop population density map tiles                                                                                                  |
| `elections.yml`        | After an election         | IEC ward results and outlines, and each precinct's share of them                                                                       |
| `ci.yml`               | Every PR                  | Ruff, pytest, data and source-registry checks, `astro check`, Vitest, build, and Playwright tests with axe checks on desktop and mobile |
| `deploy.yml`           | After CI passes on `main` | Re-runs pytest and the data checks, builds the data and the site, and deploys to GitHub Pages                                         |
| `visits.yml`           | Every hour                | Copies the site's cookie-free visit counts from GoatCounter to the `visit-stats` branch (`visits/README.md` is the report)            |

Every data workflow opens a pull request (run on a branch other than `main`, a workflow may commit to that branch); none pushes to `main`. Which workflow refreshes which source is in the source registry table under [Data sources](#data-sources).

New data never goes live without a reviewed merge and a green CI run. Every workflow runs with `pipefail`, and Python packages are pinned in `pipeline/constraints.txt`.

### Visit counts

Pages count visits with [GoatCounter](https://www.goatcounter.com) (open source, free for non-commercial sites): no cookies, no IP addresses stored, nothing that identifies a visitor. The counting script is GoatCounter's `count.v5.js`, served from this site (`site/public/stats/count.js`, unmodified, ISC licence), so the only outside host is the count endpoint. Every hour `visits.yml` reads the counts through GoatCounter's API (`pipeline/scripts/visits_report.py`) and commits them to the **`visit-stats`** branch: `visits/README.md` (today, 7 and 30 days, last 24 hours, top pages, referrers, countries), plus `hourly.csv`, `daily.csv`, the 30-day CSVs and `summary.json`. It commits only when a count changed, and never triggers CI or a deploy. Counting is off until these are set:

1. Sign up at goatcounter.com with site code `za-stats` (so the dashboard is `https://za-stats.goatcounter.com`). In its user settings, set the time zone to Africa/Johannesburg.
2. In GoatCounter, **User → API → New API token** with only **Read statistics** ticked.
3. In this repository, **Settings → Secrets and variables → Actions**: variable `PUBLIC_GOATCOUNTER_CODE` = `za-stats`, and secret `GOATCOUNTER_TOKEN` = the token. The next deploy adds the counter to every page and the privacy page explains it; the next hourly run starts the report (or run "Visit counts" by hand).

### Repository settings these workflows need

1. **Settings → Pages → Build and deployment → Source: GitHub Actions**, for `deploy.yml`.
2. **Settings → Actions → General → Workflow permissions: tick “Allow GitHub Actions to create and approve pull requests”**, so `data-refresh.yml`, `nightlights.yml` and `area-data.yml` can open their pull requests.
3. **Settings → Secrets and variables → Actions → Secrets: add `BOT_TOKEN`**, a fine-grained personal access token (or GitHub App token) for this repository with Contents and Pull requests read/write. Pull requests opened with the default token do not trigger CI, so without it the data pull requests are never tested.

### Hosting

The site is free to use and hosted free on GitHub Pages at **https://gab-wyk.github.io/za-stats/**. No custom domain, paid plan or sign-up service is needed: every merge to `main` that passes CI deploys there. The site collects no contact details, so no POPIA responsible party is needed either.

Optional, later: a custom domain works with no code change (set it under Settings → Pages; `deploy.yml` passes the Pages origin and base path to the build). Sign-up boxes stay hidden unless the repository variable `PUBLIC_SIGNUP_URL` (or `PUBLIC_SIGNUP_EMAIL`) is set, and then the build **fails** unless `PUBLIC_RESPONSIBLE_PARTY` and `PUBLIC_RESPONSIBLE_CONTACT` are set too (`src/lib/signup.ts`, `scripts/check-release.mjs`).

## Run it locally

```bash
# 1. Pipeline (Python 3.12+)
cd pipeline
python -m venv .venv && . .venv/bin/activate
pip install -c constraints.txt -e ".[dev]"
pytest
python -m zastats check          # fails on data errors
python -m zastats build          # data/canonical -> site/public/data

# 2. Website (Node 22+)
cd ../site
npm ci
npm run dev                       # http://localhost:4321/za-stats/
npm test && npm run check         # unit tests, type check
npm run build && npm run test:e2e # end-to-end + accessibility
```

To add a SAPS release by hand, put the workbook in `data/raw/` and run `python -m zastats update`. To rebuild everything from scratch:

```bash
python -m zastats bootstrap --raw ../data/raw && python -m zastats station-points
```

## Data sources

One source of truth per topic. The table is generated from the source registry
(`pipeline/zastats/sources.py`) by `python -m zastats sources --readme`; `zastats check` fails if a
topic gets a second source or a data file belongs to no source, and warns if this table is stale.
The site's licences page and About page are built from the same registry.

<!-- sources:start -->
| Topic | Source | Data year | Licence | Step | Workflow | Refresh |
| --- | --- | --- | --- | --- | --- | --- |
| Recorded crime | [South African Police Service](https://www.saps.gov.za/services/crimestats.php) | 2026-09 | Official public statistics; attribution to SAPS | `fetch` | `data-refresh.yml` | weekly check |
| Precinct boundaries and residents | [Statistics South Africa, cleaned by afrith/crime-stats](https://github.com/afrith/crime-stats) | 2022 | Stats SA public data; cleaning PDDL (public domain) | `areas` | `area-data.yml` | yearly |
| Land cover | [ESA WorldCover v200 (10 m)](https://esa-worldcover.org/en/data-access) | 2021 | CC BY 4.0 | `grid` | `grid.yml` | when ESA releases a new year |
| Where people live | [WorldPop (R2025A constrained estimates, 100 m)](https://www.worldpop.org) | 2025 | CC BY 4.0 | `grid` | `grid.yml` | yearly |
| People near a spot | [Meta High Resolution Settlement Layer (Data for Good, 30 m)](https://dataforgood.facebook.com/dfg/tools/high-resolution-population-density-maps) | latest release | CC BY 4.0 | `grid` | `grid.yml` | replaced by WorldPop at the next grid run |
| Night-time activity | [MindEarth SUPR-NTL](https://mindearth.ch) | 2025 | CC BY 4.0 | `nightlights` | `nightlights.yml` | yearly |
| Amenities and services nearby | [© OpenStreetMap contributors (extract by Geofabrik)](https://www.openstreetmap.org/copyright) | 2026-12-18 | ODbL 1.0 | `amenities` | `area-data.yml` | yearly |
| Place names | [© OpenStreetMap contributors and GeoNames](https://www.geonames.org) | 2026-12-18 | OpenStreetMap: ODbL 1.0. GeoNames: CC BY 4.0 | `places` | `area-data.yml` | yearly |
| Buildings and streets | [Overture Maps Foundation](https://docs.overturemaps.org/attribution/) | newest monthly release | ODbL 1.0 | live in the browser |  | monthly, picked up live |
| Address search | [OpenStreetMap Nominatim](https://nominatim.org) | live | ODbL 1.0; usage policy of nominatim.openstreetmap.org | live in the browser |  | live |
| Base map | [OpenFreeMap / OpenMapTiles on OpenStreetMap; terrain tiles on AWS Open Data](https://openfreemap.org) | live | ODbL 1.0 (data); OpenMapTiles and terrain tiles under their own open terms | live in the browser |  | live |
| Schools | [Department of Basic Education, EMIS masterlist and NSC school performance report](https://www.education.gov.za/Programmes/EMIS/EMISDownloads.aspx) | 2025 | Government public data; attribution to DBE | `schools` | `area-data.yml` | yearly, after matric results |
| 24-hour clinics | [National Department of Health](https://www.health.gov.za) | 2026 | Government public data | `clinics` | `area-data.yml` | yearly |
| Household services and education | [Statistics South Africa, Census 2022 municipal factsheet](https://census.statssa.gov.za) | 2022 | Stats SA public data; attribution to Stats SA | `census-muni` | `area-data.yml` | next census |
| What residents report | [Statistics South Africa, General Household Survey](https://www.statssa.gov.za/?page_id=1854&PPN=P0318) | 2025 | Stats SA public data; attribution to Stats SA | `satisfaction` | `area-data.yml` | yearly, each May |
| Council audits and finances | [National Treasury, Municipal Money (Auditor-General outcomes)](https://municipaldata.treasury.gov.za) | 2025 | Government open data; attribution to National Treasury | `municipal` | `area-data.yml` | yearly, after the AG report |
| Elections | [Electoral Commission of South Africa (IEC)](https://www.elections.org.za) | 2026 | Public results; attribution to the IEC | `wards` | `elections.yml` | after each election |
| Tap water quality | [Department of Water and Sanitation, Blue Drop report](https://ws.dws.gov.za) | 2023 | Government public report; attribution to DWS | `water-quality` | `area-data.yml` | each full Blue Drop audit (the 2025 progress check is not a full audit; next full audit 2027) |
| Sewage treatment | [Department of Water and Sanitation, 2025 Green Drop report](https://ws.dws.gov.za/IRIS/latestresults.aspx) | 2025 | Government public report; attribution to DWS | `green-drop` | `area-data.yml` | each Green Drop report (next full audit 2027); DWS refuses foreign connections, so run with --pdf |
| Air pollution | [Washington University ACAG, SatPM2.5](https://www.satpm.org) | 2024 | CC BY 4.0 | `air` | `area-data.yml` | yearly |
| Climate | [CHELSA V2.1](https://chelsa-climate.org) | 1981-2010 | CC BY 4.0 | `climate` | `area-data.yml` | fixed climate normals |
| River flooding | [JRC Global River Flood Hazard Maps v2.1, Copernicus Emergency Management Service](https://data.jrc.ec.europa.eu) | v2.1 | Copernicus / JRC open licence (attribution) | `flood` | `area-data.yml` | when JRC releases a new version |
| Internet speed | [Speedtest® by Ookla® Global Fixed and Mobile Network Performance Maps](https://github.com/teamookla/ookla-open-data) | 2026-Q3 | CC BY-NC-SA 4.0: non-commercial use only | `internet` | `area-data.yml` | quarterly |
| Visit counts | [GoatCounter](https://www.goatcounter.com) | live | Open source service; counting script ISC | live in the browser | `visits.yml` | hourly |
<!-- sources:end -->

The site is informational only and is not security, insurance or investment advice.
