"""Which municipality each station is in, and how its finances were audited.

The municipality comes from the station's IEC ward (data/canonical/electoral.csv).
Municipal Demarcation Board ward ids encode it: the first five digits are the
province digit, the district number and the local municipality number, e.g.
``10204001`` is ward 1 of WC024 (Stellenbosch). Metros use fixed prefixes.

Audit outcomes come from National Treasury's Municipal Money API
(municipaldata.treasury.gov.za), cube ``audit_opinions``: one opinion per
municipality per financial year, issued by the Auditor-General.

Writes ``data/canonical/municipal_audit.csv`` (code, name, year, opinion_code,
opinion_label, report_url).
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pandas as pd

API = "https://municipaldata.treasury.gov.za/api/cubes/audit_opinions/facts"
YEARS_KEPT = 5
USER_AGENT = "za-stats-data-pipeline (+https://github.com/gab-wyk/za-stats)"

PROVINCE_LETTERS = {"1": "WC", "2": "EC", "3": "NC", "4": "FS", "5": "KZN", "6": "NW", "7": "GT", "8": "MP", "9": "LIM"}
METRO_PREFIXES = {
    "19100": "CPT",
    "29200": "BUF",
    "29300": "NMA",
    "49400": "MAN",
    "59500": "ETH",
    "79700": "EKU",
    "79800": "JHB",
    "79900": "TSH",
}

METRO_NAMES = {
    "CPT": "City of Cape Town",
    "BUF": "Buffalo City",
    "NMA": "Nelson Mandela Bay",
    "MAN": "Mangaung",
    "ETH": "eThekwini",
    "EKU": "City of Ekurhuleni",
    "JHB": "City of Johannesburg",
    "TSH": "City of Tshwane",
}

# Fallback labels for Auditor-General outcome codes, used when the API gives none.
OPINIONS = {
    "unqualified_emphasis_of_matter": "Unqualified with findings",
    "unqualified": "Clean audit",
    "qualified": "Qualified",
    "adverse": "Adverse",
    "disclaimer": "Disclaimer",
    "outstanding": "Outstanding",
}


# Municipal Money's labels -> plain language, best to worst.
PLAIN_LABELS = {
    "Unqualified - No findings": "Clean audit",
    "Unqualified - Emphasis of Matter items": "Unqualified, with findings",
    "Qualified": "Qualified",
    "Adverse opinion": "Adverse",
    "Disclaimer of opinion": "Disclaimer",
    "Outstanding": "Not submitted in time",
}


def plain_label(label: str) -> str:
    return PLAIN_LABELS.get(str(label).strip(), str(label))


def municipality_code(ward_id: int | str) -> str | None:
    """MDB municipality code for an 8-digit ward id: 10204001 -> 'WC024'."""
    w = str(ward_id).strip()
    if not (w.isdigit() and len(w) == 8):
        return None
    prefix = w[:5]
    if prefix in METRO_PREFIXES:
        return METRO_PREFIXES[prefix]
    letters = PROVINCE_LETTERS.get(w[0])
    if letters is None or w[3] != "0":
        return None
    return f"{letters}{w[1:3]}{w[4]}"


def station_municipalities(electoral: pd.DataFrame) -> pd.DataFrame:
    latest = electoral.sort_values("year").groupby("station_id").tail(1)
    codes = latest.assign(code=latest["ward_id"].map(municipality_code))
    return codes.dropna(subset=["code"])[["station_id", "code"]].reset_index(drop=True)


def parse(rows: list[dict[str, Any]]) -> pd.DataFrame:
    out = []
    for r in rows:
        code = r.get("demarcation.code")
        year = r.get("financial_year_end.year")
        if not code or year is None:
            continue
        out.append(
            {
                "code": code,
                "name": r.get("demarcation.label") or code,
                "year": int(year),
                "opinion_code": r.get("opinion.code"),
                "opinion_label": r.get("opinion.label") or OPINIONS.get(str(r.get("opinion.code")), ""),
                "report_url": r.get("opinion.report_url") or "",
            }
        )
    df = pd.DataFrame(out, columns=["code", "name", "year", "opinion_code", "opinion_label", "report_url"])
    if df.empty:
        return df
    df = df.sort_values(["code", "year"]).drop_duplicates(["code", "year"], keep="last")
    return df.groupby("code").tail(YEARS_KEPT).reset_index(drop=True)


def fetch() -> list[dict[str, Any]]:  # pragma: no cover - network
    import requests

    rows: list[dict[str, Any]] = []
    page = 1
    while True:
        r = requests.get(
            API,
            params={"pagesize": 10000, "page": page},
            timeout=120,
            headers={"User-Agent": USER_AGENT, "Accept": "application/json"},
        )
        r.raise_for_status()
        body = r.json()
        got = body.get("data", [])
        rows += got
        if not got or len(rows) >= int(body.get("total_fact_count", len(rows))):
            return rows
        page += 1


def run(canonical_dir: Path) -> dict[str, Any]:  # pragma: no cover - network
    table = parse(fetch())
    if table.empty:
        raise RuntimeError("Municipal Money returned no audit opinions")
    table.to_csv(canonical_dir / "municipal_audit.csv", index=False)
    return {"municipalities": table["code"].nunique(), "latest_year": int(table["year"].max())}
