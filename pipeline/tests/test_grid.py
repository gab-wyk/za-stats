"""The pure parts of zastats.grid: cell sums, land-cover shares, tile names and block selection."""

import numpy as np

from zastats import grid


def test_grid_lines_up_with_both_sources():
    assert grid.COLS == 6800 and grid.ROWS == 5200
    assert abs(grid.CELL * 1200 - grid.WP_FACTOR) < 1e-9  # WorldPop 3 arc-second pixels
    assert abs(grid.CELL * 12000 - grid.WC_FACTOR) < 1e-9  # ESA 1/12000-degree pixels


def test_block_sum_treats_nan_as_zero():
    a = np.full((18, 18), np.nan)
    a[0, 0] = 2.0
    a[10, 10] = 3.0
    out = grid.block_sum(a, 9)
    assert out.tolist() == [[2.0, 0.0], [0.0, 3.0]]


def test_class_shares_count_sea_as_part_of_the_cell():
    a = np.zeros((30, 60), dtype=np.uint8)
    a[:, :30] = 10  # first cell: all trees
    a[:15, 30:] = 50  # second cell: half built, half no data
    shares = grid.class_shares(a)
    names = [n for n, _ in grid.LAND_BANDS]
    assert shares[names.index("trees")].tolist() == [[100, 0]]
    assert shares[names.index("built")].tolist() == [[0, 50]]
    assert shares.sum(axis=0).tolist() == [[100, 50]]


def test_worldcover_tile_names():
    assert grid.worldcover_tile(28.0, -26.0) == "S27E027"
    assert grid.worldcover_tile(18.4, -33.9) == "S36E018"
    assert grid.worldcover_tile(31.9, -22.5) == "S24E030"


def test_blocks_touching_cover_each_polygon_box():
    square = {"type": "Polygon", "coordinates": [[[18.2, -33.8], [18.6, -33.8], [18.6, -34.2], [18.2, -34.2]]]}
    blocks = grid.blocks_touching([{"geometry": square}, {"geometry": None}])
    # 18-19 E is column 2; 33-34 S is row 11 and 34-35 S row 12.
    assert blocks == [(2, 11), (2, 12)]


def test_worldpop_files_from_listing():
    names = ["zaf_pop_2026_CN_100m_R2025A_v1.tif"] + [
        f"zaf_{s}_{a}_2026_CN_100m_R2025A_v1.tif" for s in "fm" for a in (0, 1, 5, 15, 20, 60, 65, 70, 75, 80)
    ]
    listing = "".join(f'<a href="{n}">{n}</a>' for n in names)
    got = grid.worldpop_files(listing, 2026)
    assert got["people"] == ["zaf_pop_2026_CN_100m_R2025A_v1.tif"]
    assert len(got["under_5"]) == 4 and all("_5_" not in f for f in got["under_5"])
    assert len(got["age_15_24"]) == 4
    assert len(got["age_60_plus"]) == 10
    assert grid.worldpop_files(listing, 2025)["people"] == []
