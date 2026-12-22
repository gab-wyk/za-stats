"""Which municipality a precinct belongs to: the one most of its residents live in."""

import numpy as np
import pandas as pd

from zastats import area_munis, build


def test_most_residents_decide_not_most_land():
    people = np.array([[0.0, 1.0, 1.0, 50.0], [5.0, 5.0, 0.0, 9.0]])
    precinct = np.array([[1, 1, 1, 1], [2, 2, 0, 0]])
    muni = np.array([[7, 7, 7, 8], [8, 0, 8, 8]])
    got = area_munis.assign(people, precinct, muni).set_index("precinct")
    assert got.loc[1, "muni"] == 8 and round(got.loc[1, "share"], 2) == 0.96
    assert got.loc[2, "muni"] == 8 and got.loc[2, "share"] == 1


def test_build_prefers_where_people_live():
    areas = pd.DataFrame(
        [
            {"station_id": "a", "method": "official", "area_km2": 1.0, "neighbours": "", "muni_code": "WC024"},
            {"station_id": "b", "method": "official", "area_km2": 1.0, "neighbours": "", "muni_code": "WC011"},
        ]
    )
    canon = {"areas": areas, "area_munis": pd.DataFrame([{"station_id": "a", "muni_code": "CPT", "share": 0.98}])}
    got = build.area_profiles(canon, ["a", "b"])["municipality"]
    assert got["a"]["code"] == "CPT" and got["b"]["code"] == "WC011"


def test_city_lists_follow_the_municipality():
    jhb = {"code": "JHB", "name": "City of Johannesburg"}
    assert build.shown_district("Ekurhuleni District", jhb) == "Johannesburg District"
    lesedi = {"code": "GT423", "name": "Lesedi Local Municipality"}
    home = build.home_districts(
        pd.Series({"devon": "Ekurhuleni District", "heidelberg": "Sedibeng District"}),
        {"devon": lesedi, "heidelberg": lesedi},
    )
    assert build.shown_district("Ekurhuleni District", lesedi, home) == "Sedibeng District"
    assert build.shown_district("Sedibeng District", lesedi) == "Sedibeng District"
    assert build.shown_district("Ekurhuleni District", None) == "Ekurhuleni District"
    air = "Gauteng: ports of entry: Air"
    assert build.shown_district(air, {"code": "EKU", "name": "Ekurhuleni"}) == air
