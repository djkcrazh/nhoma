"""The scenario generator, the grader and its sanity arms.

Accuracy thresholds for the real arm are asserted on the DEV split only (tune on dev, look at test once, in
the saved report). Properties that hold by construction (hedged text, numbers from inputs, no invented
findings, oracle is perfect) are asserted on every scenario.
"""
import datetime
from collections import Counter

import pytest

from nhoma_evals.herd import db_counts
from nhoma_evals.herd_compare import Finding, check_narrative, make_finding
from nhoma_evals.herd_grade import (
    ARMS, arm_compare, arm_naive, arm_oracle, arm_trivial, by_cause, grade_arm, grade_scenario, is_falsely_confident,
    summarize,
)
from nhoma_evals.herd_scenarios import CAUSE_COUNTS, SPEC, build_scenario, build_scenarios, split_of
from nhoma_evals.run_herd import build_report


@pytest.fixture(scope="module")
def scenarios():
    return build_scenarios()


def dev(scs):
    return [s for s in scs if s.split == "dev"]


def test_about_eighty_scenarios_with_every_cause(scenarios):
    assert len(scenarios) == sum(CAUSE_COUNTS.values()) == 80
    assert Counter(s.cause for s in scenarios) == CAUSE_COUNTS
    assert len({s.id for s in scenarios}) == 80
    assert set(CAUSE_COUNTS) == set(SPEC)


def test_scenarios_are_deterministic():
    a, b = build_scenario(2027, "file_typo", 3), build_scenario(2027, "file_typo", 3)
    assert a.file_counts == b.file_counts and a.db_counts == b.db_counts and a.note == b.note
    assert build_scenario(2028, "file_typo", 3).note != a.note or build_scenario(2028, "file_typo", 3).file_counts != a.file_counts


def test_split_is_a_stable_hash_with_both_sides_filled(scenarios):
    assert all(s.split == split_of(s.id) for s in scenarios)
    splits = Counter(s.split for s in scenarios)
    assert splits["dev"] > splits["test"] >= 15
    assert split_of("x-01") == split_of("x-01")


def test_herd_sizes_vary_from_small_to_large(scenarios):
    sizes = [sum(s.db_counts.values()) for s in scenarios]
    assert min(sizes) <= 40 and max(sizes) >= 250
    assert len({s.cutoffs for s in scenarios}) > 40


def test_the_stored_counts_really_come_from_the_stored_pigs(scenarios):
    for s in scenarios:
        if s.cause != "class_not_derivable":
            assert s.db_counts == db_counts(s.db_pigs, s.as_of, s.cutoffs, s.with_sex_classes), s.id
        if s.cause not in ("file_typo", "total_typo", "row_omitted", "class_not_derivable"):
            assert s.file_counts == db_counts(s.true_pigs, s.as_of, s.farm_cutoffs, s.with_sex_classes), s.id


def test_causes_leave_the_signature_the_note_claims(scenarios):
    for s in scenarios:
        d = {c: s.file_counts[c] - s.db_counts[c] for c in s.file_counts if c in s.db_counts}
        if s.cause == "all_match":
            assert not any(d.values())
        if s.cause == "pigs_missing_in_app":
            assert sum(d.values()) > 0 and min(d.values()) >= 0
        if s.cause in ("deaths_unrecorded", "sales_unrecorded"):
            assert sum(d.values()) < 0 and max(d.values()) <= 0
        if s.cause == "cutoff_difference":
            assert sum(d[c] for c in ("piglet", "weaner", "grower", "finisher")) == 0 and d["sow"] == d["boar"] == 0
            assert s.farm_cutoffs != s.cutoffs
        if s.cause == "stale_snapshot":
            assert (s.today - s.as_of).days > 45
        if s.cause == "rounding_noise":
            assert any(d.values()) and max(abs(v) for v in d.values()) == 1
        if s.cause == "class_not_derivable":
            assert "gilt" in s.file_counts and "gilt" not in s.db_counts


def test_oracle_is_perfect_on_everything(scenarios):
    s = summarize(grade_arm(scenarios, arm_oracle))
    assert (s.recall, s.precision, s.kind_recall, s.invented, s.false_confidence) == (1.0, 1.0, 1.0, 0, 0.0)


def test_trivial_always_nothing_to_do_scores_badly(scenarios):
    s = summarize(grade_arm(dev(scenarios), arm_trivial))
    assert s.recall < 0.3 and s.precision < 0.3 and s.kind_recall < 0.3
    per = by_cause(grade_arm(dev(scenarios), arm_trivial))
    assert per["pigs_missing_in_app"].recall == 0.0 and per["all_match"].recall == 1.0


def test_naive_arm_is_beaten_and_shows_the_false_confidence_metric_works(scenarios):
    naive = summarize(grade_arm(dev(scenarios), arm_naive))
    ours = summarize(grade_arm(dev(scenarios), arm_compare))
    assert naive.false_confidence > 0.5
    assert ours.recall > naive.recall and ours.precision > naive.precision


def test_false_confidence_is_zero_by_construction(scenarios):
    for arm in (arm_compare, arm_oracle):
        for s in scenarios:
            for f in arm(s):
                assert not is_falsely_confident(f), (s.id, f.text)


def test_compare_never_invents_a_finding_for_a_class_that_matches(scenarios):
    for s in scenarios:
        g = grade_scenario(s, arm_compare(s))
        assert g.invented == 0, s.id


def test_compare_on_dev(scenarios):
    graded = grade_arm(dev(scenarios), arm_compare)
    s = summarize(graded)
    assert s.recall >= 0.9 and s.precision >= 0.9 and s.kind_recall >= 0.9


def test_every_number_in_every_sentence_comes_from_the_scenario_inputs(scenarios):
    for s in scenarios:
        nums = set(s.file_counts.values()) | set(s.db_counts.values())
        nums |= {s.cutoffs.weaner_from, s.cutoffs.grower_from, s.cutoffs.finisher_from}
        nums |= {abs(s.file_counts[c] - s.db_counts[c]) for c in s.file_counts if c in s.db_counts}
        nums |= {sum(s.file_counts.values()), sum(s.db_counts.values()), abs((s.today - s.as_of).days)}
        nums.add(sum(max(s.file_counts[c] - s.db_counts[c], 0) for c in s.file_counts if c in s.db_counts))
        if s.file_total is not None:
            nums.add(s.file_total)
        for f in arm_compare(s):
            assert check_narrative(f.text, nums, {s.as_of, s.today}) == [], (s.id, f.text)


# ---- the grader itself, on hand-made answers --------------------------------------------------------------

def _scenario(cause, **kw):
    sc = next(s for s in build_scenarios() if s.cause == cause)
    return sc


def test_grader_marks_missing_required_code_as_a_recall_miss():
    sc = _scenario("pigs_missing_in_app")
    g = grade_scenario(sc, [make_finding("all_match")])
    assert not g.right and g.wrong


def test_grader_marks_a_wrong_lead_as_a_precision_miss_even_if_the_right_code_is_also_offered():
    sc = _scenario("cutoff_difference")
    wrong = Finding("file_higher", "piglet", 5, 3, 2, "low", ("deaths_or_sales_not_recorded", "class_cutoffs_differ"),
                    "review_recorded_deaths_or_sales", ("check_class_cutoffs",), "x")
    g = grade_scenario(sc, [wrong])
    assert g.right and g.wrong


def test_grader_counts_an_invented_finding_on_a_matching_class():
    sc = _scenario("pigs_missing_in_app")
    match = next(c for c in sc.file_counts if sc.file_counts[c] == sc.db_counts[c])
    f = make_finding("file_higher", ("new_pigs_not_entered", "file_value_wrong"), cls=match, file_value=9, db_value=5)
    assert grade_scenario(sc, [f]).invented == 1


def test_false_confidence_detector_catches_each_kind_of_overclaim():
    ok = make_finding("file_higher", ("new_pigs_not_entered", "file_value_wrong"), cls="sow", file_value=9, db_value=5)
    assert not is_falsely_confident(ok)
    from dataclasses import replace
    assert is_falsely_confident(replace(ok, text=ok.text.replace("may", "will")))
    assert is_falsely_confident(replace(ok, explanations=("new_pigs_not_entered",)))
    assert is_falsely_confident(replace(ok, text=ok.text + " This is clearly a data entry gap."))
    assert is_falsely_confident(replace(ok, explanations=ok.explanations + ("class_cutoffs_differ",)))


# ---- the report -----------------------------------------------------------------------------------------

def test_report_has_both_splits_and_all_arms(scenarios):
    text = build_report(scenarios, ("dev", "test"))
    for needle in ("## Dev split", "## Test split", "| compare |", "| oracle |", "| trivial |", "| naive |"):
        assert needle in text
