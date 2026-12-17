"""Every ward's election results, with that election's own ward outlines, as FlatGeobuf.

The site's pin pages read these files in the browser with HTTP range requests:
FlatGeobuf keeps a packed Hilbert R-tree at the front of the file, so finding the
ward under a pin reads a few kilobytes of index and one feature, not the whole map.

One file per election, each with the ward outlines that election was counted in:

  2021 local     IEC 2021 ward outlines (``ElectionMap/MapData/2021``)
  2024 national  the same 2021 outlines: national voting districts were grouped
                 into the wards drawn for 2021, and the IEC's 2024 file names
                 each district's ward
  2026 local     IEC 2026 ward outlines (wards redrawn by the Demarcation Board)

Per ward: registered voters, votes cast and turnout on the party ballot (the PR
ballot in local elections, the national ballot in 2024), every party's valid
votes on that ballot and, in local elections, who won the ward councillor seat.
Figures are summed from the IEC's per-voting-district files; special votes are
not in those files, so turnout can read slightly high, as in ``elections.py``.
"""

from __future__ import annotations

import io
import json
import re
import zipfile
from collections.abc import Iterable
from datetime import date
from pathlib import Path
from typing import Any

import pandas as pd

from .elections import PROVINCES, _get, csv_url, ward_map_url

BASE = "https://results.elections.org.za"
NATIONAL_2024 = "/home/NPEPublicReports/1334/National%20Ballot/Downloadable%20Results/National.zip"

ELECTIONS: dict[str, dict[str, Any]] = {
    "2021-local": {"year": 2021, "kind": "local", "event": 1091, "outlines": 2021},
    "2024-national": {"year": 2024, "kind": "national", "event": 1334, "outlines": 2021},
    "2026-local": {"year": 2026, "kind": "local", "event": 1887, "outlines": 2026},
}
# Outlines are simplified to about 10 m: a pin a few metres from a ward edge is
# ambiguous anyway, and the files stay a few megabytes each.
SIMPLIFY_DEG = 0.0001
# Parties below this share of a ward's valid votes are summed into one "Other" entry.
MIN_PARTY_SHARE = 0.01


def _clean(name: object) -> str:
    return " ".join(str(name).split())


def _num(s: pd.Series) -> pd.Series:
    return pd.to_numeric(s, errors="coerce").fillna(0)


def _norm_columns(df: pd.DataFrame) -> pd.DataFrame:
    return df.rename(columns=lambda c: re.sub(r"[^a-z]", "", str(c).lower()))


def _col(df: pd.DataFrame, *names: str) -> str:
    for n in names:
        if n in df.columns:
            return n
    raise KeyError(f"none of {names} in columns {list(df.columns)}")


def vd_wards(rows: pd.DataFrame) -> dict[str, int]:
    """voting district number -> ward id, from a local election's per-district file."""
    df = _norm_columns(rows)
    vd = df[_col(df, "votingdistrict", "vdnumber")].astype(str).str.extract(r"(\d{8})", expand=False)
    ward = df[_col(df, "ward", "wardid")].astype(str).str.extract(r"(\d{8})", expand=False)
    pairs = pd.DataFrame({"vd": vd, "ward": ward}).dropna().drop_duplicates("vd")
    return dict(zip(pairs["vd"], pairs["ward"].astype(int), strict=True))


def ward_table(
    rows: pd.DataFrame, party_ballot: str, ward_ballot: str | None, vd_to_ward: dict[str, int] | None = None
) -> pd.DataFrame:
    """Per-ward figures from one per-voting-district results table.

    ``party_ballot`` picks the ballot whose party votes are shown (matched against the
    start of the ballot type, lower case); ``ward_ballot`` the one whose leader won
    the ward seat, or None (national elections have no ward seat). Files without a
    ward column (the 2024 national file) need ``vd_to_ward``.
    """
    df = _norm_columns(rows)
    vd_c = _col(df, "votingdistrict", "vdnumber", "vd")
    party_c = _col(df, "partyname", "spartyname", "party")
    reg_c = _col(df, "registeredvoters", "registeredpopulation", "registered")
    spoilt_c = _col(df, "spoiltvotes", "spoilt")
    # The local files put each party's votes in TotalValidVotes; the national file
    # has the district total there and the party's votes in Party_Votes.
    votes_c = _col(df, "partyvotes", "totalvalidvotes", "votes")
    ballot_c = next((c for c in ("ballottype", "ballot") if c in df.columns), None)

    if vd_to_ward is not None:
        vd = df[vd_c].astype(str).str.extract(r"(\d{8})", expand=False)
        df["ward_id"] = vd.map(vd_to_ward)
    else:
        df["ward_id"] = df[_col(df, "ward", "wardid")].astype(str).str.extract(r"(\d{8})", expand=False)
    df = df.dropna(subset=["ward_id"]).copy()
    df["ward_id"] = df["ward_id"].astype(int)
    if ballot_c:
        b = df[ballot_c].astype(str).str.strip().str.lower()
        df["ballot"] = None
        df.loc[b.str.startswith(party_ballot), "ballot"] = "party"
        if ward_ballot:
            df.loc[b.str.startswith(ward_ballot), "ballot"] = "ward"
        df = df.dropna(subset=["ballot"])
    else:
        df["ballot"] = "party"
    for c in (reg_c, spoilt_c, votes_c):
        df[c] = _num(df[c])
    df["party"] = df[party_c].map(_clean)

    vd = df.drop_duplicates(["ward_id", vd_c])
    registered = vd.groupby("ward_id")[reg_c].sum()
    pb = df[df["ballot"] == "party"]
    spoilt = pb.drop_duplicates(["ward_id", vd_c]).groupby("ward_id")[spoilt_c].sum()
    votes = pb.groupby(["ward_id", "party"])[votes_c].sum()
    wv = df[df["ballot"] == "ward"].groupby(["ward_id", "party"])[votes_c].sum()

    out = []
    for ward, reg in registered.items():
        if reg <= 0 or ward not in votes.index.get_level_values(0):
            continue
        pv = votes.loc[ward].sort_values(ascending=False)
        valid = float(pv.sum())
        if valid <= 0:
            continue
        cast = valid + float(spoilt.get(ward, 0))
        parties = [[p, int(v)] for p, v in pv.items() if v > 0 and v / valid >= MIN_PARTY_SHARE]
        rest = int(valid - sum(v for _, v in parties))
        if rest > 0:
            parties.append(["Other", rest])
        winner, winner_pct = None, None
        if ward in wv.index.get_level_values(0):
            w = wv.loc[ward]
            if w.sum() > 0:
                winner = str(w.idxmax())
                winner_pct = round(100 * float(w.max()) / float(w.sum()), 1)
        out.append(
            {
                "ward_id": int(ward),
                "registered": int(reg),
                "cast": int(cast),
                "valid": int(valid),
                "turnout_pct": round(100 * cast / reg, 1),
                "parties": json.dumps(parties, separators=(",", ":")),
                "winner": winner,
                "winner_pct": winner_pct,
            }
        )
    return pd.DataFrame(out)


def outlines(wards_geo: dict[str, Any], keep: Iterable[int]) -> dict[int, Any]:
    """ward id -> simplified shapely geometry, for the wards in ``keep``."""
    from shapely.geometry import shape

    want = set(keep)
    out: dict[int, Any] = {}
    for f in wards_geo["features"]:
        wid = f["properties"].get("PklWardID")
        if wid is None or not f.get("geometry") or int(wid) not in want:
            continue
        g = shape(f["geometry"]).simplify(SIMPLIFY_DEG, preserve_topology=True)
        if not g.is_empty:
            out[int(wid)] = g
    return out


def municipality_names(wards_geo: dict[str, Any]) -> dict[int, str]:
    """ward id -> municipality name, where the IEC map carries one."""
    out: dict[int, str] = {}
    for f in wards_geo["features"]:
        p = f["properties"]
        wid = p.get("PklWardID")
        name = next((p[k] for k in ("MunicName", "Municipali", "MunicipalityName", "Municipality") if p.get(k)), None)
        if wid is not None and name:
            out[int(wid)] = _clean(name)
    return out


def write_fgb(path: Path, table: pd.DataFrame, geoms: dict[int, Any], munis: dict[int, str]) -> int:
    """Write wards with results as FlatGeobuf with its spatial index; returns wards written."""
    import numpy as np
    from pyogrio.raw import write
    from shapely import to_wkb
    from shapely.geometry import MultiPolygon, Polygon

    t = table[table["ward_id"].isin(geoms.keys())].sort_values("ward_id").reset_index(drop=True)
    multi = [geoms[w] if not isinstance(geoms[w], Polygon) else MultiPolygon([geoms[w]]) for w in t["ward_id"]]
    wkb = np.array([to_wkb(g) for g in multi], dtype=object)
    t["municipality"] = t["ward_id"].map(munis).fillna("")
    t["winner"] = t["winner"].fillna("")
    t["winner_pct"] = t["winner_pct"].fillna(-1.0)
    fields = [
        "ward_id",
        "municipality",
        "registered",
        "cast",
        "valid",
        "turnout_pct",
        "parties",
        "winner",
        "winner_pct",
    ]
    data = [
        t["ward_id"].astype("int64").to_numpy(),
        t["municipality"].astype(str).to_numpy(dtype=object),
        t["registered"].astype("int64").to_numpy(),
        t["cast"].astype("int64").to_numpy(),
        t["valid"].astype("int64").to_numpy(),
        t["turnout_pct"].astype("float64").to_numpy(),
        t["parties"].astype(str).to_numpy(dtype=object),
        t["winner"].astype(str).to_numpy(dtype=object),
        t["winner_pct"].astype("float64").to_numpy(),
    ]
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists():
        path.unlink()
    write(
        str(path),
        geometry=wkb,
        field_data=data,
        fields=fields,
        crs="EPSG:4326",
        driver="FlatGeobuf",
        geometry_type="MultiPolygon",
        layer_options={"SPATIAL_INDEX": "YES"},
    )
    return len(t)


def fetch_local_rows(event: int) -> pd.DataFrame:  # pragma: no cover - network
    parts = []
    for province, codes in PROVINCES.items():
        raw = _get(csv_url(event, codes[0]))
        parts.append(pd.read_csv(io.BytesIO(raw), encoding="utf-8-sig", dtype=str))
        print(f"  {province}: {len(parts[-1])} rows", flush=True)
    return pd.concat(parts, ignore_index=True)


def fetch_national_2024_rows() -> pd.DataFrame:  # pragma: no cover - network
    z = zipfile.ZipFile(io.BytesIO(_get(BASE + NATIONAL_2024, timeout=1800)))
    names = [i.filename for i in z.infolist() if i.filename.lower().endswith(".csv")]
    if not names:
        raise RuntimeError(f"no CSV in the 2024 national zip: {[i.filename for i in z.infolist()]}")
    return pd.concat([pd.read_csv(z.open(n), encoding="utf-8-sig", dtype=str) for n in names], ignore_index=True)


def matched_share(rows: pd.DataFrame, vd_to_ward: dict[str, int]) -> float:
    """Share of registered voters whose voting district has a known ward."""
    df = _norm_columns(rows)
    vd_c = _col(df, "votingdistrict", "vdnumber")
    reg_c = _col(df, "registeredvoters", "registeredpopulation")
    vd = df.drop_duplicates(vd_c)
    reg = _num(vd[reg_c])
    hit = vd[vd_c].astype(str).str.extract(r"(\d{8})", expand=False).isin(vd_to_ward.keys())
    return float(reg[hit].sum() / reg.sum()) if reg.sum() else 0.0


def run(out_dir: Path, only: list[str] | None = None) -> dict[str, Any]:  # pragma: no cover - network
    maps: dict[int, dict[str, Any]] = {}
    meta_path = out_dir / "meta.json"
    meta = json.loads(meta_path.read_text()) if meta_path.exists() else {"elections": {}}
    rows: dict[int, pd.DataFrame] = {}
    for key, e in ELECTIONS.items():
        if only and key not in only:
            continue
        print(f"{key}: fetching results", flush=True)
        extra: dict[str, Any] = {}
        if e["kind"] == "local":
            rows[e["year"]] = fetch_local_rows(e["event"])
            table = ward_table(rows[e["year"]], party_ballot="pr", ward_ballot="ward")
        else:
            # Voting districts are numbered within the wards drawn for 2021.
            if e["outlines"] not in rows:
                rows[e["outlines"]] = fetch_local_rows(ELECTIONS[f"{e['outlines']}-local"]["event"])
            vdw = vd_wards(rows[e["outlines"]])
            national = fetch_national_2024_rows()
            extra["registered_with_known_ward"] = round(matched_share(national, vdw), 4)
            table = ward_table(national, party_ballot="national", ward_ballot=None, vd_to_ward=vdw)
        if e["outlines"] not in maps:
            maps[e["outlines"]] = json.loads(_get(ward_map_url(e["outlines"])).decode("utf-8-sig"))
        geo = maps[e["outlines"]]
        geoms = outlines(geo, table["ward_id"])
        n = write_fgb(out_dir / f"{key}.fgb", table, geoms, municipality_names(geo))
        missing = len(table) - n
        meta["elections"][key] = {
            "file": f"{key}.fgb",
            "year": e["year"],
            "kind": e["kind"],
            "outlines": e["outlines"],
            "wards": n,
            "wards_without_outline": int(missing),
            "ballot": "party list (PR) ballot" if e["kind"] == "local" else "national ballot",
            "source": "Electoral Commission of South Africa, detailed results per voting district",
            "built": date.today().isoformat(),
            **extra,
        }
        print(f"{key}: {n} wards written, {missing} without an outline", flush=True)
    meta_path.parent.mkdir(parents=True, exist_ok=True)
    meta_path.write_text(json.dumps(meta, indent=1) + "\n")
    return meta
