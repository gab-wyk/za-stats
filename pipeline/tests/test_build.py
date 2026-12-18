import pandas as pd

from zastats import build, config


def test_percentile_scores_ties_and_range():
    s = build.percentile_scores(pd.Series({"a": 1.0, "b": 1.0, "c": 5.0, "d": None}))
    assert s["a"] == s["b"] == 0
    assert s["c"] == 100
    assert pd.isna(s["d"])


def test_tiers_are_quintiles():
    assert config.tier_for(0)["key"] == "low"
    assert config.tier_for(19)["key"] == "low"
    assert config.tier_for(20)["key"] == "moderate"
    assert config.tier_for(79)["key"] == "high"
    assert config.tier_for(100)["key"] == "critical"


def _months(station, year_start, n, value=1, category="total"):
    rows = []
    for k in range(n):
        m = 4 + k
        y = year_start + (m - 1) // 12
        m = (m - 1) % 12 + 1
        rows.append((station, category, f"{y:04d}-{m:02d}", "month", value, "r"))
    return rows


def test_fiscal_years_complete_and_partial():
    rows = _months("a", 2024, 12) + _months("a", 2025, 12) + _months("a", 2026, 6)
    rows += _months("b", 2024, 12) + _months("b", 2025, 9) + _months("b", 2026, 6)  # b misses 3 months
    counts = pd.DataFrame(rows, columns=["station_id", "category", "period", "period_type", "count", "release"])
    table, cov = build.fiscal_years(counts)
    assert cov["full_years"] == ["2024/25", "2025/26"]
    assert cov["partial"]["year"] == "2026/27" and cov["partial"]["months"] == 6
    got = table.set_index(["station_id", "year"])["count"]
    assert got[("a", "2025/26")] == 12
    assert ("b", "2025/26") not in got.index  # incomplete year is not summed


def test_annual_figure_beats_monthly_sum():
    rows = _months("a", 2024, 12) + [("a", "total", "2024/25", "fy", 99, "annual")]
    counts = pd.DataFrame(rows, columns=["station_id", "category", "period", "period_type", "count", "release"])
    table, _ = build.fiscal_years(counts)
    assert table.query("station_id == 'a' and year == '2024/25'")["count"].tolist() == [99]


def test_v1_ids_never_match_on_empty_or_ambiguous_histories():
    from zastats import config, seed_v1

    years = seed_v1.MATCH_YEARS
    rows = []
    for sid, series in {"weza": [0] * 8, "big": [500] * 8, "twin-a": [60] * 8, "twin-b": [60] * 8}.items():
        rows += [
            {"station_id": sid, "category": config.TOTAL, "period_type": "fy", "period": y, "count": v}
            for y, v in zip(years, series, strict=True)
        ]

    class Canon:
        stations = pd.DataFrame({"id": ["weza", "big", "twin-a", "twin-b"]})
        counts = pd.DataFrame(rows)

        @staticmethod
        def resolve(vid):
            return vid

    v1 = {
        "meta": {"trend_full_years": years},
        "stations": [
            {"id": "int-airport-c-town", "trend_full": [0] * 8},
            {"id": "old-big", "trend_full": [500] * 8},
            {"id": "old-twin", "trend_full": [60] * 8},
        ],
    }
    assert seed_v1.match_v1_ids(Canon, v1) == {"old-big": "big"}


def test_topic_props_for_area_maps() -> None:
    from zastats.build import _topic_props

    doc = {
        "living": {"air": {"pm25": 9.7}, "flood": {"share": 0.3}},
        "municipality": {"code": "CPT"},
        "electoral": {
            "results": [
                {"election": "local", "ward_winner": "AFRICAN NATIONAL CONGRESS", "top_party": "x"},
                {"election": "national", "ward_winner": None, "top_party": "DEMOCRATIC ALLIANCE"},
                {"election": "local", "ward_winner": "Democratic Alliance", "top_party": "x"},
            ]
        },
    }
    assert _topic_props(doc) == {"pm25": 9.7, "flood": 0.3, "party": "da", "muni": "CPT"}
    assert _topic_props({}) == {"pm25": -1, "flood": -1, "party": "none", "muni": ""}


def test_flags_status_nonresidential_and_neighbour():
    from zastats import flags

    assert flags.data_status([0, 0, None, 0], 5_000) == "no_data"
    assert flags.data_status([None, None], None) == "no_data"
    assert flags.data_status([3, 4], 1_999) == "too_small"
    assert flags.data_status([3, 4], 2_000) == "ok"
    ids = [f"s{i}" for i in range(40)] + ["port", "mall"]
    total = pd.Series({**{f"s{i}": 100.0 for i in range(40)}, "port": 500.0, "mall": 5_000.0})
    pop = pd.Series({**{f"s{i}": 10_000.0 for i in range(40)}, "port": 60.0, "mall": 10_000.0})
    light = pd.Series({**{f"s{i}": 50.0 for i in range(40)}, "port": 99.0, "mall": 99.0})
    dens = pd.Series({**{f"s{i}": 60.0 for i in range(40)}, "port": 5.0, "mall": 10.0})
    out = flags.nonresidential(
        ids, total=total, population=pop, light_pct=light, density_pct=dens, curated={"port": "port"}
    )
    assert out["port"] == "port" and out["mall"] == "commercial" and out["s0"] is None
    status = {"a": "no_data", "b": "ok", "c": "ok", "d": "no_data"}
    coords = {"a": (-30.0, 30.0), "b": (-30.1, 30.0), "c": (-31.0, 30.0), "d": (None, None)}
    near = flags.nearest_with_data(status, coords)
    assert near == {"a": "b", "b": None, "c": None, "d": None}


def test_curated_nonresidential_list_is_valid():
    from zastats import flags

    cur = flags.curated_nonresidential()
    assert cur["maydon-wharf"] == "port" and cur["int-airp-king-shaka"] == "airport"
    assert set(cur.values()) <= set(flags.KINDS)
