"""The pure parts of zastats.growth: manifest parsing and summing onto the grid."""

import numpy as np

from zastats import grid, growth


def test_manifest_names_pick_south_african_zones_and_year():
    names = [
        "v1/manifests/1f_EPSG_32735_2023_06_30.json",
        "v1/manifests/1f_EPSG_32735_2016_06_30.json",
        "v1/manifests/01_EPSG_32723_2023_06_30.json",
        "v1/manifests/1b_EPSG_32733_2023_06_30.json",
    ]
    assert growth.manifest_names(names, 2023) == [names[0], names[3]]


def test_tiles_from_manifest_join_prefix_and_uri_without_slash():
    m = {
        "name": "projects/x/assets/open-buildings-temporal/1f_EPSG_32735_2023_06_30",
        "uriPrefix": "gs://open-buildings-temporal-data/v1/geotiffs/1e",
        "tilesets": [
            {
                "sources": [
                    {
                        "uris": ["b2c_2023_06_30/tile_a.tif"],
                        "affineTransform": {
                            "scaleX": 0.5,
                            "translateX": 421924.0,
                            "scaleY": -0.5,
                            "translateY": 7693136.0,
                        },
                        "dimensions": {"width": 25000, "height": 25000},
                    }
                ]
            }
        ],
    }
    (t,) = growth.tiles_from_manifest(m)
    assert (
        t["url"]
        == "https://storage.googleapis.com/open-buildings-temporal-data/v1/geotiffs/1eb2c_2023_06_30/tile_a.tif"
    )
    assert t["epsg"] == 32735 and t["res"] == 0.5 and t["w"] == 25000


def test_accumulate_adds_into_the_right_cells_and_drops_points_off_the_grid():
    target = np.zeros((grid.ROWS, grid.COLS))
    lon = np.array([grid.WEST + 0.001, grid.WEST + 0.001, grid.WEST + 0.004, 40.0])
    lat = np.array([grid.NORTH - 0.001, grid.NORTH - 0.002, grid.NORTH - 0.001, -30.0])
    growth.accumulate(target, lon, lat, np.array([1.5, 2.0, 4.0, 9.0]))
    assert target[0, 0] == 3.5
    assert target[0, 1] == 4.0
    assert target.sum() == 7.5
