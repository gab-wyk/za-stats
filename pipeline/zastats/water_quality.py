"""Drinking-water management scores per municipality: the Blue Drop audit.

The Department of Water and Sanitation audits every water services authority
(WSA: the metro, local or district municipality that runs the water) and each
of its water supply systems. The 2023 full Blue Drop report scores each WSA and
system out of 100% (95%+ earns Blue Drop certification, under 31% is critical)
and gives a risk rating (BDRR, % of the worst case: higher is riskier).

DWS's own site refuses automated downloads (HTTP 403, also from GitHub), so the
national report is fetched from its copy in the Internet Archive. The text is
read with poppler's ``pdftotext -layout``; each WSA's chapter starts with a
"Municipal Blue Drop Score" block, followed by tables of systems.

An area takes the score of its own local municipality when that municipality is
the WSA, else of its district (in most districts outside the big towns the
district runs the water).

The Green Drop (sewage) scores come from their own report: see ``green_drop``.

Writes ``data/canonical/water_quality.csv`` (one row per WSA, with municipality
code) and ``data/canonical/water_systems.csv`` (one row per supply system).
"""

from __future__ import annotations

import re
import unicodedata
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pandas as pd

YEAR = 2023
REPORT = "https://ws.dws.gov.za/iris/releases/BDN_2023_Report.pdf"
MIRRORS = [REPORT, "https://web.archive.org/web/2025id_/" + REPORT]

HEADER = re.compile(r"^\s*\d{1,2}\.\d{1,2}\s+(.+?)\s*$")
SCORE = re.compile(r"Blue Drop Score\s+(\d{4})\s+%\s+(.*)$")
BDRR = re.compile(r"BDRR\s+(\d{4})\s+%\s+(.*)$")
VALUE = re.compile(r"(\d+(?:\.\d+)?)%|\b(NI|NA|N/A)\b|(?<!\w)-(?!\w)")


def _values(text: str) -> list[float | None]:
    out: list[float | None] = []
    for m in VALUE.finditer(text):
        out.append(float(m.group(1)) if m.group(1) else None)
    return out


def norm(name: str) -> str:
    """Municipality name without accents, punctuation or the kind of municipality."""
    n = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower()
    n = re.sub(r"[^a-z0-9 ]", " ", n)
    n = re.sub(r"\b(metropolitan|metro|district|local|municipality|municipal|city of|city|of|the|dm|lm|mm)\b", " ", n)
    return " ".join(n.split())


def parse(text: str) -> tuple[pd.DataFrame, pd.DataFrame]:
    """WSA scores and per-system scores from the report's layout text."""
    lines = text.splitlines()
    wsas: list[dict[str, Any]] = []
    systems: list[dict[str, Any]] = []
    starts = [i for i, ln in enumerate(lines) if ln.strip() == "Municipal Blue Drop Score"]
    for k, i in enumerate(starts):
        name = None
        for j in range(i - 1, max(i - 6, 0), -1):
            m = HEADER.match(lines[j])
            if m and not lines[j].strip().lower().startswith("table"):
                name = m.group(1)
                break
        if not name:
            continue
        end = starts[k + 1] if k + 1 < len(starts) else min(len(lines), i + 400)
        row: dict[str, Any] = {"wsa": name}
        for ln in lines[i + 1 : i + 6]:
            m = SCORE.search(ln)
            if m:
                v = _values(m.group(2))
                row[f"blue_{m.group(1)}"] = v[0] if v else None
        wsas.append(row)
        # System tables: a row of names, then "Key Performance Area", then score rows.
        for j in range(i + 1, end):
            if not lines[j].lstrip().startswith("Key Performance Area"):
                continue
            head = next((lines[h] for h in range(j - 1, max(j - 4, i), -1) if lines[h].strip()), "")
            names = [n.strip() for n in re.split(r"\s{2,}", head.strip()) if n.strip()]
            score, risk = None, None
            for h in range(j + 1, min(j + 40, end)):
                m = SCORE.search(lines[h])
                if m and m.group(1) == str(YEAR) and score is None:
                    score = _values(m.group(2))
                m = BDRR.search(lines[h])
                if m and m.group(1) == str(YEAR) and risk is None:
                    risk = _values(m.group(2))
                if lines[h].lstrip().startswith("Key Performance Area"):
                    break
            if score and len(score) == len(names):
                for idx, sys_name in enumerate(names):
                    systems.append(
                        {
                            "wsa": name,
                            "system": sys_name,
                            "blue": score[idx],
                            "bdrr": risk[idx] if risk and len(risk) == len(names) else None,
                        }
                    )
    return pd.DataFrame(wsas), pd.DataFrame(systems, columns=["wsa", "system", "blue", "bdrr"])


# WSA names in the report that differ from Municipal Money's (normalised name -> code).
# Emalahleni and Pixley ka Seme appear only in the Mpumalanga chapter.
ALIASES = {
    "blue crane": "EC102",
    "koukamma": "EC109",
    "or tambo": "DC15",
    "sunday river valley": "EC106",
    "greater sekhukhune": "DC47",
    "chief albert luthuli": "MP301",
    "dr js moroka": "MP316",
    "emalahleni": "MP312",
    "mbombela": "MP326",
    "pixley ka seme": "MP304",
    "dr ruth segomotsi": "DC39",
    "jb marks": "NW405",
    "kgetlengriver": "NW374",
    "berg river": "WC013",
    "bitou west": "WC047",
    # spellings in the 2025 Green Drop report
    "amatole": "DC12",
    "nelson mandela": "NMA",
    "sunday s river valley": "EC106",
    "modimolle mookgophong": "LIM368",
    "thembisile": "MP315",
    "dr ruth s mompati": "DC39",
    "sol plaatjie": "NC091",
}


def district_of(code: str) -> str | None:
    """District code of a local municipality code: WC024 -> DC2, KZN225 -> DC22, EC441 -> DC44."""
    m = re.match(r"^([A-Z]+)(\d{3})$", code)
    return f"DC{int(m.group(2)[:2])}" if m else None


def match_codes(wsas: pd.DataFrame, munis: pd.DataFrame) -> pd.Series:
    """Municipality code for each WSA, by normalised name (None when no single match)."""
    by_name: dict[str, set[str]] = {}
    for r in munis.itertuples(index=False):
        by_name.setdefault(norm(str(r.name)), set()).add(str(r.code))
    kinds = {"district": "DC", "metropolitan": "", "local": ""}
    out = []
    for w in wsas["wsa"]:
        key = norm(w)
        if key in ALIASES:
            out.append(ALIASES[key])
            continue
        codes = by_name.get(key, set())
        if len(codes) > 1:
            want = next((v for k, v in kinds.items() if k in w.lower()), "")
            codes = {c for c in codes if c.startswith("DC") == (want == "DC")}
        out.append(next(iter(codes)) if len(codes) == 1 else None)
    return pd.Series(out, index=wsas.index)


def fetch_text(raw_dir: Path) -> str:  # pragma: no cover - network
    import subprocess

    import requests

    dest = raw_dir / "BDN_2023_Report.pdf"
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
        raise RuntimeError("Blue Drop report not downloadable")
    return subprocess.run(["pdftotext", "-layout", str(dest), "-"], capture_output=True, text=True, check=True).stdout


def run(canonical_dir: Path, raw_dir: Path) -> dict[str, Any]:  # pragma: no cover - network
    wsas, systems = parse(fetch_text(raw_dir))
    munis = pd.read_csv(canonical_dir / "municipal_audit.csv")[["code", "name"]].drop_duplicates("code")
    wsas["code"] = match_codes(wsas, munis)
    wsas["year"] = YEAR
    wsas["fetched"] = datetime.now(UTC).date().isoformat()
    systems = systems.merge(wsas[["wsa", "code"]], on="wsa", how="left")
    wsas.to_csv(canonical_dir / "water_quality.csv", index=False)
    systems.to_csv(canonical_dir / "water_systems.csv", index=False)
    return {
        "wsas": len(wsas),
        "matched": int(wsas["code"].notna().sum()),
        "unmatched": wsas.loc[wsas["code"].isna(), "wsa"].tolist(),
        "systems": len(systems),
    }
