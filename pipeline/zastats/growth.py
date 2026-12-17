"""How many buildings stood in each grid cell in 2016 and in 2023, as a cloud-optimised GeoTIFF.

Source: Google Open Buildings 2.5D Temporal v1 (CC BY 4.0 or ODbL), yearly rasters at 0.5 m,
inferred from Sentinel-2 imagery, in public Cloud Storage (gs://open-buildings-temporal-data). Its
`building_fractional_count` band spreads each detected building over the pixels it covers, so a
sum over an area is a building count. The bucket sends no CORS headers, so the browser cannot read
it; this step range-reads each 12.5 km tile's 1/16 overview (8 m pixels; within 0.2% of the
full-resolution count in tests) instead of downloading the tiles, and sums it onto the same
0.0025-degree grid as grid.py.

Writes site/public/grid/buildings.tif (float32, 2 bands: buildings_2016, buildings_2023) and adds a
"buildings" entry to meta.json. Run with ``python -m zastats grid-buildings`` (``[population]``
extra plus pyproj); 30 to 60 minutes with 24 threads.

NOT SHOWN ON THE SITE (2026-12-17). The yearly counts climb even where little was built: within
500 m, Sea Point went 1,435 (2016) -> 1,489 -> 1,627 (2018) -> 1,619 (2020) -> 1,844 (2023), +28%,
and Kirstenbosch garden 235 -> 263. Much of the change is the model seeing more in later imagery
(Sentinel-2B only joined in 2017), not new buildings, so a per-spot "change since 2016" would
mislead. Kept for a later, better-calibrated release or a comparison against the SA-wide drift.
"""

from __future__ import annotations

import json
import os
import re
import urllib.request
from pathlib import Path
from typing import Any

import numpy as np

from . import grid

BUCKET = "open-buildings-temporal-data"
LIST = f"https://storage.googleapis.com/storage/v1/b/{BUCKET}/o?prefix=v1/manifests/&maxResults=1000"
BASE = f"https://storage.googleapis.com/{BUCKET}/"
YEARS = (2016, 2023)
ZONES = ("32733", "32734", "32735", "32736")  # UTM 33S-36S cover South Africa
OVERVIEW = 16  # read 1/16 of each axis: 8 m pixels


def manifest_names(names: list[str], year: int) -> list[str]:
    """Manifests for South Africa's UTM zones in one year."""
    pat = re.compile(rf"EPSG_({'|'.join(ZONES)})_{year}_06_30\.json$")
    return [n for n in names if pat.search(n)]


def tiles_from_manifest(m: dict) -> list[dict]:
    """Tile url, UTM origin and size from one manifest. uriPrefix and uri join without a slash."""
    prefix = m["uriPrefix"].replace(f"gs://{BUCKET}/", "")
    epsg = re.search(r"EPSG_(\d+)", m["name"]).group(1)
    out = []
    for ts in m["tilesets"]:
        for s in ts["sources"]:
            t = s["affineTransform"]
            out.append(
                {
                    "url": BASE + prefix + s["uris"][0],
                    "epsg": int(epsg),
                    "x0": t["translateX"],
                    "y0": t["translateY"],
                    "res": t["scaleX"],
                    "w": s["dimensions"]["width"],
                    "h": s["dimensions"]["height"],
                }
            )
    return out


def accumulate(target: np.ndarray, lon: np.ndarray, lat: np.ndarray, values: np.ndarray) -> None:
    """Add each value to the grid cell its lon/lat falls in; points off the grid are dropped."""
    col = np.floor((lon - grid.WEST) / grid.CELL).astype(np.int64)
    row = np.floor((grid.NORTH - lat) / grid.CELL).astype(np.int64)
    ok = (col >= 0) & (col < grid.COLS) & (row >= 0) & (row < grid.ROWS) & (values > 0)
    np.add.at(target, (row[ok], col[ok]), values[ok])


def _list_names() -> list[str]:  # pragma: no cover - network
    names: list[str] = []
    token = None
    while True:
        url = LIST + (f"&pageToken={token}" if token else "")
        with urllib.request.urlopen(url, timeout=60) as r:
            d = json.load(r)
        names += [i["name"] for i in d.get("items", [])]
        token = d.get("nextPageToken")
        if not token:
            return names


def _manifest(name: str) -> dict:  # pragma: no cover - network
    with urllib.request.urlopen(BASE + name, timeout=60) as r:
        return json.load(r)


def _tile_in_blocks(tile: dict, blocks: set[tuple[int, int]], to_ll: Any) -> bool:
    xs = [tile["x0"], tile["x0"] + tile["w"] * tile["res"]]
    ys = [tile["y0"], tile["y0"] - tile["h"] * tile["res"]]
    lon, lat = to_ll.transform([xs[0], xs[1], xs[0], xs[1]], [ys[0], ys[0], ys[1], ys[1]])
    bx0 = int(np.floor((min(lon) - grid.WEST) / grid.BLOCK_DEG))
    bx1 = int(np.floor((max(lon) - grid.WEST) / grid.BLOCK_DEG))
    by0 = int(np.floor((grid.NORTH - max(lat)) / grid.BLOCK_DEG))
    by1 = int(np.floor((grid.NORTH - min(lat)) / grid.BLOCK_DEG))
    return any((bx, by) in blocks for bx in range(bx0, bx1 + 1) for by in range(by0, by1 + 1))


def _read_tile(tile: dict, to_ll: Any) -> tuple[np.ndarray, np.ndarray, np.ndarray]:  # pragma: no cover
    import rasterio

    h, w = tile["h"] // OVERVIEW, tile["w"] // OVERVIEW
    with rasterio.open(f"/vsicurl/{tile['url']}") as ds:
        a = ds.read(1, out_shape=(h, w)).astype(np.float64)
    a[a < 0] = 0  # nodata (-99) outside the tile's S2 cell
    a *= OVERVIEW * OVERVIEW  # mean fractional count per 0.5 m pixel -> count per 8 m pixel
    rows, cols = np.nonzero(a > 0)
    if not len(rows):
        return np.empty(0), np.empty(0), np.empty(0)
    px = tile["res"] * OVERVIEW
    x = tile["x0"] + (cols + 0.5) * px
    y = tile["y0"] - (rows + 0.5) * px
    lon, lat = to_ll.transform(x, y)
    return np.asarray(lon), np.asarray(lat), a[rows, cols]


def run(out_dir: Path, areas_geojson: Path, workers: int = 24) -> dict:  # pragma: no cover - network
    from concurrent.futures import ThreadPoolExecutor, as_completed

    from pyproj import Transformer

    os.environ.update({k: v for k, v in grid.GDAL_ENV.items() if k not in os.environ})
    blocks = set(grid.blocks_touching(json.loads(areas_geojson.read_text(encoding="utf-8"))["features"]))
    names = _list_names()
    out = np.zeros((len(YEARS), grid.ROWS, grid.COLS), dtype=np.float64)
    tiles_read = {}
    out_dir.mkdir(parents=True, exist_ok=True)
    for i, year in enumerate(YEARS):
        # A finished year is kept beside the output, so a failure later does not cost the whole read.
        part = out_dir / f".buildings_{year}.npy"
        if part.exists():
            out[i] = np.load(part)
            tiles_read[year] = "from an earlier run"
            continue
        tiles = [t for n in manifest_names(names, year) for t in tiles_from_manifest(_manifest(n))]
        to_ll = {z: Transformer.from_crs(int(z), 4326, always_xy=True) for z in ZONES}
        tiles = [t for t in tiles if _tile_in_blocks(t, blocks, to_ll[str(t["epsg"])])]
        tiles_read[year] = len(tiles)
        print(f"{year}: {len(tiles)} tiles", flush=True)

        def job(t: dict) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
            # pyproj transformers are not thread-safe: one per call.
            return _read_tile(t, Transformer.from_crs(t["epsg"], 4326, always_xy=True))

        with ThreadPoolExecutor(max_workers=workers) as pool:
            futures = [pool.submit(job, t) for t in tiles]
            for n, f in enumerate(as_completed(futures), start=1):
                lon, lat, v = f.result()
                accumulate(out[i], lon, lat, v)
                if n % 200 == 0:
                    print(f"{year}: {n}/{len(tiles)} tiles, {out[i].sum():,.0f} buildings so far", flush=True)
        np.save(part, out[i])

    out_dir.mkdir(parents=True, exist_ok=True)
    grid._write_cog(
        out_dir / "buildings.tif", out.astype(np.float32), "float32", [f"buildings_{y}" for y in YEARS], None
    )
    meta_path = out_dir / "meta.json"
    meta = json.loads(meta_path.read_text(encoding="utf-8")) if meta_path.exists() else {}
    meta["buildings"] = {
        "file": "buildings.tif",
        "bands": [f"buildings_{y}" for y in YEARS],
        "source": "Google Open Buildings 2.5D Temporal v1 (building_fractional_count), 1/16 overview",
        "licence": "CC BY 4.0",
        "tiles": tiles_read,
        "totals": {str(y): round(float(out[i].sum())) for i, y in enumerate(YEARS)},
        "bytes": (out_dir / "buildings.tif").stat().st_size,
    }
    meta_path.write_text(json.dumps(meta, indent=1), encoding="utf-8")
    for year in YEARS:
        (out_dir / f".buildings_{year}.npy").unlink(missing_ok=True)
    return meta["buildings"]
