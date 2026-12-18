"""Sewage treatment scores per municipality: the 2025 Green Drop report.

The Department of Water and Sanitation audits every water services authority
(WSA: the metro, local or district municipality that runs the sewage works).
The 2025 Green Drop report (released March 2026) covers the 2023/24 audit year
and gives each WSA one Green Drop score out of 100%, built from the scores of
its wastewater systems (90%+ earns a Green Drop certificate, under 31% is a
critical state). The next full audit is due in 2027.

Each province's chapter opens with a summary table: WSA name, then its 2013,
2021 and 2024 scores, the last with a trend arrow. Names can wrap over two
lines and a missing year is left blank, both handled by ``parse``.

DWS's site refuses connections from outside South Africa, so GitHub cannot fetch
the report: the step tries DWS and the Internet Archive, else reads a copy
downloaded by hand (``--pdf``), else keeps the table it already has.

An area takes the score of its own local municipality when that municipality is
the WSA, else of its district, as for the Blue Drop.

Writes ``data/canonical/sewage_quality.csv`` (one row per WSA, with municipality code).
"""

from __future__ import annotations

import re
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pandas as pd

from .water_quality import match_codes

YEAR = 2025  # report year
AUDIT = "2023/24"  # financial year the report audits
REPORT = "https://ws.dws.gov.za/IRIS/releases/WEB_GD_Nat_2025.pdf"
MIRRORS = [REPORT, "https://web.archive.org/web/2026id_/" + REPORT]
PROVINCES = {
    "Eastern Cape": "EC",
    "Free State": "FS",
    "Gauteng": "GP",
    "KwaZulu Natal": "KZN",
    "Limpopo": "LP",
    "Mpumalanga": "MP",
    "North West": "NW",
    "Northern Cape": "NC",
    "Western Cape": "WC",
}

_CELL = r"(?:\d+(?:\.\d+)?%|-|n/?a|N/?A|NA)"
_NAME = r"[A-Za-z!][A-Za-z.'’!/\- ()&*]+?"
# A row: name, one or two earlier scores, then the 2024 score with its trend arrow.
FULL = re.compile(rf"^\s{{0,3}}({_NAME})\s{{2,}}((?:{_CELL}\s+){{1,2}})(\d+(?:\.\d+)?)%\s*[↑↓→]")
# The same row when the name wrapped onto the lines above and below.
BARE = re.compile(rf"^\s{{8,}}((?:{_CELL}\s+){{1,2}})(\d+(?:\.\d+)?)%\s*[↑↓→]")
FRAGMENT = re.compile(rf"^\s{{0,3}}({_NAME})(?:\s{{2,}}|\s*$)")


def _pct(cell: str) -> float | None:
    m = re.match(r"(\d+(?:\.\d+)?)%", cell)
    return float(m.group(1)) if m else None


def _earlier(cells: str) -> tuple[float | None, float | None]:
    """The 2013 and 2021 scores; a row with one earlier cell has no 2013 score."""
    parts = cells.split()
    parts = [""] * (2 - len(parts)) + parts
    return _pct(parts[0]), _pct(parts[1])


def _clean(name: str) -> str:
    name = re.sub(r"\s+", " ", name.replace("*", "")).strip()
    return name.replace("/ ", "/")


def parse(text: str) -> pd.DataFrame:
    """WSA scores from the report's layout text (``pdftotext -layout``)."""
    lines = text.split("\n")
    rows = []
    for i, line in enumerate(lines):
        s = line.strip()
        if not (s.startswith("Table") and "Green Drop Audit Results Summary" in s) or "...." in s:
            continue
        province = next((p for p in PROVINCES if p in s), None)
        if not province:
            continue  # national, public works and private tables
        j = i + 1
        while j < len(lines) and "Totals" not in lines[j]:
            row = lines[j]
            if m := FULL.match(row):
                name, cells, score = m.group(1), m.group(2), m.group(3)
            elif b := BARE.match(row):
                above, below = FRAGMENT.match(lines[j - 1]), FRAGMENT.match(lines[j + 1])
                name = " ".join(f.group(1) for f in (above, below) if f)
                cells, score = b.group(1), b.group(2)
            else:
                j += 1
                continue
            gd_2013, gd_2021 = _earlier(cells)
            rows.append(
                {
                    "wsa": _clean(name),
                    "province": PROVINCES[province],
                    "green_2024": float(score),
                    "green_2021": gd_2021,
                    "green_2013": gd_2013,
                }
            )
            j += 1
    return pd.DataFrame(rows, columns=["wsa", "province", "green_2024", "green_2021", "green_2013"])


def fetch_text(raw_dir: Path, pdf: Path | None = None) -> str | None:  # pragma: no cover - network
    import subprocess

    import requests

    dest = pdf or raw_dir / "WEB_GD_Nat_2025.pdf"
    if not dest.exists():
        for url in MIRRORS:
            try:
                r = requests.get(url, timeout=600, headers={"User-Agent": "za-stats data pipeline"})
                if r.ok and r.content[:4] == b"%PDF":
                    raw_dir.mkdir(parents=True, exist_ok=True)
                    dest.write_bytes(r.content)
                    break
            except Exception as exc:  # noqa: BLE001
                print(f"{url}: {exc}")
    if not dest.exists():
        return None
    return subprocess.run(["pdftotext", "-layout", str(dest), "-"], capture_output=True, text=True, check=True).stdout


def run(canonical_dir: Path, raw_dir: Path, pdf: Path | None = None) -> dict[str, Any]:  # pragma: no cover - network
    out = canonical_dir / "sewage_quality.csv"
    text = fetch_text(raw_dir, pdf)
    if text is None:
        if out.exists():
            print("Green Drop report not reachable (DWS refuses foreign connections); keeping the current table.")
            return {"kept": len(pd.read_csv(out))}
        raise RuntimeError("Green Drop report not downloadable: pass --pdf with a copy from ws.dws.gov.za")
    wsas = parse(text)
    if len(wsas) < 140:
        raise RuntimeError(f"only {len(wsas)} WSAs read from the Green Drop report: layout changed?")
    munis = pd.read_csv(canonical_dir / "municipal_audit.csv")[["code", "name"]].drop_duplicates("code")
    wsas["code"] = match_codes(wsas, munis)
    wsas["year"] = YEAR
    wsas["audit"] = AUDIT
    wsas["fetched"] = datetime.now(UTC).date().isoformat()
    wsas.to_csv(out, index=False)
    return {
        "wsas": len(wsas),
        "matched": int(wsas["code"].notna().sum()),
        "unmatched": wsas.loc[wsas["code"].isna(), "wsa"].tolist(),
    }
