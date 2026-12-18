"""Statistical analysis of every precinct against the rest of the country.

Where ``build.py`` reports what was recorded, this module asks what it means:

* **Rates per resident.** Counts divided by the Census 2022 population of
  the precinct, with exact Poisson confidence intervals. Small populations make
  raw rates jumpy, so ratings use smoothed rates from a Poisson-lognormal
  model: each area's rate is pulled towards the typical (median) rate of its
  province, more strongly the fewer residents it has. The prior is fitted on
  residential areas with at least ``flags.POPULATION_FLOOR`` residents, so
  airports, harbours and business districts do not distort it. Areas below
  the floor get no smoothed rate, percentile or verdict at all.
* **Expected crime.** A negative binomial regression per crime type explains
  counts from population (offset), density, night-time light, lit land,
  amenities per km², two municipal Census 2022 measures (share of adults with
  matric, share of homes that are formal dwellings) and province. It is fitted
  on residential areas only. An area is flagged as well above or below
  expected only when its two-sided tail probability survives a
  Benjamini-Hochberg false-discovery control across all areas.
* **Peer areas.** The ten residential areas nationally most alike on those
  characteristics, and where this area's rates fall among them.
* **Trends.** Theil-Sen slope and Mann-Kendall test over the last ten full
  years. Years before a precinct opened are missing, not zero; when a new
  precinct is carved out of (or merged into) a neighbour, both areas' trends
  start after the change. The newest year, when it exists only as quarterly
  figures, is put on the annual basis first. A trend is called rising or
  falling only when it survives Benjamini-Hochberg control across all of the
  roughly 9,000 area-by-crime tests.
* **Spatial clusters.** Local Moran's I on log smoothed rates over neighbouring
  residential precincts, with conditional permutation tests and a
  Benjamini-Hochberg control per crime.
* **Crime mix.** Location quotients: each category's share of the area's crime
  against its share nationally.
* **National findings.** Correlations (partial Spearman, allowing for
  population size, so per-resident ratios do not correlate by construction),
  model effects, concentration of crime among residents, seasonality, global
  spatial autocorrelation.

Every figure is computed here, once; pages only render.
"""

from __future__ import annotations

import math
import warnings
from collections.abc import Callable
from typing import Any

import numpy as np
import pandas as pd
from scipy import optimize, stats
from scipy.special import gammaln, logsumexp

from . import config
from .flags import POPULATION_FLOOR

# Crime types analysed in depth. Drug-related crime is left out: it measures
# police activity (arrests at roadblocks and raids), not victimisation.
KEYS: list[str] = [
    config.TOTAL,
    "murder",
    "rape",
    "assault-gbh",
    "robbery-aggravating",
    "carjacking",
    "burglary-residential",
    "theft-from-motor-vehicle",
]
SHORT: dict[str, str] = {
    config.TOTAL: "Serious crime",
    "murder": "Murder",
    "rape": "Rape",
    "assault-gbh": "Serious assault",
    "robbery-aggravating": "Armed robbery",
    "carjacking": "Carjacking",
    "burglary-residential": "Home burglary",
    "theft-from-motor-vehicle": "Theft from cars",
    "attempted-murder": "Attempted murder",
    "common-robbery": "Common robbery",
    "common-assault": "Common assault",
    "sexual-offences": "Sexual offences",
    "arson": "Arson",
    "malicious-damage": "Malicious damage",
    "burglary-non-residential": "Business burglary",
    "theft-motor-vehicle": "Car theft",
    "stock-theft": "Stock theft",
    "other-theft": "Other theft",
    "commercial-crime": "Commercial crime",
    "shoplifting": "Shoplifting",
}
# The 17 community-reported serious crimes, which add up to the total.
MIX_KEYS: list[str] = [
    "murder",
    "attempted-murder",
    "robbery-aggravating",
    "common-robbery",
    "sexual-offences",
    "assault-gbh",
    "common-assault",
    "arson",
    "malicious-damage",
    "burglary-non-residential",
    "burglary-residential",
    "theft-motor-vehicle",
    "theft-from-motor-vehicle",
    "stock-theft",
    "other-theft",
    "commercial-crime",
    "shoplifting",
]
FACTORS: list[dict[str, str]] = [
    {"key": "log_density", "label": "Population density", "unit": "people per km², log"},
    {"key": "light", "label": "Night-time light", "unit": "mean radiance within 5 km, log"},
    {"key": "lit_share", "label": "Lit land near the main centre", "unit": "share of land lit within 1 km"},
    {"key": "amenities_km2", "label": "Amenities per km²", "unit": "mapped places per km², log"},
    {
        "key": "matric",
        "label": "Adults with matric or more (municipality)",
        "unit": "% of adults, Census 2022, whole municipality",
    },
    {
        "key": "formal",
        "label": "Formal homes (municipality)",
        "unit": "% of households, Census 2022, whole municipality",
    },
]
CORR_FACTORS: list[dict[str, str]] = [
    {"key": "density", "label": "Population density"},
    {"key": "light", "label": "Night-time light"},
    {"key": "lit_share", "label": "Lit land near the main centre"},
    {"key": "amenities_km2", "label": "Amenities per km²"},
    {"key": "food_km2", "label": "Food shops per km²"},
    {"key": "transport_km2", "label": "Transport stops per km²"},
    {"key": "matric", "label": "Adults with matric or more (municipality)"},
    {"key": "formal", "label": "Formal homes (municipality)"},
    {"key": "turnout", "label": "Voter turnout (2024)"},
]
MODEL_NOTE = (
    "The model has no income or employment figures: the Census 2022 municipal results in the data do not "
    "include them and no free small-area source was available. Education and housing enter as whole-municipality "
    "averages, so they cannot tell areas inside one municipality (or metro) apart. Airports, harbours, business "
    "districts and areas under 2 000 residents are left out of the fit."
)
CORR_NOTE = (
    "Partial Spearman correlations across residential areas with at least 2 000 residents, allowing for "
    "population size: crime per resident and anything per resident share a denominator and would correlate by "
    "construction, so factors are per km² and log population is partialled out of both sides."
)
TREND_NOTE = (
    "Theil-Sen slope with a Mann-Kendall test on yearly counts. The population is held at its Census 2022 level, "
    "so a slope is the same on counts and on rates per resident; population growth since then is not adjusted "
    "for. Years before a precinct opened count as missing, areas whose boundaries changed are only trended from "
    "the first full year after the change, the newest year is scaled to the annual basis when it exists only as "
    "quarterly figures, and rising or falling is called only when the test survives Benjamini-Hochberg control "
    "(5% false discoveries) across every area and crime tested."
)
PER = 100_000
PEERS = 10
TREND_YEARS = 10
MIN_TREND_POINTS = 6
PERMUTATIONS = 999
LOCAL_PERMUTATIONS = 9999
ALPHA = 0.05  # false-discovery rate for trends and hotspots
MURDER_EST_BELOW = 5  # fewer murders than this: a count, never a rate, ratio or rank (site lib/scale.ts, F9/J2)
FRAGILE_MARGIN = 0.01  # a trend label this close to ALPHA is marked fragile (Sprint 1 judge, F4)
MONTH_COVERAGE = 0.98  # months reported by fewer stations than this share are left out of windows
EXPECTED_FDR = 0.10  # false-discovery rate for "well above/below expected"
EXPECTED_BAND = 0.10  # one-sided tail used only when no q-value is available
CV_FOLDS = 5
MIN_PRIOR_GROUP = 15  # fewer fitted areas than this: the group uses the national prior
SEED = 20261206


# --------------------------------------------------------------------------- helpers


def _r(value: Any, digits: int = 1) -> float | None:
    if value is None:
        return None
    try:
        f = float(value)
    except (TypeError, ValueError):
        return None
    if math.isnan(f) or math.isinf(f):
        return None
    return round(f, digits)


def _fmt(value: float, digits: int = 0) -> str:
    """South African style, as the site's Intl en-ZA formatting: 12 345,6."""
    text = f"{value:,.{digits}f}"
    return text.replace(",", " ").replace(".", ",")


MONTHS = [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
]


def _month(period: str) -> str:
    """'2026-09' -> 'September 2026'."""
    return f"{MONTHS[int(period[5:7]) - 1]} {period[:4]}"


def _ordinal(n: int) -> str:
    suffix = "th" if 10 <= n % 100 <= 20 else {1: "st", 2: "nd", 3: "rd"}.get(n % 10, "th")
    return f"{n}{suffix}"


def percentile(values: pd.Series) -> pd.Series:
    """0-100: share of other areas with a strictly lower value."""
    valid = values.dropna()
    if len(valid) < 2:
        return pd.Series(np.nan, index=values.index)
    lower = valid.rank(method="min") - 1
    return (lower * 100 / (len(valid) - 1)).round().reindex(values.index)


def bh_qvalues(p: pd.Series) -> pd.Series:
    """Benjamini-Hochberg adjusted p-values (q-values); NaN stays NaN."""
    valid = p.dropna().astype(float)
    m = len(valid)
    if not m:
        return pd.Series(np.nan, index=p.index)
    order = valid.sort_values()
    ranked = order.to_numpy() * m / np.arange(1, m + 1)
    q = np.minimum.accumulate(ranked[::-1])[::-1].clip(max=1.0)
    return pd.Series(q, index=order.index).reindex(p.index)


def poisson_ci(count: float, exposure: float, level: float = 0.95) -> tuple[float, float]:
    """Exact (Garwood) interval for a Poisson rate, per ``PER`` people."""
    a = (1 - level) / 2
    lo = 0.0 if count == 0 else stats.chi2.ppf(a, 2 * count) / 2
    hi = stats.chi2.ppf(1 - a, 2 * count + 2) / 2
    return lo / exposure * PER, hi / exposure * PER


def eb_rates(counts: pd.Series, pop: pd.Series) -> pd.Series:
    """Global empirical Bayes rates per ``PER`` (Marshall's method of moments).

    Kept for reference and tests; ratings use :func:`smoothed_rates`.
    """
    ok = counts.notna() & pop.notna() & (pop > 0)
    y, n = counts[ok].astype(float), pop[ok].astype(float)
    m = y.sum() / n.sum()
    r = y / n
    s2 = (n * (r - m) ** 2).sum() / n.sum()
    a = max(s2 - m / n.mean(), 0.0)
    w = a / (a + m / n) if a > 0 else pd.Series(0.0, index=n.index)
    return ((w * r + (1 - w) * m) * PER).reindex(counts.index)


_GH_X, _GH_W = np.polynomial.hermite.hermgauss(40)


def _pln_loglik(y: np.ndarray, logn: np.ndarray, mu: np.ndarray, tau: float) -> np.ndarray:
    """Per-area log integrand terms at each quadrature node (areas x nodes) and the node log rates.

    Adaptive Gauss-Hermite: the nodes are centred on each area's posterior mode and scaled by its
    posterior spread (Laplace), so large areas, whose likelihood is far narrower than the prior, are
    integrated as accurately as small ones. ``logsumexp`` over the nodes gives each area's log marginal
    likelihood; normalised, the terms are posterior weights.
    """
    # Posterior mode of the log rate by Newton's method (the log posterior is concave).
    m = mu.copy()
    t2 = tau * tau
    for _ in range(50):
        e = np.exp(logn + m)
        grad = y - e - (m - mu) / t2
        hess = -e - 1.0 / t2
        step = grad / hess
        m = m - np.clip(step, -5.0, 5.0)
        if np.max(np.abs(step)) < 1e-10:
            break
    s = 1.0 / np.sqrt(np.exp(logn + m) + 1.0 / t2)
    lam = m[:, None] + math.sqrt(2.0) * s[:, None] * _GH_X[None, :]
    ll = (
        y[:, None] * (logn[:, None] + lam)
        - np.exp(logn[:, None] + lam)
        - gammaln(y + 1)[:, None]
        - (lam - mu[:, None]) ** 2 / (2 * t2)
        - 0.5 * math.log(2 * math.pi * t2)
    )
    log_jac = np.log(math.sqrt(2.0) * s)[:, None] + (_GH_X**2)[None, :] + np.log(_GH_W)[None, :]
    return ll + log_jac, lam


def smoothed_rates(
    counts: pd.Series, pop: pd.Series, group: pd.Series, reference: pd.Series
) -> tuple[pd.Series, dict[str, Any]]:
    """Poisson-lognormal smoothing per ``PER`` residents towards each group's typical rate.

    ``log(rate_i) ~ Normal(mu_group, tau^2)``; ``count_i ~ Poisson(pop_i * rate_i)``. The group means and
    the common spread are fitted by maximum marginal likelihood (Gauss-Hermite quadrature) on the
    ``reference`` areas only. Each area's smoothed rate is its posterior mean. ``exp(mu_group)`` is the
    group's median rate, so shrinkage pulls towards a typical area of the province, not towards the mean,
    which skewed rates push above most areas. Groups with too few reference areas use the national prior.
    """
    ok = counts.notna() & pop.notna() & (pop > 0)
    fit = ok & reference.reindex(counts.index).fillna(False).astype(bool)
    out = pd.Series(np.nan, index=counts.index)
    if fit.sum() < 30:
        return out, {}
    y = counts[fit].to_numpy(float)
    logn = np.log(pop[fit].to_numpy(float))
    g = group.reindex(counts.index).fillna("").astype(str)
    sizes = g[fit].value_counts()
    groups = sorted(sizes[sizes >= MIN_PRIOR_GROUP].index)
    code = {name: i for i, name in enumerate(groups)}
    nat = len(groups)  # the national prior, for small or unknown groups
    gi = np.array([code.get(x, nat) for x in g[fit]])
    base = math.log((y.sum() + 0.5) / np.exp(logn).sum())

    def nll(theta: np.ndarray) -> float:
        mu = theta[:-1][gi]
        ll, _ = _pln_loglik(y, logn, mu, math.exp(theta[-1]))
        return -float(logsumexp(ll, axis=1).sum())

    theta0 = np.array([base] * (nat + 1) + [0.0])
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        res = optimize.minimize(nll, theta0, method="L-BFGS-B")
    if not res.success and not np.isfinite(res.fun):  # pragma: no cover - defensive
        raise RuntimeError(f"rate smoothing did not converge: {res.message}")
    mu_all, tau = res.x[:-1], math.exp(res.x[-1])
    # A group with no fitted areas at all keeps the national prior's starting value: refit it as the median
    # of the group means so it is never an artefact of the optimiser's start.
    if not (gi == nat).any():
        mu_all[nat] = float(np.median(mu_all[:nat])) if nat else base
    ya = counts[ok].to_numpy(float)
    la = np.log(pop[ok].to_numpy(float))
    ga = np.array([code.get(x, nat) for x in g[ok]])
    ll, lam = _pln_loglik(ya, la, mu_all[ga], tau)
    wts = np.exp(ll - logsumexp(ll, axis=1)[:, None])
    post = (wts * np.exp(lam)).sum(axis=1)
    out[ok] = post * PER
    prior = {name: _r(math.exp(mu_all[i]) * PER, 2) for name, i in code.items()}
    return out, {
        "median_rate": prior,
        "national_median_rate": _r(math.exp(mu_all[nat]) * PER, 2),
        "log_sd": _r(tau, 3),
    }


# --------------------------------------------------------------------------- inputs


def features(
    stations: pd.DataFrame,
    profile: dict[str, Any],
    lights: dict[str, dict[str, Any]],
    turnout: pd.Series,
    ses: pd.DataFrame | None = None,
) -> pd.DataFrame:
    """One row per station: the area characteristics the analysis uses.

    ``ses``: municipal Census 2022 measures indexed by municipality code (columns ``matric``,
    ``formal_dwelling``); each area takes its municipality's values.
    """
    rows = []
    has_amen = bool(profile.get("amenities"))
    ses = ses if ses is not None else pd.DataFrame(columns=["matric", "formal_dwelling"])
    for sid in stations.index:
        area = profile["area"].get(sid) or {}
        lt = lights.get(sid) or {}
        am = profile["amenities"].get(sid)
        muni = (profile.get("municipality", {}).get(sid) or {}).get("code")
        counts = {c["key"]: c["in_area"] for c in am["counts"]} if am else {}
        rows.append(
            {
                "id": sid,
                "population": area.get("population"),
                "area_km2": area.get("area_km2"),
                "density": area.get("density"),
                "light_raw": lt.get("mean_5km"),
                "lit_share": lt.get("lit_share_1km"),
                "amenities": sum(counts.values()) if am else (0 if has_amen else None),
                "food": counts.get("food", 0) if has_amen else None,
                "transport": counts.get("transport", 0) if has_amen else None,
                "turnout": turnout.get(sid),
                "matric": ses["matric"].get(muni) if muni in ses.index else None,
                "formal": ses["formal_dwelling"].get(muni) if muni in ses.index else None,
            }
        )
    f = pd.DataFrame(rows).set_index("id").astype("float64")
    f["province"] = stations["province"]
    pop = f["population"].where(f["population"] > 0)
    km2 = f["area_km2"].where(f["area_km2"] > 0)
    f["log_density"] = np.log1p(f["density"])
    f["light"] = np.log1p(f["light_raw"])
    f["amenities_km2"] = np.log1p(f["amenities"] / km2)
    f["food_km2"] = f["food"] / km2
    f["transport_km2"] = f["transport"] / km2
    f["log_pop"] = np.log(pop)
    return f


# --------------------------------------------------------------------------- models


def _nb_fit(y: pd.Series, x: pd.DataFrame, offset: pd.Series) -> Any:
    """NB2 fit, trying several optimisers. Raises when none converges: never a silent Poisson fallback."""
    import statsmodels.api as sm

    last: Exception | None = None
    for method in ("newton", "bfgs", "nm"):
        try:
            with warnings.catch_warnings():
                warnings.simplefilter("ignore")
                model = sm.NegativeBinomial(y, x, offset=offset).fit(disp=0, maxiter=2000, method=method)
            alpha = float(model.params["alpha"])
            if np.isfinite(model.params).all() and alpha > 1e-6 and np.isfinite(model.llf):
                return model
            last = RuntimeError(f"{method}: alpha={alpha}")
        except Exception as e:  # noqa: BLE001 - try the next optimiser
            last = e
    raise RuntimeError(f"negative binomial fit failed: {last}")


def _design(data: pd.DataFrame, cols: list[str], mean: pd.Series, sd: pd.Series, provs: list[str]) -> pd.DataFrame:
    import statsmodels.api as sm

    z = (data[cols] - mean) / sd
    prov = pd.DataFrame({p: (data["province"] == p).astype(float) for p in provs}, index=data.index)
    return sm.add_constant(pd.concat([z, prov], axis=1), has_constant="add")


def _tails(yv: np.ndarray, mu: np.ndarray, alpha: float) -> tuple[np.ndarray, np.ndarray]:
    n = 1 / alpha
    p = n / (n + mu)
    return 1 - stats.nbinom.cdf(yv - 1, n, p), stats.nbinom.cdf(yv, n, p)  # P(Y >= y), P(Y <= y)


def _r2(y: np.ndarray, mu: np.ndarray, logpop: np.ndarray) -> float | None:
    pos = y > 0
    if pos.sum() <= 10:
        return None
    obs = np.log(y[pos]) - logpop[pos]
    fit = np.log(mu[pos]) - logpop[pos]
    return float(np.corrcoef(obs, fit)[0, 1] ** 2)


def fit_expected(y: pd.Series, f: pd.DataFrame, sample: pd.Series | None = None) -> dict[str, Any] | None:
    """Negative binomial (NB2) regression of counts on area characteristics.

    Fitted on ``sample`` (residential areas above the population floor). Returns expected counts,
    predictive tail probabilities, Benjamini-Hochberg q-values for the two-sided test, effects per
    standard deviation of each factor and a goodness-of-fit summary with a cross-validated R².
    """
    cols = [c["key"] for c in FACTORS]
    data = pd.concat([y.rename("y"), f[[*cols, "log_pop", "province"]]], axis=1).dropna()
    if sample is not None:
        data = data[sample.reindex(data.index).fillna(False).astype(bool)]
    cols = [c for c in cols if data[c].std() > 0]
    if len(data) < 50:
        return None
    mean, sd = data[cols].mean(), data[cols].std()
    provs = sorted(data["province"].unique())[1:]
    x = _design(data, cols, mean, sd, provs)
    model = _nb_fit(data["y"], x, data["log_pop"])
    alpha = float(model.params["alpha"])
    beta = model.params.drop("alpha")
    ci = model.conf_int().drop("alpha")
    pvals = model.pvalues.drop("alpha")
    mu = np.exp(x.values @ beta.values + data["log_pop"].values)
    yv = data["y"].values
    p_high, p_low = _tails(yv, mu, alpha)
    p_two = np.minimum(1.0, 2 * np.minimum(p_high, p_low))
    q = bh_qvalues(pd.Series(p_two, index=data.index))
    r2 = _r2(yv, mu, data["log_pop"].values)

    # Cross-validated fit: each area predicted from a model that never saw it.
    rng = np.random.default_rng(SEED)
    fold = rng.permutation(len(data)) % CV_FOLDS
    mu_cv = np.full(len(data), np.nan)
    for k in range(CV_FOLDS):
        tr, te = fold != k, fold == k
        try:
            m_k = _nb_fit(data["y"][tr], x[tr], data["log_pop"][tr])
        except RuntimeError:
            continue
        mu_cv[te] = np.exp(x[te].values @ m_k.params.drop("alpha").values + data["log_pop"].values[te])
    good = np.isfinite(mu_cv)
    r2_cv = _r2(yv[good], mu_cv[good], data["log_pop"].values[good]) if good.sum() > 50 else None

    labels = pd.Series([expected_label(a, b, c) for a, b, c in zip(p_high, p_low, q, strict=True)], index=data.index)
    effects = [
        {
            "key": c,
            "irr": _r(math.exp(beta[c]), 3),
            "lo": _r(math.exp(ci.loc[c, 0]), 3),
            "hi": _r(math.exp(ci.loc[c, 1]), 3),
            "p": _r(pvals[c], 4),
            "sd": _r(sd[c], 3),
        }
        for c in cols
    ]
    n_above, n_below = int((labels == "above").sum()), int((labels == "below").sum())
    return {
        "expected": pd.Series(mu, index=data.index),
        "p_high": pd.Series(p_high, index=data.index),  # P(Y >= y)
        "p_low": pd.Series(p_low, index=data.index),  # P(Y <= y)
        "q": q,
        "label": labels,
        "summary": {
            "n": len(data),
            "alpha": _r(alpha, 3),
            "r2_log_rate": _r(r2, 3),
            "r2_cv": _r(r2_cv, 3),
            "effects": effects,
            "flagged": {
                "above": n_above,
                "below": n_below,
                "share": _r((n_above + n_below) / len(data), 3),
                "fdr": EXPECTED_FDR,
            },
        },
    }


def expected_label(p_high: float, p_low: float, q: float | None = None) -> str:
    """``above``/``below`` expected, or ``in-line``.

    With a q-value (Benjamini-Hochberg over the two-sided test) an area is flagged only when q is below
    ``EXPECTED_FDR``; without one, a one-sided tail below ``EXPECTED_BAND``.
    """
    if q is not None and not (isinstance(q, float) and math.isnan(q)):
        if q >= EXPECTED_FDR:
            return "in-line"
        return "above" if p_high <= p_low else "below"
    if p_high < EXPECTED_BAND:
        return "above"
    if p_low < EXPECTED_BAND:
        return "below"
    return "in-line"


# --------------------------------------------------------------------------- peers


def peer_groups(f: pd.DataFrame, k: int = PEERS, pool: pd.Series | None = None) -> dict[str, list[tuple[str, float]]]:
    """The k areas closest on standardised characteristics (Euclidean), chosen from ``pool``."""
    cols = ["log_pop", "log_density", "light", "lit_share", "amenities_km2"]
    data = f[cols].dropna()
    if pool is not None:
        data = data[pool.reindex(data.index).fillna(False).astype(bool)]
    if len(data) <= k:
        return {}
    z = ((data - data.mean()) / data.std()).values
    ids = data.index.tolist()
    d2 = ((z[:, None, :] - z[None, :, :]) ** 2).sum(axis=2)
    np.fill_diagonal(d2, np.inf)
    nearest = np.argsort(d2, axis=1)[:, :k]
    return {ids[i]: [(ids[j], float(math.sqrt(d2[i, j]))) for j in nearest[i]] for i in range(len(ids))}


# --------------------------------------------------------------------------- trends


def trend(values: list[float | None], years: list[str]) -> dict[str, Any] | None:
    """Theil-Sen slope (% of the median per year) and Mann-Kendall p-value."""
    pts = [(i, v) for i, v in enumerate(values) if v is not None and not math.isnan(v)]
    if len(pts) < MIN_TREND_POINTS:
        return None
    x = np.array([p[0] for p in pts], dtype=float)
    y = np.array([p[1] for p in pts], dtype=float)
    med = float(np.median(y))
    if med <= 0 or np.all(y == y[0]):
        return None
    slope = stats.theilslopes(y, x)[0]
    tau, p = stats.kendalltau(x, y)
    return {
        "slope_pct": _r(slope / med * 100, 1),
        "tau": _r(tau, 3),
        "p": _r(p, 4),
        "from": years[int(x[0])],
        "to": years[int(x[-1])],
    }


def trend_label(t: dict[str, Any] | None) -> str | None:
    """Rising or falling when the (false-discovery adjusted, if present) p-value is below ``ALPHA``."""
    if t is None or t["p"] is None:
        return None
    p = t["q"] if t.get("q") is not None else t["p"]
    if p < ALPHA and (t["slope_pct"] or 0) > 0:
        return "rising"
    if p < ALPHA and (t["slope_pct"] or 0) < 0:
        return "falling"
    return "no-clear-trend"


def trend_fragile(t: dict[str, Any] | None) -> bool:
    """A label whose adjusted p-value sits within ``FRAGILE_MARGIN`` of ``ALPHA``, either side: one more year
    of figures could flip it (Rondebosch: q = 0.045, "falling"). Marked so a refresh flip is not news."""
    if t is None or t["p"] is None:
        return False
    p = t["q"] if t.get("q") is not None else t["p"]
    return abs(p - ALPHA) <= FRAGILE_MARGIN


def opened(series: list[float | None]) -> int | None:
    """Index of the first year with any recorded crime, when earlier years exist and are empty."""
    first = next((i for i, v in enumerate(series) if v is not None and not math.isnan(v) and v > 0), None)
    return first if first is not None and first > 0 else None


def closed(series: list[float | None]) -> int | None:
    """Index of the last year with recorded crime, when later years exist and are empty."""
    vals = [v is not None and not math.isnan(v) and v > 0 for v in series]
    if not any(vals):
        return None
    last = len(vals) - 1 - vals[::-1].index(True)
    return last if last < len(vals) - 1 else None


def boundary_changes(
    totals: dict[str, list[float | None]], years: list[str], neighbours: dict[str, list[str]]
) -> dict[str, dict[str, Any]]:
    """Precincts opened or closed inside the series, and the neighbour they were carved from or merged into.

    A new precinct's parent is the neighbouring precinct whose total fell most when it opened (at least
    15% and at least a third of the new precinct's first full year). A closed precinct's heir is the
    neighbour whose total rose most. Both sides are trended only from the first full year after the change.
    Returns ``{station: {"start": index, "year": ..., "kind": "opened"|"carved"|"closed"|"merged", "with": [...]}}``.
    """

    def val(sid: str, i: int) -> float:
        s = totals.get(sid) or []
        v = s[i] if 0 <= i < len(s) else None
        return 0.0 if v is None or math.isnan(v) else float(v)

    out: dict[str, dict[str, Any]] = {}

    def mark(sid: str, start: int, kind: str, other: str | None) -> None:
        cur = out.get(sid)
        if cur is None or start > cur["start"]:
            out[sid] = {"start": start, "year": years[min(start, len(years) - 1)], "kind": kind, "with": []}
        if other and other not in out[sid]["with"]:
            out[sid]["with"].append(other)

    for sid, s in totals.items():
        o = opened(s)
        if o is not None:
            start = min(o + 1, len(years) - 1)
            first_full = val(sid, start) or val(sid, o)
            best, best_ratio = None, 0.85
            for nb in neighbours.get(sid, []):
                before = val(nb, o - 1)
                after = min(val(nb, o), val(nb, start)) if start != o else val(nb, o)
                if before <= 0:
                    continue
                ratio = after / before
                if ratio < best_ratio and (before - after) >= first_full / 3:
                    best, best_ratio = nb, ratio
            mark(sid, start, "opened", best)
            if best:
                mark(best, start, "carved", sid)
        c = closed(s)
        if c is not None:
            start = min(c + 1, len(years) - 1)
            last_full = val(sid, c - 1) or val(sid, c)
            best, best_ratio = None, 1.15
            for nb in neighbours.get(sid, []):
                before = val(nb, c - 1)
                after = max(val(nb, c), val(nb, start))
                if before <= 0:
                    continue
                ratio = after / before
                if ratio > best_ratio and (after - before) >= last_full / 3:
                    best, best_ratio = nb, ratio
            if best:
                mark(best, min(start + 1, len(years) - 1) if val(best, start) else start, "merged", sid)
    return out


def momentum(recent: pd.Series, before: pd.Series) -> pd.DataFrame:
    """Last 12 months vs the 12 before, scaled by how much stations typically move.

    Under pure Poisson noise z = (r - b) / sqrt(r + b) is standard normal.
    Real counts vary more than that, so z is divided by the robust spread of z
    across all stations after removing the national shift: a change is
    "notable" when it stands out from what most stations saw.
    """
    both = recent.notna() & before.notna() & ((recent + before) > 0)
    r, b = recent[both], before[both]
    z = (r - b) / np.sqrt(r + b)
    big = (r + b) >= 50
    centre = float(z[big].median()) if big.any() else 0.0
    spread = float(stats.median_abs_deviation(z[big], scale="normal")) if big.sum() > 10 else 1.0
    spread = max(spread, 1.0)
    za = (z - centre) / spread
    return pd.DataFrame(
        {"recent": r, "before": b, "change": (r - b) / b.replace(0, np.nan), "z": za},
    )


# --------------------------------------------------------------------------- spatial


def spatial_weights(ids: list[str], near: dict[str, list[str]]) -> list[np.ndarray]:
    pos = {sid: i for i, sid in enumerate(ids)}
    return [np.array([pos[n] for n in near.get(sid, []) if n in pos], dtype=int) for sid in ids]


def morans(
    values: pd.Series, near: dict[str, list[str]], perms: int = PERMUTATIONS, local_perms: int | None = None
) -> dict[str, Any] | None:
    """Global and local Moran's I with conditional permutation pseudo p-values.

    Local clusters are called only where the Benjamini-Hochberg q-value over all areas is below ``ALPHA``.
    """
    local_perms = local_perms or perms
    v = values.dropna()
    ids = v.index.tolist()
    nb = spatial_weights(ids, near)
    keep = [i for i, n in enumerate(nb) if len(n)]
    if len(keep) < 30:
        return None
    ids = [ids[i] for i in keep]
    v = v.loc[ids]
    nb = spatial_weights(ids, near)
    keep2 = [i for i, n in enumerate(nb) if len(n)]
    ids = [ids[i] for i in keep2]
    v = v.loc[ids]
    nb = spatial_weights(ids, near)
    x = v.values.astype(float)
    z = (x - x.mean()) / x.std()
    n = len(z)
    from scipy import sparse

    rows = np.concatenate([np.full(len(nbi), i) for i, nbi in enumerate(nb)])
    cols = np.concatenate(nb)
    vals = np.concatenate([np.full(len(nbi), 1 / len(nbi)) for nbi in nb])
    w = sparse.csr_matrix((vals, (rows, cols)), shape=(n, n))
    lag = w @ z
    local = z * lag
    global_i = float(local.sum() / (z**2).sum())
    rng = np.random.default_rng(SEED)

    # Global: permute all values.
    perm = np.stack([rng.permutation(z) for _ in range(perms)], axis=1)
    sims = (perm * (w @ perm)).sum(axis=0) / (z**2).sum()
    g_p = (np.sum(sims >= global_i) + 1) / (perms + 1) if global_i > 0 else (np.sum(sims <= global_i) + 1) / (perms + 1)

    # Local: hold z_i fixed, draw its neighbours' values from everyone else.
    p_local = np.ones(n)
    for i, nbi in enumerate(nb):
        k = len(nbi)
        if k == 0:
            continue
        draw = rng.integers(0, n - 1, size=(local_perms, k))
        draw[draw >= i] += 1
        sim = z[i] * z[draw].mean(axis=1)
        if local[i] >= 0:
            p_local[i] = (np.sum(sim >= local[i]) + 1) / (local_perms + 1)
        else:
            p_local[i] = (np.sum(sim <= local[i]) + 1) / (local_perms + 1)
    q_local = bh_qvalues(pd.Series(p_local, index=ids)).to_numpy()
    quad = np.where(
        z >= 0,
        np.where(lag >= 0, "hot", "high-outlier"),
        np.where(lag >= 0, "low-outlier", "cold"),
    )
    cluster = pd.Series(np.where(q_local < ALPHA, quad, ""), index=ids)
    return {
        "global": {"i": _r(global_i, 3), "p": _r(g_p, 4), "n": n},
        "local": pd.DataFrame({"cluster": cluster, "p": p_local, "q": q_local, "z": z, "lag": lag}, index=ids),
    }


# --------------------------------------------------------------------------- national


def concentration(counts: pd.Series, pop: pd.Series, order_by: pd.Series | None = None) -> dict[str, Any] | None:
    """How unevenly crime falls on residents: a population-weighted Lorenz curve.

    Areas are ordered by ``order_by`` (smoothed rates) when given, so chance highs in small areas do not
    inflate the concentration.
    """
    ok = counts.notna() & pop.notna() & (pop > 0)
    if order_by is not None:
        ok &= order_by.reindex(counts.index).notna()
    c, p = counts[ok].astype(float), pop[ok].astype(float)
    if c.sum() <= 0:
        return None
    key = order_by.reindex(c.index) if order_by is not None else c / p
    order = key.sort_values(ascending=False).index
    cp = (p[order].cumsum() / p.sum()).values
    cc = (c[order].cumsum() / c.sum()).values
    cp, cc = np.concatenate([[0], cp]), np.concatenate([[0], cc])
    grid = np.linspace(0, 1, 21)
    curve = np.interp(grid, cp, cc)
    # Gini from the Lorenz curve (sorted descending: area above the diagonal).
    gini = float(2 * np.trapezoid(cc, cp) - 1)
    share_10 = float(np.interp(0.10, cp, cc))
    pop_for_half = float(np.interp(0.5, cc, cp))
    return {
        "curve": [_r(v, 4) for v in curve],
        "gini": _r(gini, 3),
        "top10_share": _r(share_10, 3),
        "pop_for_half": _r(pop_for_half, 3),
    }


def seasonality(months: pd.DataFrame, key: str) -> list[float | None] | None:
    """Average month-of-year index (1 = an average month), April first."""
    m = months[months["category"] == key]
    if m.empty:
        return None
    tot = m.groupby("period")["count"].sum()
    df = pd.DataFrame({"count": tot})
    df["fy"] = [p[:4] if int(p[5:7]) >= 4 else str(int(p[:4]) - 1) for p in df.index]
    df["m"] = [int(p[5:7]) for p in df.index]
    full = df.groupby("fy")["m"].nunique()
    df = df[df["fy"].isin(full[full == 12].index)]
    if df.empty:
        return None
    df["index"] = df["count"] / df.groupby("fy")["count"].transform("mean")
    by = df.groupby("m")["index"].mean()
    order = [4, 5, 6, 7, 8, 9, 10, 11, 12, 1, 2, 3]
    return [_r(by.get(mm), 3) for mm in order]


def partial_spearman(x: pd.Series, y: pd.Series, control: pd.Series) -> tuple[float | None, float | None, int]:
    """Spearman correlation of x and y with ``control`` partialled out of both (on ranks)."""
    d = pd.concat([x, y, control], axis=1).dropna()
    n = len(d)
    if n < 30:
        return None, None, n
    r = d.rank().to_numpy(float)
    c = np.column_stack([np.ones(n), r[:, 2]])
    res = [r[:, j] - c @ np.linalg.lstsq(c, r[:, j], rcond=None)[0] for j in (0, 1)]
    if res[0].std() == 0 or res[1].std() == 0:
        return None, None, n
    rho = float(np.corrcoef(res[0], res[1])[0, 1])
    df = n - 3
    t = rho * math.sqrt(df / max(1e-12, 1 - rho**2))
    p = float(2 * stats.t.sf(abs(t), df))
    return rho, p, n


def correlations(
    f: pd.DataFrame,
    rates: dict[str, pd.Series],
    turnout_label: str | None = None,
    sample: pd.Series | None = None,
) -> dict[str, Any]:
    """Partial Spearman correlations of area factors with smoothed rates, allowing for log population."""
    idx = f.index if sample is None else f.index[sample.reindex(f.index).fillna(False).astype(bool)]
    ctrl = f["log_pop"].reindex(idx)
    rows = []
    for fac in CORR_FACTORS:
        if fac["key"] == "turnout" and turnout_label:
            fac = {**fac, "label": turnout_label}
        cells = []
        for key in KEYS:
            rho, p, n = partial_spearman(f[fac["key"]].reindex(idx), rates[key].reindex(idx), ctrl)
            cells.append({"key": key, "rho": _r(rho, 2), "p": _r(p, 4), "n": n})
        rows.append({"key": fac["key"], "label": fac["label"], "cells": cells})
    # Crime types with each other: do the same places suffer every crime?
    cross = []
    for a in KEYS[1:]:
        cells = []
        for b in KEYS[1:]:
            rho = partial_spearman(rates[a].reindex(idx), rates[b].reindex(idx), ctrl)[0]
            cells.append(_r(rho, 2))
        cross.append({"key": a, "cells": cells})
    return {"factors": rows, "crime": cross, "method": CORR_NOTE}


# --------------------------------------------------------------------------- main


def analyse(
    *,
    stations: pd.DataFrame,
    latest: Callable[[str], pd.Series],
    series: Callable[[str, str], list[float | None]],
    years: list[str],
    national_series: Callable[[str], list[float | None]],
    months: pd.DataFrame,
    f: pd.DataFrame,
    neighbours: dict[str, list[str]],
    active: list[str],
    turnout_label: str | None = None,
    nonresidential: dict[str, str | None] | None = None,
    boundaries: dict[str, dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Run every analysis.

    ``latest(key)`` gives the newest full-year counts by station; ``series(sid, key)`` the yearly series
    for trends (years before a precinct opened as None, the newest year on the annual basis).
    ``nonresidential`` marks ports, airports and business districts: they are rated but never used to fit
    a prior, a model or a cluster. ``boundaries`` (from :func:`boundary_changes`) says where an area's
    trend has to start.
    """
    nonres = nonresidential or {}
    boundaries = boundaries or {}
    ids = [s for s in active if s in f.index]
    f = f.loc[ids]
    pop = f["population"].where(f["population"] > 0)
    names = stations["name"]
    province = stations["province"].reindex(ids)
    counts = {k: latest(k).reindex(ids).astype("float64") for k in set(KEYS) | set(MIX_KEYS)}

    # Who is rated: enough residents. Who shapes priors, models and clusters: rated and residential.
    rated = pop >= POPULATION_FLOOR
    residential = rated & pd.Series([not nonres.get(s) for s in ids], index=ids)

    # Rates and smoothed rates (rated areas only).
    raw = {k: counts[k] / pop * PER for k in KEYS}
    priors: dict[str, Any] = {}
    eb: dict[str, pd.Series] = {}
    for k in KEYS:
        sm_k, priors[k] = smoothed_rates(counts[k], pop, province, residential)
        eb[k] = sm_k.where(rated)
    eb_pct = {k: percentile(eb[k]) for k in KEYS}
    nat_rate = {k: float(counts[k][pop.notna()].sum() / pop.sum() * PER) for k in KEYS}

    # Severity-weighted rate per resident: kept in the data for reference, rated areas only.
    weighted = sum(latest(c).reindex(ids).fillna(0) * w for c, w in config.RISK_WEIGHTS.items())
    weighted = weighted.where(counts[config.TOTAL].notna())
    score_rate = smoothed_rates(weighted, pop, province, residential)[0].where(rated)
    score = percentile(score_rate)

    # Expected counts: fitted on residential areas only.
    models: dict[str, dict[str, Any]] = {}
    for k in KEYS:
        fit = fit_expected(counts[k], f, residential)
        if fit:
            models[k] = fit

    # Peers: among residential rated areas.
    peers = peer_groups(f, pool=residential)

    # Trends over the last ten full years, after boundary changes, with false-discovery control.
    window = years[-TREND_YEARS:]
    off = len(years) - len(window)
    nat_trend = {k: trend(national_series(k)[off:], window) for k in KEYS}
    trends: dict[str, dict[str, Any]] = {}
    for sid in ids:
        trends[sid] = {}
        b = boundaries.get(sid)
        for k in KEYS:
            s = list(series(sid, k))
            if b:
                s = [None if i < b["start"] else v for i, v in enumerate(s)]
            t = trend(s[off:], window)
            if t:
                if b and b["start"] > off:
                    t["since_change"] = {"year": b["year"], "kind": b["kind"], "with": list(b["with"])}
                trends[sid][k] = t
    all_p = pd.Series({(sid, k): t["p"] for sid, d in trends.items() for k, t in d.items() if t["p"] is not None})
    all_q = bh_qvalues(all_p) if len(all_p) else all_p
    for (sid, k), q in all_q.items():
        trends[sid][k]["q"] = _r(q, 4)
    for sid in ids:
        for t in trends[sid].values():
            t["label"] = trend_label(t)
            t["fragile"] = trend_fragile(t)

    # Momentum: last 12 months vs the 12 before.
    tot_m = months[months["category"] == config.TOTAL]
    # Only months that (almost) every station reports, so one early or partial file cannot shift the window,
    # and only stations with all 24 months, so no station compares unequal spans.
    cover = tot_m.groupby("period")["station_id"].nunique()
    periods = sorted(cover[cover >= MONTH_COVERAGE * cover.max()].index) if len(cover) else []
    mom = None
    mom_meta = None
    if len(periods) >= 24:
        last12, prev12 = periods[-12:], periods[-24:-12]
        span = tot_m[tot_m["period"].isin(last12 + prev12)]
        full = span.groupby("station_id")["period"].nunique()
        span = span[span["station_id"].isin(full[full == 24].index)]
        rec = span[span["period"].isin(last12)].groupby("station_id")["count"].sum()
        bef = span[span["period"].isin(prev12)].groupby("station_id")["count"].sum()
        mom = momentum(rec.reindex(ids).astype(float), bef.reindex(ids).astype(float))
        mom_meta = {
            "recent": [last12[0], last12[-1]],
            "before": [prev12[0], prev12[-1]],
            "national_change": _r((rec.sum() - bef.sum()) / bef.sum(), 4) if bef.sum() else None,
        }

    # Spatial clusters on log smoothed rates, residential rated areas only.
    spatial: dict[str, dict[str, Any]] = {}
    for k in [config.TOTAL, "murder", "robbery-aggravating", "burglary-residential"]:
        vals = eb[k].where(residential)
        res = morans(np.log(vals.where(vals > 0)), neighbours, local_perms=LOCAL_PERMUTATIONS)
        if res:
            spatial[k] = res

    # Crime mix.
    total = counts[config.TOTAL]
    nat_share = {k: float(counts[k].sum() / total.sum()) for k in MIX_KEYS}

    # ---------------------------------------------------------------- per station
    per: dict[str, dict[str, Any]] = {}
    for sid in ids:
        p = pop.get(sid)
        name = str(names.get(sid, sid))
        a: dict[str, Any] = {"population": int(p) if p is not None and not math.isnan(p) else None}
        is_rated = bool(rated.get(sid, False))
        a["rated"] = is_rated

        rates = []
        for k in KEYS:
            c = counts[k].get(sid)
            if c is None or math.isnan(c) or a["population"] is None:
                continue
            lo, hi = poisson_ci(c, p)
            rates.append(
                {
                    "key": k,
                    "count": int(c),
                    # Below the population floor only the count is published.
                    "rate": _r(raw[k].get(sid)) if is_rated else None,
                    "lo": _r(lo) if is_rated else None,
                    "hi": _r(hi) if is_rated else None,
                    "eb": _r(eb[k].get(sid)) if is_rated else None,
                    "pct": None if not is_rated or math.isnan(eb_pct[k].get(sid, np.nan)) else int(eb_pct[k][sid]),
                    "national": _r(nat_rate[k]),
                }
            )
        a["rates"] = rates

        exp = []
        for k, m in models.items():
            if sid not in m["expected"].index:
                continue
            mu = float(m["expected"][sid])
            act = float(counts[k][sid])
            ph, pl = float(m["p_high"][sid]), float(m["p_low"][sid])
            exp.append(
                {
                    "key": k,
                    "actual": int(act),
                    "expected": _r(mu, 1),
                    "ratio": _r(act / mu, 2) if mu > 0 else None,
                    "p_high": _r(ph, 3),
                    "p_low": _r(pl, 3),
                    "q": _r(m["q"][sid], 3),
                    "label": str(m["label"][sid]),
                }
            )
        a["expected"] = exp

        if sid in peers:
            group = [sid] + [pid for pid, _ in peers[sid]]

            def rank_in(key: str, group: list[str] = group) -> dict[str, Any] | None:
                vals = eb[key].reindex(group).to_numpy()
                me, others = vals[0], vals[1:][~np.isnan(vals[1:])]
                if np.isnan(me) or not len(others):
                    return None
                med = float(np.median(others))
                return {
                    "rank": int((others > me).sum() + 1),
                    "of": len(others) + 1,
                    "median": _r(med),
                    "ratio": _r(me / med, 2) if med > 0 else None,
                }

            standing = {k: rank_in(k) for k in KEYS}
            a["peers"] = {
                "areas": [
                    {
                        "id": pid,
                        "name": str(names.get(pid, pid)),
                        "province": str(stations["province"].get(pid, "")),
                        "distance": _r(dist, 2),
                        "population": int(pop[pid]) if not math.isnan(pop.get(pid, np.nan)) else None,
                        "total_rate": _r(eb[config.TOTAL].get(pid), 0),
                        "murder_rate": _r(eb["murder"].get(pid), 1),
                        # The site prints "too few cases" in place of the smoothed rate below MURDER_EST_BELOW.
                        "murder_count": (
                            int(counts["murder"][pid]) if not math.isnan(counts["murder"].get(pid, np.nan)) else None
                        ),
                    }
                    for pid, dist in peers[sid]
                ],
                "standing": {k: v for k, v in standing.items() if v},
            }
        else:
            a["peers"] = None

        a["trends"] = [
            {**trends[sid][k], "key": k, "national": nat_trend[k]["slope_pct"] if nat_trend.get(k) else None}
            for k in KEYS
            if k in trends.get(sid, {})
        ]
        a["boundary_change"] = boundaries.get(sid)

        b = boundaries.get(sid)
        if mom is not None and sid in mom.index and not (b and b["start"] >= len(years) - 2):
            r = mom.loc[sid]
            a["momentum"] = {
                "recent": int(r["recent"]),
                "before": int(r["before"]),
                "change": _r(r["change"], 4),
                "z": _r(r["z"], 2),
                "notable": bool(abs(r["z"]) >= 1.96 and (r["recent"] + r["before"]) >= 50),
            }
        else:
            a["momentum"] = None

        a["clusters"] = [
            {"key": k, "type": str(res["local"].at[sid, "cluster"]), "p": _r(res["local"].at[sid, "p"], 4)}
            for k, res in spatial.items()
            if sid in res["local"].index and res["local"].at[sid, "cluster"]
        ]

        t = total.get(sid)
        mix = []
        if t and not math.isnan(t) and t > 0:
            for k in MIX_KEYS:
                c = counts[k].get(sid)
                if c is None or math.isnan(c) or nat_share[k] == 0:
                    continue
                share = c / t
                mix.append({"key": k, "count": int(c), "share": _r(share, 4), "lq": _r(share / nat_share[k], 2)})
            mix.sort(key=lambda m: -(m["lq"] or 0))
        a["mix"] = mix

        a["score_rate"] = _r(score_rate.get(sid), 1)
        a["findings"] = findings(name, a, stations.loc[sid, "province"], mom_meta, years, models, nonres.get(sid))
        per[sid] = a

    # ---------------------------------------------------------------- national
    corr_rates = {k: eb[k] for k in KEYS}
    rank_rows = pd.DataFrame(
        {
            "name": names.reindex(ids),
            "province": stations["province"].reindex(ids),
            "population": pop,
        }
    )

    def top_expected(k: str, side: str, n: int = 10) -> list[dict[str, Any]]:
        m = models.get(k)
        if not m:
            return []
        df = pd.DataFrame({"actual": counts[k], "expected": m["expected"], "label": m["label"]}).dropna()
        df = df[(df["expected"] >= 5) & (df["label"] == side)]
        df["ratio"] = df["actual"] / df["expected"]
        df = df.sort_values("ratio", ascending=(side == "below")).head(n)
        return [
            {
                "id": sid,
                "name": str(names[sid]),
                "province": str(stations.at[sid, "province"]),
                "actual": int(r.actual),
                "expected": _r(r.expected, 0),
                "ratio": _r(r.ratio, 2),
            }
            for sid, r in df.iterrows()
        ]

    def trend_table(k: str, label: str, n: int = 10, min_count: int = 100) -> list[dict[str, Any]]:
        """Clearest rises or falls among residential rated areas whose boundaries did not change."""
        rows = []
        for sid in ids:
            t = trends.get(sid, {}).get(k)
            if not t or t["label"] != label or not residential.get(sid, False) or sid in boundaries:
                continue
            c = counts[k].get(sid)
            if c is None or math.isnan(c) or c < min_count:
                continue
            rows.append(
                {
                    "id": sid,
                    "name": str(names[sid]),
                    "province": str(stations.at[sid, "province"]),
                    "slope_pct": t["slope_pct"],
                    "p": t["p"],
                    "q": t.get("q"),
                    "fragile": bool(t.get("fragile")),
                    "count": int(c),
                }
            )
        rows.sort(key=lambda r: -(r["slope_pct"] or 0) if label == "rising" else (r["slope_pct"] or 0))
        return rows[:n]

    def trend_counts(k: str) -> dict[str, int]:
        labels = [trends[s][k]["label"] for s in ids if k in trends.get(s, {})]
        return {lab: labels.count(lab) for lab in ("rising", "falling", "no-clear-trend")}

    hotspots = {}
    for k, res in spatial.items():
        loc = res["local"]
        hot = loc[loc["cluster"] == "hot"].sort_values("z", ascending=False)
        hotspots[k] = {
            "global": res["global"],
            "counts": {t: int((loc["cluster"] == t).sum()) for t in ("hot", "cold", "high-outlier", "low-outlier")},
            "fdr": ALPHA,
            "hot": [
                {
                    "id": sid,
                    "name": str(names[sid]),
                    "province": str(stations.at[sid, "province"]),
                    "rate": _r(eb[k][sid], 1),
                }
                for sid in hot.index[:15]
            ],
        }

    scatter = {
        "light_total": [
            [_r(f.at[sid, "light_raw"], 2), _r(eb[config.TOTAL][sid], 0), sid]
            for sid in ids
            if residential.get(sid, False) and not (pd.isna(f.at[sid, "light_raw"]) or pd.isna(eb[config.TOTAL][sid]))
        ],
        "density_murder": [
            [_r(f.at[sid, "density"], 0), _r(eb["murder"][sid], 1), sid]
            for sid in ids
            if residential.get(sid, False) and not (pd.isna(f.at[sid, "density"]) or pd.isna(eb["murder"][sid]))
        ],
    }

    national = {
        "keys": [{"key": k, "label": SHORT[k]} for k in KEYS],
        "labels": SHORT,
        "n": len(ids),
        "n_rated": int(rated.sum()),
        "n_residential": int(residential.sum()),
        "population_floor": POPULATION_FLOOR,
        "rates": {k: _r(nat_rate[k]) for k in KEYS},
        "smoothing": {
            "method": (
                "Poisson-lognormal: each rate is pulled towards its province's median rate, fitted on residential "
                f"areas with at least {_fmt(POPULATION_FLOOR)} residents; areas below that floor are not rated."
            ),
            "priors": priors,
        },
        "factors": FACTORS,
        "models": {k: m["summary"] for k, m in models.items()},
        "model_note": MODEL_NOTE,
        "correlations": correlations(f, corr_rates, turnout_label, residential),
        "concentration": {
            k: concentration(counts[k], pop, eb[k])
            for k in [config.TOTAL, "murder", "carjacking", "burglary-residential"]
        },
        "seasonality": {
            k: seasonality(months, k) for k in [config.TOTAL, "murder", "burglary-residential", "carjacking"]
        },
        "trends": {
            "window": [window[0], window[-1]],
            "method": TREND_NOTE,
            "fdr": ALPHA,
            "tests": len(all_p),
            "boundary_changes": len(boundaries),
            "national": {k: nat_trend[k] for k in KEYS},
            "counts": {k: trend_counts(k) for k in KEYS},
            "rising": trend_table(config.TOTAL, "rising"),
            "falling": trend_table(config.TOTAL, "falling"),
            "murder_rising": trend_table("murder", "rising", min_count=20),
        },
        "momentum": mom_meta,
        "spatial": hotspots,
        "expected": {
            k: {"above": top_expected(k, "above"), "below": top_expected(k, "below")} for k in [config.TOTAL, "murder"]
        },
        "expected_note": (
            "An area is listed as well above or below expected when the model would rarely produce its count "
            f"(two-sided, with false discoveries held to {_fmt(EXPECTED_FDR * 100)}% across all areas). "
            "A gap says the area differs from areas with similar figures in this model; it does not say why. "
            "Under-reporting, boundaries, visitors and the model's missing income and employment data can all "
            "produce one."
        ),
        "scatter": scatter,
        "mix_national": [{"key": k, "share": _r(nat_share[k], 4)} for k in MIX_KEYS],
    }
    national["findings"] = national_findings(national, rank_rows)
    return {"stations": per, "national": national, "score": score, "score_rate": score_rate, "smoothed": eb}


# --------------------------------------------------------------------------- words


def findings(
    name: str,
    a: dict[str, Any],
    province: str,
    mom_meta: dict[str, Any] | None,
    years: list[str],
    models: dict[str, Any] | None = None,
    nonresidential: str | None = None,
) -> list[dict[str, str]]:
    """Plain-language findings for one area, most important first."""
    out: list[tuple[int, str, str]] = []
    if not a.get("rated", True):
        people = a.get("population")
        out.append(
            (
                95,
                "small",
                f"Fewer than {_fmt(POPULATION_FLOOR)} people live in the {name} area"
                + (f" (Census 2022: {_fmt(people)})" if people else "")
                + ". A few cases change a rate per resident by a lot, so no rate, rating or comparison is given; "
                "the counts are as SAPS recorded them.",
            )
        )
        return [{"kind": k, "text": t} for _, k, t in out]
    if nonresidential:
        what = {
            "port": "a harbour",
            "airport": "an airport",
            "cbd": "a city centre",
            "commercial": "a business and shopping area",
        }[nonresidential]
        out.append(
            (
                95,
                "visitors",
                f"{name} is {what}: many more people work, shop or travel through it than live in it, so crime "
                "per resident overstates the risk to residents.",
            )
        )
    rates = {r["key"]: r for r in a["rates"]}
    t = rates.get(config.TOTAL)
    if t and t["pct"] is not None:
        out.append(
            (
                90,
                "rate",
                f"Per resident, {name} records {_fmt(t['eb'] if t.get('eb') is not None else t['rate'])} "
                "serious crimes (all community-reported crime, thefts included) per 100 000 residents a year, "
                f"smoothed for small populations (national: {_fmt(t['national'])}): " + _pct_phrase(t["pct"]) + ".",
            )
        )
    exp = {e["key"]: e for e in a["expected"]}
    m_count = (rates.get("murder") or {}).get("count")
    # Below MURDER_EST_BELOW murders there are too few cases to compare: no model gap, no hotspot (judge R3, J2).
    few_murders = m_count is not None and m_count < MURDER_EST_BELOW
    for k in ["murder", config.TOTAL, "robbery-aggravating", "burglary-residential", "carjacking"]:
        e = exp.get(k)
        if not e or e["label"] == "in-line" or not e["ratio"] or e["expected"] < 3:
            continue
        if k == "murder" and few_murders:
            continue
        word = "more" if e["label"] == "above" else "fewer"
        out.append(
            (
                85 if k in ("murder", config.TOTAL) else 70,
                "expected",
                f"{SHORT[k]}: {_fmt(e['actual'])} recorded, against about {_fmt(e['expected'])} for areas with "
                f"similar population, density, night-time light, amenities, municipal education and housing in "
                f"{province}. That is clearly {word} than the model predicts; the model cannot say why.",
            )
        )
    peers = a.get("peers")
    if peers and peers["standing"].get(config.TOTAL):
        s = peers["standing"][config.TOTAL]
        rel = (
            "the highest"
            if s["rank"] == 1
            else "the lowest"
            if s["rank"] == s["of"]
            else f"the {_ordinal(s['rank'])} highest"
        )
        out.append(
            (
                75,
                "peers",
                f"Among the {s['of'] - 1} areas in the country most like it, {name} has {rel} serious-crime rate "
                f"({_fmt(s['ratio'], 1)}× their median).",
            )
        )
    tr = {x["key"]: x for x in a["trends"]}
    for k in [config.TOTAL, "murder"]:
        x = tr.get(k)
        if not x or x["label"] == "no-clear-trend":
            continue
        verb = "risen" if x["label"] == "rising" else "fallen"
        nat = x.get("national")
        vs = ""
        if nat is not None:
            diff = (x["slope_pct"] or 0) - nat
            vs = (
                f", against {_fmt(nat, 1)}% a year nationally"
                if abs(diff) >= 1
                else ", in step with the national trend"
            )
        change = x.get("since_change")
        why = ""
        if change:
            why = " (counted from then because the precinct's boundaries changed)"
        out.append(
            (
                80 if k == config.TOTAL else 72,
                "trend",
                f"{SHORT[k]} has {verb} by about {_fmt(abs(x['slope_pct']), 1)}% a year since {x['from']}{why}, "
                f"a trend that holds up after allowing for the thousands of areas and crimes tested{vs}.",
            )
        )
    m = a.get("momentum")
    if m and m["notable"] and mom_meta and m["change"] is not None:
        verb = "up" if m["change"] > 0 else "down"
        out.append(
            (
                78,
                "momentum",
                f"The 12 months to {_month(mom_meta['recent'][1])} are {verb} {_fmt(abs(m['change']) * 100)}% on "
                f"the 12 before, a bigger move than most areas saw.",
            )
        )
    for c in a["clusters"]:
        k = c["key"]
        if k == "murder" and few_murders:
            continue
        label = SHORT[k].lower()
        text = {
            "hot": f"{name}'s {label} rate is high and the areas next to it average high rates too.",
            "cold": f"{name}'s {label} rate is low and the areas next to it average low rates too.",
            "high-outlier": f"{name}'s {label} rate is high while the areas next to it average low rates.",
            "low-outlier": f"{name}'s {label} rate is low while the areas next to it average high rates.",
        }.get(c["type"])
        if text:
            out.append((76 if c["type"] == "hot" else 60, "cluster", text))
    lead = [x for x in a["mix"] if (x["lq"] or 0) >= 1.5 and x["count"] >= 20]
    if lead:
        x = lead[0]
        out.append(
            (
                65,
                "mix",
                f"The crime mix leans towards {SHORT.get(x['key'], x['key']).lower()}: "
                f"{_fmt((x['share'] or 0) * 100, 1)}% of serious crime here, {_fmt(x['lq'], 1)}× its share nationally.",
            )
        )
    out.sort(key=lambda o: -o[0])
    return [{"kind": k, "text": t} for _, k, t in out]


def _pct_phrase(pct: int) -> str:
    if pct >= 100:
        return "the highest rate of any area"
    if pct <= 0:
        return "the lowest rate of any area"
    if pct >= 50:
        return f"higher than {pct}% of areas"
    return f"lower than {100 - pct}% of areas"


def national_findings(n: dict[str, Any], rows: pd.DataFrame) -> list[str]:
    out = []
    c = n["concentration"].get("murder")
    if c:
        out.append(
            f"Murder is concentrated: the areas with the highest murder rates, home to 10% of South Africans, "
            f"record {_fmt(c['top10_share'] * 100)}% of murders, and half of all murders are recorded in areas "
            f"home to {_fmt(c['pop_for_half'] * 100)}% of the population."
        )
    s = n["spatial"].get("murder")
    if s and s["global"]["i"] is not None:
        gp = "p ≤ 0,001" if s["global"]["p"] <= 0.001 else f"p = {_fmt(s['global']['p'], 3)}"
        out.append(
            f"Murder rates in neighbouring areas are alike (Moran's I = {_fmt(s['global']['i'], 2)}, {gp}). "
            f"{s['counts']['hot']} residential areas have a high murder rate with neighbours that average high "
            f"rates too, after allowing for the number of areas tested."
        )
    m = n["models"].get(config.TOTAL)
    if m:
        eff = {e["key"]: e for e in m["effects"]}
        light = eff.get("light")
        if light and light["irr"] and light["p"] is not None and light["p"] < ALPHA:
            out.append(
                f"Brighter areas record more crime per resident: holding the model's other figures and province "
                f"fixed, one standard deviation more night-time light goes with {_fmt((light['irr'] - 1) * 100)}% "
                f"{'more' if light['irr'] >= 1 else 'less'} serious crime per resident. Light marks where people "
                f"shop, work and go out, so much of this is visitors counted against few residents, not "
                f"street lighting making places less safe."
            )
        if m.get("r2_log_rate") is not None:
            cv = m.get("r2_cv")
            cv_text = (
                f" (about {_fmt(cv * 100)}% when each area is predicted by a model fitted without it)"
                if cv is not None
                else ""
            )
            out.append(
                f"The model's figures and province together account for about {_fmt(m['r2_log_rate'] * 100)}% of "
                f"the differences in serious-crime rates between residential areas{cv_text}. It has no income or "
                f"employment data, which could account for part of the rest."
            )
    pairs = [
        (c["rho"], r["label"], c["key"])
        for r in n["correlations"]["factors"]
        for c in r["cells"]
        if c["rho"] is not None and c["p"] is not None and c["p"] < ALPHA
    ]
    if pairs:
        hi = max(pairs)
        lo = min(pairs)
        text = (
            f"After allowing for population size, the strongest link is between {hi[1].lower()} and "
            f"{SHORT[hi[2]].lower()} rates (Spearman ρ = {_fmt(hi[0], 2)})"
        )
        if lo[0] < 0:
            text += (
                f", and the strongest inverse link between {lo[1].lower()} and "
                f"{SHORT[lo[2]].lower()} rates (ρ = {_fmt(lo[0], 2)})"
            )
        out.append(text + ".")
    tc = n["trends"]["counts"].get(config.TOTAL)
    nat = n["trends"]["national"].get(config.TOTAL)
    if tc and nat:
        out.append(
            f"From {n['trends']['window'][0]} to {n['trends']['window'][1]}, serious crime nationally "
            f"{'fell' if nat['slope_pct'] < 0 else 'rose'} by about {_fmt(abs(nat['slope_pct']), 1)}% a year; "
            f"{tc['falling']} areas show a clear fall and {tc['rising']} a clear rise once the number of tests "
            f"is allowed for."
        )
    return out
