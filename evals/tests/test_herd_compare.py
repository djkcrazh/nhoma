"""The comparison of a snapshot with the app: what it says for each pattern, and that it never over-claims."""
import datetime

import pytest

from nhoma_evals.classes import AgeCutoffs
from nhoma_evals.herd_compare import (
    ASSERTIVE_WORDS, PHRASES, RECOMMENDATIONS, STALE_DAYS, check_narrative, compare, tolerance,
)

D = datetime.date
TODAY = D(2026, 12, 1)
AS_OF = D(2026, 11, 24)
CUT = AgeCutoffs(56, 112, 168)

DB = {"boar": 3, "sow": 30, "piglet": 40, "weaner": 30, "grower": 30, "finisher": 40}


def run(file_counts, db=DB, **kw):
    kw.setdefault("as_of", AS_OF)
    kw.setdefault("today", TODAY)
    return compare(file_counts, db, cutoffs=CUT, **kw)


def kinds(findings):
    return [f.kind for f in findings]


def with_(**changes):
    return {**DB, **changes}


def test_exact_match():
    (f,) = run(dict(DB))
    assert f.kind == "all_match" and f.recommendation == "nothing_to_do" and f.severity == "info"
    assert f.explanations == () and f.cls is None


def test_file_higher_offers_new_pigs_or_a_wrong_file_never_one_cause():
    (f,) = run(with_(sow=38))
    assert f.kind == "file_higher" and f.cls == "sow" and f.delta == 8
    assert f.explanations == ("new_pigs_not_entered", "file_value_wrong")
    assert f.recommendation == "review_new_pigs_to_import" and f.alternatives == ("check_file_values",)
    assert "either" in f.text and "may" in f.text


def test_file_lower_offers_unrecorded_deaths_or_sales_or_a_wrong_file():
    (f,) = run(with_(grower=22))
    assert f.kind == "file_lower" and f.delta == -8
    assert f.recommendation == "review_recorded_deaths_or_sales" and f.alternatives == ("check_file_values",)


def test_adjacent_age_classes_opposite_same_sum_is_a_cutoff_difference_not_missing_pigs():
    (f,) = run(with_(piglet=46, weaner=24))
    assert f.kind == "cutoff_shift" and f.recommendation == "check_class_cutoffs"
    assert f.involved == ("piglet", "weaner") and f.delta == 6
    assert "review_new_pigs_to_import" not in f.codes()
    assert "review_recorded_deaths_or_sales" not in f.codes()


def test_a_chain_of_shifts_summing_to_zero_is_one_cutoff_finding():
    fs = run(with_(piglet=46, weaner=22, grower=32))      # +6 -8 +2: still sums to zero
    assert kinds(fs) == ["cutoff_shift"]
    assert fs[0].involved == ("piglet", "weaner", "grower")


def test_opposite_but_not_equal_changes_are_not_called_cutoffs_only():
    fs = run(with_(piglet=46, weaner=26))                  # +6 -4: not the same sum
    assert kinds(fs) == ["file_higher", "file_lower"]
    # each of the two says the cutoffs may also differ, as a lower-ranked alternative
    assert all("class_cutoffs_differ" in f.explanations for f in fs)
    assert all(f.explanations.index("class_cutoffs_differ") == len(f.explanations) - 1 for f in fs)


def test_zero_sum_across_non_adjacent_classes_names_the_other_explanation_too():
    (f,) = run(with_(piglet=46, grower=24))
    assert f.kind == "cutoff_shift" and "separate_changes_cancel" in f.explanations
    assert f.explanations[0] == "class_cutoffs_differ"


def test_breeding_boundary_shift():
    (f,) = run(with_(sow=38, finisher=32))
    assert f.kind == "breeding_boundary_shift" and f.involved == ("sow", "finisher")
    assert f.recommendation == "review_class_definitions"


def test_class_in_file_but_not_derivable():
    fs = run({**DB, "gilt": 6, "barrow": 12})
    nd = [f for f in fs if f.kind == "class_not_derivable"]
    assert [f.cls for f in nd] == ["gilt", "barrow"]
    assert all(f.recommendation == "review_class_definitions" for f in nd)
    assert all(f.file_value in (6, 12) and f.db_value is None for f in nd)


def test_other_classes_get_the_group_definition_explanation_first_when_a_group_is_not_derivable():
    fs = run({**with_(finisher=28), "barrow": 12})
    f = next(f for f in fs if f.kind == "file_lower")
    assert f.explanations[0] == "groups_counted_differently" and f.recommendation == "review_class_definitions"


def test_unknown_class_name_leads_with_the_name_explanation():
    (f,) = [f for f in run({**DB, "other": 4}) if f.kind == "class_not_derivable"]
    assert f.explanations[0] == "class_name_unknown"


def test_total_that_disagrees_with_the_files_own_rows():
    fs = run(dict(DB), file_total=sum(DB.values()) + 9)
    assert kinds(fs) == ["file_total_inconsistent"]
    assert fs[0].recommendation == "check_file_values"


def test_inconsistent_total_ranks_a_wrong_number_first_for_a_changed_class():
    fs = run(with_(sow=38), file_total=sum(DB.values()))   # rows add to 8 more than the printed total
    f = next(f for f in fs if f.kind == "file_higher")
    assert f.explanations[0] == "file_value_wrong" and f.recommendation == "check_file_values"
    assert f.alternatives == ("review_new_pigs_to_import",)


def test_total_differs_while_no_listed_class_explains_it():
    file_counts = {k: v for k, v in DB.items() if k != "weaner"}
    fs = run(file_counts, file_total=sum(file_counts.values()))
    assert kinds(fs) == ["total_unexplained"]
    assert "Weaner (30)" in fs[0].text and fs[0].recommendation == "check_file_values"


def test_total_alone_changes_nothing_when_rows_and_total_agree_with_the_app():
    assert kinds(run(dict(DB), file_total=sum(DB.values()))) == ["all_match"]


def test_stale_snapshot_is_not_evidence_of_new_pigs():
    old = TODAY - datetime.timedelta(days=STALE_DAYS + 30)
    fs = run(with_(sow=38), as_of=old)
    assert fs[0].kind == "stale_snapshot" and fs[0].recommendation == "confirm_snapshot_date"
    f = next(f for f in fs if f.kind == "file_higher")
    assert f.recommendation == "confirm_snapshot_date"          # the lead is the date, not new pigs
    assert "review_new_pigs_to_import" in f.alternatives         # still visible, ranked lower
    assert f.severity != "high"


def test_a_stale_snapshot_that_matches_raises_nothing():
    old = TODAY - datetime.timedelta(days=300)
    assert kinds(run(dict(DB), as_of=old)) == ["all_match"]


def test_the_stale_window_edge():
    edge = TODAY - datetime.timedelta(days=STALE_DAYS)
    assert "stale_snapshot" not in kinds(run(with_(sow=38), as_of=edge))
    assert "stale_snapshot" in kinds(run(with_(sow=38), as_of=edge - datetime.timedelta(days=1)))


def test_a_future_dated_snapshot_is_flagged():
    fs = run(dict(DB), as_of=TODAY + datetime.timedelta(days=9))
    assert fs[0].kind == "snapshot_date_in_future" and fs[0].recommendation == "confirm_snapshot_date"


def test_tolerance_is_one_pig_or_two_percent():
    assert tolerance(10, 11) == 1 and tolerance(49, 50) == 1 and tolerance(100, 98) == 2 and tolerance(400, 395) == 8
    fs = run(with_(sow=31))
    assert kinds(fs) == ["within_tolerance"] and fs[0].recommendation == "nothing_to_do"
    assert kinds(run(with_(sow=32))) == ["file_higher"]


def test_tolerated_differences_are_dropped_when_something_real_differs():
    fs = run(with_(sow=31, grower=20))
    assert kinds(fs) == ["file_lower"] and fs[0].cls == "grower"


def test_matching_classes_never_get_a_finding():
    fs = run(with_(sow=38, grower=20))
    assert {f.cls for f in fs} == {"sow", "grower"}


def test_a_file_with_no_rows():
    assert kinds(run({})) == ["nothing_to_compare"]


def test_a_class_the_file_omits_is_not_a_finding_without_a_printed_total():
    file_counts = {k: v for k, v in DB.items() if k != "weaner"}
    assert kinds(run(file_counts)) == ["all_match"]


# ---- the sentences ----------------------------------------------------------------------------------

def _all_example_findings():
    out = []
    old = TODAY - datetime.timedelta(days=200)
    out += run(dict(DB))
    out += run(with_(sow=38))
    out += run(with_(grower=22))
    out += run(with_(piglet=46, weaner=24))
    out += run(with_(piglet=46, grower=24))
    out += run(with_(sow=38, finisher=32))
    out += run({**with_(finisher=28), "barrow": 12, "other": 3})
    out += run(dict(DB), file_total=200)
    out += run({k: v for k, v in DB.items() if k != "weaner"}, file_total=100)
    out += run(with_(sow=38), as_of=old)
    out += run(dict(DB), as_of=TODAY + datetime.timedelta(days=3))
    out += run(with_(sow=31))
    out += run({})
    out += run(with_(piglet=46, weaner=26), file_total=sum(DB.values()))
    return out


def test_every_finding_with_several_causes_is_hedged_and_names_all_of_them():
    for f in _all_example_findings():
        assert f.recommendation in RECOMMENDATIONS and all(a in RECOMMENDATIONS for a in f.alternatives)
        assert not ASSERTIVE_WORDS.search(f.text), f.text
        if f.explanations:
            assert len(f.explanations) >= 2, f.text          # never a single claimed cause
            assert "may" in f.text and "either" in f.text, f.text
            for code in f.explanations:
                assert PHRASES[code] in f.text, (code, f.text)
        else:
            assert f.recommendation == "nothing_to_do" or f.kind == "nothing_to_compare"


def test_phrases_hold_no_digits_so_every_number_in_a_sentence_comes_from_the_data():
    assert not any(ch.isdigit() for p in PHRASES.values() for ch in p)


def _allowed(file_counts, db, cutoffs, file_total, as_of, today):
    nums = set(file_counts.values()) | set(db.values())
    nums |= {cutoffs.weaner_from, cutoffs.grower_from, cutoffs.finisher_from}
    nums |= {abs(file_counts[c] - db[c]) for c in file_counts if c in db}
    nums.add(sum(file_counts.values()))
    nums.add(sum(db.values()))
    nums.add(abs(today - as_of).days)
    pos = sum(max(file_counts[c] - db[c], 0) for c in file_counts if c in db)
    nums.add(pos)
    if file_total is not None:
        nums.add(file_total)
    return nums, {as_of, today}


@pytest.mark.parametrize("file_counts,as_of,file_total", [
    (with_(sow=38), AS_OF, None),
    (with_(piglet=46, weaner=24), AS_OF, 173),
    (with_(sow=38, finisher=32), AS_OF, None),
    (with_(grower=22), D(2026, 3, 1), 165),
    (with_(sow=38), AS_OF, 170),
    ({k: v for k, v in DB.items() if k != "weaner"}, AS_OF, 143),
])
def test_every_number_and_date_in_a_sentence_comes_from_the_inputs(file_counts, as_of, file_total):
    nums, dates = _allowed(file_counts, DB, CUT, file_total, as_of, TODAY)
    for f in run(file_counts, as_of=as_of, file_total=file_total):
        assert check_narrative(f.text, nums, dates) == [], f.text


# ---- the local narrative check ------------------------------------------------------------------------

def test_check_narrative_flags_invented_numbers_and_dates():
    ok = check_narrative("The file says 12 and the app shows 9 on 2026-11-24.", {12, 9}, {D(2026, 11, 24)})
    assert ok == []
    bad = check_narrative("The file says 12, the app 9, so 7 more, on 2026-11-25. About 3.5 pigs.", {12, 9}, {D(2026, 11, 24)})
    assert len(bad) == 3 and any("7" in v for v in bad) and any("2026-11-25" in v for v in bad) and any("3.5" in v for v in bad)


def test_check_narrative_reads_numbers_with_commas_and_ignores_date_digits():
    assert check_narrative("1,200 pigs on 2026-11-24", {1200}, {D(2026, 11, 24)}) == []
    assert check_narrative("2026 pigs", {1}, set()) != []


def test_an_invented_number_in_a_real_sentence_is_caught():
    f = run(with_(sow=38))[0]
    nums, dates = _allowed(with_(sow=38), DB, CUT, None, AS_OF, TODAY)
    assert check_narrative(f.text.replace("8 more", "80 more"), nums, dates) != []
