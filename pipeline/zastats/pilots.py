"""The suburb pilot: at most 50 suburb pages, chosen by a fixed rule (Sprint 2, phase-1 judge ruling).

People search for suburbs ("Bryanston"), not police precincts ("Randburg"). The Red Team's objection to the
5,600-page rollout (doorway pages: many near-identical pages that funnel to one scorecard) is met by:

- **At most 50 pages, at most one per precinct**, chosen mechanically, so the choice can be re-run and audited.
- **Something specific to the suburb on every page**, or no page: where the suburb sits in the precinct, the
  police stations nearest to it, the high schools nearest to it with their own published results, and the
  nearest clinic, pharmacy, food shop, library and park, all measured from the suburb's own point. A suburb
  without enough of that is dropped (``MIN_SPECIFIC``).
- **Honest about the crime figures**: the page says in its first sentence that they are for the whole police
  area. Where a suburb's name is mapped in two neighbouring precincts (Bryanston: Randburg and Sandton), the
  page names both.

The rule, in order (each step is a function below and is unit-tested):

1. **Candidates.** OpenStreetMap ``place=suburb`` points (and curated suburbs) inside a precinct's boundary.
2. **Clean names.** No digits, "Ext", "Extension", "Phase", "Section", "Zone", "Unit", "Block" or
   "Informal" (survey extensions and settlements, not the names people search).
3. **Distinct from every precinct.** The name is not equal to, inside, containing, or a spelling variant of
   (``SIMILAR``) any police precinct's name or former name: a search for it already lands on that precinct.
4. **Unambiguous.** No other place with the same name lies more than ``STRADDLE_KM`` away (Parktown is in
   Johannesburg and in Pretoria, Rosebank in Johannesburg and in Cape Town: neither gets a page). The same name
   within ``STRADDLE_KM`` in another precinct is the same suburb straddling a boundary: one page, both named.
5. **Well known.** At least ``MIN_NAMED`` distinct schools (Department of Basic Education list) and mapped
   amenities (OpenStreetMap) within ``NAMED_KM`` of the suburb's point carry its name ("Bryanston High School",
   "Bryanston Shopping Centre"; bus stops, named after streets, do not count): a name in everyday local use.
   Places are counted, not rows (``distinct_places``): the same school in the DBE list and in OpenStreetMap,
   in English and Afrikaans ("Lephoi P/S", "Lephoi Primary School"; "Saxonsea Sekondêr", "Saxonsea Sekondêre
   Skool"), two mapped points of one hospital, or two mapped points of one kind within ``DUP_M`` (50 m) under
   ``alike`` names count once, and an entrance or gate is not a place. It is counted on each point of a
   straddling suburb; the point with more names decides its precinct.
6. **Rated precinct.** The precinct has SAPS figures and enough residents to be rated.
7. **Clear placement.** The box spanned by the suburb's own mapped points and its named places is laid over
   the official precinct outlines (``precinct_shares``). The page's precinct must hold the largest share of it,
   and every precinct with ``SPAN_MIN`` or more is named on the page with its share (Bryanston: Randburg,
   Sandton and Douglasdale).
8. **Specific content.** At least one high school within ``SCHOOL_KM`` and at least ``MIN_SPECIFIC`` of the
   amenity kinds within ``AMENITY_KM`` of the suburb's point.
9. **One per precinct**, the best known (most names), then the 50 best known overall (ties: the precinct with
   more residents, then the name).
"""

from __future__ import annotations

import math
import re
import unicodedata
from difflib import SequenceMatcher
from typing import Any

import numpy as np
import pandas as pd

PILOT_MAX = 50
NAMED_KM = 3.0
MIN_NAMED = 4
STRADDLE_KM = 5.0
SCHOOL_KM = 5.0
AMENITY_KM = 3.0
MIN_SPECIFIC = 3
SCHOOLS_SHOWN = 6
SIMILAR = 0.85  # names this alike (difflib ratio) are spelling variants of one name

BAD_NAME = re.compile(r"\d|\b(ext|extension|phase|section|zone|unit|block|informal)\b", re.IGNORECASE)
# The amenity kinds a suburb page lists, nearest first, in this order.
KINDS = {
    "health": "Clinic or hospital",
    "pharmacies": "Pharmacy",
    "food": "Food shop",
    "libraries": "Library",
    "parks": "Park",
    "transport": "Bus or taxi stop",
}
BEARINGS = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"]


def norm(name: str) -> str:
    """Lower case, letters and single spaces only: how a name is compared."""
    return " ".join(re.sub(r"[^a-z ]", " ", str(name).lower().replace("'", "")).split())


def slug(name: str) -> str:
    return norm(name).replace(" ", "-")


def km(lat: float, lon: float, lats: np.ndarray, lons: np.ndarray) -> np.ndarray:
    """Great-circle distance in km from one point to many."""
    la, lo = math.radians(lat), math.radians(lon)
    p, q = np.radians(lats), np.radians(lons)
    a = np.sin((p - la) / 2) ** 2 + math.cos(la) * np.cos(p) * np.sin((q - lo) / 2) ** 2
    return 6371.0 * 2 * np.arcsin(np.sqrt(np.minimum(1.0, a)))


def bearing(lat1: float, lon1: float, lat2: float, lon2: float) -> str:
    """Compass direction from point 1 to point 2, in eight words."""
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dl = math.radians(lon2 - lon1)
    y = math.sin(dl) * math.cos(p2)
    x = math.cos(p1) * math.sin(p2) - math.sin(p1) * math.cos(p2) * math.cos(dl)
    deg = (math.degrees(math.atan2(y, x)) + 360) % 360
    return BEARINGS[int((deg + 22.5) // 45) % 8]


def clean_name(name: str) -> bool:
    return bool(norm(name)) and not BAD_NAME.search(str(name))


def distinct_from_precincts(name: str, precinct_names: set[str]) -> bool:
    """Not equal to, inside, or containing any precinct name or former name (all already normalised)."""
    n = norm(name)
    # Spelling variants count as the same name (KwaZakhele, the suburb; KwaZakele, the precinct).
    return not any(
        n == p or (len(p) >= 4 and (p in n or n in p)) or SequenceMatcher(None, n, p).ratio() >= SIMILAR
        for p in precinct_names
    )


# Step 5's counting. A name hit is one place, not one row: the DBE list and OpenStreetMap often hold the same
# school twice ("Lephoi P/S" and "Lephoi Primary School"), in two languages ("Saxonsea Sekondêr" and "Saxonsea
# Sekondêre Skool"), or as two mapped points of one institution ("Sunward Park Hospital" and "... Netcare").
# Parts of a place (an entrance, a gate) are not places at all.
NOT_A_PLACE = re.compile(r"\b(entrance|entry|exit|gate|gates|parking|car park|drop off)\b")
SAME_M = 300  # a DBE school and an OpenStreetMap school this close, both carrying the name, are one school
# Two OpenStreetMap points of one kind this close, both carrying the name and alike once their shared words are set
# aside (``alike``), are one place mapped twice ("Hatfield Park Playground" and "Hatfield Playpark", 16 m apart;
# judge Sprint 2, F7). Not applied to two DBE rows. Two shops side by side in a mall ("Spec-Savers Hatfield",
# "Wellness at Hatfield") are not alike, so they stay two places.
DUP_M = 50
ALIKE_RUN = 4
# Words that name the kind of school, in English, Afrikaans and DBE shorthand, each to one word.
SCHOOL_WORDS = [
    (re.compile(r"\bp\s*/\s*s\b"), " primary "),
    (re.compile(r"\b[sh]\s*/\s*s\b"), " high "),
    (re.compile(r"\b(laerskool|primere|primer|primary)\b"), " primary "),
    (re.compile(r"\b(hoerskool|hoer|sekondere|sekonder|secondary|high)\b"), " high "),
    (re.compile(r"\bmeth\b"), " methodist "),
    (re.compile(r"\b(continuation of|section [a-z])\b"), " "),
]
FILLER = {"school", "skool", "the", "and", "en", "of"}


def fold(name: str) -> str:
    """Lower case, accents dropped (ê -> e, ë -> e), punctuation kept for the shorthand rules."""
    d = unicodedata.normalize("NFKD", str(name).lower())
    return "".join(c for c in d if not unicodedata.combining(c))


def institution_key(name: str) -> str:
    """One spelling for one place's name: 'Vaalpark Articon S/S' and 'Vaalpark Articon Secondary School' agree."""
    t = fold(name)
    for pat, rep in SCHOOL_WORDS:
        t = pat.sub(rep, t)
    words = [w for w in norm(t).split() if w not in FILLER]
    return " ".join(sorted(words))


def _same(a: set[str], b: set[str]) -> bool:
    """One name's words inside the other's ('sunward park hospital' in '... hospital netcare'), beyond one word."""
    small, big = (a, b) if len(a) <= len(b) else (b, a)
    # "Rivonia Primary" inside "Rivonia Pre Primary" is a different school (LEVEL_WORDS).
    return len(small) >= 2 and small <= big and not (big - small) & LEVEL_WORDS


# Words that tell two institutions of one name apart: a school's level, a practice's speciality, a care
# service's hours. Two names that differ by one of these are two places, however close (Red Team round 3,
# minor 2: "Laerskool Lynnwood" and "Hoerskool Lynnwood", "Parkview Junior" and "Parkview Senior").
LEVEL_WORDS = {
    "primary",
    "high",
    "pre",
    "preprimary",
    "preschool",
    "junior",
    "senior",
    "prep",
    "preparatory",
    "intermediate",
    "middle",
    "nursery",
    "creche",
    "daycare",
    "aftercare",
    "boys",
    "girls",
    "dental",
    "dentist",
    "eye",
    "optometrist",
    "vet",
    "veterinary",
    "physio",
    "physiotherapy",
}


def alike(a: str, b: str) -> bool:
    """Two names alike once the words they share are set aside: what is left of each has a run of ALIKE_RUN
    letters in common ("park playground" and "playpark" share "play"), or nothing is left of one of them.

    Compared on institution_key words, so Afrikaans and English school words agree (Laerskool -> primary,
    Hoerskool -> high), and never alike when the words that differ include a LEVEL_WORDS word: "Laerskool
    Lynnwood" and "Hoerskool Lynnwood" (primary, high), "Rivonia Primary" and "Rivonia Pre-Primary" (pre),
    "Medicross Brooklyn" and "Medicross Dental Brooklyn" (dental) are two places."""
    wa, wb = institution_key(a).split(), institution_key(b).split()
    if (set(wa) ^ set(wb)) & LEVEL_WORDS:
        return False
    ra = "".join(w for w in wa if w not in wb)
    rb = "".join(w for w in wb if w not in wa)
    if not ra or not rb:
        return True
    m = SequenceMatcher(None, ra, rb).find_longest_match(0, len(ra), 0, len(rb))
    return m.size >= ALIKE_RUN


def distinct_places(hits: pd.DataFrame) -> list[dict[str, Any]]:
    """Group name hits (columns name, lat, lon, src 'dbe'|'osm', kind) into distinct places: each one's names
    and the point of its first name.

    Within one kind (schools; or an OpenStreetMap category), a hit is the same place as a group member when:
    their institution_key is equal; or one key's words all appear in the other's (two words or more); or, for
    schools, one is the DBE row and the other an OpenStreetMap school within SAME_M (the same school mapped
    twice, in any language); or both are within DUP_M of each other and their names are ``alike`` (one
    playground mapped twice as "Hatfield Park Playground" and "Hatfield Playpark"). The DBE list holds one
    row per school, so two DBE rows are merged only when their names are the same (two campuses under one name
    are one name in use), never by likeness or distance.
    Entrances, gates and car parks are parts of a place, not places, and are dropped.
    """
    if hits.empty:
        return []
    rows = hits[[not NOT_A_PLACE.search(fold(n)) for n in hits["name"]]]
    rows = rows.assign(
        key=rows["name"].map(institution_key),
        plain=rows["name"].map(lambda n: norm(fold(n))),
        dbe=rows["src"].eq("dbe"),
    )
    rows = rows.sort_values(["dbe", "name"], ascending=[False, True])
    groups: list[dict[str, Any]] = []
    for r in rows.itertuples():
        words = set(r.key.split())
        scored = []
        for g in groups:
            if g["kind"] != r.kind:
                continue
            d = float(km(r.lat, r.lon, np.array(g["lats"]), np.array(g["lons"])).min())
            if r.dbe and g["dbe"]:
                # Two DBE rows are one place only under the very same name (Raslouw Academy's two campuses):
                # "Laerskool Rynfield" and "Rynfield Primary School" are two schools, Afrikaans and English medium.
                if r.plain in g["plain"]:
                    scored.append((0, d, len(scored), g))
                continue
            if r.key in g["keys"]:
                scored.append((0, d, len(scored), g))
            elif any(_same(words, set(k.split())) for k in g["keys"]):
                scored.append((1, d, len(scored), g))
            elif r.kind == "schools" and (r.dbe or g["dbe"]) and d * 1000 <= SAME_M:
                scored.append((2, d, len(scored), g))
            elif d * 1000 <= DUP_M and any(alike(str(r.name), n) for n in g["names"]):
                scored.append((3, d, len(scored), g))
        if scored:
            best = min(scored, key=lambda x: x[:3])[3]
        else:
            best = {"kind": r.kind, "dbe": False, "keys": set(), "plain": set(), "lats": [], "lons": [], "names": []}
            groups.append(best)
        best["dbe"] = best["dbe"] or r.dbe
        best["keys"].add(r.key)
        best["plain"].add(r.plain)
        best["lats"].append(r.lat)
        best["lons"].append(r.lon)
        best["names"].append(str(r.name))
    return [{"names": g["names"], "dbe": g["dbe"], "lat": g["lats"][0], "lon": g["lons"][0]} for g in groups]


def named_places(name: str, lat: float, lon: float, names: pd.DataFrame) -> list[dict[str, Any]]:
    """The distinct places within NAMED_KM that carry `name` as a whole word.

    `names` has columns name, lat, lon and, optionally, src ('dbe' or 'osm') and kind (the amenity category,
    'schools' for DBE rows). Without them every row is its own kind and source.
    """
    near = names[km(lat, lon, names["lat"].to_numpy(), names["lon"].to_numpy()) <= NAMED_KM]
    pat = re.compile(r"\b" + re.escape(norm(fold(name))) + r"\b")
    hit = near[[bool(pat.search(norm(fold(n)))) for n in near["name"]]]
    if "src" not in hit.columns:
        hit = hit.assign(src="osm")
    if "kind" not in hit.columns:
        hit = hit.assign(kind=[f"k{i}" for i in range(len(hit))])
    return distinct_places(hit)


def named_count(name: str, lat: float, lon: float, names: pd.DataFrame) -> tuple[int, list[str]]:
    """How many distinct places near the point carry the name, and the first five (one name each)."""
    places = named_places(name, lat, lon, names)
    return len(places), sorted(g["names"][0] for g in places)[:5]


def candidates(places: pd.DataFrame, precinct_names: set[str]) -> pd.DataFrame:
    """Steps 1-4: clean, distinct, unambiguous suburb points, each with the precincts its name straddles."""
    sub = places[
        (places["kind"] == "suburb")
        & (places["how"].fillna("inside") == "inside")
        & places["source"].isin(["osm", "curated"])
        & places["lat"].notna()
    ].copy()
    sub = sub[sub["name"].map(clean_name)]
    sub = sub[sub["name"].map(lambda n: distinct_from_precincts(n, precinct_names))]
    sub["key"] = sub["name"].map(norm)
    every = places[places["lat"].notna()].assign(key=places["name"].map(norm))
    keep, also = [], []
    for r in sub.itertuples():
        same = every[every["key"] == r.key]
        d = km(r.lat, r.lon, same["lat"].to_numpy(), same["lon"].to_numpy())
        if (d > STRADDLE_KM).any():
            keep.append(False)
            also.append([])
            continue
        keep.append(True)
        also.append(sorted(set(same.loc[d <= STRADDLE_KM, "station_id"]) - {r.station_id}))
    sub["also"] = also
    return sub[keep].reset_index(drop=True)


def nearest(lat: float, lon: float, pts: pd.DataFrame, n: int = 1, within: float | None = None) -> pd.DataFrame:
    if pts.empty:
        return pts.assign(km=[])
    d = km(lat, lon, pts["lat"].to_numpy(), pts["lon"].to_numpy())
    out = pts.assign(km=np.round(d, 1)).sort_values("km")
    if within is not None:
        out = out[out["km"] <= within]
    return out.head(n)


def specifics(
    lat: float,
    lon: float,
    schools: pd.DataFrame,
    amenities: pd.DataFrame,
    stations: pd.DataFrame,
) -> dict[str, Any]:
    """What a suburb page says about the suburb itself, all measured from its own point."""
    high = schools[schools["phase"].isin(["secondary", "combined"])]
    near_high = nearest(lat, lon, high, n=SCHOOLS_SHOWN, within=SCHOOL_KM)
    within3 = nearest(lat, lon, high, n=len(high), within=AMENITY_KM)
    am = []
    for key, label in KINDS.items():
        pts = amenities[(amenities["category"] == key) & amenities["name"].fillna("").str.strip().ne("")]
        hit = nearest(lat, lon, pts, within=AMENITY_KM)
        if len(hit):
            am.append({"key": key, "label": label, "name": str(hit.iloc[0]["name"]), "km": float(hit.iloc[0]["km"])})
    st = nearest(lat, lon, stations, n=3)
    return {
        "schools": [
            {
                "name": str(s.name),
                "km": float(s.km),
                "sector": str(s.sector),
                "phase": str(s.phase),
                "nsc_pct": None if pd.isna(s.nsc_pct) else round(float(s.nsc_pct), 1),
            }
            for s in near_high.itertuples()
        ],
        # The schools gate, on the suburb's own high schools: a pass rate is compared only when more than half
        # of them have a published NSC result (most independent schools write the IEB, which publishes none).
        "schools_near": {
            "high": len(within3),
            "rated": int(within3["nsc_pct"].notna().sum()),
            "km": AMENITY_KM,
        },
        "amenities": am,
        "stations": [{"id": str(s.id), "name": str(s.name), "km": float(s.km)} for s in st.itertuples()],
    }


SPAN_GRID = 21  # samples a side over the box the suburb's named places span
SPAN_MIN = 0.05  # a precinct with this share of that box or more is named on the page


def _rings(geom: dict[str, Any]) -> list[list[np.ndarray]]:
    """Polygon or MultiPolygon -> list of polygons, each a list of rings (outer first) as (n, 2) lon/lat arrays."""
    polys = [geom["coordinates"]] if geom["type"] == "Polygon" else geom["coordinates"]
    return [[np.asarray(r, dtype=float)[:, :2] for r in poly] for poly in polys]


def _inside(ring: np.ndarray, x: np.ndarray, y: np.ndarray) -> np.ndarray:
    """Even-odd ray casting: which of the points (x lon, y lat) fall inside one ring."""
    out = np.zeros(x.shape, dtype=bool)
    xa, ya = ring[:, 0], ring[:, 1]
    xb, yb = np.roll(xa, -1), np.roll(ya, -1)
    for x1, y1, x2, y2 in zip(xa, ya, xb, yb, strict=True):
        cross = (y1 > y) != (y2 > y)
        if not cross.any():
            continue
        xi = x1 + (y - y1) * (x2 - x1) / ((y2 - y1) or 1e-12)
        out ^= cross & (x < xi)
    return out


def precinct_shares(lats: list[float], lons: list[float], geo: dict[str, Any] | None) -> dict[str, float]:
    """Share of the box around the given points (the suburb's own points and its named places) in each precinct.

    The box is sampled on a SPAN_GRID x SPAN_GRID grid and each sample placed in a precinct's official outline.
    Shares are of the samples that fall in any precinct, rounded to 2 places.
    """
    if not geo or not lats:
        return {}
    la0, la1, lo0, lo1 = min(lats), max(lats), min(lons), max(lons)
    gy, gx = np.meshgrid(np.linspace(la0, la1, SPAN_GRID), np.linspace(lo0, lo1, SPAN_GRID), indexing="ij")
    x, y = gx.ravel(), gy.ravel()
    counts: dict[str, int] = {}
    for f in geo["features"]:
        hit = np.zeros(x.shape, dtype=bool)
        for poly in _rings(f["geometry"]):
            outer = poly[0]
            if outer[:, 0].max() < lo0 or outer[:, 0].min() > lo1 or outer[:, 1].max() < la0 or outer[:, 1].min() > la1:
                continue
            inner = _inside(outer, x, y)
            for hole in poly[1:]:
                inner &= ~_inside(hole, x, y)
            hit |= inner
        if hit.any():
            counts[str(f["properties"]["id"])] = int(hit.sum())
    total = sum(counts.values())
    return {k: round(v / total, 2) for k, v in sorted(counts.items(), key=lambda kv: -kv[1])} if total else {}


def select(
    places: pd.DataFrame | None,
    schools: pd.DataFrame | None,
    amenities: pd.DataFrame | None,
    stations: pd.DataFrame,
    aliases: pd.DataFrame,
    rated: dict[str, bool],
    population: dict[str, int | None],
    geo: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    """The pilot pages, best known first. Empty when the area tables are missing.

    With the precinct outlines (`geo`), each page also gets `spans`: every precinct holding SPAN_MIN or more of
    the box around the suburb's own mapped points (each point of its name, and "Bryanston West" and the like)
    and its named places, largest first. Each of them is named on the page.
    """
    if places is None or schools is None or amenities is None or places.empty:
        return []
    st = stations.reset_index() if "id" not in stations.columns else stations
    st = st.dropna(subset=["lat", "lon"])
    precinct_names = {norm(n) for n in st["name"]} | {norm(a.replace("-", " ")) for a in aliases["alias"]}
    cands = candidates(places, precinct_names)
    # Bus and taxi stops are named after streets ("Rivonia Road"), not suburbs: they are no evidence of a name.
    named_amen = amenities[amenities["category"] != "transport"]
    names = pd.concat(
        [
            schools[["name", "lat", "lon"]].assign(src="dbe", kind="schools"),
            named_amen[["name", "lat", "lon", "category"]].rename(columns={"category": "kind"}).assign(src="osm"),
        ],
        ignore_index=True,
    ).dropna(subset=["name", "lat", "lon"])
    sch = schools.dropna(subset=["lat", "lon"])
    am = amenities.dropna(subset=["lat", "lon"])
    every_place = places[places["lat"].notna()].assign(key=places["name"].map(norm))
    rows = []
    for r in cands.itertuples():
        if not rated.get(r.station_id):
            continue
        found = named_places(r.name, r.lat, r.lon, names)
        examples = sorted(g["names"][0] for g in found)[:5]
        rows.append({"row": r, "named": len(found), "examples": examples, "places": found})
    # A straddling suburb: the point with more names decides its precinct (step 5); ties go to more residents.
    by_key: dict[str, dict[str, Any]] = {}
    for x in rows:
        key = x["row"].key
        best = by_key.get(key)
        rank = (x["named"], population.get(x["row"].station_id) or 0)
        if best is None or rank > (best["named"], population.get(best["row"].station_id) or 0):
            by_key[key] = x
    chosen = [x for x in by_key.values() if x["named"] >= MIN_NAMED]
    out = []
    for x in chosen:
        r = x["row"]
        spec = specifics(r.lat, r.lon, sch, am, st)
        if not spec["schools"] or len(spec["amenities"]) < MIN_SPECIFIC:
            continue
        home = st[st["id"] == r.station_id].iloc[0]
        pat = re.compile(r"\b" + re.escape(r.key) + r"\b")
        own = every_place[[bool(pat.search(k)) for k in every_place["key"]]]
        own = own[km(r.lat, r.lon, own["lat"].to_numpy(), own["lon"].to_numpy()) <= STRADDLE_KM]
        lats = [*own["lat"], *(g["lat"] for g in x["places"])]
        lons = [*own["lon"], *(g["lon"] for g in x["places"])]
        spans = [
            {"id": k, "share": v}
            for k, v in precinct_shares(lats, lons, geo).items()
            if v >= SPAN_MIN and rated.get(k) is not None
        ]
        # Placement must be clear: the page's precinct holds the largest share, or there is no page (Mayfair's
        # point is in Johannesburg Central, but most of the ground its named places span is Brixton's).
        if spans and spans[0]["id"] != str(r.station_id):
            continue
        also = sorted({*r.also, *(sp["id"] for sp in spans)} - {str(r.station_id)})
        d = float(km(float(home.lat), float(home.lon), np.array([r.lat]), np.array([r.lon]))[0])
        out.append(
            {
                "slug": slug(r.name),
                "name": str(r.name),
                "station_id": str(r.station_id),
                "also": [s for s in also if rated.get(s) is not None],
                "spans": spans,
                "lat": round(float(r.lat), 5),
                "lon": round(float(r.lon), 5),
                "named": x["named"],
                "named_examples": x["examples"],
                # Every distinct place counted, each as its listings: an auditor can check the count by hand.
                "named_places": sorted(g["names"] for g in x["places"]),
                # Which of them hold a DBE row: two DBE schools are two schools, however alike their names.
                "named_dbe": [g["dbe"] for g in sorted(x["places"], key=lambda g: g["names"])],
                "position": {
                    "km": round(d, 1),
                    "bearing": bearing(float(home.lat), float(home.lon), float(r.lat), float(r.lon)),
                },
                **spec,
            }
        )
    out.sort(key=lambda p: (-p["named"], -(population.get(p["station_id"]) or 0), p["name"]))
    one_each: list[dict[str, Any]] = []
    seen: set[str] = set()
    for p in out:
        if p["station_id"] in seen:
            continue
        seen.add(p["station_id"])
        one_each.append(p)
    return one_each[:PILOT_MAX]
