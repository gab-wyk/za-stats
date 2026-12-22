"""OpenStreetMap places: grouping, police-station names and station pins."""

import json

import pandas as pd
import pytest

from zastats import osm_places


@pytest.mark.parametrize(
    ("tags", "want"),
    [
        ({"shop": "supermarket"}, ("groceries", "Supermarket")),
        ({"amenity": "pharmacy"}, ("health", "Pharmacy")),
        ({"shop": "chemist"}, ("health", "Chemist")),
        ({"shop": "shoes"}, ("shops", "Shoes")),
        ({"amenity": "fuel"}, ("cars", "Fuel")),
        ({"amenity": "place_of_worship", "building": "church"}, ("worship", "Place of worship")),
        ({"railway": "station"}, ("transport", "Station")),
        ({"amenity": "bench"}, None),
        ({"shop": "yes"}, ("shops", "Shop")),
        ({"office": "yes"}, ("other", "Business")),
        ({"shop": "no"}, None),
        ({"shop": "doityourself"}, ("shops", "DIY and hardware")),
        ({"amenity": "hospital", "name": "Orlando Clinic"}, ("health", "Clinic")),
    ],
)
def test_classify(tags, want):
    assert osm_places.classify(tags) == want


@pytest.mark.parametrize(
    ("name", "want"),
    [
        ("Chris Hani Baragwanath Hospital", "Hospital"),
        ("Mediclinic Sandton", "Hospital"),
        ("Netcare Olivedale Clinic", "Hospital"),
        ("Life Flora Clinic", "Hospital"),
        ("Orlando Clinic", "Clinic"),
        ("Itsoseng Community Health Centre", "Clinic"),
        ("PathCare MediClinic Cape Town", "Health service"),
        ("Mamelodi Pharmacy", "Health service"),
        ("SPCA BOOYSENS", "Veterinary"),
        ("", "Hospital"),
    ],
)
def test_hospital_kind(name, want):
    assert osm_places.hospital_kind(name) == want


def test_norm_drops_police_words():
    assert osm_places.norm("SAPS Sea Point Police Station") == "sea point"
    assert osm_places.norm("Kwa-Thema") == "kwa thema"


def test_station_points(tmp_path):
    pytest.importorskip("shapely")
    sq = {"type": "Polygon", "coordinates": [[[28, -26], [28.1, -26], [28.1, -25.9], [28, -25.9], [28, -26]]]}
    sq2 = {"type": "Polygon", "coordinates": [[[29, -26], [29.1, -26], [29.1, -25.9], [29, -25.9], [29, -26]]]}
    (tmp_path / "areas.geojson").write_text(
        json.dumps(
            {
                "type": "FeatureCollection",
                "features": [
                    {"type": "Feature", "properties": {"id": "alpha"}, "geometry": sq},
                    {"type": "Feature", "properties": {"id": "beta"}, "geometry": sq2},
                ],
            }
        )
    )
    pd.DataFrame(
        [
            {"id": "alpha", "name": "Alpha", "district": "d", "province": "p", "lat": -1, "lon": -1},
            {"id": "beta", "name": "Beta", "district": "d", "province": "p", "lat": -1, "lon": -1},
            {"id": "gamma", "name": "Gamma", "district": "d", "province": "p", "lat": -1, "lon": -1},
        ]
    ).to_csv(tmp_path / "stations.csv", index=False)
    pd.DataFrame(
        [
            {"name": "Alpha SAPS", "lon": 28.05, "lat": -25.95},
            {"name": "Beta", "lon": 30, "lat": -30},
            {"name": "Gamma Police Station", "lon": 31, "lat": -29},
            {"name": "", "lon": 28.06, "lat": -25.96},
        ]
    ).to_csv(tmp_path / "osm_police.csv", index=False)
    got = osm_places.station_points(tmp_path)
    pts = pd.read_csv(tmp_path / "station_points.csv").set_index("id")
    assert pts.loc["alpha", "how"] == "openstreetmap" and pts.loc["alpha", "lon"] == 28.05
    assert pts.loc["beta", "how"] == "inside official precinct"  # its OSM match is far away
    assert pts.loc["gamma", "how"] == "openstreetmap" and pts.loc["gamma", "lon"] == 31  # unique name, no outline
    assert sum(got.values()) == 3
    st = pd.read_csv(tmp_path / "stations.csv").set_index("id")
    assert st.loc["alpha", "lat"] == -25.95
