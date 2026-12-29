"""Tests for the "classed" files (class columns) and for how the grader scores them.

Class columns: what a Ghanaian farm CALLS a pig. Age classes (piglet, weaner, grower, finisher) are derived from the
birth date and the farm's cutoffs; sex classes (boar, sow, gilt, barrow) come from the pig's role. The tests check the
corpus code against those definitions, then break the proposal on purpose and check the grader notices.
"""
import copy
import datetime
from collections import Counter

import pytest

from nhoma_evals.arms import Oracle
from nhoma_evals.class_words import builtin_class, resolve_class
from nhoma_evals.classes import AGE_CLASSES, SEX_CLASSES, age_class
from nhoma_evals.corpus import load_corpus
from nhoma_evals.grade import CLASS_FIELDS, evaluate_arm, human_fix, score_proposal
from nhoma_evals.pigs import REFERENCE_DAY
from nhoma_evals.classed import PLAN

from test_grader import Tweaked  # noqa: E402  (the same "true mapping with one change" test arm)


@pytest.fixture(scope="module")
def classed():
    return [c for c in load_corpus() if c.category == "classed"]


def columns_of(case):
    return [f for f in CLASS_FIELDS if case.mapping["fields"].get(f, {}).get("source")]


def run_one(case, tweak, mode="flagged"):
    return evaluate_arm([case], Tweaked(tweak, False), log=lambda *_: None)[mode][0]


# ---- the files follow the plan ------------------------------------------------------------------------------
def test_there_are_24_files_in_the_four_layouts_with_and_without_a_sex_column(classed):
    assert len(classed) == 24
    assert Counter(c.class_info["scenario"] for c in classed) == {"age": 6, "gender": 7, "general": 5, "both": 6}
    assert Counter(columns_of(c) == ["genderClassification"] for c in classed)[True] == 7
    no_sex = [c for c in classed if not c.mapping["fields"]["sex"]["source"]]
    assert no_sex and all(c.class_info["has_sex_column"] is False for c in no_sex)
    assert {c.class_info["scenario"] for c in no_sex} == {"gender", "both"}              # only where the class can supply the sex
    assert [(s, x, w) for s, x, w in PLAN].count(("gender", True, False)) == 3


def test_the_layouts_have_the_columns_they_claim(classed):
    expect = {"age": ["ageClassification"], "gender": ["genderClassification"], "general": ["classification"],
              "both": ["ageClassification", "genderClassification"]}
    for c in classed:
        assert columns_of(c) == expect[c.class_info["scenario"]], c.id


def test_headers_are_a_mix_of_taught_and_untaught_names(classed):
    unseen = sum(f in c.style["headers"] and any(c.style["headers"][f] == h for h in _unseen(f)) for c in classed for f in columns_of(c))
    total = sum(len(columns_of(c)) for c in classed)
    assert 0 < unseen < total


def _unseen(field):
    from nhoma_evals.styles import UNSEEN_HEADERS
    return UNSEEN_HEADERS[field]


# ---- the truth is derived by code from the pigs ------------------------------------------------------------
def test_every_class_word_means_what_the_truth_says_and_age_cells_follow_the_birth_date(classed):
    for c in classed:
        info = c.class_info
        by_tag = {p.tag: p for p in c.pigs}
        records = _rows(c)
        wrong = 0
        for rec in records:
            pig = by_tag[rec[c.mapping["fields"]["tagId"]["source"]]]
            for f in columns_of(c):
                text = rec[c.mapping["fields"][f]["source"]].strip()
                cls = resolve_class(text, c.mapping["transforms"]["classValues"])
                assert cls is not None and info["words"][text] == cls, (c.id, text)
                if f == "genderClassification":
                    assert cls == pig.role, (c.id, text)                                   # a sex class is the pig's own role
                if cls in AGE_CLASSES:
                    derived = age_class(pig.date_of_birth, REFERENCE_DAY, _cutoffs(info))
                    wrong += cls != derived
        assert wrong == info["wrong_age_claims"], c.id


def _cutoffs(info):
    from nhoma_evals.class_words import cutoffs_from_json
    return cutoffs_from_json(info["cutoffs"])


def _rows(case):
    import csv
    import io
    text = case.csv_bytes.decode("utf-8-sig" if case.encoding == "utf-8-sig" else case.encoding)
    return list(csv.DictReader(io.StringIO(text), delimiter=case.style["delimiter"]))


def test_age_claims_contradict_the_birth_date_only_in_the_files_made_to_do_so(classed):
    contradicting = [c for c in classed if "class:contradicts_dob" in c.tags]
    assert len(contradicting) == 4
    assert all(c.class_info["wrong_age_claims"] >= 1 for c in contradicting)
    assert all(c.class_info["wrong_age_claims"] == 0 for c in classed if c not in contradicting)


def test_cutoffs_differ_from_farm_to_farm_and_are_saved_in_the_answer_key(classed):
    assert len({tuple(c.class_info["cutoffs"].values()) for c in classed}) >= 4
    assert all(c.class_info["as_of"] == REFERENCE_DAY.isoformat() for c in classed)


def test_some_files_use_a_farm_word_the_importer_has_never_heard_and_the_truth_translates_it(classed):
    farm = [c for c in classed if c.mapping["transforms"]["classValues"]]
    assert 5 <= len(farm) <= 12
    for c in farm:
        for word, cls in c.mapping["transforms"]["classValues"].items():
            assert builtin_class(word) is None and cls in AGE_CLASSES + SEX_CLASSES
    assert all("classValues" in c.mapping["transforms"] for c in classed)


def test_capitalisation_and_plural_variants_are_present_and_all_read_as_built_in_or_farm_words(classed):
    words = {w for c in classed for w in c.class_info["words"]}
    assert any(w.isupper() for w in words) and any(w.islower() for w in words) and any(w[:1].isupper() and w[1:].islower() for w in words)
    assert any(w.lower().endswith("s") for w in words) and any(builtin_class(w) and not w.lower().endswith("s") for w in words)


def test_a_general_column_holds_exactly_one_class_per_row_from_either_family(classed):
    for c in (c for c in classed if c.class_info["scenario"] == "general"):
        source = c.mapping["fields"]["classification"]["source"]
        classes = [resolve_class(r[source], c.mapping["transforms"]["classValues"]) for r in _rows(c)]
        assert any(x in AGE_CLASSES for x in classes) and any(x in SEX_CLASSES for x in classes), c.id
        assert c.class_info["has_sex_column"], c.id                 # an age word says nothing about sex, so a Sex column is needed


def test_castrated_is_known_for_a_pig_whose_row_names_a_boar_or_barrow_even_without_a_castrated_column(classed):
    case = next(c for c in classed if c.class_info["scenario"] == "gender" and not c.mapping["fields"]["castrated"]["source"])
    males = [p for p in case.pigs if p.sex == "MALE"]
    assert males and all(p.castrated is not None for p in males)
    assert any(p.castrated for p in males) or any(not p.castrated for p in males)


def test_no_pig_carries_a_class(classed):
    for c in classed:
        assert not {"ageClassification", "classification"} & set(c.pigs[0].to_json())


# ---- the grader scores class columns --------------------------------------------------------------------------
def test_the_oracle_is_perfect_on_the_class_files_for_both_kinds_of_human(classed):
    for mode, results in evaluate_arm(classed, Oracle(), log=lambda *_: None).items():
        assert all(r.perfect and not r.silent_errors for r in results), mode


def test_hiding_a_class_column_is_a_silent_mistake_for_the_flagged_human_and_costs_the_diligent_one_an_action(classed):
    case = next(c for c in classed if c.class_info["scenario"] == "age" and not c.class_info["class_values"])
    tweak = lambda m: m["fields"].update(ageClassification={"source": None})            # noqa: E731
    lazy = run_one(case, tweak)
    assert "ageClassification:dropped" in lazy.silent_errors
    assert lazy.perfect                                                                   # the pigs themselves are still right: nothing was stored
    keen = run_one(case, tweak, "diligent")
    assert keen.human_actions == run_one(case, lambda m: None, "diligent").human_actions + 1


def test_a_gender_class_column_that_is_the_only_source_of_sex_is_not_optional(classed):
    case = next(c for c in classed if c.class_info["scenario"] == "gender" and not c.class_info["has_sex_column"])
    run = run_one(case, lambda m: m["fields"].update(genderClassification={"source": None}))
    assert run.stuck or not run.perfect                                                   # no sex at all: the importer cannot make these pigs


def test_a_wrong_farm_word_translation_is_silent_unless_the_app_listed_the_word(classed):
    case = next(c for c in classed if c.class_info["class_values"])
    word, cls = next(iter(case.mapping["transforms"]["classValues"].items()))
    other = next(x for x in AGE_CLASSES + SEX_CLASSES if x != cls)
    proposal = copy.deepcopy(case.mapping)
    proposal["transforms"]["classValues"] = {**case.mapping["transforms"]["classValues"], word: other}      # one word wrong, the rest right
    records = _rows(case)
    _, transforms, silent = score_proposal(case, proposal, [], records)
    assert transforms["classValues"] == "wrong" and "classValues:wrong" in silent
    written = [w for w in case.class_info["words"] if w.lower() == word.lower()]
    flagged = [{"kind": "strayClassValues", "values": written, "rows": 1}]
    _, _, silent = score_proposal(case, proposal, flagged, records)
    assert "classValues:wrong" not in silent
    ok = copy.deepcopy(case.mapping)
    _, transforms, silent = score_proposal(case, ok, [], records)
    assert transforms["classValues"] == "ok" and "classValues:wrong" not in silent


def test_equivalent_word_tables_are_not_penalised(classed):
    case = next(c for c in classed if c.class_info["class_values"])
    truth = case.mapping["transforms"]["classValues"]
    for table in (truth, {**{w.upper(): c for w, c in truth.items()}, "Piglets": "piglet"}, {**{w.lower(): c for w, c in truth.items()}, "sow": "gilt"}):
        proposal = copy.deepcopy(case.mapping)
        proposal["transforms"]["classValues"] = table
        _, transforms, silent = score_proposal(case, proposal, [], _rows(case))
        assert transforms["classValues"] == "ok" and not silent, table                     # built-in words always win, extra entries are harmless


def test_an_unknown_farm_word_is_flagged_and_the_flagged_human_repairs_it(classed):
    case = next(c for c in classed if c.class_info["class_values"])
    run = run_one(case, lambda m: m["transforms"].update(classValues={}))
    assert {"unknownClassValues"} & set(run.flagged_kinds) or {"strayClassValues"} & set(run.flagged_kinds)
    assert not run.silent_errors and run.perfect and run.human_actions >= 1


def test_the_human_writes_back_the_true_meaning_of_a_flagged_class_word(classed):
    case = next(c for c in classed if c.class_info["class_values"])
    word, cls = next((w, c) for w, c in case.class_info["words"].items() if builtin_class(w) is None)       # a farm word as written in the file
    proposal = copy.deepcopy(case.mapping)
    proposal["transforms"]["classValues"] = {}
    fixed, n = human_fix(proposal, [{"kind": "unknownClassValues", "values": [word], "rows": 3}], case)
    assert fixed["transforms"]["classValues"] == {word: cls} and n == 1


def test_a_contradiction_with_the_birth_date_must_be_warned_about_not_silently_accepted(classed):
    case = next(c for c in classed if "class:contradicts_dob" in c.tags and c.class_info["scenario"] == "age")
    ok = run_one(case, lambda m: None)
    assert "ageClassMismatch" in ok.flagged_kinds and "ageClassMismatch:missed" not in ok.silent_errors
    assert ok.perfect                                                                     # a warning never stops the import or changes a pig
    hidden = run_one(case, lambda m: m["fields"].update(ageClassification={"source": None}))
    assert "ageClassMismatch:missed" in hidden.silent_errors                              # hiding the column hides the contradiction too


def test_the_warning_uses_the_farms_own_cutoffs_so_a_consistent_file_is_never_warned_about(classed):
    for c in (c for c in classed if "class:contradicts_dob" not in c.tags and c.class_info["scenario"] in ("age", "both", "general")):
        run = run_one(c, lambda m: None)
        assert "ageClassMismatch" not in run.flagged_kinds, c.id
