"""The source registry: one source per topic, every published data file owned by exactly one source."""

from zastats import sources


def test_live_registry_has_no_errors():
    errors = [p["message"] for p in sources.problems() if p["level"] == "error"]
    assert errors == []


def test_topics_and_keys_are_unique():
    topics = [s.topic for s in sources.REGISTRY]
    keys = [s.key for s in sources.REGISTRY]
    assert len(topics) == len(set(topics))
    assert len(keys) == len(set(keys))


def test_unowned_canonical_file_is_an_error(tmp_path):
    (tmp_path / "data" / "canonical").mkdir(parents=True)
    (tmp_path / "data" / "canonical" / "mystery.csv").write_text("a\n1\n")
    msgs = [p["message"] for p in sources.problems(tmp_path) if p["level"] == "error"]
    assert any("mystery.csv belongs to no source" in m for m in msgs)


def test_vintage_reads_newest_value(tmp_path):
    (tmp_path / "t.csv").write_text("year\n2019\n2023\n")
    (tmp_path / "m.json").write_text('{"elections": {"a": {"year": 2021}, "b": {"year": 2026}}}')
    assert sources.Vintage("t.csv", "year").read(tmp_path) == "2023"
    assert sources.Vintage("m.json", "elections.year").read(tmp_path) == "2026"
    assert sources.Vintage(fixed="2021").read(tmp_path) == "2021"


def test_export_carries_a_data_year_for_every_source():
    rows = sources.export()
    assert {r["key"] for r in rows} == {s.key for s in sources.REGISTRY}
    assert all("as_of" in r and "vintage" not in r for r in rows)
