def test_school_points(tmp_path):
    import pytest

    pytest.importorskip("pyogrio")
    import pandas as pd
    from pyogrio.raw import read

    from zastats import schools

    pd.DataFrame(
        [
            {
                "name": "Sea Point High",
                "phase": "secondary",
                "lat": -33.91,
                "lon": 18.38,
                "nsc_pct": 97.6,
                "nsc_year": 2025,
            },
            {
                "name": "Tiny Primary",
                "phase": "primary",
                "lat": -33.92,
                "lon": 18.39,
                "nsc_pct": None,
                "nsc_year": 2025,
            },
            {"name": "Nowhere", "phase": "primary", "lat": None, "lon": None, "nsc_pct": None, "nsc_year": 2025},
        ]
    ).to_csv(tmp_path / "schools.csv", index=False)
    out = tmp_path / "site" / "public" / "places"
    got = schools.points(tmp_path, out_dir=out)
    assert got["schools"] == 2
    meta, _, _, fields = read(out / "schools.fgb")
    cols = dict(zip(meta["fields"], fields, strict=True))
    assert sorted(cols["kind"]) == ["Primary school", "Secondary school"]
    assert sorted(cols["note"]) == ["", "98% matric pass, 2025"]
    assert set(cols["group"]) == {"learning"}
