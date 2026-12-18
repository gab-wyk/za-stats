"""Precinct election figures shared out from IEC wards by area."""

import json

import pandas as pd
import pytest

shapely = pytest.importorskip("shapely")
from shapely.geometry import box  # noqa: E402

from zastats import precinct_votes  # noqa: E402


def test_wards_are_shared_out_by_area():
    # precinct "p" covers all of ward 0 and half of ward 1
    precincts = {"p": box(0, 0, 1.5, 1)}
    wards = [box(0, 0, 1, 1), box(1, 0, 2, 1)]
    table = pd.DataFrame(
        {
            "ward_id": [101, 102],
            "registered": [1000, 2000],
            "cast": [500, 1600],
            "parties": [json.dumps([["A", 400], ["Other", 100]]), json.dumps([["B", 1500], ["Other", 100]])],
            "winner": ["A", "B"],
        }
    )
    alloc = precinct_votes.allocate(precincts, wards)
    got = precinct_votes.summarise(alloc, table, 2026, "local").iloc[0]
    assert got["registered_voters"] == pytest.approx(2000, rel=0.01)  # 1000 + half of 2000
    assert got["turnout_pct"] == pytest.approx(65.0, abs=0.2)  # (500 + 800) / 2000
    assert got["top_party"] == "B"  # 750 weighted votes against A's 400
    assert got["ward_id"] == 101 and got["ward_winner"] == "A"  # ward 101 covers most of the precinct
    assert got["wards"] == 2
