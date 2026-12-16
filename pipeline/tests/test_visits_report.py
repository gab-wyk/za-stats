"""The hourly visit report (scripts/visits_report.py), run against a fake GoatCounter API."""

from __future__ import annotations

import csv
import importlib.util
import json
import sys
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import pytest

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "visits_report.py"
ZONE = ZoneInfo("Africa/Johannesburg")


def load():
    spec = importlib.util.spec_from_file_location("visits_report", SCRIPT)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def fake_api(days: dict[str, list[int]], calls: list[tuple[str, dict]]):
    def get(self, path, **params):
        calls.append((path, params))
        if path == "/stats/total":
            stats = [{"day": d, "hourly": h, "daily": sum(h)} for d, h in sorted(days.items())]
            return {"total": sum(s["daily"] for s in stats), "total_events": 0, "stats": stats}
        if path == "/stats/hits":
            return {
                "hits": [
                    {"path": "/za-stats/", "title": "za-stats", "count": 12, "event": False},
                    {"path": "/za-stats/area/sea-point/", "title": "Sea Point", "count": 30, "event": False},
                    {"path": "share-click", "title": "", "count": 4, "event": True},
                ],
                "total": 46,
                "more": False,
            }
        if path == "/stats/toprefs":
            return {"stats": [{"name": "Google", "count": 20}, {"name": "", "count": 9}], "more": False}
        if path == "/stats/locations":
            return {"stats": [{"name": "South Africa", "count": 40}], "more": False}
        raise AssertionError(path)

    return get


def run(mod, monkeypatch, out: Path, days, calls):
    monkeypatch.setattr(mod.GoatCounter, "get", fake_api(days, calls))
    monkeypatch.setenv("GOATCOUNTER_CODE", "za-stats")
    monkeypatch.setenv("GOATCOUNTER_TOKEN", "t")
    monkeypatch.setattr(sys, "argv", ["visits_report.py", "--out", str(out)])
    assert mod.main() == 0


def rows(path: Path) -> list[dict[str, str]]:
    with path.open(newline="") as f:
        return list(csv.DictReader(f))


def test_report_files_and_merge(tmp_path, monkeypatch):
    mod = load()
    today = datetime.now(ZONE).date()
    yday = (today - timedelta(days=1)).isoformat()
    old = (today - timedelta(days=10)).isoformat()
    out = tmp_path / "visits"

    calls: list = []
    quiet = (today - timedelta(days=12)).isoformat()  # before the counter went live
    first = {quiet: [0] * 24, old: [1] * 24, yday: [2] * 24, today.isoformat(): [3] * 24}
    run(mod, monkeypatch, out, first, calls)
    # First run backfills a month, starting at local midnight.
    start = datetime.strptime(calls[0][1]["start"], "%Y-%m-%dT%H:%M:%SZ")
    assert start.hour == 22 and calls[0][1]["start"] < f"{today - timedelta(days=29)}"

    daily = {r["date"]: int(r["visits"]) for r in rows(out / "daily.csv")}
    assert daily == {quiet: 0, old: 24, yday: 48, today.isoformat(): 72}
    hours = [r["hour"] for r in rows(out / "hourly.csv")]
    assert hours == sorted(hours)
    # Hours later than now are not written as zeros.
    assert max(hours) <= datetime.now(ZONE).strftime("%Y-%m-%dT%H:00")

    # A later run re-reads recent days only, replaces them, and keeps older history.
    calls.clear()
    run(mod, monkeypatch, out, {yday: [5] * 24}, calls)
    assert calls[0][1]["start"] > f"{today - timedelta(days=4)}"
    daily = {r["date"]: int(r["visits"]) for r in rows(out / "daily.csv")}
    assert daily[old] == 24 and daily[yday] == 120

    pages = rows(out / "pages-30d.csv")
    assert [p["path"] for p in pages] == ["/za-stats/area/sea-point/", "/za-stats/"]  # events left out
    assert rows(out / "referrers-30d.csv")[1]["referrer"] == "(direct or unknown)"

    summary = json.loads((out / "summary.json").read_text())
    assert summary["visits"]["last_7_days"] == 120 + 72
    assert summary["visits"]["since_counting_began"] == 24 + 120 + 72
    assert summary["counting_began"] == old
    readme = (out / "README.md").read_text()
    assert "| Last 30 days | 216 |" in readme and "Sea Point" not in readme  # paths, not titles


def test_rejects_bad_site_code():
    mod = load()
    with pytest.raises(SystemExit):
        mod.GoatCounter("https://evil.example/x", "t")
