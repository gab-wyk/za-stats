"""Schools in each area, and how their matric classes did.

Two free Department of Basic Education sources:

- the national schools masterlist (EMIS, education.gov.za): every school with
  its sector (public or independent), phase, quintile, no-fee status, learner
  and educator numbers and coordinates;
- the National Senior Certificate school performance report: for every school
  that wrote matric, how many wrote, how many passed and the pass rate, for the
  last three years.

Each school is placed in the area whose official outline contains it.

Writes ``data/canonical/schools.csv`` (one row per open school).
"""

from __future__ import annotations

import json
import re
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pandas as pd

USER_AGENT = "za-stats-data-pipeline (+https://github.com/gab-wyk/za-stats)"
MASTERLIST_URL = (
    "https://www.education.gov.za/LinkClick.aspx?fileticket=cF64WfdfGD0%3d&tabid=466&portalid=0&mid=14616"
    "&forcedownload=true"
)
# The newest National Senior Certificate school performance report (published each January).
NSC_URL = "https://www.education.gov.za/Portals/0/Documents/Reports/2025%20SCHOOL%20PERFORMANCE%20REPORT.pdf"
NSC_YEAR = 2025

COLUMNS = [
    "emis",
    "name",
    "sector",
    "phase",
    "quintile",
    "no_fee",
    "learners",
    "educators",
    "lat",
    "lon",
    "station_id",
    "nsc_wrote",
    "nsc_passed",
    "nsc_pct",
]


def _col(df: pd.DataFrame, *names: str) -> str | None:
    """The first column whose name matches one of ``names`` (case and underscores ignored)."""
    norm = {re.sub(r"[^a-z0-9]", "", str(c).lower()): c for c in df.columns}
    for n in names:
        key = re.sub(r"[^a-z0-9]", "", n.lower())
        if key in norm:
            return norm[key]
    return None


def _learners_col(df: pd.DataFrame) -> str | None:
    cands = sorted(c for c in df.columns if re.fullmatch(r"(?i)learners\s*_?\d{4}", str(c).strip()))
    return cands[-1] if cands else _col(df, "Learners")


def _educators_col(df: pd.DataFrame) -> str | None:
    cands = sorted(c for c in df.columns if re.fullmatch(r"(?i)educators\s*_?\d{4}", str(c).strip()))
    return cands[-1] if cands else _col(df, "Educators")


def phase_of(text: Any) -> str:
    t = str(text or "").upper()
    if "SECONDARY" in t:
        return "secondary"
    if "PRIMARY" in t:
        return "primary"
    if "COMBINED" in t or "INTERMEDIATE" in t:
        return "combined"
    return "other"


def fix_coords(lat: Any, lon: Any) -> tuple[float | None, float | None]:
    """The masterlist sometimes has latitude and longitude the wrong way round."""
    try:
        a, b = float(lat), float(lon)
    except (TypeError, ValueError):
        return None, None
    if -35.5 <= a <= -21.5 and 15.5 <= b <= 33.5:
        return a, b
    if -35.5 <= b <= -21.5 and 15.5 <= a <= 33.5:
        return b, a
    return None, None


# The DBE masterlist arrives with Afrikaans letters mis-decoded: the byte for "Ê" (0xCA) or "Ë" (0xCB) read as
# Shift-JIS half-width katakana, after which title-casing capitalised the next letter ("PrimﾊRe Skool").
MOJIBAKE = {"\uff8a": "ê", "\uff8b": "ë"}
_MOJIBAKE = re.compile("([\uff8a\uff8b])([A-Z]?)")


def fix_mojibake(name: Any) -> Any:
    """'Rusthof PrimﾊRe Skool' -> 'Rusthof Primêre Skool', 'HoﾋRskool' -> 'Hoërskool'. Other values unchanged."""
    if not isinstance(name, str):
        return name
    return _MOJIBAKE.sub(lambda m: MOJIBAKE[m.group(1)] + m.group(2).lower(), name)


def tidy_name(name: Any) -> Any:
    """A title-cased masterlist name put right: Afrikaans letters, and "St David'S" -> "St David's"."""
    fixed = fix_mojibake(name)
    return re.sub(r"(['’])S\b", r"\1s", fixed) if isinstance(fixed, str) else fixed


def parse_masterlist(raw: pd.DataFrame) -> pd.DataFrame:
    """Open schools with clean columns. ``raw`` is the sheet read with ``header=None``."""
    head = next(
        (i for i in range(min(20, len(raw))) if any(str(v).strip().lower() == "natemis" for v in raw.iloc[i])),
        0,
    )
    df = raw.iloc[head + 1 :].copy()
    df.columns = [str(c).strip() for c in raw.iloc[head]]
    emis, name = _col(df, "NatEmis"), _col(df, "Institution_Name", "InstitutionName", "Official_Institution_Name")
    status, sector = _col(df, "Status"), _col(df, "Sector")
    phase, quint, fee = _col(df, "Phase_PED", "Phase"), _col(df, "Quintile"), _col(df, "NoFeeSchool")
    lat, lon = _col(df, "GIS_Lat", "Latitude"), _col(df, "GIS_Long", "Longitude")
    learners, educators = _learners_col(df), _educators_col(df)
    if emis is None or lat is None or lon is None:
        raise ValueError(f"Masterlist columns not recognised: {list(df.columns)[:30]}")
    if status is not None:
        df = df[df[status].astype(str).str.upper().str.startswith("OPEN")]
    coords = [fix_coords(a, b) for a, b in zip(df[lat], df[lon], strict=True)]
    out = pd.DataFrame(
        {
            "emis": pd.to_numeric(df[emis], errors="coerce"),
            "name": df[name].astype(str).str.split().str.join(" ").str.title().map(tidy_name) if name else "",
            "sector": df[sector].astype(str).str.strip().str.lower() if sector else "public",
            "phase": df[phase].map(phase_of) if phase else "other",
            "quintile": pd.to_numeric(df[quint].astype(str).str.extract(r"(\d)")[0], errors="coerce")
            if quint
            else None,
            "no_fee": df[fee].astype(str).str.upper().str.contains("NO FEE") if fee else False,
            "learners": pd.to_numeric(df[learners], errors="coerce") if learners else None,
            "educators": pd.to_numeric(df[educators], errors="coerce") if educators else None,
            "lat": [c[0] for c in coords],
            "lon": [c[1] for c in coords],
        }
    )
    out = out.dropna(subset=["emis"]).astype({"emis": "int64"})
    out["quintile"] = out["quintile"].where(out["quintile"].between(1, 5))
    out["sector"] = out["sector"].where(out["sector"].isin(["public", "independent"]), "public")
    return out.drop_duplicates("emis").reset_index(drop=True)


NSC_LINE = re.compile(r"^(\d{8,9})\s+\S+\s+(.+)$")
NUM = re.compile(r"^\d+(?:[.,]\d+)?$")


def parse_nsc_lines(lines: list[str]) -> pd.DataFrame:
    """Per-school NSC results for the latest year from the report's text lines.

    A school line is ``EMIS centre-no NAME quintile`` followed, for each of three
    years, by progressed, wrote, achieved and pass %. The latest year is last.
    """
    rows = []
    for line in lines:
        m = NSC_LINE.match(line.strip())
        if not m:
            continue
        toks = m.group(2).split()
        tail = []
        for t in reversed(toks):
            if not NUM.match(t):
                break
            tail.append(t)
        tail.reverse()
        if len(tail) < 3:
            continue
        wrote, passed, pct = tail[-3], tail[-2], tail[-1]
        try:
            w, p, r = int(wrote), int(passed), float(pct.replace(",", "."))
        except ValueError:
            continue
        if w <= 0 or p > w or not 0 <= r <= 100:
            continue
        rows.append({"emis": int(m.group(1)), "nsc_wrote": w, "nsc_passed": p, "nsc_pct": round(r, 1)})
    df = pd.DataFrame(rows, columns=["emis", "nsc_wrote", "nsc_passed", "nsc_pct"])
    return df.drop_duplicates("emis", keep="first").reset_index(drop=True)


def read_nsc(pdf_path: Path) -> pd.DataFrame:  # pragma: no cover - needs the PDF
    import pdfplumber

    lines: list[str] = []
    with pdfplumber.open(pdf_path) as pdf:
        for page in pdf.pages:
            lines += (page.extract_text() or "").splitlines()
    return parse_nsc_lines(lines)


def assign(schools: pd.DataFrame, fc: dict[str, Any]) -> pd.Series:
    """The area id whose outline contains each school (None outside every outline)."""
    from shapely import STRtree
    from shapely.geometry import Point, shape

    ids = [f["properties"]["id"] for f in fc["features"]]
    tree = STRtree([shape(f["geometry"]) for f in fc["features"]])
    owner: list[str | None] = []
    for lat, lon in zip(schools["lat"], schools["lon"], strict=True):
        if pd.isna(lat) or pd.isna(lon):
            owner.append(None)
            continue
        hit = tree.query(Point(lon, lat), predicate="within")
        owner.append(ids[hit[0]] if len(hit) else None)
    return pd.Series(owner, index=schools.index, dtype="object")


def combine(master: pd.DataFrame, nsc: pd.DataFrame) -> pd.DataFrame:
    out = master.merge(nsc, on="emis", how="left")
    for c in COLUMNS:
        if c not in out:
            out[c] = None
    return out[COLUMNS]


def _get(url: str, dest: Path) -> Path:  # pragma: no cover - network
    import requests

    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.exists() and dest.stat().st_size > 0:
        return dest
    r = requests.get(url, timeout=300, headers={"User-Agent": USER_AGENT})
    r.raise_for_status()
    dest.write_bytes(r.content)
    return dest


def run(canonical_dir: Path, raw_dir: Path) -> dict[str, Any]:  # pragma: no cover - network
    xlsx = _get(MASTERLIST_URL, raw_dir / "dbe_masterlist_national.xlsx")
    pdf = _get(NSC_URL, raw_dir / f"nsc_{NSC_YEAR}_school_performance.pdf")
    master = parse_masterlist(pd.read_excel(xlsx, header=None, sheet_name=0, dtype=object))
    nsc = read_nsc(pdf)
    fc = json.loads((canonical_dir / "areas.geojson").read_text(encoding="utf-8"))
    out = combine(master, nsc)
    out["station_id"] = assign(out, fc)
    out["nsc_year"] = NSC_YEAR
    out["fetched"] = datetime.now(UTC).date().isoformat()
    out.to_csv(canonical_dir / "schools.csv", index=False)
    points(canonical_dir)
    return {
        "schools": len(out),
        "with_coords": int(out["lat"].notna().sum()),
        "in_an_area": int(out["station_id"].notna().sum()),
        "nsc_rows": len(nsc),
        "nsc_matched": int(out["nsc_wrote"].notna().sum()),
        "areas": int(out["station_id"].nunique()),
    }


PLACES_DIR = Path(__file__).resolve().parents[2] / "site" / "public" / "places"


def points(canonical_dir: Path, raw_dir: Path | None = None, out_dir: Path = PLACES_DIR) -> dict[str, Any]:
    """Every school with a location, as a FlatGeobuf the spot map range-reads (places/schools.fgb).

    The DBE list is the one source for schools: OpenStreetMap schools are left out of the places
    file's counts in the browser, so the pins, the count and the matric results all agree.
    """
    import numpy as np
    from pyogrio.raw import write
    from shapely import points as make_points
    from shapely import to_wkb

    df = pd.read_csv(canonical_dir / "schools.csv").dropna(subset=["lat", "lon"])
    kind = (
        df["phase"]
        .fillna("other")
        .map({"primary": "Primary school", "secondary": "Secondary school", "combined": "Combined school"})
        .fillna("School")
    )
    note = [
        f"{p:.0f}% matric pass, {int(y)}" if pd.notna(p) and pd.notna(y) else ""
        for p, y in zip(df["nsc_pct"], df["nsc_year"], strict=True)
    ]
    wkb = np.array(to_wkb(make_points(df["lon"].to_numpy(), df["lat"].to_numpy())), dtype=object)
    out_dir.mkdir(parents=True, exist_ok=True)
    path = out_dir / "schools.fgb"
    if path.exists():
        path.unlink()
    cols = {"name": df["name"].astype(str), "group": ["learning"] * len(df), "kind": kind, "note": note}
    write(
        str(path),
        geometry=wkb,
        field_data=[np.asarray(list(v), dtype=object) for v in cols.values()],
        fields=list(cols),
        geometry_type="Point",
        crs="EPSG:4326",
        driver="FlatGeobuf",
        layer_options={"SPATIAL_INDEX": "YES"},
    )
    return {"schools": len(df), "file": str(path.relative_to(out_dir.parents[2]))}
