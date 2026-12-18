import pandas as pd
import pytest

from zastats import amenities, areas, build, municipal, places

shapely = pytest.importorskip("shapely")


def _stations():
    return pd.DataFrame(
        [
            {"id": "alpha", "name": "Alpha", "district": "D", "province": "P", "lat": -26.0, "lon": 28.0},
            {"id": "kwa-beta", "name": "Kwa-Beta", "district": "D", "province": "P", "lat": -26.0, "lon": 28.2},
            {"id": "gamma", "name": "Gamma", "district": "D", "province": "P", "lat": -26.2, "lon": 28.1},
        ]
    )


def _square(x0, y0, x1, y1):
    return {"type": "Polygon", "coordinates": [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]]}


def test_norm_name_ignores_case_punctuation_and_saps():
    assert areas.norm_name("KWA-BETA SAPS") == areas.norm_name("Kwa Beta") == "kwabeta"


def test_name_keys_drop_province_suffixes():
    assert areas.name_keys("Balfour MP") == ["balfourmp", "balfour"]
    assert areas.name_keys("Hilton-Kzn") == ["hiltonkzn", "hilton"]
    assert areas.name_keys("Sea Point") == ["seapoint"]


def _feature(name, geom, **extra):
    return ({"name": name, **extra}, shapely.geometry.shape(geom))


def test_match_by_name_checked_against_location_then_by_location():
    feats = [
        _feature("KWA BETA", _square(28.15, -26.05, 28.25, -25.95)),
        _feature("Unknown spelling", _square(27.95, -26.05, 28.05, -25.95)),
        _feature("Gamma", _square(30.0, -30.0, 30.1, -29.9)),  # far from gamma, but the only Gamma
    ]
    aliases = pd.DataFrame(columns=["alias", "station_id", "reason"])
    got, report = areas.match(feats, _stations(), aliases)
    assert set(got) == {"kwa-beta", "alpha", "gamma"}
    assert report["matched_by_location"] == 1
    assert report["name_matches_far_from_station_point"] == ["gamma (Gamma)"]


def test_read_gpkg_round_trip(tmp_path):
    import sqlite3

    from shapely import to_wkb

    path = tmp_path / "t.gpkg"
    con = sqlite3.connect(path)
    con.execute("CREATE TABLE gpkg_contents (table_name TEXT, data_type TEXT)")
    con.execute("CREATE TABLE gpkg_geometry_columns (table_name TEXT, column_name TEXT)")
    con.execute("CREATE TABLE ps (fid INTEGER, name TEXT, population REAL, geom BLOB)")
    con.execute("INSERT INTO gpkg_contents VALUES ('ps', 'features')")
    con.execute("INSERT INTO gpkg_geometry_columns VALUES ('ps', 'geom')")
    poly = shapely.geometry.shape(_square(28, -26, 28.1, -25.9))
    blob = b"GP\x00\x01" + (4326).to_bytes(4, "little") + to_wkb(poly)  # flags: no envelope
    con.execute("INSERT INTO ps VALUES (1, 'Alpha', 1234, ?)", (blob,))
    con.commit()
    con.close()
    ((attrs, geom),) = areas.read_gpkg(path)
    assert attrs["name"] == "Alpha" and attrs["population"] == 1234
    assert geom.equals(poly)


def test_amenity_categories_and_assignment():
    elements = [
        {"type": "node", "lat": -26.0, "lon": 28.001, "tags": {"amenity": "clinic", "name": "A Clinic"}},
        {"type": "node", "lat": -26.0, "lon": 28.003, "tags": {"amenity": "school"}},  # DBE owns schools
        {"type": "way", "center": {"lat": -26.0, "lon": 28.2}, "tags": {"shop": "supermarket"}},
        {"type": "node", "lat": -26.0, "lon": 28.002, "tags": {"highway": "bus_stop"}},
        {"type": "node", "lat": -26.0, "lon": 28.0, "tags": {"amenity": "bench"}},  # not a category
    ]
    pts = amenities.parse(elements)
    assert sorted(pts["category"]) == ["food", "health", "transport"]
    fc = {
        "features": [
            {"properties": {"id": "alpha"}, "geometry": _square(27.9, -26.1, 28.1, -25.9)},
            {"properties": {"id": "kwa-beta"}, "geometry": _square(28.1, -26.1, 28.3, -25.9)},
        ]
    }
    kept, counts = amenities.assign(pts, fc, _stations())
    c = counts.set_index(["station_id", "category"])
    assert c.loc[("alpha", "health"), "in_area"] == 1
    assert c.loc[("alpha", "health"), "near"] == 1
    assert c.loc[("kwa-beta", "food"), "in_area"] == 1
    assert len(kept) == 3


@pytest.mark.parametrize(
    ("ward", "code"),
    [(10204001, "WC024"), (52205012, "KZN225"), (19100054, "CPT"), (79800001, "JHB"), (93501003, "LIM351"), (1, None)],
)
def test_municipality_code_from_ward(ward, code):
    assert municipal.municipality_code(ward) == code


def test_audit_parse_keeps_latest_years():
    rows = [
        {
            "demarcation.code": "CPT",
            "demarcation.label": "City of Cape Town",
            "financial_year_end.year": y,
            "opinion.code": "unqualified",
            "opinion.label": "Unqualified - No findings",
            "opinion.report_url": "",
        }
        for y in range(2015, 2025)
    ]
    df = municipal.parse(rows)
    assert df["year"].tolist() == [2020, 2021, 2022, 2023, 2024]
    assert df["opinion_label"].iloc[-1] == "Unqualified - No findings"


def test_area_profiles_without_optional_tables_is_empty():
    canon = {"electoral": pd.DataFrame(columns=["station_id", "ward_id", "year"])}
    got = build.area_profiles(canon, ["a"])
    assert got["meta"] is None and got["area"] == {} and got["points"] == {}


def test_area_profiles_density_and_audit():
    canon = {
        "areas": pd.DataFrame(
            [
                {"station_id": "a", "method": "official", "area_km2": 10.0, "neighbours": "b", "muni_code": "CPT"},
                {"station_id": "b", "method": "official", "area_km2": 100.0, "neighbours": "a", "muni_code": ""},
            ]
        ),
        "area_population": pd.DataFrame(
            [
                {"station_id": "a", "population": 50000, "year": 2022, "source": "Census 2022"},
                {"station_id": "b", "population": 1000, "year": 2022, "source": "Census 2022"},
            ]
        ),
        "municipal_audit": pd.DataFrame(
            [
                {
                    "code": "CPT",
                    "name": "City of Cape Town",
                    "year": 2024,
                    "opinion_code": "unqualified",
                    "opinion_label": "Clean",
                    "report_url": "",
                }
            ]
        ),
    }
    got = build.area_profiles(canon, ["a", "b"])
    assert got["area"]["a"]["density"] == 5000
    assert got["area"]["a"]["density_pct"] == 100 and got["area"]["b"]["density_pct"] == 0
    assert got["municipality"]["a"]["name"] == "City of Cape Town"
    assert "b" not in got["municipality"]  # no official municipality code: none, never a ward guess
    assert got["meta"]["population"]["year"] == 2022


def test_read_pbf_keeps_matching_nodes_and_way_centres(tmp_path):
    pytest.importorskip("osmium")
    osm = tmp_path / "tiny.osm"
    osm.write_text(
        '<?xml version="1.0"?><osm version="0.6">'
        '<node id="1" lat="-26" lon="28"><tag k="amenity" v="clinic"/><tag k="name" v="S"/></node>'
        '<node id="2" lat="-26.1" lon="28.1"/><node id="3" lat="-26.1" lon="28.2"/>'
        '<node id="4" lat="-26.2" lon="28.2"><tag k="amenity" v="bench"/></node>'
        '<way id="9"><nd ref="2"/><nd ref="3"/><tag k="leisure" v="park"/></way></osm>'
    )
    pts = amenities.parse(amenities.read_pbf(osm))
    assert sorted(pts["category"]) == ["health", "parks"]
    assert pts.set_index("category").loc["parks", "lon"] == pytest.approx(28.15)


def test_places_from_points_outlines_geonames_and_near_centre(tmp_path):
    pytest.importorskip("osmium")
    osm = tmp_path / "places.osm"
    osm.write_text(
        '<?xml version="1.0"?><osm version="0.6">'
        '<node id="1" lat="-25.99" lon="28.01"><tag k="place" v="suburb"/><tag k="name" v="Fresnaye"/></node>'
        '<node id="2" lat="-25.98" lon="28.02"><tag k="place" v="town"/><tag k="name" v="Alpha"/>'
        '<tag k="population" v="12 000"/></node>'
        '<node id="3" lat="-25.97" lon="28.03"><tag k="place" v="hamlet"/><tag k="name" v="fresnaye"/></node>'
        '<node id="4" lat="-25.96" lon="28.04"><tag k="place" v="farm"/><tag k="name" v="Not a place"/></node>'
        '<node id="5" lat="-10" lon="10"><tag k="place" v="city"/><tag k="name" v="Abroad"/></node>'
        # an outline-only suburb covering most of kwa-beta
        '<node id="11" lat="-26.04" lon="28.11"/><node id="12" lat="-26.04" lon="28.24"/>'
        '<node id="13" lat="-25.91" lon="28.24"/><node id="14" lat="-25.91" lon="28.11"/>'
        '<way id="20"><nd ref="11"/><nd ref="12"/><nd ref="13"/><nd ref="14"/><nd ref="11"/>'
        '<tag k="place" v="suburb"/><tag k="name" v="Beta Gardens"/></way>'
        "</osm>"
    )
    points, shapes = places.read_pbf(osm)
    pts = places.parse(points)
    assert len(pts) == 4 and pts.set_index("name").loc["Alpha", "population"] == 12000
    assert len(shapes) == 1
    fc = {
        "type": "FeatureCollection",
        "features": [
            {"type": "Feature", "properties": {"id": "alpha"}, "geometry": _square(27.95, -26.05, 28.1, -25.9)},
            {"type": "Feature", "properties": {"id": "kwa-beta"}, "geometry": _square(28.1, -26.05, 28.25, -25.9)},
            {"type": "Feature", "properties": {"id": "gamma"}, "geometry": _square(28.0, -26.3, 28.2, -26.1)},
        ],
    }
    geonames = places.parse_geonames(
        "1\tGamma Village\tGamma Village\t\t-26.2\t28.1\tP\tPPL\tZA\t\t\t\t\t\t0\n"
        "2\tA Farm\tA Farm\t\t-26.2\t28.1\tS\tFRM\tZA\t\t\t\t\t\t0\n"
    )
    assert geonames["name"].tolist() == ["Gamma Village"]
    stations = _stations().assign(lat=[-26.0, -26.0, -26.2], lon=[28.0, 28.2, 28.1])
    stations = pd.concat(
        [stations, pd.DataFrame([{"id": "delta", "name": "Delta", "lat": -25.99, "lon": 28.02}])], ignore_index=True
    )
    got = places.combine(fc, stations, pts, places.assign_shapes(shapes, fc), geonames)
    by = {sid: g for sid, g in got.groupby("station_id")}
    assert by["alpha"]["name"].tolist() == ["Alpha", "Fresnaye"]
    assert by["kwa-beta"]["name"].tolist() == ["Beta Gardens"]
    assert by["gamma"][["name", "source"]].values.tolist() == [["Gamma Village", "geonames"]]
    # delta has no outline: the places closest to its centre, marked as nearby
    assert set(by["delta"]["how"]) == {"near"}
    assert by["delta"]["name"].tolist() == ["Fresnaye", "Alpha"]


def test_area_profiles_lists_places():
    canon = {
        "electoral": pd.DataFrame(columns=["station_id", "ward_id", "year"]),
        "places": pd.DataFrame(
            [
                {"station_id": "a", "name": "Sea Point", "kind": "suburb", "fetched": "2026-12-06"},
                {"station_id": "a", "name": "Fresnaye", "kind": "suburb", "fetched": "2026-12-06"},
            ]
        ),
    }
    got = build.area_profiles(canon, ["a"])
    assert [p["name"] for p in got["places"]["a"]] == ["Sea Point", "Fresnaye"]
    assert got["meta"]["places"]["license"].startswith("ODbL 1.0")


def test_places_drop_geonames_twins_and_place_stations_without_coordinates():
    fc = {
        "type": "FeatureCollection",
        "features": [
            {"type": "Feature", "properties": {"id": "alpha"}, "geometry": _square(27.95, -26.05, 28.1, -25.9)},
        ],
    }
    osm = pd.DataFrame([{"name": "Three Anchor Bay", "kind": "suburb", "population": None, "lat": -26.0, "lon": 28.0}])
    geo = pd.DataFrame(
        [
            {"name": "Drieankerbaai", "kind": "suburb", "population": None, "lat": -26.005, "lon": 28.0},
            {"name": "Far Village", "kind": "village", "population": None, "lat": -25.95, "lon": 28.05},
            {"name": "Nocoords", "kind": "village", "population": None, "lat": -24.0, "lon": 30.0},
            {"name": "Next Door", "kind": "village", "population": None, "lat": -24.02, "lon": 30.0},
        ]
    )
    stations = pd.DataFrame(
        [
            {"id": "alpha", "name": "Alpha", "lat": -26.0, "lon": 28.0},
            {"id": "nocoords", "name": "Nocoords", "lat": None, "lon": None},
        ]
    )
    got = places.combine(fc, stations, osm, None, geo)
    assert got[got.station_id == "alpha"]["name"].tolist() == ["Three Anchor Bay", "Far Village"]
    near = got[got.station_id == "nocoords"]
    assert near["name"].tolist() == ["Nocoords", "Next Door"] and set(near["how"]) == {"near"}
