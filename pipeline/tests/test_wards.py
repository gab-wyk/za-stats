import json

import pandas as pd
import pytest

from zastats import wards


def _local_rows():
    rows = []
    # Ward 1: two voting districts; PR ballot ANC 60/DA 40 in total, ward ballot won by DA.
    for vd, reg, spoilt, pr, wd in [
        ("10000001", 1000, 10, {"ANC": 300, "DA": 200}, {"ANC": 240, "DA": 260}),
        ("10000002", 500, 0, {"ANC": 150, "DA": 100, "TINY": 2}, {"ANC": 100, "DA": 150}),
    ]:
        for ballot, votes in (("PR", pr), ("Ward", wd)):
            for party, v in votes.items():
                rows.append(
                    {
                        "Ward": "Ward 1 (79700001)",
                        "VotingDistrict": vd,
                        "BallotType": ballot,
                        "PartyName": f" {party}  ",
                        "RegisteredVoters": str(reg),
                        "SpoiltVotes": str(spoilt),
                        "TotalValidVotes": str(v),
                    }
                )
    # A district council ballot row is ignored.
    rows.append(dict(rows[0], BallotType="DC 40%", TotalValidVotes="999"))
    return pd.DataFrame(rows)


def test_local_ward_table():
    t = wards.ward_table(_local_rows(), party_ballot="pr", ward_ballot="ward").set_index("ward_id")
    w = t.loc[79700001]
    assert w["registered"] == 1500
    assert w["valid"] == 752
    assert w["cast"] == 762  # valid PR votes + spoilt PR votes
    assert w["turnout_pct"] == pytest.approx(50.8)
    parties = json.loads(w["parties"])
    assert parties[0] == ["ANC", 450]
    assert parties[1] == ["DA", 300]
    assert parties[-1] == ["Other", 2]  # TINY is below 1% of valid votes
    assert w["winner"] == "DA"
    assert w["winner_pct"] == pytest.approx(54.7)  # 410 of 750


def test_national_rows_use_vd_to_ward():
    vdw = wards.vd_wards(_local_rows())
    assert vdw == {"10000001": 79700001, "10000002": 79700001}
    nat = pd.DataFrame(
        [
            ["Gauteng", "10000001", "1100", "5", "700", "ANC", "400"],
            ["Gauteng", "10000001", "1100", "5", "700", "MK", "300"],
            ["Gauteng", "10000002", "600", "1", "300", "ANC", "300"],
            ["Gauteng", "99999999", "800", "0", "100", "ANC", "100"],  # unknown district
        ],
        columns=[
            "Province",
            "VD_Number",
            "Registered_Population",
            "Spoilt_Votes",
            "Total_Valid_Votes",
            "sPartyName",
            "Party_Votes",
        ],
    )
    t = wards.ward_table(nat, party_ballot="national", ward_ballot=None, vd_to_ward=vdw)
    assert len(t) == 1
    w = t.iloc[0]
    assert w["registered"] == 1700
    assert w["valid"] == 1000
    assert w["cast"] == 1006
    assert json.loads(w["parties"]) == [["ANC", 700], ["MK", 300]]
    assert w["winner"] is None
    assert wards.matched_share(nat, vdw) == pytest.approx(1700 / 2500)


def test_write_fgb_round_trip(tmp_path):
    pytest.importorskip("pyogrio")
    import pyogrio.raw
    from shapely.geometry import box

    t = wards.ward_table(_local_rows(), party_ballot="pr", ward_ballot="ward")
    geo = {
        "features": [
            {
                "properties": {"PklWardID": 79700001, "MunicName": "City of Joburg"},
                "geometry": box(28, -26.3, 28.1, -26.2).__geo_interface__,
            },
            {"properties": {"PklWardID": 79700002}, "geometry": box(28.1, -26.3, 28.2, -26.2).__geo_interface__},
        ]
    }
    geoms = wards.outlines(geo, t["ward_id"])
    assert list(geoms) == [79700001]
    n = wards.write_fgb(tmp_path / "w.fgb", t, geoms, wards.municipality_names(geo))
    assert n == 1
    meta, _, geom, fields = pyogrio.raw.read(str(tmp_path / "w.fgb"))
    names = list(meta["fields"])
    assert fields[names.index("ward_id")][0] == 79700001
    assert fields[names.index("municipality")][0] == "City of Joburg"
    assert fields[names.index("winner")][0] == "DA"
    assert len(geom) == 1
