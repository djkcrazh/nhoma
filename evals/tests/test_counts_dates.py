"""Dates in a counts file: the importer's formats, ranges, and the never-decide-day-or-month rule."""
import datetime
import re
from pathlib import Path

from nhoma_evals.counts_dates import DATE_FORMATS, find_dates, parse_date, read_dates

D = datetime.date


def test_format_list_matches_the_typescript_importer():
    ts = (Path(__file__).resolve().parents[2] / "src" / "lib" / "import" / "mapping.ts").read_text(encoding="utf-8")
    block = ts[ts.index("export const DATE_FORMATS = ["):]
    block = block[: block.index("] as const")]
    assert tuple(re.findall(r'"([^"]+)"', block)) == DATE_FORMATS


def test_the_importers_own_examples():
    assert parse_date("03/04/2024", "dd/MM/yyyy") == D(2024, 4, 3)
    assert parse_date("03/04/2024", "MM/dd/yyyy") == D(2024, 3, 4)
    assert parse_date("03/04/24", "dd/MM/yy") == D(2024, 4, 3)
    assert parse_date("3 Apr 2024", "d MMM yyyy") == D(2024, 4, 3)
    assert parse_date("31/02/2024", "dd/MM/yyyy") is None
    assert parse_date("03-Apr-24", "dd-MMM-yy") == D(2024, 4, 3)
    assert parse_date("2024年4月3日", "yyyy年M月d日") == D(2024, 4, 3)
    assert parse_date("3 Foo 2024", "d MMM yyyy") is None


def test_the_real_report_period_is_a_day_first_range_that_needs_confirmation():
    r = read_dates("PERIOD: 01/06/26 - 07/06/26")
    assert r.dates == [D(2026, 6, 1), D(2026, 6, 7)]
    assert r.as_of == D(2026, 6, 7) and r.period == (D(2026, 6, 1), D(2026, 6, 7))
    assert r.needs_confirmation and r.order == "day"


def test_a_person_can_choose_month_first_and_the_reading_changes():
    r = read_dates("PERIOD: 06/01/26 - 06/07/26", "month")
    assert r.as_of == D(2026, 6, 7) and r.needs_confirmation


def test_code_never_clears_the_confirmation_flag_even_when_only_one_order_can_work():
    r = read_dates("13/06/26 - 19/06/26")
    assert r.as_of == D(2026, 6, 19) and r.needs_confirmation          # only day-first is possible, still flagged


def test_unambiguous_styles_need_no_confirmation():
    for text, expected in [("As at 7 June 2026", D(2026, 6, 7)), ("2026-06-07", D(2026, 6, 7)), ("07-Jun-26", D(2026, 6, 7)),
                           ("Week ending 7 Jun 2026", D(2026, 6, 7))]:
        r = read_dates(text)
        assert r.as_of == expected and not r.needs_confirmation, text


def test_ranges_in_each_style_and_text_without_a_date():
    assert read_dates("2026-06-01 to 2026-06-07").period == (D(2026, 6, 1), D(2026, 6, 7))
    assert read_dates("1 Jun 2026 - 7 June 2026").period == (D(2026, 6, 1), D(2026, 6, 7))
    assert read_dates("01.06.2026 - 07.06.2026").needs_confirmation
    assert read_dates("PERIOD:").as_of is None and not read_dates("PERIOD:").needs_confirmation
    assert find_dates("Total 5 Boars 2026") == []
    assert find_dates("June 7, 2026") == []                              # not an importer style: not guessed
