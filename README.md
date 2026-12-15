# za-stats

**A profile of every area in South Africa**, one for each of the 1,174 police precincts, built from free public data and kept up to date automatically.

Search an address or explore the national map, and see an area's night-time activity, residents and density, everyday amenities, local government (ward results and audit outcomes) and safety: recorded violent crime and break-ins per resident against the South African rate, crime by crime, an 18-year crime trend and every SAPS category.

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

| Workflow           | When                      | What                                                                                                                               |
| ------------------ | ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `data-refresh.yml` | Mondays, or by hand       | Downloads new SAPS workbooks, ingests and checks them, and opens a pull request with the changes                                   |
| `nightlights.yml`  | Yearly, or by hand        | Summarises MindEarth SUPR-NTL night-time light around each station and opens a pull request                                        |
| `area-data.yml`    | Yearly, or by hand        | Precinct boundaries and Census 2022 population, OpenStreetMap amenities and municipal data, as a pull request listing failed steps |
| `ci.yml`           | Every PR                  | Ruff, pytest, data checks, `astro check`, Vitest, build, and Playwright tests with axe accessibility checks on desktop and mobile  |
| `deploy.yml`       | After CI passes on `main` | Re-runs pytest and the data checks, builds the data and the site, and deploys to GitHub Pages                                      |
| `visits.yml`       | Every hour                | Copies the site's cookie-free visit counts from GoatCounter to the `visit-stats` branch (`visits/README.md` is the report)         |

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

The site is free to use and hosted free on GitHub Pages at **https://gab-wyk.github.io/zonal-stats-2/**. No custom domain, paid plan or sign-up service is needed: every merge to `main` that passes CI deploys there. The site collects no contact details, so no POPIA responsible party is needed either.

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
npm run dev                       # http://localhost:4321/zonal-stats-2/
npm test && npm run check         # unit tests, type check
npm run build && npm run test:e2e # end-to-end + accessibility
```

To add a SAPS release by hand, put the workbook in `data/raw/` and run `python -m zastats update`. To rebuild everything from scratch:

```bash
python -m zastats bootstrap --raw ../data/raw --v1 path/to/v1/data/stations.json
```

## Data sources

- **South African Police Service**: annual and quarterly crime statistics per police station (2015/16 onwards from SAPS workbooks; 2008/09–2014/15 carried over from v1).
- **Statistics South Africa**: Census 2022 population by district.
- **Electoral Commission (IEC)**: 2019 and 2024 ward results, matched to the ward each station is in.
- **MindEarth SUPR-NTL**: super-resolution night-time lights, CC BY 4.0.
- **Stats SA police district boundaries** (the SAPS precincts Census 2022 was counted in) and **Census 2022 population per precinct**, via [afrith/crime-stats](https://github.com/afrith/crime-stats) (cleaning dedicated to the public domain, PDDL).
- **OpenStreetMap**: amenities (Geofabrik extract, ODbL), Nominatim geocoding, and map tiles via OpenFreeMap.
- **National Treasury Municipal Money**: Auditor-General audit outcomes and audited finances per municipality (collection rates outside 30–120% are not shown).
- **Statistics South Africa**: Census 2022 municipal factsheets (services, housing, education; also used as the expected-crime model's socio-economic factors).

The site is informational only and is not security, insurance or investment advice.
