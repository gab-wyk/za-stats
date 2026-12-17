"""Who lives at a spot and what covers the ground there, as two cloud-optimised GeoTIFFs.

The site's location page reads these in the browser by HTTP range request, a few kilobytes around
the pin, the same way it reads Overture Maps live (site/src/lib/live/). They exist only because the
two sources below do not allow browsers to read them directly (their buckets send no CORS headers):
this step range-reads them once, block by block, without downloading either dataset whole, and
writes the same figures on a regular grid that the site can serve.

Grid: 0.0025 degrees (about 280 m north-south, 230-250 m east-west in South Africa), longitude 16 to
33 E, latitude 35 to 22 S. Both sources line up with it exactly: 9 x 9 Meta pixels (1 arc-second)
and 30 x 30 ESA pixels (1/12000 degree) make one cell, so no resampling is needed.

people.tif  float32, 4 bands: people, children under 5, young people 15-24, people 60 and over.
            Meta High Resolution Settlement Layer (Data for Good, 30 m, CC BY 4.0), read from
            s3://dataforgood-fb-data/hrsl-cogs. Meta allocates people to mapped buildings from census
            totals and splits them by age from census figures that predate Census 2022.
land.tif    uint8, 6 bands: share of the cell (0-100) that is trees, shrubs or grass, cropland,
            built-up, water or wetland, and bare ground. ESA WorldCover 2021 v200 (10 m, CC BY 4.0),
            read from s3://esa-worldcover. A cell with no data (sea) has all six at 0.

Writes into site/public/grid/ with meta.json. Needs ``pip install -e ".[population]"`` (rasterio).
Run with ``python -m zastats grid``; about 20-30 minutes over a good connection.
"""

from __future__ import annotations

import json
import math
import os
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import numpy as np

CELL = 0.0025
WEST, EAST, SOUTH, NORTH = 16.0, 33.0, -35.0, -22.0
COLS = round((EAST - WEST) / CELL)  # 6800
ROWS = round((NORTH - SOUTH) / CELL)  # 5200
BLOCK_DEG = 1  # work one 1 x 1 degree block (400 x 400 cells) at a time
BLOCK_CELLS = round(BLOCK_DEG / CELL)

HRSL = "https://dataforgood-fb-data.s3.amazonaws.com/hrsl-cogs"
HRSL_LAYERS = ["general", "children_under_five", "youth_15_24", "elderly_60_plus"]
HRSL_FACTOR = 9  # 1 arc-second pixels per cell side

WORLDCOVER = "https://esa-worldcover.s3.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_{tile}_Map.tif"
WC_FACTOR = 30  # 10 m (1/12000 degree) pixels per cell side
# ESA class codes per output band, in band order.
LAND_BANDS: list[tuple[str, tuple[int, ...]]] = [
    ("trees", (10,)),
    ("shrubs_grass", (20, 30)),
    ("cropland", (40,)),
    ("built", (50,)),
    ("water_wetland", (80, 90, 95)),
    ("bare", (60, 70, 100)),
]

GDAL_ENV = {
    "GDAL_DISABLE_READDIR_ON_OPEN": "EMPTY_DIR",
    "CPL_VSIL_CURL_ALLOWED_EXTENSIONS": ".tif,.vrt",
    "GDAL_HTTP_MULTIRANGE": "YES",
    "GDAL_HTTP_MERGE_CONSECUTIVE_RANGES": "YES",
    "GDAL_HTTP_MAX_RETRY": "5",
    "GDAL_HTTP_RETRY_DELAY": "2",
    "VSI_CACHE": "TRUE",
}


def block_sum(a: np.ndarray, factor: int) -> np.ndarray:
    """Sum non-overlapping factor x factor squares; NaN counts as 0."""
    h, w = a.shape
    a = np.nan_to_num(a[: h - h % factor, : w - w % factor], nan=0.0)
    return a.reshape(h // factor, factor, w // factor, factor).sum(axis=(1, 3))


def class_shares(a: np.ndarray, factor: int = WC_FACTOR) -> np.ndarray:
    """Per-cell share (0-100, rounded) of each LAND_BANDS group in a WorldCover window.

    Pixels with code 0 (no data) count towards the cell size, so a half-sea cell shows half land.
    Returns uint8 of shape (len(LAND_BANDS), h / factor, w / factor).
    """
    h, w = a.shape
    a = a[: h - h % factor, : w - w % factor].reshape(h // factor, factor, w // factor, factor)
    out = np.zeros((len(LAND_BANDS), h // factor, w // factor), dtype=np.uint8)
    for i, (_name, codes) in enumerate(LAND_BANDS):
        n = np.isin(a, codes).sum(axis=(1, 3))
        out[i] = np.rint(n * 100.0 / (factor * factor)).astype(np.uint8)
    return out


def worldcover_tile(lon: float, lat: float) -> str:
    """ESA names 3 x 3 degree tiles by their south-west corner: S27E027 covers 27-30 E, 27-24 S."""
    lo = math.floor(lon / 3) * 3
    la = math.floor(lat / 3) * 3
    return f"{'S' if la < 0 else 'N'}{abs(la):02d}{'W' if lo < 0 else 'E'}{abs(lo):03d}"


def _window(ds: Any, west: float, south: float, east: float, north: float) -> Any:
    from rasterio.windows import Window, from_bounds

    w = from_bounds(west, south, east, north, ds.transform)
    return Window(round(w.col_off), round(w.row_off), round(w.width), round(w.height))


def _people_block(sources: list[Any], west: float, north: float) -> np.ndarray:
    out = np.zeros((len(sources), BLOCK_CELLS, BLOCK_CELLS), dtype=np.float32)
    for i, ds in enumerate(sources):
        w = _window(ds, west, north - BLOCK_DEG, west + BLOCK_DEG, north)
        a = ds.read(1, window=w, boundless=True, fill_value=np.nan)
        out[i] = block_sum(a, HRSL_FACTOR).astype(np.float32)
    return out


def _land_block(west: float, north: float) -> np.ndarray:  # pragma: no cover - network
    import rasterio
    from rasterio.errors import RasterioIOError

    url = WORLDCOVER.format(tile=worldcover_tile(west + 0.5, north - 0.5))
    try:
        with rasterio.open(f"/vsicurl/{url}") as ds:
            w = _window(ds, west, north - BLOCK_DEG, west + BLOCK_DEG, north)
            a = ds.read(1, window=w, boundless=True, fill_value=0)
    except RasterioIOError:  # open sea: ESA publishes no tile
        return np.zeros((len(LAND_BANDS), BLOCK_CELLS, BLOCK_CELLS), dtype=np.uint8)
    return class_shares(a)


def _write_cog(path: Path, data: np.ndarray, dtype: str, descriptions: list[str], nodata: float | None) -> None:
    import rasterio
    from rasterio.io import MemoryFile
    from rasterio.transform import from_origin

    profile = {
        "driver": "GTiff",
        "width": COLS,
        "height": ROWS,
        "count": data.shape[0],
        "dtype": dtype,
        "crs": "EPSG:4326",
        "transform": from_origin(WEST, NORTH, CELL, CELL),
        "nodata": nodata,
    }
    with MemoryFile() as mem:
        with mem.open(**profile) as tmp:
            tmp.write(data)
            for i, d in enumerate(descriptions, start=1):
                tmp.set_band_description(i, d)
        with mem.open() as src:
            # Small internal tiles: a 1 km circle touches one or two, a few kB each.
            rasterio.shutil.copy(
                src,
                path,
                driver="COG",
                BLOCKSIZE=128,
                COMPRESS="DEFLATE",
                LEVEL=9,
                PREDICTOR=3 if dtype == "float32" else 2,
                OVERVIEWS="NONE",
                INTERLEAVE="PIXEL",
            )


def blocks_touching(features: list[dict]) -> list[tuple[int, int]]:
    """1-degree blocks (column, row from the north-west) that any polygon's bounding box overlaps."""
    out: set[tuple[int, int]] = set()
    nx, ny = COLS // BLOCK_CELLS, ROWS // BLOCK_CELLS
    for f in features:
        g = f.get("geometry") or {}
        polys = [g["coordinates"]] if g.get("type") == "Polygon" else g.get("coordinates", [])
        pts = [pt for poly in polys for ring in poly for pt in ring]
        if not pts:
            continue
        xs = [p[0] for p in pts]
        ys = [p[1] for p in pts]
        bx0 = max(0, math.floor((min(xs) - WEST) / BLOCK_DEG))
        bx1 = min(nx - 1, math.floor((max(xs) - WEST) / BLOCK_DEG))
        by0 = max(0, math.floor((NORTH - max(ys)) / BLOCK_DEG))
        by1 = min(ny - 1, math.floor((NORTH - min(ys)) / BLOCK_DEG))
        out.update((bx, by) for bx in range(bx0, bx1 + 1) for by in range(by0, by1 + 1))
    return sorted(out, key=lambda b: (b[1], b[0]))


def _one_block(bx: int, by: int) -> tuple[int, int, np.ndarray, np.ndarray]:  # pragma: no cover - network
    import rasterio

    west = WEST + bx * BLOCK_DEG
    north = NORTH - by * BLOCK_DEG
    sources = [rasterio.open(f"/vsicurl/{HRSL}/hrsl_{g}/hrsl_{g}-latest.vrt") for g in HRSL_LAYERS]
    try:
        people = _people_block(sources, west, north)
    finally:
        for src in sources:
            src.close()
    return bx, by, people, _land_block(west, north)


def run(out_dir: Path, areas_geojson: Path, workers: int = 6) -> dict:  # pragma: no cover - network
    from concurrent.futures import ThreadPoolExecutor, as_completed

    import rasterio
    import rasterio.shutil  # noqa: F401  (used by _write_cog)

    os.environ.update({k: v for k, v in GDAL_ENV.items() if k not in os.environ})
    out_dir.mkdir(parents=True, exist_ok=True)
    people = np.zeros((len(HRSL_LAYERS), ROWS, COLS), dtype=np.float32)
    land = np.zeros((len(LAND_BANDS), ROWS, COLS), dtype=np.uint8)
    todo = blocks_touching(json.loads(areas_geojson.read_text(encoding="utf-8"))["features"])
    with rasterio.open(f"/vsicurl/{HRSL}/hrsl_general/hrsl_general-latest.vrt") as ds:
        version = ds.name.rsplit("/", 1)[-1]
    with ThreadPoolExecutor(max_workers=workers) as pool:
        jobs = [pool.submit(_one_block, bx, by) for bx, by in todo]
        for n, job in enumerate(as_completed(jobs), start=1):
            bx, by, p, ld = job.result()
            r0, c0 = by * BLOCK_CELLS, bx * BLOCK_CELLS
            people[:, r0 : r0 + BLOCK_CELLS, c0 : c0 + BLOCK_CELLS] = p
            land[:, r0 : r0 + BLOCK_CELLS, c0 : c0 + BLOCK_CELLS] = ld
            print(f"block {n}/{len(todo)} {WEST + bx:.0f}E {by - NORTH:.0f}S people {p[0].sum():,.0f}", flush=True)

    _write_cog(out_dir / "people.tif", people, "float32", ["people", "under_5", "age_15_24", "age_60_plus"], None)
    _write_cog(out_dir / "land.tif", land, "uint8", [name for name, _ in LAND_BANDS], None)
    meta = {
        "built": datetime.now(UTC).strftime("%Y-%m-%d"),
        "cell_deg": CELL,
        "bounds": [WEST, SOUTH, EAST, NORTH],
        "size": [COLS, ROWS],
        "people": {
            "file": "people.tif",
            "bands": ["people", "under_5", "age_15_24", "age_60_plus"],
            "source": "Meta High Resolution Settlement Layer (Data for Good), 30 m",
            "version": version,
            "licence": "CC BY 4.0",
            "total_people": round(float(people[0].sum())),
        },
        "land": {
            "file": "land.tif",
            "bands": [name for name, _ in LAND_BANDS],
            "source": "ESA WorldCover 2021 v200, 10 m",
            "licence": "CC BY 4.0",
        },
        "bytes": {p.name: p.stat().st_size for p in (out_dir / "people.tif", out_dir / "land.tif")},
    }
    (out_dir / "meta.json").write_text(json.dumps(meta, indent=1), encoding="utf-8")
    return meta
