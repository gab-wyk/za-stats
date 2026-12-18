"""Map tiles of where people live, from WorldPop's 100 m population grid.

The area map shows detail inside an area, so instead of one density figure
per area this draws WorldPop's newest constrained population estimate
(R2025A, people per ~100 m cell, CC BY 4.0) as people per km2, on a log
scale from 10 (transparent below) to 20,000. Tiles go from zoom 5 to 11,
where a tile pixel is a little smaller than a source cell; fully empty tiles are
not written, so open veld and sea cost nothing.

Needs: ``pip install -e ".[population]"``. Run with ``python -m zastats population-tiles``.
"""

from __future__ import annotations

import json
import math
from pathlib import Path

import numpy as np

from .nightlight_tiles import BBOX, Grid, write_tiles

# The newest year: WorldPop R2025A estimates every year to 2030, so this is the current year.
YEAR = 2026
POP_BASE = "https://data.worldpop.org/GIS/Population/Global_2015_2030/R2025A/{year}/ZAF/v1/100m/constrained/"
AGESEX_BASE = "https://data.worldpop.org/GIS/AgeSex_structures/Global_2015_2030/R2025A/{year}/ZAF/v1/100m/constrained/"
BASE = POP_BASE.format(year=YEAR)
FILE = f"zaf_pop_{YEAR}_CN_100m_R2025A_v1.tif"
MIN_ZOOM = 5
MAX_ZOOM = 11
LOW = 10.0  # people per km2: below this a pixel is transparent
HIGH = 20_000.0  # dense townships and inner-city flats and above saturate

# YlGnBu from pale yellow-green to deep navy, fading in from transparent; the
# top half is spread out so suburbs (1,000-5,000 per km2) differ from dense
# townships and flats (10,000+).
STOPS = [
    (0.00, 237, 248, 177, 0),
    (0.10, 199, 233, 180, 120),
    (0.25, 127, 205, 187, 160),
    (0.40, 65, 182, 196, 185),
    (0.55, 29, 145, 192, 205),
    (0.70, 34, 94, 168, 220),
    (0.85, 37, 52, 148, 235),
    (1.00, 8, 29, 88, 245),
]


def to_index(density: np.ndarray) -> np.ndarray:
    """People per km2 to palette index: 0 below LOW, then 1-255 on a log scale up to HIGH."""
    d = np.nan_to_num(density.astype("float32"), nan=0.0)
    t = (np.log10(np.clip(d, LOW, HIGH)) - math.log10(LOW)) / (math.log10(HIGH) - math.log10(LOW))
    idx = (1 + np.round(t * 254)).astype("uint8")
    idx[d < LOW] = 0
    return idx


def cell_km2(lats: np.ndarray, dx: float, dy: float) -> np.ndarray:
    """Area in km2 of a dx by dy degree cell centred on each latitude."""
    km = 111.32
    return (dx * km * np.cos(np.radians(lats))) * (dy * km)


def to_density(counts: np.ndarray, north: float, dx: float, dy: float) -> np.ndarray:
    """People per cell to people per km2 (no data and negatives become 0)."""
    c = np.where(np.isfinite(counts) & (counts > 0), counts, 0).astype("float32")
    lats = north - (np.arange(c.shape[0]) + 0.5) * dy
    return c / cell_km2(lats, dx, dy)[:, None].astype("float32")


def download(raw_dir: Path) -> Path:  # pragma: no cover - network
    import requests

    raw_dir.mkdir(parents=True, exist_ok=True)
    dest = raw_dir / FILE
    if dest.exists() and dest.stat().st_size > 1_000_000:
        return dest
    with requests.get(BASE + FILE, stream=True, timeout=120) as r:
        r.raise_for_status()
        with open(dest, "wb") as f:
            for chunk in r.iter_content(1 << 20):
                f.write(chunk)
    return dest


def read_grid(path: Path) -> Grid:  # pragma: no cover - needs rasterio and the file
    import rasterio
    from rasterio.windows import from_bounds

    w, s, e, n = BBOX
    with rasterio.open(path) as src:
        win = from_bounds(w, s, e, n, src.transform).round_offsets().round_lengths()
        values = src.read(1, window=win, boundless=True, fill_value=0).astype("float32")
        t = src.window_transform(win)
    dx, dy = float(t.a), float(-t.e)
    west, north = float(t.c), float(t.f)
    return Grid(to_density(values, north, dx, dy), west, north, dx, dy)


def run(raw_dir: Path, out_dir: Path) -> dict:  # pragma: no cover - network
    grid = read_grid(download(raw_dir))
    counts = write_tiles(grid, out_dir, index=to_index, stops=STOPS, zooms=(MIN_ZOOM, MAX_ZOOM), skip_empty=True)
    meta = {
        "year": YEAR,
        "low": LOW,
        "high": HIGH,
        "minzoom": MIN_ZOOM,
        "maxzoom": MAX_ZOOM,
        "bounds": list(BBOX),
        "stops": STOPS,
        "tiles": counts,
        "source": "WorldPop R2025A, constrained, 100 m (CC BY 4.0)",
    }
    (out_dir / "meta.json").write_text(json.dumps(meta, indent=1), encoding="utf-8")
    return meta
