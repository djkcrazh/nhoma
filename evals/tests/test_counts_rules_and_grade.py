"""The rule-based router and extractor, the grader, and the sanity arms (oracle at 100%, always-pig bad)."""
from collections import Counter

from nhoma_evals.counts_arms import AlwaysPig, Oracle, Rules
from nhoma_evals.counts_corpus import routing_items
from nhoma_evals.counts_extract import Grid, read_grid
from nhoma_evals.counts_grade import format_report, grade_file, summarize
from nhoma_evals.counts_rules import route_rules

ITEMS = routing_items()
GRIDS = {i.id: read_grid(i.data) for i in ITEMS}


def run(arm):
    dec = arm.decide(ITEMS, GRIDS, {})
    return [grade_file(i, GRIDS[i.id], dec[i.id], i.truth.get("tier", i.source)) for i in ITEMS], dec


def test_oracle_is_perfect_on_everything_the_grader_measures():
    res, _ = run(Oracle())
    S = summarize(res)
    assert S["correct"] == len(ITEMS) and not S["worst"] and not S["pigs_lost"]
    herd = [r for r in res if r.true_route == "herd_counts"]
    assert all(r.closing_exact and r.farm_ok and r.asof_ok and r.narrative_ok for r in herd)
    assert all(set(r.issues_expected) == set(r.issues_found) for r in herd)
    assert sum(r.confirmations for r in herd) > 0                       # the simulated person did confirm day/month orders


def test_always_pig_scores_badly_and_the_worst_error_is_reported_on_its_own():
    res, _ = run(AlwaysPig())
    S = summarize(res)
    assert len(S["worst"]) == 43 and S["pigs_lost"] == []
    report = format_report("always_pig", "all", res)
    assert "herd_counts routed as pig_records" in report and "**43** of 43" in report
    # it is right on exactly the files that really are pig lists, and wrong on every counts table
    assert S["correct"] == sum(i.route == "pig_records" for i in ITEMS) < len(ITEMS)


def test_rules_never_lose_a_pig_list_and_never_import_a_counts_table_as_pigs():
    res, _ = run(Rules())
    S = summarize(res)
    assert S["worst"] == [] and S["pigs_lost"] == []
    assert set(r.route for r in res if r.source == "pig_corpus") == {"pig_records"}


def test_rules_read_the_weekly_report_tier_exactly():
    res, _ = run(Rules())
    tier_a = [r for r in res if r.tier == "A"]
    assert len(tier_a) == 16 and all(r.closing_exact and r.farm_ok and r.asof_ok for r in tier_a)
    inj = [r for r in res if r.issues_expected]
    assert inj and all(set(r.issues_expected) == set(r.issues_found) for r in inj)
    assert all(not (r.true_route == "herd_counts" and r.extracted and not r.closing_exact and not r.problems) for r in res)   # a wrong read is never silent


def test_rules_refuse_the_tricky_look_alikes_that_are_not_counts():
    res, dec = run(Rules())
    by = {r.id: dec[r.id] for r in res}
    assert by["neg-02"].route == "unsure"          # sales ledger: class words repeat down a column
    assert by["neg-04"].route == "unsure"          # the weekly layout with feed rows
    assert by["neg-08"].route == "unsure"          # the weekly layout with cattle and goats
    assert by["look-01"].route == "pig_records"    # per-pig file with a Class column
    assert by["look-02"].route == "pig_records"    # four pigs only
    assert by["look-04"].route == "herd_counts"    # breeding stock only, three classes


def test_a_label_the_word_table_does_not_know_lowers_confidence_and_is_reported():
    rows = [["Class", "Count"], ["Boars", "3"], ["Sows", "20"], ["Suckers", "40"], ["Weaners", "30"]]
    r = route_rules(Grid(rows, "utf-8", ","))
    assert r.route == "herd_counts" and r.confidence <= 0.5
    assert any("Suckers" in x for x in r.reasons)


def test_the_report_has_the_headline_sections():
    res, _ = run(Rules())
    text = format_report("rules", "all", res)
    for needle in ["The two costly errors", "Routing confusion matrix", "`unsure` handling", "As-of date", "Inconsistencies", "Model cost", "No model used"]:
        assert needle in text
