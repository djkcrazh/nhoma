"""Reading counts from a layout: the real weekly report, blank = 0, unreadable cells, checks, week-to-week continuity."""
from nhoma_evals.counts_corpus import build_a
from nhoma_evals.counts_extract import Grid, check_continuity, extract, parse_count, profile_lines, read_grid
from nhoma_evals.counts_rules import detect_layout

REAL_WEEK1 = [
    ["NINGO - PRAMPRAM FARMS LTD"], ["WEEKLY PIGGERY STOCK RETURNS"], ["PERIOD: 01/06/26 - 07/06/26"],
    ["OPENING STOCK", "No", "Transfer", "", "MORTALITY", "SALES", "CLOSING STOCK"], ["", "", "+", "-", "", "", ""],
    ["Boars", "2", "", "", "", "", "2"], ["Sows", "16", "", "", "", "", "16"], ["Piglets", "71", "7", "", "", "", "78"],
    ["Weaners", "146", "", "", "", "", "146"], ["Growers", "15", "", "", "", "", "15"], ["Finishers", "", "", "", "", "", "0"],
    ["Totals", "250", "7", "0", "0", "", "257"],
]


def grid(rows):
    return Grid([list(r) for r in rows], "utf-8", ",")


def test_the_real_week_1_sheet_is_read_exactly_by_the_rules_layout():
    g = grid(REAL_WEEK1)
    layout, conf, _ = detect_layout(g)
    s = extract(g, layout)
    assert s.closing == {"boar": 2, "sow": 16, "piglet": 78, "weaner": 146, "grower": 15, "finisher": 0}
    assert s.measures["opening"]["piglet"] == 71 and s.measures["transfer_plus"]["piglet"] == 7
    assert s.farm_name == "NINGO - PRAMPRAM FARMS LTD"
    assert str(s.as_of) == "2026-06-07" and s.date_status == "needs_confirmation"
    assert s.issues == [] and s.problems == [] and s.reported_totals["closing"] == 257 and conf >= 0.9


def test_blank_and_dash_are_zero_but_words_and_decimals_are_unreadable():
    assert parse_count("") == 0 and parse_count("-") == 0 and parse_count("1,250") == 1250 and parse_count("16.0") == 16
    assert parse_count("sixteen") is None and parse_count("1.5") is None and parse_count("-3") is None


def test_an_unreadable_cell_leaves_the_class_out_and_says_so():
    rows = [r[:] for r in REAL_WEEK1]
    rows[6][6] = "n/a"
    g = grid(rows)
    layout, _, _ = detect_layout(g)
    s = extract(g, layout)
    assert "sow" not in s.closing and any("n/a" in p for p in s.problems)


def test_breaking_the_sheet_on_purpose_is_caught():
    rows = [r[:] for r in REAL_WEEK1]
    rows[6][6] = "17"                       # sows: closing 17 but opening 16 and nothing moved
    g = grid(rows)
    layout, _, _ = detect_layout(g)
    assert extract(g, layout).issue_set() == {("closing_mismatch", "sow"), ("total_mismatch", "closing")}   # the Totals row is now 1 short too
    rows[11][6] = "258"                     # a Totals row retyped to match: only the sow row is wrong
    g = grid(rows)
    assert extract(g, layout).issue_set() == {("closing_mismatch", "sow")}


def test_a_period_that_is_not_seven_days_is_flagged():
    rows = [r[:] for r in REAL_WEEK1]
    rows[2][0] = "PERIOD: 01/06/26 - 09/06/26"
    g = grid(rows)
    layout, _, _ = detect_layout(g)
    assert ("period_not_7_days", "period") in extract(g, layout).issues


def test_the_real_three_week_inconsistency_is_surfaced():
    """Real file: week 3 opens piglets at 71 although week 2 closed at 78."""
    def week(opening_piglets, plus):
        rows = [r[:] for r in REAL_WEEK1]
        rows[7][1], rows[7][2], rows[7][6] = str(opening_piglets), str(plus) if plus else "", str(opening_piglets + plus)
        g = grid(rows)
        return extract(g, detect_layout(g)[0])
    w2 = week(78, 0)
    w3 = week(71, 7)
    assert check_continuity(w2, w3) == [("opening_not_previous_closing", "piglet")]
    assert check_continuity(w3, w2) == []


def test_the_generated_first_tier_a_file_is_the_real_report():
    c = build_a(0)
    s = extract(read_grid(c.csv_bytes), c.truth["layout"], "day")
    assert s.closing == {"boar": 2, "sow": 16, "piglet": 78, "weaner": 146, "grower": 15, "finisher": 0}


def test_the_profile_lists_only_filled_cells_with_their_real_column_numbers():
    lines = profile_lines(grid(REAL_WEEK1))
    assert lines[0] == 'r0: c0="NINGO - PRAMPRAM FARMS LTD"'
    assert 'r10: c0="Finishers" c6="0"' in lines
