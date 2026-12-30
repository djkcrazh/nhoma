"""The counts corpus: mix, determinism, answer keys that match the files, and the routing set."""
import hashlib
import json
from collections import Counter

from nhoma_evals.counts_corpus import (
    DEFAULT_DIR, build_counts_corpus, load_counts_corpus, routing_items, split_of,
)
from nhoma_evals.counts_dates import read_dates
from nhoma_evals.counts_extract import extract, read_grid

CORPUS = build_counts_corpus()
HERD = [c for c in CORPUS if c.route == "herd_counts"]
COUNTS40 = [c for c in CORPUS if c.tier in "ABC"]


def test_the_mix_is_40_16_12_12_with_the_planned_shapes():
    assert Counter(c.tier for c in COUNTS40) == {"A": 16, "B": 12, "C": 12}
    shapes = Counter(c.truth["layout_name"] for c in COUNTS40 if c.tier == "C")
    assert shapes == {"wide": 8, "tidy": 3, "long": 1}              # two thirds wide, the rest other conventions
    assert Counter(c.route for c in CORPUS) == {"herd_counts": 43, "pig_records": 3, "unsure": 10}
    assert len({c.id for c in CORPUS}) == len(CORPUS)


def test_about_a_fifth_have_an_injected_inconsistency_and_a_few_have_no_date():
    inj = [c for c in COUNTS40 if c.truth["injected"]]
    assert len(inj) == 8 and all(c.truth["issues"] for c in inj)
    assert all(not c.truth["issues"] for c in COUNTS40 if not c.truth["injected"])
    assert {i[0] for c in inj for i in c.truth["issues"]} == {"closing_mismatch", "total_mismatch", "period_not_7_days"}
    assert sum(c.truth["date"]["as_of"] is None for c in COUNTS40) == 4


def test_variation_is_really_there():
    assert {c.encoding for c in COUNTS40} == {"utf-8", "utf-8-sig", "cp1252"}
    assert {c.delimiter for c in COUNTS40} >= {",", ";"}
    fmts = {c.truth["date"]["format"] for c in COUNTS40}
    assert {"dd/MM/yy", "iso", "d MMM yyyy", "MM/dd/yy"} <= fmts
    assert any(c.csv_bytes.rstrip(b"\r\n,;\t") != c.csv_bytes for c in COUNTS40)       # trailing blank lines / padding
    assert len({c.truth["farm_name"] for c in COUNTS40}) > 12


def test_the_weekly_report_tier_only_varies_name_dates_numbers_and_export_style():
    for c in CORPUS:
        if c.tier == "A":
            g = read_grid(c.csv_bytes)
            assert [g.cell(1, 0), g.cell(3, 0), g.cell(3, 6), g.cell(4, 2), g.cell(4, 3), g.cell(11, 0)] == \
                   ["WEEKLY PIGGERY STOCK RETURNS", "OPENING STOCK", "CLOSING STOCK", "+", "-", "Totals"]
            assert [g.cell(r, 0) for r in range(5, 11)] == ["Boars", "Sows", "Piglets", "Weaners", "Growers", "Finishers"]


def test_every_answer_key_matches_what_code_reads_from_the_file_with_the_true_layout():
    for c in HERD:
        t = c.truth
        d = t["date"]
        s = extract(read_grid(c.csv_bytes), t["layout"], d["order"] if d["needs_confirmation"] else None)
        assert s.closing == t["closing"], c.id
        assert {m: v for m, v in s.measures.items()} == t["measures"], c.id
        assert (s.as_of.isoformat() if s.as_of else None) == d["as_of"], c.id
        assert s.farm_name == t["farm_name"], c.id
        assert s.issue_set() == {tuple(i) for i in t["issues"]}, c.id
        assert s.reported_totals == t["reported_totals"], c.id
        assert not s.problems, c.id


def test_truth_dates_are_read_with_the_farms_real_order_not_the_codes_guess():
    month_first = [c for c in COUNTS40 if c.truth["date"]["order"] == "month"]
    assert month_first
    for c in month_first:
        text = c.truth["date"]["text"]
        assert read_dates(text, "month").as_of.isoformat() == c.truth["date"]["as_of"]


def test_every_closing_count_is_consistent_in_files_that_are_not_injected():
    for c in COUNTS40:
        if not c.truth["injected"] and "opening" in c.truth["measures"]:
            m = c.truth["measures"]
            for cls, closing in m["closing"].items():
                assert closing == m["opening"][cls] + m.get("transfer_plus", {}).get(cls, 0) - m.get("transfer_minus", {}).get(cls, 0) \
                    - m.get("deaths", {}).get(cls, 0) - m.get("sales", {}).get(cls, 0)


def test_building_twice_is_identical_a_new_seed_changes_it_and_split_is_a_hash():
    assert [c.csv_bytes for c in CORPUS] == [c.csv_bytes for c in build_counts_corpus()]
    assert [c.csv_bytes for c in CORPUS] != [c.csv_bytes for c in build_counts_corpus(seed=7)]
    assert all(c.split == split_of(c.id) for c in CORPUS)
    assert Counter(c.split for c in COUNTS40)["test"] >= 8


def test_committed_corpus_is_current():
    """If this fails run:  .venv/bin/python -m nhoma_evals.run_counts build"""
    loaded = load_counts_corpus(DEFAULT_DIR)
    assert [c.id for c in loaded] == [c.id for c in CORPUS]
    for mine, disk in zip(CORPUS, loaded):
        assert mine.csv_bytes == disk.csv_bytes, mine.id
        assert json.loads(json.dumps(mine.truth)) == disk.truth, mine.id


def test_routing_set_has_every_per_pig_file_untouched_plus_the_counts_files():
    items = routing_items()
    by = Counter((i.source, i.route) for i in items)
    n_pig_files = len(list((DEFAULT_DIR.parent / "corpus" / "cases").glob("*.truth.json")))   # 106, plus the 24 classed files once PR A is in
    assert n_pig_files >= 106
    assert by == {("pig_corpus", "pig_records"): n_pig_files, ("counts", "herd_counts"): 40, ("lookalike", "pig_records"): 3,
                  ("lookalike", "herd_counts"): 3, ("negative", "unsure"): 10}
    first = next(i for i in items if i.id == "ghana-001")
    assert first.data == (DEFAULT_DIR.parent / "corpus" / "cases" / "ghana-001.csv").read_bytes()
