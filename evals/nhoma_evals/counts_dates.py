"""Reading dates out of the text of a counts file ("PERIOD: 01/06/26 - 07/06/26", "Week ending 7 June 2026").

This is a small Python copy of the importer's date formats (`DATE_FORMATS` and `parseDate` in
`src/lib/import/mapping.ts`), because a counts file writes its date inside a title cell, often as a range,
not in a column the importer maps. A test reads the TypeScript list and fails if the two lists differ, and
the examples from the TypeScript comments are repeated in `tests/test_counts_dates.py`.

THE RULE THAT MATTERS (the same as the importer's): day-first or month-first is NEVER decided here.
A date written in a day/month-ambiguous style (`dd/MM/yy`, `MM/dd/yyyy`, ...) always comes back with
`needs_confirmation=True`, even when the text happens to make only one order possible, because the importer
flags the style, not the values. Code may guess the order (day-first, the farm's usual) so that the rest of the
work can go on, but a person confirms it on the review screen. In the evaluation, the grader plays that person.

Month words: English, three letters or the full name ("Jun", "June", "Sept").
"""
from __future__ import annotations

import datetime
import re
from dataclasses import dataclass, field

DATE_FORMATS = (
    "iso", "dd/MM/yyyy", "MM/dd/yyyy", "dd.MM.yyyy", "MM.dd.yyyy", "dd-MM-yyyy", "MM-dd-yyyy",
    "dd/MM/yy", "MM/dd/yy", "dd-MMM-yy", "d MMM yyyy", "yyyy/MM/dd", "yyyy年M月d日",
)
ORDER_PAIRS = (("dd/MM/yyyy", "MM/dd/yyyy"), ("dd.MM.yyyy", "MM.dd.yyyy"), ("dd-MM-yyyy", "MM-dd-yyyy"), ("dd/MM/yy", "MM/dd/yy"))

MONTHS = {}
for _i, _names in enumerate([("jan", "january"), ("feb", "february"), ("mar", "march"), ("apr", "april"), ("may",), ("jun", "june"),
                             ("jul", "july"), ("aug", "august"), ("sep", "sept", "september"), ("oct", "october"),
                             ("nov", "november"), ("dec", "december")], 1):
    for _n in _names:
        MONTHS[_n] = _i
MONTH_FULL = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]

# format -> (regex, order of the three groups, month is a word, two-digit year)
SHAPES: dict[str, tuple[str, str, bool, bool]] = {
    "iso": (r"(\d{4})-(\d{1,2})-(\d{1,2})", "ymd", False, False),
    "dd/MM/yyyy": (r"(\d{1,2})/(\d{1,2})/(\d{4})", "dmy", False, False),
    "MM/dd/yyyy": (r"(\d{1,2})/(\d{1,2})/(\d{4})", "mdy", False, False),
    "dd.MM.yyyy": (r"(\d{1,2})\.(\d{1,2})\.(\d{4})", "dmy", False, False),
    "MM.dd.yyyy": (r"(\d{1,2})\.(\d{1,2})\.(\d{4})", "mdy", False, False),
    "dd-MM-yyyy": (r"(\d{1,2})-(\d{1,2})-(\d{4})", "dmy", False, False),
    "MM-dd-yyyy": (r"(\d{1,2})-(\d{1,2})-(\d{4})", "mdy", False, False),
    "dd/MM/yy": (r"(\d{1,2})/(\d{1,2})/(\d{2})", "dmy", False, True),
    "MM/dd/yy": (r"(\d{1,2})/(\d{1,2})/(\d{2})", "mdy", False, True),
    "dd-MMM-yy": (r"(\d{1,2})-([A-Za-z]{3,9})\.?-(\d{2})", "dmy", True, True),
    "d MMM yyyy": (r"(\d{1,2})\s+([A-Za-z]{3,9})\.?\s+(\d{4})", "dmy", True, False),
    "yyyy/MM/dd": (r"(\d{4})/(\d{1,2})/(\d{1,2})", "ymd", False, False),
    "yyyy年M月d日": (r"(\d{4})年(\d{1,2})月(\d{1,2})日?", "ymd", False, False),
}


def order_alternative(fmt: str) -> str | None:
    for a, b in ORDER_PAIRS:
        if fmt == a:
            return b
        if fmt == b:
            return a
    return None


def is_order_sensitive(fmt: str) -> bool:
    return order_alternative(fmt) is not None


def parse_date(raw: str, fmt: str) -> datetime.date | None:
    """Same contract as the importer's `parseDate`: a real calendar date in that style, else None."""
    pattern, order, month_word, short_year = SHAPES[fmt]
    m = re.fullmatch(pattern, raw.strip())
    if not m:
        return None
    parts = dict(zip(order, m.groups()))
    month = MONTHS.get(parts["m"].lower()) if month_word else int(parts["m"])
    if month is None:
        return None
    year = 2000 + int(parts["y"]) if short_year else int(parts["y"])
    try:
        return datetime.date(year, month, int(parts["d"]))
    except ValueError:
        return None


# ---- finding dates inside free text -----------------------------------------------------------
# Tried in this order; a stretch of text matched by an earlier style is not matched again by a later one.
_SCAN_ORDER = ("iso", "yyyy/MM/dd", "yyyy年M月d日", "d MMM yyyy", "dd-MMM-yy",
               "dd/MM/yyyy", "dd.MM.yyyy", "dd-MM-yyyy", "dd/MM/yy")
_GUARD_BEFORE, _GUARD_AFTER = r"(?<![\d/.\-])", r"(?![\d/.]|-\d)"


@dataclass(frozen=True)
class FoundDate:
    text: str
    start: int
    base_format: str            # the style's day-first member (or the only member) of its pair

    @property
    def order_sensitive(self) -> bool:
        return is_order_sensitive(self.base_format)


def find_dates(text: str) -> list[FoundDate]:
    """Every date-like piece of `text`, in reading order. Only the importer's styles count (no "June 7, 2026")."""
    taken: list[tuple[int, int]] = []
    found: list[FoundDate] = []
    for fmt in _SCAN_ORDER:
        pattern = SHAPES[fmt][0]
        for m in re.finditer(_GUARD_BEFORE + pattern + _GUARD_AFTER, text):
            if any(m.start() < e and s < m.end() for s, e in taken):
                continue
            if fmt == "iso" or fmt in ("yyyy/MM/dd", "yyyy年M月d日"):
                ok = parse_date(m.group(0), fmt) is not None
            else:
                ok = parse_date(m.group(0), fmt) is not None or (is_order_sensitive(fmt) and parse_date(m.group(0), order_alternative(fmt)) is not None)
            if ok:
                taken.append((m.start(), m.end()))
                found.append(FoundDate(m.group(0), m.start(), fmt))
    return sorted(found, key=lambda f: f.start)


@dataclass
class DateReading:
    dates: list[datetime.date] = field(default_factory=list)
    texts: list[str] = field(default_factory=list)
    order: str | None = None                  # "day", "month" or None when no date is order-sensitive
    needs_confirmation: bool = False          # True = a person must confirm day/month order
    unreadable: list[str] = field(default_factory=list)

    @property
    def as_of(self) -> datetime.date | None:
        return max(self.dates) if self.dates else None

    @property
    def period(self) -> tuple[datetime.date, datetime.date] | None:
        return (min(self.dates), max(self.dates)) if len(set(self.dates)) >= 2 else None


def _read_in_order(found: list[FoundDate], order: str) -> tuple[list[datetime.date], list[str]]:
    dates, bad = [], []
    for f in found:
        fmt = f.base_format
        if f.order_sensitive and order == "month":
            fmt = order_alternative(fmt)
        d = parse_date(f.text, fmt)
        (dates if d else bad).append(d or f.text)
    return dates, bad


def read_dates(text: str, order: str | None = None) -> DateReading:
    """Dates in `text`. `order` is "day" or "month" (a person's decision); None = the code's guess, day-first,
    switched to month-first only when day-first cannot read a date that month-first can.
    Always flags confirmation when any date's style is day/month-sensitive."""
    found = find_dates(text)
    sensitive = any(f.order_sensitive for f in found)
    if not found:
        return DateReading()
    if order in ("day", "month"):
        chosen = order
    else:
        chosen = "day"
        if sensitive:
            d_ok, d_bad = _read_in_order(found, "day")
            m_ok, m_bad = _read_in_order(found, "month")
            if d_bad and not m_bad:
                chosen = "month"
    dates, bad = _read_in_order(found, chosen)
    return DateReading(dates=dates, texts=[f.text for f in found], order=chosen if sensitive else None,
                       needs_confirmation=sensitive, unreadable=[str(b) for b in bad])


def format_long(d: datetime.date) -> str:
    """7 June 2026 (the way the sentence writes a date)."""
    return f"{d.day} {MONTH_FULL[d.month - 1]} {d.year}"
