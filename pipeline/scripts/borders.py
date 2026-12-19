"""Province and country outlines for the map home, from the official ward outlines.

Wards (Municipal Demarcation Board, via the IEC) nest exactly inside municipalities and
provinces, so dissolving them gives the official province borders and the country outline.
Police areas cross province borders and must not be used for this.

Input: the 2026 ward outlines as GeoJSON (site/public/wards/2026-local.fgb converted, for
example with the flatgeobuf package in site/). The first digit of a ward id is its province.

Writes, into site/public/geo/:
  provinces.geojson  province polygons (hover and tap at country scale), with name, slug, bbox
  borders.geojson    the lines drawn: province borders and the land border (no coastline,
                     so the basemap's own coast is the only one)
  municipalities.geojson  municipal outlines, by code (for the council figures, which cover one)
  outside-sa.geojson everything outside South Africa, washed out on the map (drawn under the
                     basemap's water, so its coastal edge never shows)

  python pipeline/scripts/borders.py /tmp/wards-2026.geojson
"""

from __future__ import annotations

import json
import sys
from collections import defaultdict
from pathlib import Path

from shapely.geometry import LineString, MultiPolygon, Point, Polygon, box, mapping, shape
from shapely.geometry.polygon import orient
from shapely.ops import linemerge, unary_union

OUT = Path(__file__).resolve().parents[2] / "site" / "public" / "geo"

# Ward id first digit -> province (name, slug, feature id used by the map's hover state).
PROVINCES = {
    1: ("Western Cape", "western-cape", 9),
    2: ("Eastern Cape", "eastern-cape", 1),
    3: ("Northern Cape", "northern-cape", 8),
    4: ("Free State", "free-state", 2),
    5: ("KwaZulu-Natal", "kwazulu-natal", 4),
    6: ("North West", "north-west", 7),
    7: ("Gauteng", "gauteng", 3),
    8: ("Mpumalanga", "mpumalanga", 6),
    9: ("Limpopo", "limpopo", 5),
}
# District municipalities and metros (Municipal Demarcation Board codes). A local municipality's
# code carries its district: EC154 is in DC15, WC011 in DC1.
DISTRICTS = {
    "DC1": "West Coast",
    "DC2": "Cape Winelands",
    "DC3": "Overberg",
    "DC4": "Garden Route",
    "DC5": "Central Karoo",
    "DC6": "Namakwa",
    "DC7": "Pixley ka Seme",
    "DC8": "ZF Mgcawu",
    "DC9": "Frances Baard",
    "DC10": "Sarah Baartman",
    "DC12": "Amathole",
    "DC13": "Chris Hani",
    "DC14": "Joe Gqabi",
    "DC15": "OR Tambo",
    "DC16": "Xhariep",
    "DC18": "Lejweleputswa",
    "DC19": "Thabo Mofutsanyana",
    "DC20": "Fezile Dabi",
    "DC21": "Ugu",
    "DC22": "uMgungundlovu",
    "DC23": "uThukela",
    "DC24": "Umzinyathi",
    "DC25": "Amajuba",
    "DC26": "Zululand",
    "DC27": "Umkhanyakude",
    "DC28": "King Cetshwayo",
    "DC29": "iLembe",
    "DC30": "Gert Sibande",
    "DC31": "Nkangala",
    "DC32": "Ehlanzeni",
    "DC33": "Mopani",
    "DC34": "Vhembe",
    "DC35": "Capricorn",
    "DC36": "Waterberg",
    "DC37": "Bojanala Platinum",
    "DC38": "Ngaka Modiri Molema",
    "DC39": "Dr Ruth Segomotsi Mompati",
    "DC40": "Dr Kenneth Kaunda",
    "DC42": "Sedibeng",
    "DC43": "Harry Gwala",
    "DC44": "Alfred Nzo",
    "DC45": "John Taolo Gaetsewe",
    "DC47": "Sekhukhune",
    "DC48": "West Rand",
    "CPT": "City of Cape Town",
    "BUF": "Buffalo City",
    "NMA": "Nelson Mandela Bay",
    "MAN": "Mangaung",
    "ETH": "eThekwini",
    "JHB": "City of Johannesburg",
    "TSH": "City of Tshwane",
    "EKU": "Ekurhuleni",
}


def district_of(muni: str) -> str:
    digits = "".join(c for c in muni if c.isdigit())
    return f"DC{int(digits[:2])}" if len(digits) == 3 else muni


# Where the coastline meets the land border: the Orange River mouth and Kosi Bay.
COAST_ENDS = (Point(16.45, -28.63), Point(32.89, -26.86))
CAPE_POINT = Point(18.47, -34.36)
FILL_TOL = 0.003  # degrees; fills are only drawn zoomed out
LINE_TOL = 0.0007  # about 70 m; lines and the wash edge are drawn at every zoom
SNAP = 0.0003  # closes the hairline gaps between neighbouring ward outlines


def rnd(o, nd=4):
    if isinstance(o, dict):
        return {k: rnd(v, nd) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [rnd(x, nd) for x in o]
    return round(o, nd) if isinstance(o, float) else o


def polys(g):
    return list(g.geoms) if isinstance(g, MultiPolygon) else [g]


def mainland(g) -> Polygon:
    return max(polys(g), key=lambda p: p.area)


def land_border(sa: Polygon) -> list[LineString]:
    """The mainland's outer ring minus the coast (the stretch that passes Cape Point), plus Lesotho."""
    ring = list(sa.exterior.coords)[:-1]
    ends = sorted(min(range(len(ring)), key=lambda i: Point(ring[i]).distance(e)) for e in COAST_ENDS)
    a, b = ends
    inner = ring[a : b + 1]
    outer = ring[b:] + ring[: a + 1]
    cape = min(range(len(ring)), key=lambda i: Point(ring[i]).distance(CAPE_POINT))
    land = outer if a <= cape <= b else inner
    return [LineString(land)] + [LineString(i.coords) for i in sa.interiors]


def main(path: str) -> None:
    wards = json.loads(Path(path).read_text())["features"]
    by_prov: dict[int, list] = defaultdict(list)
    by_muni: dict[str, list] = defaultdict(list)
    by_dist: dict[str, list] = defaultdict(list)
    for f in wards:
        g = shape(f["geometry"]).buffer(0)
        by_prov[int(str(f["properties"]["ward_id"])[0])].append(g)
        code = str(f["properties"].get("municipality", "")).split(" - ")[0].strip()
        if code:
            by_muni[code].append(g)
            by_dist[district_of(code)].append(g)

    dissolved = {k: unary_union([p.buffer(SNAP) for p in v]).buffer(-SNAP) for k, v in by_prov.items()}
    sa = unary_union(list(dissolved.values())).buffer(SNAP).buffer(-SNAP)
    sa_main = Polygon(mainland(sa).exterior, [i for i in mainland(sa).interiors if Polygon(i).area > 0.01])
    sa_line = sa_main.simplify(LINE_TOL, preserve_topology=True)

    fills = []
    for k, g in sorted(dissolved.items(), key=lambda kv: PROVINCES[kv[0]][2]):
        name, slug, fid = PROVINCES[k]
        keep = [Polygon(p.exterior) for p in polys(g) if p.area > 1e-4 and p.intersects(sa_main)]
        s = unary_union(keep).simplify(FILL_TOL, preserve_topology=True)
        s = MultiPolygon([orient(p) for p in polys(s)]) if isinstance(s, MultiPolygon) else orient(s)
        fills.append(
            {
                "type": "Feature",
                "id": fid,
                "properties": {"name": name, "slug": slug, "bbox": [round(x, 3) for x in s.bounds]},
                "geometry": rnd(mapping(s), 3),
            }
        )

    # Inner borders: each shape's edge where it is not on the country's outline (or on a border
    # already drawn). A shared border comes from both sides; it is kept once.
    def inner_edges(shapes, done, kind):
        parts = []
        for g in shapes:
            edge = mainland(g).exterior.difference(done)
            parts += [x for x in getattr(edge, "geoms", [edge]) if isinstance(x, LineString) and not x.is_empty]
            done = done.union(edge.buffer(SNAP * 3))
        merged = linemerge(parts)
        out = [
            {"type": "Feature", "properties": {"kind": kind}, "geometry": rnd(mapping(x.simplify(LINE_TOL)))}
            for x in getattr(merged, "geoms", [merged])
            if x.length > 0.01
        ]
        return out, done

    coast = sa_main.exterior.buffer(SNAP * 3)
    order = sorted(dissolved, key=lambda k: PROVINCES[k][2])
    lines, done = inner_edges([dissolved[k] for k in order], coast, "province")
    dists = {k: unary_union([p.buffer(SNAP) for p in v]).buffer(-SNAP) for k, v in by_dist.items()}
    dlines, _ = inner_edges([dists[k] for k in sorted(dists)], done, "district")
    lines += dlines
    lines += [
        {"type": "Feature", "properties": {"kind": "country"}, "geometry": rnd(mapping(g))}
        for g in land_border(sa_line)
    ]

    outside = box(0, -50, 50, -10).difference(sa_line)
    if isinstance(outside, MultiPolygon):
        outside = MultiPolygon([orient(p) for p in polys(outside)])
    else:
        outside = orient(outside)

    def write(name: str, features) -> None:
        p = OUT / name
        p.write_text(json.dumps({"type": "FeatureCollection", "features": features}, separators=(",", ":")))
        print(f"{name}: {p.stat().st_size // 1024} KB, {len(features)} features")

    munis = []
    for code, gs in sorted(by_muni.items()):
        u = unary_union([p.buffer(SNAP) for p in gs]).buffer(-SNAP)
        keep = [Polygon(p.exterior) for p in polys(u) if p.area > 1e-5]
        m = unary_union(keep).simplify(0.004, preserve_topology=True)
        m = MultiPolygon([orient(p) for p in polys(m)]) if isinstance(m, MultiPolygon) else orient(m)
        munis.append({"type": "Feature", "properties": {"code": code}, "geometry": rnd(mapping(m), 3)})

    dfills = []
    for n, (code, g) in enumerate(sorted(dists.items()), start=1):
        keep = [Polygon(p.exterior) for p in polys(g) if p.area > 1e-4 and p.intersects(sa_main)]
        d = unary_union(keep).simplify(FILL_TOL, preserve_topology=True)
        d = MultiPolygon([orient(p) for p in polys(d)]) if isinstance(d, MultiPolygon) else orient(d)
        metro = not code.startswith("DC")
        dfills.append(
            {
                "type": "Feature",
                "id": n,
                "properties": {
                    "code": code,
                    "name": DISTRICTS.get(code, code),
                    "kind": "metro" if metro else "district",
                    "bbox": [round(x, 3) for x in d.bounds],
                },
                "geometry": rnd(mapping(d), 3),
            }
        )

    write("provinces.geojson", fills)
    write("districts.geojson", dfills)
    write("municipalities.geojson", munis)
    write("borders.geojson", lines)
    write("outside-sa.geojson", [{"type": "Feature", "properties": {}, "geometry": rnd(mapping(outside))}])


if __name__ == "__main__":
    main(sys.argv[1])
