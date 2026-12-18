"""Single source of truth for the scoring model, categories and paths.

Everything the website shows about risk tiers, weights and categories is
exported from here into ``meta.json``; the frontend never hard-codes them.
"""

from __future__ import annotations

from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
CANONICAL_DIR = REPO_ROOT / "data" / "canonical"
RAW_DIR = REPO_ROOT / "data" / "raw"  # downloaded SAPS workbooks (gitignored)
PUBLIC_DATA_DIR = REPO_ROOT / "site" / "public" / "data"

# ---------------------------------------------------------------------------
# Crime categories, in SAPS order. ``group`` follows SAPS's own grouping;
# ``aggregate`` marks rows that are sums of other rows (never add them up).
# ---------------------------------------------------------------------------
CATEGORIES: list[dict[str, object]] = [
    # Contact crime
    {"key": "murder", "label": "Murder", "group": "contact"},
    {"key": "attempted-murder", "label": "Attempted murder", "group": "contact"},
    {"key": "robbery-aggravating", "label": "Robbery with aggravating circumstances", "group": "contact"},
    {"key": "common-robbery", "label": "Common robbery", "group": "contact"},
    {"key": "sexual-offences", "label": "Sexual offences", "group": "contact", "aggregate": True},
    {"key": "rape", "label": "Rape", "group": "sexual"},
    {"key": "sexual-assault", "label": "Sexual assault", "group": "sexual"},
    {"key": "attempted-sexual-offences", "label": "Attempted sexual offences", "group": "sexual"},
    {"key": "contact-sexual-offences", "label": "Contact sexual offences", "group": "sexual"},
    {"key": "assault-gbh", "label": "Assault with intent to inflict grievous bodily harm", "group": "contact"},
    {"key": "common-assault", "label": "Common assault", "group": "contact"},
    # Contact-related
    {"key": "arson", "label": "Arson", "group": "contact-related"},
    {"key": "malicious-damage", "label": "Malicious damage to property", "group": "contact-related"},
    # Property-related
    {"key": "burglary-non-residential", "label": "Burglary at non-residential premises", "group": "property"},
    {"key": "burglary-residential", "label": "Burglary at residential premises", "group": "property"},
    {"key": "theft-motor-vehicle", "label": "Theft of motor vehicle and motorcycle", "group": "property"},
    {"key": "theft-from-motor-vehicle", "label": "Theft out of or from motor vehicle", "group": "property"},
    {"key": "stock-theft", "label": "Stock theft", "group": "property"},
    # Other serious
    {"key": "other-theft", "label": "All theft not mentioned elsewhere", "group": "other-serious"},
    {"key": "commercial-crime", "label": "Commercial crime", "group": "other-serious"},
    {"key": "shoplifting", "label": "Shoplifting", "group": "other-serious"},
    # Detected through police action
    {"key": "firearms", "label": "Illegal possession of firearms and ammunition", "group": "police-action"},
    {"key": "drug-related", "label": "Drug-related crime", "group": "police-action"},
    {"key": "dui", "label": "Driving under the influence of alcohol or drugs", "group": "police-action"},
    {
        "key": "sexual-offences-police-action",
        "label": "Sexual offences detected through police action",
        "group": "police-action",
    },
    # Subcategories of aggravated robbery
    {"key": "carjacking", "label": "Carjacking", "group": "robbery-sub"},
    {"key": "truck-hijacking", "label": "Truck hijacking", "group": "robbery-sub"},
    {"key": "robbery-cash-in-transit", "label": "Robbery of cash in transit", "group": "robbery-sub"},
    {"key": "bank-robbery", "label": "Bank robbery", "group": "robbery-sub"},
    {"key": "robbery-residential", "label": "Robbery at residential premises", "group": "robbery-sub"},
    {"key": "robbery-non-residential", "label": "Robbery at non-residential premises", "group": "robbery-sub"},
    # Reported in quarterly releases only
    {"key": "culpable-homicide", "label": "Culpable homicide", "group": "other"},
    {"key": "public-violence", "label": "Public violence", "group": "other"},
    {"key": "crimen-injuria", "label": "Crimen injuria", "group": "other"},
    {"key": "child-neglect", "label": "Neglect and ill-treatment of children", "group": "other"},
    {"key": "kidnapping", "label": "Kidnapping", "group": "other"},
    {"key": "abduction", "label": "Abduction", "group": "other"},
    # SAPS aggregates
    {"key": "trio", "label": "TRIO crimes", "group": "aggregate", "aggregate": True},
    {"key": "contact-crime", "label": "Contact crime", "group": "aggregate", "aggregate": True},
    {"key": "contact-related-crime", "label": "Contact-related crime", "group": "aggregate", "aggregate": True},
    {"key": "property-crime", "label": "Property-related crime", "group": "aggregate", "aggregate": True},
    {"key": "other-serious-crime", "label": "Other serious crime", "group": "aggregate", "aggregate": True},
    {
        "key": "police-action-crime",
        "label": "Crime detected through police action",
        "group": "aggregate",
        "aggregate": True,
    },
    {"key": "total", "label": "17 community-reported serious crimes", "group": "aggregate", "aggregate": True},
]

GROUPS: dict[str, str] = {
    "contact": "Contact crime",
    "sexual": "Sexual offences",
    "contact-related": "Contact-related crime",
    "property": "Property-related crime",
    "other-serious": "Other serious crime",
    "police-action": "Detected through police action",
    "robbery-sub": "Aggravated robbery breakdown",
    "other": "Other offences",
    "aggregate": "SAPS totals",
}

# SAPS spelling (case-folded) -> our key. Several spellings appear across releases.
SAPS_NAMES: dict[str, str] = {
    "murder": "murder",
    "attempted murder": "attempted-murder",
    "robbery with aggravating circumstances": "robbery-aggravating",
    "common robbery": "common-robbery",
    "sexual offences": "sexual-offences",
    "rape": "rape",
    "sexual assault": "sexual-assault",
    "attempted sexual offences": "attempted-sexual-offences",
    "contact sexual offences": "contact-sexual-offences",
    "assault with the intent to inflict grievous bodily harm": "assault-gbh",
    "common assault": "common-assault",
    "arson": "arson",
    "malicious damage to property": "malicious-damage",
    "burglary at non-residential premises": "burglary-non-residential",
    "burglary at residential premises": "burglary-residential",
    "theft of motor vehicle and motorcycle": "theft-motor-vehicle",
    "theft out of or from motor vehicle": "theft-from-motor-vehicle",
    "stock-theft": "stock-theft",
    "all theft not mentioned elsewhere": "other-theft",
    "commercial crime": "commercial-crime",
    "shoplifting": "shoplifting",
    "illegal possession of firearms and ammunition": "firearms",
    "drug-related crime": "drug-related",
    "driving under the influence of alcohol or drugs": "dui",
    "sexual offences detected as a result of police action": "sexual-offences-police-action",
    "carjacking": "carjacking",
    "truck hijacking": "truck-hijacking",
    "robbery of cash in transit": "robbery-cash-in-transit",
    "bank robbery": "bank-robbery",
    "robbery at residential premises": "robbery-residential",
    "robbery at non-residential premises": "robbery-non-residential",
    "culpable homicide": "culpable-homicide",
    "public violence": "public-violence",
    "crimen injuria": "crimen-injuria",
    "neglect and ill-treatment of children": "child-neglect",
    "kidnapping": "kidnapping",
    "abduction": "abduction",
    "trio crime": "trio",
    "contact crime (crimes against the person)": "contact-crime",
    "contact-related crime": "contact-related-crime",
    "property-related crime": "property-crime",
    "other serious crime": "other-serious-crime",
    "crime detected as a result of police action": "police-action-crime",
    "17 community reported serious crime": "total",
}


TOTAL = "total"

# Categories shown on the station summary card, most serious first.
HEADLINE: list[str] = [
    "murder",
    "attempted-murder",
    "robbery-aggravating",
    "carjacking",
    "rape",
    "assault-gbh",
    "burglary-residential",
    "burglary-non-residential",
    "theft-motor-vehicle",
    "theft-from-motor-vehicle",
    "common-robbery",
    "drug-related",
]

# Composite used for the risk score. Weights reflect severity; documented on
# the About page, which reads them from meta.json.
RISK_WEIGHTS: dict[str, float] = {
    "murder": 5.0,
    "attempted-murder": 3.0,
    "robbery-aggravating": 2.0,
    "rape": 3.0,
    "assault-gbh": 1.0,
    "burglary-residential": 1.0,
    "burglary-non-residential": 1.0,
}

# Risk score is a 0-100 percentile; tiers are its quintiles, so each tier
# holds roughly a fifth of all stations.
TIERS: list[dict[str, object]] = [
    {"key": "low", "label": "Low", "min": 0},
    {"key": "moderate", "label": "Moderate", "min": 20},
    {"key": "elevated", "label": "Elevated", "min": 40},
    {"key": "high", "label": "High", "min": 60},
    {"key": "critical", "label": "Critical", "min": 80},
]

CATEGORY_KEYS = [str(c["key"]) for c in CATEGORIES]
LABELS = {str(c["key"]): str(c["label"]) for c in CATEGORIES}


def tier_for(score: int) -> dict[str, object]:
    current = TIERS[0]
    for tier in TIERS:
        if score >= int(tier["min"]):  # type: ignore[call-overload]
            current = tier
    return current
