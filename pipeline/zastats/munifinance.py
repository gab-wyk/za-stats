"""How well each municipality runs its money, from audited annual figures.

National Treasury's Municipal Money API (municipaldata.treasury.gov.za), audited
amounts (``amount_type.code = AUDA``) for the newest year each municipality has:

- collection rate: cash received from property rates and service charges, as a
  share of what was billed for them (cube ``cflow_v2`` items 0120 and 0130 over
  ``incexp_v2`` items 1800, 0300, 0400, 0500 and 0600);
- cash coverage: months of operating spending the cash on hand would pay for
  (``financial_position_v2`` item 0120 over monthly ``incexp_v2`` spending
  4400, less depreciation 3600 and debt impairment 3500, which are not cash);
- irregular, fruitless, wasteful and unauthorised spending as a share of total
  spending (cube ``uifwexp``).

These follow Treasury's own Municipal Money indicators. Writes
``data/canonical/muni_finance.csv``.

Validation. For about a quarter of councils the audited cash-flow lines do not
match the billing lines (Overstrand: 0.1%, Tshwane: 200%), almost certainly
because receipts are booked under other items. A collection rate outside
``COLLECTION_RANGE`` (30-120%) is not credible for a council that is still
operating, so it is published as missing with a reason, never clamped. The
computed value is kept in ``collection_rate_raw`` so the problem stays visible.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pandas as pd

BASE = "https://municipaldata.treasury.gov.za/api/cubes"
USER_AGENT = "za-stats-data-pipeline (+https://github.com/gab-wyk/za-stats)"

BILLED = ("1800", "0300", "0400", "0500", "0600")
RECEIVED = ("0120", "0130")
COLUMNS = [
    "code",
    "year",
    "revenue",
    "expenditure",
    "billed",
    "received",
    "cash",
    "uifw",
    "collection_rate",
    "cash_months",
    "uifw_pct",
    "collection_rate_raw",
    "collection_note",
]
COLLECTION_RANGE = (30.0, 120.0)  # % of billing; outside it the line items do not match up


def validate_collection(df: pd.DataFrame) -> pd.DataFrame:
    """Keep the computed rate in ``collection_rate_raw``; blank ``collection_rate`` where it is not credible."""
    out = df.copy()
    raw = out["collection_rate_raw"] if "collection_rate_raw" in out else out["collection_rate"]
    raw = pd.to_numeric(raw, errors="coerce")
    out["collection_rate_raw"] = raw
    lo, hi = COLLECTION_RANGE
    notes = []
    for r, billed, received in zip(raw, out.get("billed", raw * 0), out.get("received", raw * 0), strict=True):
        if pd.isna(billed) or pd.isna(received):
            notes.append("not reported: no audited billing or receipts")
        elif pd.isna(r):
            notes.append("not reported")
        elif r < lo or r > hi:
            notes.append(
                f"not credible: receipts are {r:.1f}% of billing, outside {lo:.0f}-{hi:.0f}%, so the Treasury "
                "line items probably do not match up"
            )
        else:
            notes.append("")
    out["collection_note"] = notes
    out["collection_rate"] = raw.where((raw >= lo) & (raw <= hi)).round(1)
    return out


def _cells_to_frame(cells: list[dict[str, Any]]) -> pd.DataFrame:
    rows = [
        {"code": c.get("demarcation.code"), "item": str(c.get("item.code")), "amount": c.get("amount.sum")}
        for c in cells
        if c.get("demarcation.code") and c.get("amount.sum") is not None
    ]
    return pd.DataFrame(rows, columns=["code", "item", "amount"])


def indicators(
    incexp: pd.DataFrame, cflow: pd.DataFrame, position: pd.DataFrame, uifw: pd.DataFrame, year: int
) -> pd.DataFrame:
    """One row per municipality from long (code, item, amount) tables for one year."""

    def items(df: pd.DataFrame, codes: tuple[str, ...]) -> pd.Series:
        return df[df["item"].isin(codes)].groupby("code")["amount"].sum(min_count=1)

    def item(df: pd.DataFrame, code: str) -> pd.Series:
        return items(df, (code,))

    revenue, spend = item(incexp, "2900"), item(incexp, "4400")
    out = pd.DataFrame({"revenue": revenue, "expenditure": spend})
    out["billed"] = items(incexp, BILLED)
    # Receipts are inflows; some councils book them with a negative sign. Take each line's size before
    # adding, so mixed signs cannot cancel out.
    receipts = cflow[cflow["item"].isin(RECEIVED)].assign(amount=lambda d: d["amount"].abs())
    out["received"] = receipts.groupby("code")["amount"].sum(min_count=1)
    out["cash"] = item(position, "0120")
    out["uifw"] = uifw.groupby("code")["amount"].sum(min_count=1) if len(uifw) else None
    non_cash = items(incexp, ("3600", "3500")).reindex(out.index).fillna(0)
    monthly = (out["expenditure"] - non_cash) / 12
    out["collection_rate"] = (out["received"] / out["billed"] * 100).where(out["billed"] > 0).round(1)
    out["cash_months"] = (out["cash"] / monthly).where(monthly > 0).round(1)
    out["uifw_pct"] = (out["uifw"] / out["expenditure"] * 100).where(out["expenditure"] > 0).round(1)
    out = out.dropna(subset=["revenue", "expenditure"], how="all").reset_index(names="code")
    out["year"] = year
    out["collection_rate_raw"] = out["collection_rate"]
    return validate_collection(out)[COLUMNS]


def latest_per_muni(frames: list[pd.DataFrame]) -> pd.DataFrame:
    """Each municipality's newest year that has both billing and spending."""
    df = pd.concat(frames, ignore_index=True) if frames else pd.DataFrame(columns=COLUMNS)
    df = df.dropna(subset=["collection_rate_raw", "cash_months"], how="all")
    return df.sort_values(["code", "year"]).drop_duplicates("code", keep="last").reset_index(drop=True)


def _aggregate(cube: str, year: int, audited: bool = True) -> pd.DataFrame:  # pragma: no cover - network
    import requests

    cut = f"financial_year_end.year:{year}"
    if audited:
        cut += '|amount_type.code:"AUDA"'
    cells: list[dict[str, Any]] = []
    page = 1
    while True:
        r = requests.get(
            f"{BASE}/{cube}/aggregate",
            params={
                "cut": cut,
                "drilldown": "demarcation.code|item.code",
                "aggregates": "amount.sum",
                "pagesize": 20000,
                "page": page,
            },
            timeout=300,
            headers={"User-Agent": USER_AGENT, "Accept": "application/json"},
        )
        r.raise_for_status()
        body = r.json()
        got = body.get("cells", [])
        cells += got
        if not got or len(cells) >= int(body.get("total_cell_count", len(cells))):
            break
        page += 1
    return _cells_to_frame(cells)


def run(canonical_dir: Path, years: tuple[int, ...] = (2025, 2024, 2023)) -> dict[str, Any]:  # pragma: no cover
    frames = []
    for y in years:
        try:
            inc = _aggregate("incexp_v2", y)
        except Exception as e:  # noqa: BLE001 - keep going with older years
            print(f"incexp {y}: {e}")
            continue
        if inc.empty:
            continue
        frames.append(
            indicators(
                inc,
                _aggregate("cflow_v2", y),
                _aggregate("financial_position_v2", y),
                _aggregate("uifwexp", y, audited=False),
                y,
            )
        )
    table = latest_per_muni(frames)
    if table.empty:
        raise RuntimeError("Municipal Money returned no audited finances")
    table.to_csv(canonical_dir / "muni_finance.csv", index=False)
    return {
        "municipalities": len(table),
        "years": table["year"].value_counts().to_dict(),
        "collection_median": float(table["collection_rate"].median()),
        "collection_not_credible": int(table["collection_note"].str.startswith("not credible").sum()),
        "cash_months_median": float(table["cash_months"].median()),
    }
