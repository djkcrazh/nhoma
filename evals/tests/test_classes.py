import datetime

import pytest

from nhoma_evals.classes import AGE_CLASSES, ALL_CLASSES, SEX_CLASSES, AgeCutoffs, age_class, family_of

D = datetime.date


def test_the_two_families_do_not_overlap_and_cover_everything():
    assert set(AGE_CLASSES).isdisjoint(SEX_CLASSES) and ALL_CLASSES == AGE_CLASSES + SEX_CLASSES
    assert [family_of(c) for c in ("piglet", "boar")] == ["age", "sex"]
    with pytest.raises(KeyError):
        family_of("porker")


def test_age_class_moves_up_exactly_on_the_cutoff_day():
    dob = D(2026, 1, 1)
    cut = AgeCutoffs(weaner_from=30, grower_from=60, finisher_from=90)
    assert age_class(dob, dob, cut) == "piglet"
    assert age_class(dob, dob + datetime.timedelta(days=29), cut) == "piglet"
    assert age_class(dob, dob + datetime.timedelta(days=30), cut) == "weaner"
    assert age_class(dob, dob + datetime.timedelta(days=60), cut) == "grower"
    assert age_class(dob, dob + datetime.timedelta(days=90), cut) == "finisher"
    assert age_class(dob, dob + datetime.timedelta(days=900), cut) == "finisher"


def test_a_pig_cannot_be_classified_before_it_is_born_and_bad_cutoffs_are_refused():
    with pytest.raises(ValueError):
        age_class(D(2026, 5, 1), D(2026, 4, 1))
    with pytest.raises(ValueError):
        AgeCutoffs(weaner_from=60, grower_from=30, finisher_from=90)
