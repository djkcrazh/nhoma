"""The Python class vocabulary and the importer's TypeScript one must agree. These tests ask the REAL importer
(through the bridge) and compare, so the Python copy used to build and grade the corpus cannot drift."""
import datetime

from nhoma_evals.bridge import run_ops
from nhoma_evals.class_words import BUILTIN_WORDS, CUTOFF_CHOICES, builtin_class, cutoffs_to_json, resolve_class, write_word
from nhoma_evals.classes import ALL_CLASSES, DEFAULT_CUTOFFS, age_class


def test_the_builtin_words_are_every_class_singular_and_plural():
    assert set(BUILTIN_WORDS) == {w for c in ALL_CLASSES for w in (c, c + "s")}
    assert builtin_class("  BOARS ") == "boar" and builtin_class("Sucker") is None and builtin_class("") is None


def test_a_farm_table_adds_words_but_cannot_change_a_built_in_one():
    assert resolve_class("sucker", {"Sucker": "piglet"}) == "piglet"
    assert resolve_class("Sow", {"sow": "gilt"}) == "sow"
    assert resolve_class("Sucker", None) is None


def test_written_words_come_back_the_same_way_through_the_importer():
    words = ["Sow", "SOWS", "sows", "Gilts", "boar", "Barrows", "Piglet", "weaners", "GROWER", "Finishers",
             "Sucker", "Porker", "", "  boars  ", "Hogs", "constructor"]
    table = {"Sucker": "piglet", "porker": "finisher"}
    mapping = run_ops([{"id": "d", "op": "default"}])["d"]["mapping"]
    mapping["transforms"]["classValues"] = table
    ts = run_ops([{"id": "r", "op": "resolve", "words": words, "mapping": mapping}])["r"]["classes"]
    assert ts == [resolve_class(w, table) for w in words]


def test_ts_and_python_derive_the_same_age_class_on_every_day_for_every_cutoff_set():
    born = datetime.date(2026, 1, 1)
    ops, expected = [], {}
    for k, cut in enumerate([DEFAULT_CUTOFFS, *CUTOFF_CHOICES]):
        for days in list(range(0, 200)) + [365, 900]:
            oid = f"{k}-{days}"
            as_of = born + datetime.timedelta(days=days)
            ops.append({"id": oid, "op": "ageClass", "dob": born.isoformat(), "asOf": as_of.isoformat(), "cutoffs": cutoffs_to_json(cut)})
            expected[oid] = age_class(born, as_of, cut)
    res = run_ops(ops)
    assert {oid: r["ageClass"] for oid, r in res.items()} == expected


def test_ts_returns_nothing_for_a_pig_not_yet_born():
    res = run_ops([{"id": "x", "op": "ageClass", "dob": "2026-05-01", "asOf": "2026-04-01"}])["x"]
    assert res["ageClass"] is None


def test_written_words_in_every_style_are_read_back_as_the_class_they_were_written_for():
    import random
    jitter = random.Random(1)
    for cls in ALL_CLASSES:
        for plural in (False, True):
            for case in ("title", "lower", "upper", "mixed"):
                assert builtin_class(write_word(cls, plural, case, {}, jitter)) == cls
    assert write_word("piglet", True, "title", {"piglet": "Sucker"}) == "Suckers"
