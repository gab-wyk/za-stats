"""Sprint 2: the suburb pilot's selection rule (zastats/pilots.py), on toy data and on the built site data."""

from __future__ import annotations

import json
import os
import re
from pathlib import Path

import pandas as pd
import pytest

from zastats import pilots

ROOT = Path(__file__).resolve().parents[2]
SITE = ROOT / "site" / "public" / "data"
needs_site = pytest.mark.skipif(
    not (SITE / "pilots.json").exists() and os.environ.get("ZASTATS_REQUIRE_SITE") != "1",
    reason="site data not built",
)


def _places(rows):
    return pd.DataFrame(rows, columns=["station_id", "name", "kind", "population", "how", "source", "lat", "lon"])


def test_clean_names_drop_extensions_and_numbered_sections():
    assert pilots.clean_name("Bryanston")
    for bad in ("Bryanston West Ext 1", "Protea Glen Extension", "Phase 2", "Zone 7", "Informal Settlement"):
        assert not pilots.clean_name(bad)


def test_names_that_are_a_precinct_or_a_spelling_of_one_are_not_candidates():
    precincts = {"sandton", "kwazakele", "sea point", "rosebank"}
    assert pilots.distinct_from_precincts("Bryanston", precincts)
    assert not pilots.distinct_from_precincts("Sandton", precincts)
    assert not pilots.distinct_from_precincts("Sandton Central", precincts)
    assert not pilots.distinct_from_precincts("KwaZakhele", precincts)


def test_a_name_used_far_apart_is_ambiguous_and_one_near_a_boundary_straddles():
    places = _places(
        [
            ("randburg", "Bryanston", "suburb", None, "inside", "osm", -26.0585, 28.0180),
            ("sandton", "Bryanston", "suburb", None, "inside", "osm", -26.0514, 28.0281),
            ("parkview", "Parktown", "suburb", None, "inside", "osm", -26.18, 28.03),
            ("wonderboompoort", "Parktown", "suburb", None, "inside", "osm", -25.68, 28.18),
            ("x", "Ext 4", "suburb", None, "inside", "osm", -26.0, 28.0),
        ]
    )
    c = pilots.candidates(places, {"sandton", "randburg"})
    assert sorted(c["name"]) == ["Bryanston", "Bryanston"]  # Parktown: two places 60 km apart; Ext 4: unclean
    assert sorted(map(tuple, c["also"])) == [("randburg",), ("sandton",)]


def test_bearing_and_distance():
    assert pilots.bearing(-26.0, 28.0, -25.9, 28.0) == "north"
    assert pilots.bearing(-26.0, 28.0, -26.0, 28.1) == "east"
    assert pilots.bearing(-26.0, 28.0, -26.1, 27.9) == "south-west"


@needs_site
def test_built_pilot_obeys_the_rule():
    pages = json.loads((SITE / "pilots.json").read_text(encoding="utf-8"))
    index = {r["id"]: r for r in json.loads((SITE / "index.json").read_text(encoding="utf-8"))}
    assert 1 <= len(pages) <= pilots.PILOT_MAX
    # At most one page per precinct, one per name, each in a rated precinct.
    assert len({p["station_id"] for p in pages}) == len(pages)
    assert len({p["slug"] for p in pages}) == len(pages)
    names = {pilots.norm(r["name"]) for r in index.values()}
    for p in pages:
        assert index[p["station_id"]]["data_status"] == "ok", p["name"]
        assert pilots.distinct_from_precincts(p["name"], names), p["name"]
        # The count is of distinct places, checked here without the pipeline's own grouping: each counted place
        # is listed, none is an entrance or gate, and no two share a name once spelling is ignored.
        listed = p["named_places"]
        assert len(listed) == p["named"] >= pilots.MIN_NAMED, p["name"]
        # Two registered DBE schools may share a spelling key (Laerskool Rynfield, Rynfield Primary School: one
        # Afrikaans medium, one English); any other pair may not.
        keys = [
            (_spelling(g[0]), "dbe" if d else i) for i, (g, d) in enumerate(zip(listed, p["named_dbe"], strict=True))
        ]
        firsts = [k for k, _ in keys]
        for k in set(firsts):
            owners = [o for kk, o in keys if kk == k]
            assert len(owners) == 1 or all(o == "dbe" for o in owners), (p["name"], listed)
        assert not any(re.search(r"entrance|gate", n, re.I) for g in listed for n in g), p["name"]
        assert not re.search("[\uff61-\uff9f]", json.dumps(p, ensure_ascii=False)), p["name"]
        # Clear placement: the page's precinct holds the largest share of the ground, every share named >= 5%.
        if p.get("spans"):
            assert p["spans"][0]["id"] == p["station_id"], p["name"]
            assert all(sp["share"] >= pilots.SPAN_MIN for sp in p["spans"]), p["name"]
        # Something specific to the suburb, measured from its own point, or no page.
        assert p["schools"] and len(p["amenities"]) >= pilots.MIN_SPECIFIC, p["name"]
        assert all(s["km"] <= pilots.SCHOOL_KM for s in p["schools"])
        assert all(a["km"] <= pilots.AMENITY_KM for a in p["amenities"])
        assert p["stations"] and p["position"]["bearing"] in pilots.BEARINGS
    # A2: Bryanston has its page, and it names every precinct it spans: Randburg first, then Sandton and
    # Douglasdale (Red Team Sprint 2, minor 1).
    bry = next(p for p in pages if p["slug"] == "bryanston")
    assert bry["station_id"] == "randburg"
    assert {sp["id"] for sp in bry["spans"]} == {"randburg", "sandton", "douglasdale"}
    assert set(bry["also"]) == {"sandton", "douglasdale"}


def _spelling(name: str) -> str:
    """An independent rough key: accents, punctuation, school words and DBE shorthand ignored."""
    import unicodedata

    t = "".join(c for c in unicodedata.normalize("NFKD", name.lower()) if not unicodedata.combining(c))
    t = re.sub(r"\bp\s*/\s*s\b|laerskool|primere|primary", " primary ", t)
    t = re.sub(r"\b[sh]\s*/\s*s\b|hoerskool|sekondere|sekonder|secondary|\bhigh\b", " high ", t)
    words = re.sub(r"[^a-z ]", " ", t).split()
    return " ".join(sorted(w for w in words if w not in {"school", "skool", "the", "and", "en", "of"}))


# ---- Red Team Sprint 2, S1: places are counted, not listings ----------------------------------------------


def _hits(rows):
    """(name, src, kind, lat, lon) rows as name hits."""
    return pd.DataFrame(rows, columns=["name", "src", "kind", "lat", "lon"])


def _n(rows) -> int:
    return len(pilots.distinct_places(_hits(rows)))


def test_one_school_listed_twice_counts_once():
    # Each pair is one place, as the Red Team found them on the Sprint 2 pages.
    pairs = [
        [("Lephoi P/S", "dbe", "schools", -30.48, 25.97), ("Lephoi Primary School", "osm", "schools", -30.481, 25.971)],
        [
            ("Vaalpark Articon S/S", "dbe", "schools", -26.76, 27.85),
            ("Vaalpark Articon Secondary School", "osm", "schools", -26.70, 27.80),  # far apart: same name
        ],
        [("Vaalpark P/S", "dbe", "schools", -26.77, 27.86), ("Vaalpark Primêre Skool", "osm", "schools", -26.6, 27.7)],
        [
            ("Saxonsea Sekondêr", "dbe", "schools", -33.56, 18.48),
            ("Saxonsea Sekondêre Skool", "osm", "schools", -33.5, 18.4),
        ],
        [
            ("Ottery Road (Meth) Primary School", "dbe", "schools", -34.0084, 18.4762),
            ("Ottery Road (Methodist) Primary School", "osm", "schools", -34.0085, 18.4765),
        ],
        [
            # Afrikaans and English names, 100 m apart: the DBE row and its OpenStreetMap point.
            ("Ottery Jeugsorg En Onderwyssentrum", "dbe", "schools", -34.0189, 18.4994),
            ("Ottery Youth Care and Education Centre", "osm", "schools", -34.0198, 18.4992),
        ],
        [
            ("Sunward Park Hospital", "osm", "health", -26.26, 28.25),
            ("Sunward Park Hospital Netcare", "osm", "health", -26.2, 28.2),
        ],
        [
            ("Eadvance Spark Cresta", "dbe", "schools", -26.1251, 27.9664),
            ("Spark School Cresta", "osm", "schools", -26.1056, 27.9768),
        ],
        [
            ("Continuation of Sundowner belt", "osm", "parks", -26.0, 27.9),
            ("Sundowner belt", "osm", "parks", -26.01, 27.91),
        ],
        [
            ("Azaadville Park - Section A", "osm", "parks", -26.16, 27.75),
            ("Azaadville Park - Section B", "osm", "parks", -26.17, 27.76),
        ],
        [
            ("Rusthof PrimﾊRe Skool", "dbe", "schools", -34.1, 18.8),
            ("Rusthof Primêre Skool", "osm", "schools", -34.0, 18.9),
        ],
    ]
    for pair in pairs:
        rows = [(pilots_fix(n), *rest) for n, *rest in pair]
        assert _n(rows) == 1, pair
    # An entrance is part of a place, not a place.
    assert (
        _n(
            [
                ("Hoërskool Noordheuwel", "dbe", "schools", -26.08, 27.8),
                ("Hoerskool Noordheuwel Entrance", "osm", "schools", -26.0, 27.7),
            ]
        )
        == 1
    )


def pilots_fix(name: str) -> str:
    from zastats.schools import fix_mojibake

    return fix_mojibake(name)


def test_different_places_stay_apart():
    # Two schools in the DBE list are two schools, however alike their names (Laerskool Rynfield is Afrikaans
    # medium, Rynfield Primary English medium; Warner Beach has a junior and a senior primary).
    assert (
        _n(
            [
                ("Laerskool Rynfield", "dbe", "schools", -26.15, 28.33),
                ("Rynfield Primary School", "dbe", "schools", -26.15, 28.33),
            ]
        )
        == 2
    )
    assert (
        _n(
            [
                ("Warner Beach Junior Primary School", "dbe", "schools", -30.085, 30.862),
                ("Warner Beach Senior Primary School", "dbe", "schools", -30.078, 30.869),
            ]
        )
        == 2
    )
    # Different kinds are different places, and one shared word (the suburb's) is no evidence of sameness.
    assert (
        _n(
            [
                ("Lephoi Clinic", "osm", "health", -30.48, 25.97),
                ("Lephoi Public Library", "osm", "libraries", -30.48, 25.97),
            ]
        )
        == 2
    )
    assert (
        _n(
            [
                ("Spec-Savers Hatfield", "osm", "health", -25.75, 28.23),
                ("Wellness at Hatfield", "osm", "health", -25.75, 28.23),
            ]
        )
        == 2
    )


def test_one_place_mapped_twice_within_50_m_counts_once():
    # Judge Sprint 2, F7: one playground mapped twice, 16 m apart, under two names.
    hatfield = [
        ("Hatfield Park Playground", "osm", "parks", -25.74966, 28.24528),
        ("Hatfield Playpark", "osm", "parks", -25.74953, 28.24534),
    ]
    assert _n(hatfield) == 1
    # Further than DUP_M apart they are two places, as are two kinds at one point.
    assert _n([hatfield[0], ("Hatfield Playpark", "osm", "parks", -25.7490, 28.2460)]) == 2
    assert _n([hatfield[0], ("Hatfield Playpark", "osm", "food", -25.74953, 28.24534)]) == 2
    # Two shops side by side in a mall are two places, however close: their names are not alike.
    mall = [
        ("Hatfield Plaza Spar", "osm", "food", -25.7500, 28.2370),
        ("Hatfield Plaza Butchery", "osm", "food", -25.7501, 28.2370),
    ]
    assert _n(mall) == 2
    # Two DBE schools on one campus stay two schools.
    assert (
        _n(
            [
                ("Hatfield Primary School", "dbe", "schools", -25.75, 28.24),
                ("Hatfield High School", "dbe", "schools", -25.75, 28.24),
            ]
        )
        == 2
    )
    assert pilots.alike("Hatfield Park Playground", "Hatfield Playpark")
    assert not pilots.alike("Spec-Savers Hatfield", "Wellness at Hatfield")
    assert pilots.DUP_M == 50


def test_alike_keeps_school_levels_and_specialities_apart():
    # Red Team round 3, minor 2: each pair is two institutions, even mapped within 50 m of each other.
    pairs = [
        ("Laerskool Lynnwood", "Hoërskool Lynnwood"),
        ("Parkview Junior", "Parkview Senior"),
        ("Rivonia Primary", "Rivonia Pre-Primary"),
        ("Medicross Brooklyn", "Medicross Dental Brooklyn"),
        ("Little Learners Daycare", "Little Learners Aftercare"),
    ]
    for a, b in pairs:
        assert not pilots.alike(a, b), (a, b)
        assert _n([(a, "osm", "schools", -25.75, 28.24), (b, "osm", "schools", -25.75001, 28.24001)]) == 2, (a, b)
    # The two pairs that merge in the real build still merge.
    assert pilots.alike("Hatfield Park Playground", "Hatfield Playpark")
    assert pilots.alike("Noordwyk", "Ringpharm Noordwyk Pharmacy")


def test_mojibake_is_redecoded():
    from zastats.schools import fix_mojibake, tidy_name

    assert fix_mojibake("Saxonsea SekondﾊR") == "Saxonsea Sekondêr"
    assert fix_mojibake("Rusthof PrimﾊRe Skool") == "Rusthof Primêre Skool"
    assert fix_mojibake("HoﾋRskool Gimnasium Paarl") == "Hoërskool Gimnasium Paarl"
    assert fix_mojibake("Bryanston High School") == "Bryanston High School"
    assert tidy_name("St David'S Marist PrimﾊRe Skool") == "St David's Marist Primêre Skool"
    assert tidy_name("Shaw'S Pass") == "Shaw's Pass" and tidy_name("N'Wa Sithole") == "N'Wa Sithole"
    assert tidy_name(None) is None


def _pilot_fixture(extra_names):
    """A rated precinct holding one suburb point, a high school and three kinds of place, plus `extra_names`
    (DBE school names, all at the suburb's point) as the evidence of its name."""
    lat, lon = -26.0, 28.0
    places = _places([("home", "Testpark", "suburb", None, "inside", "osm", lat, lon)])
    schools = pd.DataFrame(
        [(n, "public", "primary", None, lat + 0.001 * i, lon) for i, n in enumerate(extra_names)]
        + [("Somewhere High", "public", "secondary", 80.0, lat + 0.01, lon)],
        columns=["name", "sector", "phase", "nsc_pct", "lat", "lon"],
    )
    amenities = pd.DataFrame(
        [("home", k, f"A {k}", lat + 0.002, lon) for k in ("health", "food", "parks")],
        columns=["station_id", "category", "name", "lat", "lon"],
    )
    stations = pd.DataFrame([("home", "Home", lat + 0.02, lon)], columns=["id", "name", "lat", "lon"])
    aliases = pd.DataFrame({"alias": []})
    return pilots.select(places, schools, amenities, stations, aliases, {"home": True}, {"home": 1000})


def test_duplicate_listings_cannot_earn_a_page():
    # Four listings, two places: the old count said 4 and gave a page; the rule must not.
    dupes = ["Testpark P/S", "Testpark Primary School", "Testpark S/S", "Testpark Secondary School"]
    # The fixture's DBE rows are distinct schools by definition, so feed the second spelling of each as OSM:
    lat, lon = -26.0, 28.0
    places = _places([("home", "Testpark", "suburb", None, "inside", "osm", lat, lon)])
    schools = pd.DataFrame(
        [
            ("Testpark P/S", "public", "primary", None, lat, lon),
            ("Testpark S/S", "public", "secondary", 70.0, lat + 0.001, lon),
        ],
        columns=["name", "sector", "phase", "nsc_pct", "lat", "lon"],
    )
    osm = [("home", "schools", n, lat + 0.0002 * i, lon) for i, n in enumerate(dupes[1::2])]
    osm += [("home", k, f"A {k}", lat + 0.002, lon) for k in ("health", "food", "parks")]
    amenities = pd.DataFrame(osm, columns=["station_id", "category", "name", "lat", "lon"])
    stations = pd.DataFrame([("home", "Home", lat + 0.02, lon)], columns=["id", "name", "lat", "lon"])
    aliases = pd.DataFrame({"alias": []})
    assert pilots.select(places, schools, amenities, stations, aliases, {"home": True}, {"home": 1000}) == []
    # Four genuinely different schools do earn one.
    got = _pilot_fixture(["Testpark Primary", "Testpark High", "Testpark Academy", "Testpark College"])
    assert [p["name"] for p in got] == ["Testpark"] and got[0]["named"] == 4


def test_the_same_name_twice_in_the_dbe_list_is_one_name():
    rows = [
        ("Raslouw Academy", "dbe", "schools", -25.8595, 28.129),
        ("Raslouw Academy", "dbe", "schools", -25.8534, 28.1233),
    ]
    assert _n(rows) == 1


def test_precinct_shares_name_every_precinct_a_box_spans():
    # Two unit squares side by side, a third above: a box over the lower two splits about evenly.
    def sq(x0, y0):
        return {"type": "Polygon", "coordinates": [[[x0, y0], [x0 + 1, y0], [x0 + 1, y0 + 1], [x0, y0 + 1], [x0, y0]]]}

    geo = {
        "type": "FeatureCollection",
        "features": [
            {"type": "Feature", "properties": {"id": "west"}, "geometry": sq(0, 0)},
            {"type": "Feature", "properties": {"id": "east"}, "geometry": sq(1, 0)},
            {"type": "Feature", "properties": {"id": "north"}, "geometry": sq(0, 1)},
        ],
    }
    got = pilots.precinct_shares([0.1, 0.9], [0.2, 1.9], geo)
    assert set(got) == {"west", "east"} and abs(got["west"] - 0.45) < 0.1
    assert pilots.precinct_shares([0.1, 0.2], [0.1, 0.2], geo) == {"west": 1.0}
