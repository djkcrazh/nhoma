"""The sentence builder and the checker that guards any written sentence."""
import datetime

from nhoma_evals.counts_extract import Snapshot
from nhoma_evals.narrative import build_narrative, check_narrative, check_narrative_classes, check_narrative_full

D = datetime.date
REAL = {"boar": 2, "sow": 16, "piglet": 78, "weaner": 146, "grower": 15, "finisher": 0}
NUMS = set(REAL.values())
DATES = {D(2026, 6, 7)}


def snap(closing=REAL, as_of=D(2026, 6, 7), status="ok"):
    return Snapshot(as_of=as_of, date_status=status, closing=dict(closing))


def test_the_sentence_says_what_the_owner_wrote():
    assert build_narrative(snap()) == ("This farm as of 7 June 2026, based on a recent CSV import, has 2 boars, 16 sows, "
                                       "78 piglets, 146 weaners, 15 growers and 0 finishers.")


def test_singular_missing_date_and_unconfirmed_order_are_said_in_words():
    assert "1 boar and 3 sows" in build_narrative(snap({"boar": 1, "sow": 3}))
    assert "as of a date that still needs a person" in build_narrative(snap(as_of=None, status="needs_person"))
    assert "not yet confirmed by a person" in build_narrative(snap(status="needs_confirmation"))


def test_built_sentences_always_pass_the_checker():
    for s in (snap(), snap({"gilt": 1, "barrow": 0}), snap(as_of=None, status="needs_person"), snap(status="needs_confirmation")):
        assert check_narrative_full(build_narrative(s), s) == []


def test_a_number_that_is_not_allowed_is_reported_in_digits_and_in_words():
    assert check_narrative("It has 17 sows.", NUMS, DATES)
    assert check_narrative("It has seventeen sows.", NUMS, DATES)
    assert check_narrative("About 2.5 boars.", NUMS, DATES)
    assert check_narrative("It has sixteen sows, and one of them is old.", NUMS, DATES) == []     # "one of" is not a count
    assert check_narrative("It has two boars and sixteen sows.", NUMS, DATES) == []
    assert check_narrative("Total 257 pigs.", NUMS, DATES)                                         # a total nobody allowed


def test_a_year_or_day_inside_an_allowed_date_is_not_a_count_but_a_wrong_date_is_reported():
    assert check_narrative("As of 7 June 2026 it has 2 boars.", NUMS, DATES) == []
    assert check_narrative("As of 2026-06-07 it has 2 boars.", NUMS, DATES) == []
    assert check_narrative("As of 07/06/2026 it has 2 boars.", NUMS, DATES) == []
    assert check_narrative("As of 6 July 2026 it has 2 boars.", NUMS, DATES)
    assert check_narrative("As of 8 June 2026 it has 2 boars.", NUMS, DATES)
    assert check_narrative("As of June 7, 2026 it has 2 boars.", NUMS, DATES) == []
    assert check_narrative("As of 06/07/2026 it has 2 boars.", NUMS, DATES) == []                  # either day/month reading may match


def test_a_count_on_the_wrong_class_is_caught_even_though_the_number_is_allowed():
    text = "It has 78 sows and 16 piglets."
    assert check_narrative(text, NUMS, DATES) == []                                                 # numbers alone are fine
    assert len(check_narrative_classes(text, REAL)) == 2
    assert check_narrative_classes("It has 2 boars, 16 sows and 0 finishers.", REAL) == []
    assert check_narrative_classes("It has sixteen sows.", REAL) == []
    assert check_narrative_classes("It has 4 gilts.", REAL)                                         # a class the snapshot does not have


def test_check_narrative_has_the_exact_signature_agent_c_will_import():
    import inspect
    sig = inspect.signature(check_narrative)
    assert list(sig.parameters) == ["text", "allowed_numbers", "allowed_dates"]


def test_iso_dates_are_dates_not_loose_numbers():
    import datetime
    from nhoma_evals.narrative import check_narrative
    D = datetime.date
    assert check_narrative("The file says 12 on 2026-11-24.", {12}, {D(2026, 11, 24)}) == []
    bad = check_narrative("The file says 12 on 2026-11-25.", {12}, {D(2026, 11, 24)})
    assert len(bad) == 1 and "2026-11-25" in bad[0]
    assert check_narrative("on 2026-02-31", set(), {D(2026, 2, 28)}) != []      # not a real date: never allowed
