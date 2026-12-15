import math

import numpy as np
import pandas as pd

from zastats import analysis


def test_eb_rates_shrink_small_populations_towards_the_national_rate():
    pop = pd.Series({"big": 1_000_000.0, "small": 500.0, "mid": 50_000.0, "other": 200_000.0})
    counts = pd.Series({"big": 20_000.0, "small": 5.0, "mid": 400.0, "other": 3_000.0})
    eb = analysis.eb_rates(counts, pop)
    national = counts.sum() / pop.sum() * analysis.PER
    raw = counts / pop * analysis.PER
    # A large population keeps (almost) its own rate; a tiny one moves towards the mean.
    assert abs(eb["big"] - raw["big"]) < abs(eb["small"] - raw["small"])
    assert min(raw["small"], national) <= eb["small"] <= max(raw["small"], national)


def test_poisson_ci_contains_the_rate_and_is_exact_at_zero():
    lo, hi = analysis.poisson_ci(10, 10_000)
    assert lo < 100 < hi
    lo0, hi0 = analysis.poisson_ci(0, 10_000)
    assert lo0 == 0 and math.isclose(hi0, 36.89, rel_tol=1e-3)


def test_trend_detects_a_steady_fall_and_ignores_noise():
    years = [f"{y}/{(y + 1) % 100:02d}" for y in range(2016, 2026)]
    falling = [1000 - 50 * i for i in range(10)]
    t = analysis.trend(falling, years)
    assert t is not None and t["slope_pct"] < 0 and t["p"] < 0.05
    assert analysis.trend_label(t) == "falling"
    flat = [100, 104, 98, 101, 99, 103, 97, 100, 102, 98]
    assert analysis.trend_label(analysis.trend(flat, years)) == "no-clear-trend"
    assert analysis.trend([1, None, None, None, None, None, None, None, None, 2], years) is None


def test_morans_finds_a_hotspot_on_a_grid():
    side = 12
    ids = [f"c{r}-{c}" for r in range(side) for c in range(side)]
    near = {}
    for r in range(side):
        for c in range(side):
            nb = [f"c{r + dr}-{c + dc}" for dr, dc in ((1, 0), (-1, 0), (0, 1), (0, -1))]
            near[f"c{r}-{c}"] = [n for n in nb if n in ids]
    rng = np.random.default_rng(1)
    values = pd.Series(rng.normal(0, 1, len(ids)), index=ids)
    for r in range(4):
        for c in range(4):
            values[f"c{r}-{c}"] += 4
    res = analysis.morans(values, near, perms=199, local_perms=1999)
    assert res is not None
    assert res["global"]["i"] > 0.2 and res["global"]["p"] < 0.05
    assert res["local"].at["c1-1", "cluster"] == "hot"


def test_concentration_of_an_even_spread_is_zero():
    pop = pd.Series([100.0] * 10)
    counts = pd.Series([5.0] * 10)
    c = analysis.concentration(counts, pop)
    assert c is not None and abs(c["gini"]) < 1e-9 and math.isclose(c["top10_share"], 0.1)
    uneven = analysis.concentration(pd.Series([50.0] + [0.0] * 9), pop)
    assert uneven is not None and uneven["gini"] > 0.8 and uneven["top10_share"] == 1.0


def test_expected_label_bands():
    assert analysis.expected_label(0.01, 0.99) == "above"
    assert analysis.expected_label(0.99, 0.02) == "below"
    assert analysis.expected_label(0.4, 0.6) == "in-line"


def test_momentum_scales_by_typical_movement():
    recent = pd.Series({f"s{i}": 100.0 + (i % 5) for i in range(40)} | {"jump": 300.0})
    before = pd.Series({f"s{i}": 100.0 for i in range(40)} | {"jump": 100.0})
    m = analysis.momentum(recent, before)
    assert m.at["jump", "z"] > 1.96
    assert abs(m.at["s0", "z"]) < 1.96


def test_numbers_in_findings_use_south_african_formatting():
    assert analysis._fmt(12345.67, 1) == "12 345,7"
    assert analysis._fmt(0.5, 2) == "0,50"


def test_smoothed_rates_pull_towards_the_province_median_not_the_mean():
    rng = np.random.default_rng(3)
    ids = [f"a{i}" for i in range(200)]
    pop = pd.Series(rng.integers(5_000, 80_000, len(ids)).astype(float), index=ids)
    # Skewed rates: most areas near 20 per 100k, a few very high (the mean sits well above the median).
    true = np.where(np.arange(len(ids)) < 20, 400.0, 20.0)
    counts = pd.Series(rng.poisson(pop.to_numpy() * true / analysis.PER).astype(float), index=ids)
    counts["tiny"], pop["tiny"] = 0.0, 2_500.0
    group = pd.Series("P", index=counts.index)
    ref = pd.Series(True, index=counts.index)
    sm, prior = analysis.smoothed_rates(counts, pop, group, ref)
    national_mean = counts.sum() / pop.sum() * analysis.PER
    # An area with no cases lands near the typical area, well below the (outlier-inflated) mean.
    assert sm["tiny"] < national_mean / 2
    assert prior["median_rate"]["P"] < national_mean
    # A large area keeps (almost) its own rate.
    big = pop.idxmax()
    assert abs(sm[big] - counts[big] / pop[big] * analysis.PER) < 0.3 * (counts[big] / pop[big] * analysis.PER) + 5


def test_bh_qvalues_are_monotone_and_at_least_p():
    p = pd.Series([0.001, 0.01, 0.02, 0.5, np.nan], index=list("abcde"))
    q = analysis.bh_qvalues(p)
    assert np.isnan(q["e"])
    assert (q.dropna() >= p.dropna()).all()
    assert q["a"] <= q["b"] <= q["c"] <= q["d"] <= 1
    assert math.isclose(q["a"], 0.001 * 4 / 1)


def test_expected_label_uses_the_false_discovery_q_value_when_given():
    assert analysis.expected_label(0.001, 0.999, q=0.5) == "in-line"
    assert analysis.expected_label(0.001, 0.999, q=0.01) == "above"
    assert analysis.expected_label(0.999, 0.001, q=0.01) == "below"


def test_trend_label_prefers_the_adjusted_q_value():
    t = {"slope_pct": 5.0, "p": 0.01, "q": 0.2}
    assert analysis.trend_label(t) == "no-clear-trend"
    assert analysis.trend_label({**t, "q": 0.01}) == "rising"


def test_years_before_a_precinct_opened_are_not_counted_as_zero():
    assert analysis.opened([0, 0, 0, 0, 0, 808, 961, 1091, 1200, 1156]) == 5
    assert analysis.opened([5, 6, 7]) is None
    assert analysis.closed([5, 6, 0, 0]) == 1
    assert analysis.closed([5, 6, 7]) is None


def test_boundary_changes_find_the_parent_of_a_new_precinct():
    years = [f"{y}/{(y + 1) % 100:02d}" for y in range(2012, 2026)]
    child = [0.0] * 8 + [900, 2000, 2100, 2050, 2000, 1900]
    parent = [7000.0] * 8 + [6000, 4000, 4100, 3900, 3950, 3900]
    other = [3000.0] * 14
    near = {"child": ["parent", "other"], "parent": ["child", "other"], "other": ["child", "parent"]}
    b = analysis.boundary_changes({"child": child, "parent": parent, "other": other}, years, near)
    assert b["child"]["kind"] == "opened" and b["child"]["with"] == ["parent"]
    assert b["parent"]["kind"] == "carved" and b["parent"]["start"] == 9
    assert "other" not in b


def test_partial_spearman_removes_a_shared_denominator():
    rng = np.random.default_rng(5)
    pop = pd.Series(rng.lognormal(10, 1, 400))
    # Two unrelated counts, both divided by population: correlated by construction.
    a = pd.Series(rng.poisson(50, 400)) / pop
    b = pd.Series(rng.poisson(50, 400)) / pop
    raw = a.corr(b, method="spearman")
    rho, p, n = analysis.partial_spearman(a, b, np.log(pop))
    assert raw > 0.5
    assert rho is not None and abs(rho) < 0.15 and n == 400


def test_findings_for_areas_below_the_floor_give_no_rate_or_verdict():
    a = {"rated": False, "population": 18, "rates": [], "expected": [], "trends": [], "clusters": [], "mix": []}
    out = analysis.findings("Mokopong", a, "Limpopo", None, [])
    assert len(out) == 1 and out[0]["kind"] == "small"
    assert "18" in out[0]["text"] and "high" not in out[0]["text"]


def test_generated_text_makes_no_causal_claims():
    a = {
        "rated": True,
        "population": 50_000,
        "rates": [],
        "expected": [{"key": "murder", "label": "above", "ratio": 2.0, "expected": 10.0, "actual": 20}],
        "trends": [],
        "clusters": [{"key": "murder", "type": "hot"}],
        "mix": [],
        "peers": None,
        "momentum": None,
    }
    text = " ".join(f["text"] for f in analysis.findings("X", a, "Gauteng", None, [], nonresidential="cbd"))
    assert "something the data does not capture" not in text
    assert "all have high" not in text
    assert "city centre" in text


def test_findings_give_no_murder_gap_or_hotspot_from_fewer_than_five_murders():
    """Judge R3, J2: below 5 murders there are too few cases to compare, in the analysis section too."""

    def a(count: int) -> dict:
        return {
            "rated": True,
            "population": 3_000,
            "rates": [{"key": "murder", "count": count, "rate": 0.0, "pct": 70, "national": 37.2}],
            "expected": [{"key": "murder", "label": "below", "ratio": 0.1, "expected": 6.0, "actual": count}],
            "trends": [],
            "clusters": [{"key": "murder", "type": "high-outlier"}],
            "mix": [],
            "peers": None,
            "momentum": None,
        }

    few = " ".join(f["text"] for f in analysis.findings("Sheepmoor", a(4), "Mpumalanga", None, []))
    assert "murder" not in few.lower()
    many = " ".join(f["text"] for f in analysis.findings("Sheepmoor", a(5), "Mpumalanga", None, []))
    assert "murder rate is high" in many.lower() and "Murder: 5 recorded" in many


def test_smoothed_rates_of_large_areas_stay_close_to_their_own_rate():
    """Regression: fixed (non-adaptive) quadrature snapped large areas' rates to a grid, up to 20% off."""
    rng = np.random.default_rng(7)
    ids = [f"a{i}" for i in range(300)]
    pop = pd.Series(rng.integers(5_000, 300_000, len(ids)).astype(float), index=ids)
    true = np.exp(rng.normal(np.log(300.0), 0.9, len(ids)))
    counts = pd.Series(rng.poisson(pop.to_numpy() * true / analysis.PER).astype(float), index=ids)
    group = pd.Series(rng.choice(["P", "Q"], len(ids)), index=ids)
    sm, prior = analysis.smoothed_rates(counts, pop, group, pd.Series(True, index=ids))
    raw = counts / pop * analysis.PER
    big = counts >= 200
    assert big.sum() > 50
    assert ((sm[big] / raw[big] - 1).abs() < 0.03).all()
    # Every smoothed rate moves from the raw rate towards the prior, never away from it.
    med = group.map(prior["median_rate"])
    lo, hi = np.minimum(raw, med), np.maximum(raw, med)
    assert ((sm >= lo * 0.98) & (sm <= hi * 1.3)).all()


def test_trend_fragile_marks_labels_near_the_cut_off():
    """F4 (Sprint 1 judge): Rondebosch's q = 0.045 sits 0.005 from the 0.05 cut-off; one more year could flip it."""
    from zastats.analysis import ALPHA, FRAGILE_MARGIN, trend_fragile

    assert FRAGILE_MARGIN == 0.01 and ALPHA == 0.05
    assert trend_fragile({"p": 0.004, "q": 0.0453, "slope_pct": -9.8})
    assert trend_fragile({"p": 0.03, "q": 0.058, "slope_pct": 2.0})
    assert not trend_fragile({"p": 0.001, "q": 0.012, "slope_pct": -5.0})
    assert not trend_fragile({"p": 0.2, "q": 0.31, "slope_pct": 1.0})
    assert not trend_fragile({"p": None, "q": None, "slope_pct": None})
    # Without a q-value the raw p is used, as trend_label does.
    assert trend_fragile({"p": 0.049, "slope_pct": 1.0})
