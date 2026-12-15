"""Census 2022 household services, housing and education per municipality.

Stats SA publishes these below province level only per municipality, in the
Census 2022 Municipal factsheet (PDF). Each table row is ``CODE : Name`` (metros
by name only) followed by the 2011 and 2022 values.

Writes ``data/canonical/census_muni.csv`` (code plus one column per measure,
2022 values, with the 2011 value alongside where the factsheet gives it).
"""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any

import pandas as pd

URL = "https://census.statssa.gov.za/assets/documents/2022/Census_2022_Municipal_factsheet-Web.pdf"
USER_AGENT = "za-stats-data-pipeline (+https://github.com/gab-wyk/za-stats)"

# Sections of the factsheet: 0-based page range and the measures in each row, in order.
SECTIONS: list[dict[str, Any]] = [
    {
        "pages": range(12, 20),
        "fields": [
            "ecd_0_4",
            "attend_5_24_2011",
            "attend_5_24",
            "no_schooling_2011",
            "no_schooling",
            "matric_2011",
            "matric",
            "higher_2011",
            "higher",
        ],
    },
    {
        "pages": range(19, 28),
        "fields": [
            "hh_size_2011",
            "hh_size",
            "female_head_2011",
            "female_head",
            "formal_dwelling_2011",
            "formal_dwelling",
        ],
    },
    {
        "pages": range(27, 35),
        "fields": [
            "flush_toilet_2011",
            "flush_toilet",
            "piped_water_2011",
            "piped_water",
            "refuse_weekly_2011",
            "refuse_weekly",
            "electricity_2011",
            "electricity",
        ],
    },
]

METROS = {
    "city of cape town": "CPT",
    "buffalo city": "BUF",
    "nelson mandela bay": "NMA",
    "mangaung": "MAN",
    "ethekwini": "ETH",
    "city of ekurhuleni": "EKU",
    "ekurhuleni": "EKU",
    "city of johannesburg": "JHB",
    "city of tshwane": "TSH",
}

CODE = re.compile(r"^([A-Z]{2,3}\d{3})\s*:\s*(.+)$")
VALUE = re.compile(r"^-?\d+(?:,\d+)?$|^-$|^n/?a$", re.IGNORECASE)


def _value(tok: str) -> float | None:
    if tok in ("-",) or tok.lower() in ("na", "n/a"):
        return None
    return float(tok.replace(",", "."))


def parse_line(line: str, n: int) -> tuple[str, str, list[float | None]] | None:
    """(code, name, values) for a table row with ``n`` values, else None."""
    toks = line.strip().split()
    if len(toks) <= n:
        return None
    tail = toks[-n:]
    if not all(VALUE.match(t) for t in tail) or VALUE.match(toks[-n - 1]):
        return None
    label = " ".join(toks[:-n]).strip()
    m = CODE.match(label)
    if m:
        code, name = m.group(1), m.group(2).strip()
    else:
        code = METROS.get(label.lower())
        if code is None:
            return None
        name = label
    return code, name, [_value(t) for t in tail]


def parse_pages(pages: list[str]) -> pd.DataFrame:
    """One row per municipality from the factsheet's page texts (0-based list)."""
    rows: dict[str, dict[str, Any]] = {}
    for sec in SECTIONS:
        n = len(sec["fields"])
        for i in sec["pages"]:
            if i >= len(pages):
                continue
            for line in pages[i].splitlines():
                got = parse_line(line, n)
                if not got:
                    continue
                code, name, vals = got
                row = rows.setdefault(code, {"code": code, "name": name})
                for f, v in zip(sec["fields"], vals, strict=True):
                    row.setdefault(f, v)
    cols = ["code", "name"] + [f for s in SECTIONS for f in s["fields"]]
    df = pd.DataFrame(list(rows.values()))
    for c in cols:
        if c not in df:
            df[c] = None
    return df[cols].sort_values("code").reset_index(drop=True)


def run(canonical_dir: Path, raw_dir: Path) -> dict[str, Any]:  # pragma: no cover - network
    import pdfplumber
    import requests

    raw_dir.mkdir(parents=True, exist_ok=True)
    pdf_path = raw_dir / "census_2022_municipal_factsheet.pdf"
    if not pdf_path.exists():
        r = requests.get(URL, timeout=300, headers={"User-Agent": USER_AGENT})
        r.raise_for_status()
        pdf_path.write_bytes(r.content)
    with pdfplumber.open(pdf_path) as pdf:
        pages = [p.extract_text() or "" for p in pdf.pages]
    df = parse_pages(pages)
    df.to_csv(canonical_dir / "census_muni.csv", index=False)
    filled = {f: int(df[f].notna().sum()) for f in ("matric", "formal_dwelling", "piped_water", "electricity")}
    return {"municipalities": len(df), "filled": filled}
