# Design decisions

Short notes on the choices behind v2, and what changed from v1.

## Static site, generated at build time

Every number is computed once, in Python, and every station page is plain HTML. The site needs no server or API keys and costs nothing to host. It is fast on slow mobile connections, and search engines can index all 1,174 stations.

The client only loads data when it needs to:

- the station index (about 470 kB, 140 kB gzipped), for search and compare;
- one ~12 kB file per station, when comparing.

v1 shipped a single 5 MB JSON file to every visitor.

**Framework: Astro.** Pages are HTML by default, with scripts only where there is interaction, which suits a mostly-static, content-heavy site. TypeScript runs in strictest mode.

## One source of truth for the model

Category names, the population floor and the non-residential list live in the pipeline (`config.py`, `flags.py`, `pipeline/curated/nonresidential.csv`) and are exported into `meta.json`. The site and the methodology page read them from there.

v1 had four different sets of tier cut-offs (data labels, search page, report page, About page). Its documented risk formula was not the one it computed: v1's score was the percentile of total crime volume.

## One safety scale (December 2026)

The site shows **one** safety scale: the area page's Very low … Very high words for violent crime and for break-ins, plus the five ratings. Each word comes from per-resident, smoothed rates (`analysis.rates[].pct` in a station's JSON). The Low … Critical "safety tier" and "National rank" are no longer shown anywhere.

The pipeline still writes `score`, `tier` and `nat_rank` because older pages read them, but `score` and `tier` are now empty for every area that is not rated (below the population floor, or no data). The severity weights behind `score` (murder ×5; attempted murder and rape ×3; aggravated robbery ×2; serious assault and burglary ×1) are kept in `meta.json` for reference only.

`categories[].vs_nat` used to be this area's count over the average precinct's count, which made big precincts look worse for being big and contradicted the per-resident figures on 643 pages. It is now the area's smoothed rate per resident over the national rate, and empty for areas that are not rated.

## Who is rated: the population floor, no-data areas and non-residential areas

Every station JSON and every `index.json` row carries three flags (`pipeline/zastats/flags.py`):

- `data_status`: `"no_data"` when SAPS publishes no full year with any recorded crime (Weza, Koopmansfontein, Tafalehashe): the page must not show zeros as good news. `"too_small"` below **2,000 residents** (Census 2022): no smoothed rate, percentile, rating or verdict is published, only the counts. `"ok"` otherwise. Rankings additionally need 5,000 residents.
- `nonresidential`: `"port"`, `"airport"`, `"cbd"` or `"commercial"` for precincts where far more people pass through than live, so crime per resident overstates residents' risk. A curated list (`pipeline/curated/nonresidential.csv`: King Shaka and OR Tambo airports, Maydon Wharf and Table Bay harbours, the Johannesburg, Cape Town, Durban, Pretoria and Bloemfontein CBDs, Sandton, Bramley, Rosebank, Randburg, Pietermaritzburg, Woodstock, Brooklyn (Pretoria), and Kugompo, which is one precinct for most of East London; Hillbrow is deliberately not listed, because it is dense and residential) plus a rule: night-time light in the national top 10%, crime per resident in the top 5% and residential density below the national median. These areas are still rated, with that caveat, but are left out of rankings, of the smoothing prior, of the expected-crime model, of hotspots and of the national trend tables.
- `neighbour`: for no-data areas, the nearest station by its point that has figures, where the area's crime is probably recorded.

## Smoothing: towards the province's typical area

Small populations make raw rates jumpy, so ratings use smoothed rates. Until December 2026 this was global empirical Bayes towards the **national mean**. Crime rates are skewed, so the mean sits above most areas, and an area with 18 residents and no violent crime came out "High". Now:

- a Poisson-lognormal model: `log(rate) ~ Normal(province median, spread)`, fitted by maximum marginal likelihood;
- the prior is fitted only on residential areas with at least 2,000 residents, so airports (664,000 crimes per 100,000 "residents") do not inflate the spread;
- each area's smoothed rate is its posterior mean; areas below the floor are not smoothed or rated at all.

The priors (each province's median rate and the spread) are in `analysis.json` under `smoothing`.

## Analysis, not just reporting

`pipeline/zastats/analysis.py` tests every area against the whole country: rates per resident with exact Poisson intervals and the smoothing above; a negative binomial model per crime type giving each area an expected count; ten nearest peer areas on standardised characteristics; tested trends; last-12-months momentum scaled by how much areas typically move; local and global Moran's I with permutation tests; location quotients for the crime mix; and national findings (concentration among residents, correlations, model effects, seasonality). Stations that record nothing, or opened recently, are left out because they would read as extreme outliers. Findings are written in plain language by the pipeline, so every page says the same thing the numbers do.

- **Expected crime.** Fitted on residential areas above the floor only. Factors: density, night-time light, lit land, amenities per km² (not per resident, which shares the offset's denominator), and two Census 2022 municipal shares (adults with matric, formal homes). There is **no income or employment** figure: the municipal Census 2022 results in the data do not include them and no free small-area source was available; the education and housing shares are whole-municipality averages, so they cannot separate areas inside one metro. If the negative binomial fit fails with every optimiser, the build fails; there is no silent Poisson fallback. An area is "well above/below expected" only when its two-sided tail probability survives Benjamini–Hochberg control at 10% across all areas, so the flagged share is now a fraction of a percent instead of a fixed fifth. A cross-validated R² is published next to the in-sample one. The text never says why an area differs: the model cannot know.
- **Hotspots.** Local Moran's I on residential rated areas, 9,999 permutations, Benjamini–Hochberg at 5% per crime. Wording: "its rate is high and the areas next to it average high rates too".
- **Correlations.** Partial Spearman with log population removed from both sides, factors per km² rather than per resident, residential rated areas only. The old "residents" row and the per-resident ratio rows correlated by construction (Kronmal 1993) and are gone.
- **Concentration.** The Lorenz curve orders areas by smoothed rates, so chance highs in small areas do not inflate it.

Dependencies: numpy, scipy and statsmodels, pinned in `pipeline/constraints.txt`. The analysis adds about a minute to a build.

## Trends (December 2026)

Theil–Sen slope with a Mann–Kendall test over the last ten full years, with four corrections:

1. **Years before a precinct opened are missing, not zero.** Moletlane's `0,0,0,0,0,808,…` was the national "clearest rise".
2. **Splits and merges.** When a precinct opens, its parent is the neighbouring precinct (by outline, or the six nearest points when there is no outline yet) whose total fell most that year: at least 15% and at least a third of the new precinct's first full year. Closures are matched to the neighbour that rose most. Both sides are trended only from the first full year after the change (`trends[].since_change`, `analysis.boundary_change`), and they never appear in the national rising/falling tables. Dobsonville (Doornkop carved out) and Bethlehem (Bohlokong) no longer read as "most improved".
3. **One basis.** When the newest year exists only as quarterly releases, its figure in the trend is scaled by the station's annual/quarterly ratio for the year before (shrunk towards the national ratio with 10 pseudo-counts). Charts and counts still show the figures as published.
4. **Multiple comparisons.** About 8,500 area-by-crime tests are run. Rising or falling is called only when the Benjamini–Hochberg q-value is below 5%.

Population is held at its Census 2022 level, so a slope is the same on counts and on rates; population growth since then is not adjusted for, because no yearly small-area population estimate is in the data. With ten yearly points, autocorrelation corrections (Hamed–Rao, pre-whitening) are not reliable, so none is applied.

## Data checks that stop a release

`python -m zastats check` exits non-zero, and so fails CI, deploy and every data pull request, when:

- counts are negative, duplicated, of an unknown category or for an unregistered station, or SAPS aggregates do not add up;
- a station point is more than 2 km outside its own outline (Nqweba was in Graaff-Reinet, 118 km from Kirkwood);
- a council collection rate outside 30–120% is published, a blanked rate has no reason, or a council is listed twice in a municipal table;
- the curated non-residential list names an unknown station.

It warns about stations without coordinates or crime, big jumps, annual against quarterly mismatches above 10%, and attempted murder above ten times murder.

## Council collection rates

`received / billed` from Municipal Money is not credible for about a quarter of councils (Overstrand 0.1% with a clean audit, Tshwane 200%): the cash-flow receipt lines evidently do not match the billing lines for them. Receipt lines are now added by size, so mixed signs cannot cancel; anything outside 30–120% is published as missing with a reason (`collection_note`), and the computed value stays in `collection_rate_raw`. The site must not clamp. The figures could not be checked against Treasury's own published indicator from here (the API was unreachable); that check is still worth doing.

## Workflows and reproducibility

- Every workflow runs steps with `shell: bash`, which is `set -eo pipefail`: `zastats check | tee` fails when the check fails.
- `deploy.yml` runs only when CI has succeeded for a push to `main` (`workflow_run`), checks out the commit CI tested, and runs pytest and `zastats check` again before building.
- Python dependencies are pinned in `pipeline/constraints.txt` and installed with `pip install -c constraints.txt` everywhere. CI builds the data with the same `ZASTATS_NONCOMMERCIAL` setting as deploy.
- Data pull requests are opened with the `BOT_TOKEN` secret when it exists. Pull requests opened with the default `GITHUB_TOKEN` do not start CI.

## Years: audited vs preliminary

SAPS publishes quarterly (preliminary) figures and, later, an audited annual release that revises them. The rules:

- An annual figure beats the sum of months for the same year.
- The newest year, if only quarterly figures exist, is compared with the previous year's quarterly figures, so both years are counted the same way.
- A year with fewer than 12 months is the "partial" year. It is only compared with the same months of the year before.

v1 plotted a 9-month year as if it were complete, so every trend ended in a false drop.

## Station renames

SAPS renamed about 25 stations in the period covered, mostly in the Eastern Cape, for example Grahamstown → Makhanda and East London → Kugompo.

When a station is missing from a new release, the pipeline looks for a station in the same district with identical overlapping counts. If it finds one, it treats this as a rename: the history moves to the new name and the old name becomes an alias. Old names still work in search, and v1 `report.html?id=` links redirect.

One SAPS misspelling ("Ekhephinit") is fixed by `pipeline/manual_aliases.csv`.

## Security

v1 placed URL parameters and geocoder results into `innerHTML`, which allowed script injection through a crafted link.

v2 builds all client-side DOM with `textContent` and `createElement`. Inline JSON is escaped. An end-to-end test tries injection payloads on the search and compare pages.

## Respecting free services

OpenStreetMap Nominatim forbids autocomplete. v2 only geocodes on submit, rate-limits to one request per second and caches answers. Station names autocomplete offline instead.

## Data that could not be verified here

`zastats/nightlights.py` was written against SUPR-NTL's published layout but could not be run during development, because the host was unreachable. Its first run is the `nightlights.yml` workflow, which opens a pull request for review.

## Area profiles (December 2026)

The site moved from a crime-statistics lookup to an area profile. The page unit stays the police precinct: it is the smallest area with crime figures, every other dataset can be summarised to it, and all existing URLs keep working.

- **Outlines.** Stats SA's police district boundaries, the official SAPS precincts used for Census 2022 (file `PoliceDistrict.zip`, August 2025), as cleaned into a gap-free coverage by Adrian Frith. Polygons are matched to stations by name, accepted only if the station lies inside or within 5 km, then by location. All 1,167 polygons match; 7 newer stations have none. The first version of the redesign used nearest-station (Voronoi) areas because the CSIR map service needs a token; those are kept only as an offline fallback.
- **People.** Census 2022 population per police district (Stats SA SuperWeb), from the same file. Household-services questions were withheld below municipal level.
- **Amenities.** Read from Geofabrik's South Africa OpenStreetMap extract (Overpass timed out on country-wide queries); each place is assigned to the precinct containing it and counted again if within 1 km of the station.
- **Municipality.** From the precinct file's local municipality code; for stations without a boundary, from the IEC ward id (whose first five digits encode the municipality).
- **Maps.** One `areas.geojson` (polygons plus the figures maps colour by) serves both the national explore map and each profile map. Choropleths use one-hue ramps in fixed fifths; safety keeps the tier colours.
- Every new source is optional: the pipeline and site build without it, and the page says when a figure arrives with the next refresh.

## December 2026 fixes after the five-critic review

- **Smoothing.** The Poisson-lognormal posterior is integrated with *adaptive* Gauss-Hermite quadrature: the 40 nodes are centred on each area's posterior mode and scaled by its posterior spread. Fixed nodes snapped large areas' rates to a grid, up to about 20% off their own rate. A test keeps every area with 200+ cases within 3% of its raw rate.
- **Actual against expected.** Only gaps that survive the Benjamini-Hochberg correction are "well above/below". Large gaps that do not are shown as "higher (or lower), but not unusual for the model", never "in line": the model's spread is wide.
- **Renames.** A station missing from a release is never folded into a station that already exists; a rename also needs 50 equal non-zero counts.
- **Windows.** Year-to-date and 12-month changes use only months that at least 98% of stations report, and only stations that have every month in both periods. `zastats check` fails on a recent month with thin coverage.
- **Openings.** `pipeline/curated/precinct_openings.csv` lists precincts carved out part-way through a year that the automatic detection misses (Sonskyn from Bloemspruit, Sunrise View from Thabong). Areas whose boundaries changed in the last two years show no 12-month or year-to-date change.
- **Station points.** `zastats check` fails when a station's point sits inside a precinct of another SAPS district (Sunrise View was in Pretoria, Majola in Gqeberha; both are now blank until a correct point is found).
- **Places.** A place outline that spills over several precincts is listed only in the one holding its centre. `pipeline/curated/places.csv` adds well-known suburbs OpenStreetMap misplaces (Houghton). Search prefers metro areas when several areas share a suburb name.
- **Contract.** `site/tests/contract.test.ts` fails when the pipeline adds or drops a field (refresh `site/tests/data-shape.json` deliberately), and `site/scripts/check-html.mjs` fails CI when any page prints NaN, undefined, null or an empty percentage.

## Sprint 2: follow-ups, suburb pilot, agent pack (December 2026)

- **"About the SA rate" covers half of rated areas (548 of 1,101): kept.** The band spans a composite of 0.43 to 1.25 (p10 0.68, median 0.90); 150 areas sit in it because a crime they show is at 1.25x or more, which may not read "below". Splitting it would need the composite as a number, which the ruling forbids, or words that contradict a printed ratio. The differences it groups are shown on every About tile: the per-crime ratios, the national percentile and the city position (Tshwane: 24 of 36 metro areas are About, separated by "In Pretoria: better/worse than N%"). `tests/sprint2.test.ts` fails if an About tile lacks those lines, or if About passes 60% of rated areas.
- **Suburb pilot pages are self-canonical, indexable and in the sitemap.** Canonicalising them to the precinct page, or noindexing them, would make the pilot unmeasurable against matched area pages once Search Console exists. The doorway risk is met instead by the cap (at most 50, one per precinct), a mechanical choice rule (`pipeline/zastats/pilots.py`, `/about/#suburb-pilot`) and the rule that a page exists only with facts of the suburb's own (its position, nearest stations, schools and everyday places). Scale-up waits for the Search Console comparison.
- **Agent branding is local-only and gated.** Details never leave the browser (localStorage, no form, no request); the footer wording is fixed; branding builds only when every truth gate passes (`lib/branding.ts`, published as `branding.json`). No analytics and no sign-up were added: the owner has named no domain, sign-up provider or POPIA responsible party.

## Sprint 2, round 2: the Red Team's PR review (December 2026)

- **One set of truth gates.** Every Sprint 1 and Sprint 2 gate is a function in `site/src/lib/truthgates.ts`. `tests/gates.test.ts` runs each one; the build runs the same functions to decide agent branding (`lib/branding.ts`), so the switch and CI cannot drift apart. `tests/killswitch.test.ts` reintroduces each gate's regression and checks branding goes off; `tests/killswitch-verdict.test.ts` applies the Red Team's own "break-ins are high" mutation to the verdict module. Both deploy paths, including a manual run, now run the site tests and the pipeline gates before building, and check-release fails a workflow that publishes the site without them.
- **"About the SA rate" must lead with a high figure.** Where an About reading shows murder at 1,5x or more, or any crime at 2x or more, the word reads "About the SA rate, but murder 2,1x" everywhere the word appears (206 of 548 violent About tiles, 6 break-ins tiles). Murder always carries its ratio, with the count first where cases are few ("murder 8 cases (0,6x)"), so two areas can be compared. The 60% cap is replaced by the gate on what About may contain.
- **Suburb pilot counts places, not listings, and needs clear placement.** The same school in the DBE list and OpenStreetMap, spelt in English and Afrikaans or with DBE shorthand, counts once; entrances and gates are not places; two DBE rows count twice unless their names are identical. A page also needs its precinct to hold the largest share of the ground its named places cover, and names every precinct with 5% or more. With MIN_NAMED unchanged at 4, the pilot went from 28 pages to 19.
- **Agent details are the agent's, and say so.** They print in quotes in a box labelled "Agent's details (unverified)", with za-stats' sentence on its own row. Names and agencies that mention za-stats or the police, give 10111, carry a web address, or claim safe, verified, certified, accredited, official and the like are refused and not stored. Lengths are 40, 40 and 20 characters.

## Visit counts (December 2026)

- **GoatCounter, not Plausible or a home-made counter.** The owner wants free services only and has named no POPIA responsible party, so counting must be cookie-free and keep no personal data. GoatCounter is open source, free for non-commercial sites, sets no cookies and stores no IP addresses (a salted session hash lives at most 8 hours). Plausible's hosted plan is paid, and a counter of our own would need a server and would hold IPs. The unused Plausible option (`PUBLIC_ANALYTICS_DOMAIN`) was replaced by `PUBLIC_GOATCOUNTER_CODE`.
- **The script is served from the site.** `site/public/stats/count.js` is GoatCounter's stable `count.v5.js`, byte for byte (its SHA-384 equals the published SRI hash), so the CSP allows no outside script host; only the count endpoint is added to `connect-src` and `img-src`. Embeds framed on other sites are not counted (count.js skips frames).
- **Counts go to a `visit-stats` branch, hourly.** Committing every hour to `main` would bury its history; a separate branch keeps the report one click away, and pushes made with the default token start no workflow, so no CI run or deploy follows. Only aggregates (per hour, day, page, referrer, country) are written, and only when a count changed.
