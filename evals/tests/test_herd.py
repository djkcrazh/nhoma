"""The herd model: who is alive on a date, which row of the stock return a pig is counted in."""
import datetime
import random

import pytest

from nhoma_evals.classes import AgeCutoffs
from nhoma_evals.herd import (
    DEFAULT_PARTITION, SEX_PARTITION, FarmPig, alive_on, class_of, db_counts, make_herd, random_cutoffs, random_size,
)

D = datetime.date
AS_OF = D(2026, 11, 20)
CUT = AgeCutoffs(56, 112, 168)


def ago(days):
    return AS_OF - datetime.timedelta(days=days)


def pig(**kw):
    base = dict(id="x", sex="MALE", date_of_birth=ago(30))
    base.update(kw)
    return FarmPig(**base)


# ---- who is alive --------------------------------------------------------------------------------

def test_alive_rules():
    assert alive_on(pig(), AS_OF)
    assert not alive_on(pig(date_of_birth=AS_OF + datetime.timedelta(days=1)), AS_OF)   # not born yet
    assert alive_on(pig(date_of_birth=AS_OF), AS_OF)                                    # born today
    assert not alive_on(pig(sold_on=AS_OF), AS_OF)                                      # sold today: gone
    assert alive_on(pig(sold_on=AS_OF + datetime.timedelta(days=1)), AS_OF)             # sold tomorrow: still here
    assert not alive_on(pig(died_on=ago(3)), AS_OF)
    assert not alive_on(pig(deleted_on=ago(1)), AS_OF)
    assert alive_on(pig(deleted_on=AS_OF + datetime.timedelta(days=5)), AS_OF)
    assert not alive_on(pig(inactive=True), AS_OF)


# ---- which row ------------------------------------------------------------------------------------

def test_default_partition_rows():
    sow = pig(sex="FEMALE", date_of_birth=ago(600), breeding_stock=True, first_farrowed_on=ago(200))
    unfarrowed_flagged = pig(sex="FEMALE", date_of_birth=ago(250), breeding_stock=True)
    young_female = pig(sex="FEMALE", date_of_birth=ago(200))
    boar = pig(date_of_birth=ago(400), castrated=False, breeding_stock=True)
    young_entire_male = pig(date_of_birth=ago(100), castrated=False)
    barrow = pig(date_of_birth=ago(100), castrated=True)
    assert class_of(sow, AS_OF, CUT) == "sow"
    assert class_of(unfarrowed_flagged, AS_OF, CUT) == "sow"          # breeding stock row
    assert class_of(young_female, AS_OF, CUT) == "finisher"
    assert class_of(boar, AS_OF, CUT) == "boar"
    assert class_of(young_entire_male, AS_OF, CUT) == "weaner"        # not flagged: counted by age
    assert class_of(barrow, AS_OF, CUT) == "weaner"


def test_farrowed_female_is_a_sow_even_without_the_flag_but_only_after_the_litter():
    p = pig(sex="FEMALE", date_of_birth=ago(600), first_farrowed_on=ago(10))
    assert class_of(p, AS_OF, CUT) == "sow"
    assert class_of(p, ago(20), CUT) == "finisher"                     # before the litter: by age


def test_castrated_flagged_male_is_not_a_boar():
    assert class_of(pig(date_of_birth=ago(400), castrated=True, breeding_stock=True), AS_OF, CUT) == "finisher"
    assert class_of(pig(date_of_birth=ago(400), castrated=None, breeding_stock=True), AS_OF, CUT) == "boar"


def test_sex_partition_gives_gilts_and_barrows_and_still_counts_each_pig_once():
    gilt = pig(sex="FEMALE", date_of_birth=ago(250), breeding_stock=True)
    barrow = pig(date_of_birth=ago(20), castrated=True)
    pigs = [gilt, barrow, pig(id="y", date_of_birth=ago(20), castrated=False)]
    assert class_of(gilt, AS_OF, CUT, True) == "gilt"
    assert class_of(barrow, AS_OF, CUT, True) == "barrow"
    c = db_counts(pigs, AS_OF, CUT, with_sex_classes=True)
    assert c["gilt"] == 1 and c["barrow"] == 1 and c["piglet"] == 1
    assert sum(c.values()) == 3


def test_bad_sex_is_an_error():
    with pytest.raises(ValueError):
        class_of(pig(sex="X"), AS_OF, CUT)


def test_counts_have_every_row_including_zeros():
    assert list(db_counts([], AS_OF, CUT)) == list(DEFAULT_PARTITION)
    assert list(db_counts([], AS_OF, CUT, True)) == list(SEX_PARTITION)
    assert set(db_counts([], AS_OF, CUT).values()) == {0}


def test_class_moves_with_the_as_of_date_and_the_farms_cutoffs():
    p = pig(date_of_birth=ago(60))
    assert class_of(p, AS_OF, CUT) == "weaner"
    assert class_of(p, AS_OF, AgeCutoffs(70, 120, 180)) == "piglet"
    assert class_of(p, AS_OF + datetime.timedelta(days=60), CUT) == "grower"


# ---- the seeded builder ------------------------------------------------------------------------------

@pytest.mark.parametrize("size", [20, 57, 150, 400])
def test_builder_makes_exactly_the_requested_alive_herd(size):
    rng = random.Random(size)
    cut = random_cutoffs(rng)
    herd = make_herd(rng, size, AS_OF)
    counts = db_counts(herd, AS_OF, cut)
    assert sum(counts.values()) == size
    assert counts["sow"] >= 2 and counts["boar"] >= 1
    # the herd also holds pigs that must not be counted (sold, dead, deleted, not yet born)
    assert len(herd) > size
    assert sum(db_counts(herd, AS_OF, cut, True).values()) == size


def test_builder_is_deterministic_and_varied():
    a = make_herd(random.Random(5), 100, AS_OF)
    b = make_herd(random.Random(5), 100, AS_OF)
    c = make_herd(random.Random(6), 100, AS_OF)
    assert a == b and a != c
    sizes = {random_size(random.Random(i)) for i in range(200)}
    assert min(sizes) >= 20 and max(sizes) <= 400 and len(sizes) > 50


def test_random_cutoffs_are_valid_and_differ_between_farms():
    cuts = {random_cutoffs(random.Random(i)) for i in range(50)}
    assert len(cuts) > 10          # AgeCutoffs raises if not increasing, so reaching here proves validity


def test_pigs_leaving_after_the_date_are_still_counted_then():
    herd = make_herd(random.Random(9), 200, AS_OF)
    later = [p for p in herd if (p.sold_on and p.sold_on > AS_OF) or (p.died_on and p.died_on > AS_OF)]
    assert later and all(alive_on(p, AS_OF) for p in later)
