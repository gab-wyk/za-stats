"""Write the site's visit counts from GoatCounter into a folder of CSV, JSON and Markdown files.

Run hourly by .github/workflows/visits.yml, which commits the folder to the `visit-stats` branch.
Standard library only, so the workflow needs no install step.

Environment:
  GOATCOUNTER_CODE   the GoatCounter site code, e.g. "za-stats" for https://za-stats.goatcounter.com
  GOATCOUNTER_TOKEN  an API token with the "Read statistics" permission
  VISITS_TZ          the time zone set on the GoatCounter account (default Africa/Johannesburg); days and
                     hours come back in that zone, so the two must match

Files written to --out (default: visits/):
  hourly.csv           visits per hour, local time (VISITS_TZ)
  daily.csv            visits per day, local time
  pages-30d.csv        visits per page over the last 30 days
  referrers-30d.csv    where visits came from over the last 30 days
  countries-30d.csv    visits per country over the last 30 days
  summary.json         the totals the README shows, for scripts
  README.md            a short human-readable report

GoatCounter counts a "visit" once per page per visitor session (at most 8 hours), with no cookies and no
stored IP address. Only these aggregate counts ever leave GoatCounter.
"""

from __future__ import annotations

import argparse
import csv
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

API = "https://{code}.goatcounter.com/api/v0"
BACKFILL_DAYS = 30  # first run, when hourly.csv does not exist yet
REFRESH_DAYS = 2  # every run re-reads today and the two days before, so late counts are corrected
WINDOW_DAYS = 30  # pages, referrers and countries


class GoatCounter:
    def __init__(self, code: str, token: str) -> None:
        if not re.fullmatch(r"[a-z0-9-]{2,50}", code):
            raise SystemExit(f'GOATCOUNTER_CODE must be a site code like "za-stats", got {code!r}')
        self.base = API.format(code=code)
        self.token = token

    def get(self, path: str, **params: object) -> dict:
        query = urllib.parse.urlencode({k: v for k, v in params.items() if v is not None})
        url = f"{self.base}{path}?{query}" if query else f"{self.base}{path}"
        req = urllib.request.Request(
            url,
            headers={
                "Authorization": f"Bearer {self.token}",
                "Content-Type": "application/json",
                "User-Agent": "za-stats-visits-report",
            },
        )
        for attempt in range(5):
            try:
                with urllib.request.urlopen(req, timeout=60) as resp:
                    return json.load(resp)
            except urllib.error.HTTPError as err:
                body = err.read().decode("utf-8", "replace")[:500]
                if err.code == 429 or err.code >= 500:
                    wait = int(err.headers.get("Retry-After") or 0) or 2 ** (attempt + 1)
                    print(f"GoatCounter {err.code} on {path}; retrying in {wait}s", file=sys.stderr)
                    time.sleep(min(wait, 60))
                    continue
                if err.code in (401, 403):
                    raise SystemExit(
                        f"GoatCounter refused the token ({err.code}) on {path}: {body}\n"
                        "Check GOATCOUNTER_TOKEN has the 'Read statistics' permission."
                    ) from None
                raise SystemExit(f"GoatCounter {err.code} on {path}: {body}") from None
            except urllib.error.URLError as err:
                wait = 2 ** (attempt + 1)
                print(f"GoatCounter unreachable ({err.reason}); retrying in {wait}s", file=sys.stderr)
                time.sleep(wait)
        raise SystemExit(f"GoatCounter did not answer {path} after 5 tries")


def iso(dt: datetime) -> str:
    return dt.strftime("%Y-%m-%dT%H:%M:%SZ")


def read_csv(path: Path) -> list[dict[str, str]]:
    if not path.exists():
        return []
    with path.open(newline="", encoding="utf-8") as f:
        return list(csv.DictReader(f))


def write_csv(path: Path, header: list[str], rows: list[list[object]]) -> None:
    with path.open("w", newline="", encoding="utf-8") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow(header)
        w.writerows(rows)


def merge_series(out: Path, stats: list[dict], upto: str) -> tuple[dict[str, int], dict[str, int]]:
    """Merge GoatCounter's per-day stats into hourly.csv and daily.csv; fetched days replace stored ones.

    Hours after `upto` (the current local hour) have not happened yet and are left out.
    """
    hourly = {r["hour"]: int(r["visits"]) for r in read_csv(out / "hourly.csv")}
    daily = {r["date"]: int(r["visits"]) for r in read_csv(out / "daily.csv")}
    for day in stats:
        d = day["day"]
        daily[d] = int(day.get("daily") or 0)
        for h, n in enumerate(day.get("hourly") or []):
            hourly[f"{d}T{h:02d}:00"] = int(n)
    # Keep hours that have a count, plus every hour of the days just fetched (so zeros there are explicit).
    fetched = {day["day"] for day in stats}
    hourly = {k: v for k, v in hourly.items() if (v or k[:10] in fetched) and k <= upto}
    write_csv(out / "hourly.csv", ["hour", "visits"], [[k, hourly[k]] for k in sorted(hourly)])
    write_csv(out / "daily.csv", ["date", "visits"], [[k, daily[k]] for k in sorted(daily)])
    return hourly, daily


def window_sum(daily: dict[str, int], today: date, days: int) -> int:
    first = today - timedelta(days=days - 1)
    return sum(n for d, n in daily.items() if first <= date.fromisoformat(d) <= today)


def table(rows: list[list[object]], header: list[str]) -> str:
    if not rows:
        return "_None yet._\n"
    lines = ["| " + " | ".join(header) + " |", "|" + "---|" * len(header)]
    for r in rows:
        lines.append("| " + " | ".join(str(c).replace("|", "\\|") for c in r) + " |")
    return "\n".join(lines) + "\n"


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--out", type=Path, default=Path("visits"))
    args = ap.parse_args()

    code = os.environ.get("GOATCOUNTER_CODE", "").strip()
    token = os.environ.get("GOATCOUNTER_TOKEN", "").strip()
    if not code or not token:
        raise SystemExit("Set GOATCOUNTER_CODE and GOATCOUNTER_TOKEN.")
    gc = GoatCounter(code, token)
    out: Path = args.out
    out.mkdir(parents=True, exist_ok=True)

    tzname = os.environ.get("VISITS_TZ", "").strip() or "Africa/Johannesburg"
    zone = ZoneInfo(tzname)
    utcnow = datetime.now(UTC)
    local_now = utcnow.astimezone(zone)
    now = utcnow.replace(minute=0, second=0, microsecond=0) + timedelta(hours=1)
    first_run = not (out / "hourly.csv").exists()
    back = BACKFILL_DAYS if first_run else REFRESH_DAYS
    # Start at local midnight, so the oldest day fetched is whole and can replace the stored one.
    local_start = datetime.combine(local_now.date() - timedelta(days=back), datetime.min.time(), zone)
    start = local_start.astimezone(UTC)

    total = gc.get("/stats/total", start=iso(start), end=iso(now))
    hourly, daily = merge_series(out, total.get("stats") or [], upto=local_now.strftime("%Y-%m-%dT%H:00"))

    win_start = datetime.combine(
        local_now.date() - timedelta(days=WINDOW_DAYS - 1), datetime.min.time(), zone
    ).astimezone(UTC)
    pages = gc.get("/stats/hits", start=iso(win_start), end=iso(now), limit=100)
    refs = gc.get("/stats/toprefs", start=iso(win_start), end=iso(now), limit=50)
    countries = gc.get("/stats/locations", start=iso(win_start), end=iso(now), limit=50)

    page_rows = sorted(
        (
            [h.get("path", ""), h.get("title", ""), int(h.get("count") or 0)]
            for h in pages.get("hits") or []
            if not h.get("event")
        ),
        key=lambda r: (-r[2], r[0]),
    )
    ref_rows = [[s.get("name") or "(direct or unknown)", int(s.get("count") or 0)] for s in refs.get("stats") or []]
    country_rows = [[s.get("name") or "(unknown)", int(s.get("count") or 0)] for s in countries.get("stats") or []]
    write_csv(out / "pages-30d.csv", ["path", "title", "visits"], page_rows)
    write_csv(out / "referrers-30d.csv", ["referrer", "visits"], ref_rows)
    write_csv(out / "countries-30d.csv", ["country", "visits"], country_rows)

    today = local_now.date()
    last_hours = sorted(hourly)[-24:]
    summary = {
        "site": f"https://{code}.goatcounter.com",
        "updated_utc": iso(utcnow.replace(microsecond=0)),
        "time_zone": tzname,
        "today": today.isoformat(),
        "visits": {
            "today": daily.get(today.isoformat(), 0),
            "last_7_days": window_sum(daily, today, 7),
            "last_30_days": window_sum(daily, today, 30),
            "since_counting_began": sum(daily.values()),
        },
        # The first day with a visit: the 30-day backfill on the first run is zeros before the counter went live.
        "counting_began": min((d for d, n in daily.items() if n), default=None),
        "top_pages_30d": [{"path": p, "title": t, "visits": n} for p, t, n in page_rows[:10]],
    }
    (out / "summary.json").write_text(json.dumps(summary, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    v = summary["visits"]
    readme = f"""# za-stats visits

Updated every hour from [GoatCounter]({summary["site"]}) by `.github/workflows/visits.yml`.
Last update: {local_now:%Y-%m-%d %H:%M} ({tzname}). Days and hours below are {tzname} time.

A visit is one person opening one page, counted once per 8-hour session. No cookies, no IP addresses,
and nothing here identifies anyone. Browsers that block trackers are not counted, so treat these as a floor.

| | Visits |
|---|---:|
| Today ({summary["today"]}) | {v["today"]:,} |
| Last 7 days | {v["last_7_days"]:,} |
| Last 30 days | {v["last_30_days"]:,} |
| Since counting began ({summary["counting_began"] or "n/a"}) | {v["since_counting_began"]:,} |

## Last 24 hours

{table([[h.replace("T", " "), hourly[h]] for h in last_hours], ["Hour", "Visits"])}
## Top pages, last 30 days

{table([[p, n] for p, _, n in page_rows[:20]], ["Page", "Visits"])}
## Where visits came from, last 30 days

{table(ref_rows[:15], ["Referrer", "Visits"])}
## Countries, last 30 days

{table(country_rows[:10], ["Country", "Visits"])}
Raw data: `hourly.csv`, `daily.csv`, `pages-30d.csv`, `referrers-30d.csv`, `countries-30d.csv`, `summary.json`.
"""
    (out / "README.md").write_text(readme, encoding="utf-8")
    print(json.dumps(summary["visits"]))
    return 0


if __name__ == "__main__":
    sys.exit(main())
