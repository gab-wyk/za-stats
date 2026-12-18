"""Shared helpers for reading the Electoral Commission (IEC) results site.

The only election data on the site are the ward files made by ``zastats wards`` (pin pages)
and the precinct summaries ``zastats precinct-votes`` makes from those same files.

results.elections.org.za is not reachable from cloud sessions, but is from GitHub runners.
"""

from __future__ import annotations

BASE = "https://results.elections.org.za"
# File names on the IEC site (its old province codes), as its downloads page links them.
PROVINCES = {
    "Eastern Cape": ["EC"],
    "Free State": ["FS"],
    "Gauteng": ["GP"],
    "KwaZulu-Natal": ["KN"],
    "Limpopo": ["NP"],
    "Mpumalanga": ["MP"],
    "North West": ["NW"],
    "Northern Cape": ["NC"],
    "Western Cape": ["WP"],
}
USER_AGENT = "za-stats-data-pipeline (+https://github.com/gab-wyk/za-stats)"


def csv_url(event: int, code: str) -> str:
    from urllib.parse import quote

    return f"{BASE}/home/LGEPublicReports/{event}/Downloadable%20Party%20Results/{quote(code)}.csv"


def ward_map_url(year: int) -> str:
    return f"{BASE}/ElectionMap/MapData/{year}/nationalWard.js"


def _get(url: str, timeout: int = 900, tries: int = 3) -> bytes:  # pragma: no cover - network
    """The IEC server is slow at times (minutes for one file): wait long and retry."""
    import time

    import requests

    for attempt in range(tries):
        t = time.monotonic()
        try:
            r = requests.get(url, timeout=(20, timeout), headers={"User-Agent": USER_AGENT})
            r.raise_for_status()
            break
        except requests.HTTPError:
            raise
        except requests.RequestException as e:
            print(f"  retry {attempt + 1}: {str(e)[:120]}", flush=True)
            if attempt == tries - 1:
                raise
            time.sleep(10)
    print(f"  {len(r.content) / 1e6:.1f} MB in {time.monotonic() - t:.0f}s  {url}", flush=True)
    return r.content
