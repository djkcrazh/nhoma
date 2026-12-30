"""The one-sentence summary of a counts snapshot, and the checker that keeps any written sentence honest.

    build_narrative(snapshot)  deterministic text; every number and date in it comes from the snapshot
    check_narrative(text, allowed_numbers, allowed_dates)  -> list of violations (empty = fine)

AGENT C IMPORTS `check_narrative` with exactly that signature. Do not add required arguments.
`check_narrative_classes(text, class_counts)` is the extra check for "no class count attached to the wrong class";
`check_narrative_full(text, snapshot)` runs both. (The class check needs the per-class numbers, which the
three-argument signature cannot carry.)

Rules enforced:
  * every number in the text (digits, or an English number word) is in `allowed_numbers`
  * every date written in the text (7 June 2026, 2026-06-07, 07/06/2026 ...) is in `allowed_dates`
    (a numeric date such as 07/06/2026 is accepted when EITHER day/month reading is allowed)
  * a number written next to a class word must be that class's count
Numbers inside a recognised date are not treated as counts, so a year cannot be mistaken for a count.
"""
from __future__ import annotations

import datetime
import re

from .counts_classes import CLASSES, LEXICON, PLURAL, noun
from .counts_dates import MONTHS, MONTH_FULL, find_dates, read_dates, format_long

# class order in the sentence: breeding stock first, then by age
SENTENCE_ORDER = ("boar", "sow", "gilt", "barrow", "piglet", "weaner", "grower", "finisher")
_WORD_NUMBERS = {w: i for i, w in enumerate(
    "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split())}
_TENS = {"twenty": 20, "thirty": 30, "forty": 40, "fifty": 50, "sixty": 60, "seventy": 70, "eighty": 80, "ninety": 90}
_CLASS_WORDS = {**{p: c for c, p in PLURAL.items()}, **{c: c for c in CLASSES}}
_CLASS_RE = "|".join(sorted(_CLASS_WORDS, key=len, reverse=True))
_MONTH_RE = "|".join(sorted(MONTHS, key=len, reverse=True))


def build_narrative(snapshot) -> str:
    """`This farm as of 7 June 2026, based on a recent CSV import, has 2 boars, 16 sows, ... and 0 finishers.`

    `snapshot` needs `.as_of`, `.date_status` and `.closing`. A date that a person has not confirmed (day/month order) or a
    missing date is said so in words; the sentence never hides it. No classes at all: a different sentence.
    """
    parts = [f"{snapshot.closing[c]} {noun(c, snapshot.closing[c])}" for c in SENTENCE_ORDER if c in snapshot.closing]
    if snapshot.as_of is None:
        when = "as of a date that still needs a person to supply"
    elif snapshot.date_status == "needs_confirmation":
        when = f"as of {format_long(snapshot.as_of)} (day/month order not yet confirmed by a person)"
    else:
        when = f"as of {format_long(snapshot.as_of)}"
    if not parts:
        return f"This farm {when}, based on a recent CSV import, has no readable counts."
    body = parts[0] if len(parts) == 1 else ", ".join(parts[:-1]) + " and " + parts[-1]
    return f"This farm {when}, based on a recent CSV import, has {body}."


# ---- finding numbers and dates in free text -----------------------------------------------------
_WRITTEN_DATE = re.compile(
    rf"\b(\d{{1,2}})(?:st|nd|rd|th)?\s+({_MONTH_RE})\.?,?\s+(\d{{4}})\b|\b({_MONTH_RE})\.?\s+(\d{{1,2}})(?:st|nd|rd|th)?,?\s+(\d{{4}})\b", re.I)


_ISO_DATE = re.compile(r"\b(\d{4})-(\d{2})-(\d{2})\b")


def _dates_in_text(text: str) -> tuple[list[tuple[int, int, set[datetime.date]]], str]:
    """(span, possible dates) of every date written in the text, and the text with those spans blanked out."""
    found: list[tuple[int, int, set[datetime.date]]] = []
    for m in _WRITTEN_DATE.finditer(text):
        d, mon, y = (m.group(1), m.group(2), m.group(3)) if m.group(1) else (m.group(5), m.group(4), m.group(6))
        try:
            found.append((m.start(), m.end(), {datetime.date(int(y), MONTHS[mon.lower().rstrip(".")], int(d))}))
        except (ValueError, KeyError):
            found.append((m.start(), m.end(), set()))
    for m in _ISO_DATE.finditer(text):                              # 2026-11-24, the form the herd comparison findings use
        try:
            found.append((m.start(), m.end(), {datetime.date(int(m.group(1)), int(m.group(2)), int(m.group(3)))}))
        except ValueError:
            found.append((m.start(), m.end(), set()))
    for f in find_dates(text):
        if any(s <= f.start < e for s, e, _ in found):
            continue
        cands = set()
        for order in ("day", "month"):
            cands |= set(read_dates(f.text, order).dates)
        found.append((f.start, f.start + len(f.text), cands))
    blank = list(text)
    for s, e, _ in found:
        for i in range(s, e):
            blank[i] = " "
    return found, "".join(blank)


def _numbers_in_text(text: str) -> list[tuple[int, int, int]]:
    """(start, end, value) of every number: digits (1,250 allowed) and English number words (zero..ninety-nine, 'one' only before a class word)."""
    out = [(m.start(), m.end(), int(m.group(0).replace(",", ""))) for m in re.finditer(r"\d[\d,]*(?:\.\d+)?", text)
           if re.fullmatch(r"\d[\d,]*", m.group(0))]
    for m in re.finditer(r"\d+\.\d+", text):                       # decimals are never allowed counts; report as a number
        out.append((m.start(), m.end(), -1))
    tens = "|".join(_TENS)
    for m in re.finditer(rf"\b(?:({tens})(?:[- ]({'|'.join(list(_WORD_NUMBERS)[1:10])}))?|({'|'.join(_WORD_NUMBERS)})|hundred)\b", text, re.I):
        w = m.group(0).lower()
        if w == "hundred":
            val = 100
        elif m.group(1):
            val = _TENS[m.group(1).lower()] + (_WORD_NUMBERS[m.group(2).lower()] if m.group(2) else 0)
        else:
            val = _WORD_NUMBERS[m.group(3).lower()]
            if val == 1 and not re.match(rf"\s+(?:{_CLASS_RE})\b", text[m.end():], re.I):
                continue                                              # "one of the..." is not a count
        out.append((m.start(), m.end(), val))
    return sorted(out)


def check_narrative(text: str, allowed_numbers: set[int], allowed_dates: set[datetime.date]) -> list[str]:
    """Violations in `text` (an empty list = fine). See the module docstring for the rules."""
    problems: list[str] = []
    dates, blanked = _dates_in_text(text)
    for s, e, cands in dates:
        if not cands or not (cands & set(allowed_dates)):
            problems.append(f"date not allowed: {text[s:e]!r}")
    for s, e, val in _numbers_in_text(blanked):
        if val not in allowed_numbers:
            problems.append(f"number not allowed: {blanked[s:e]!r}")
    return problems


def check_narrative_classes(text: str, class_counts: dict[str, int]) -> list[str]:
    """A number written right before a class word must be that class's count ("78 piglets" is wrong if piglets are 71).
    A class named in the text that is not in `class_counts` is also reported."""
    problems = []
    _, blanked = _dates_in_text(text)
    for m in re.finditer(rf"(\d[\d,]*|\b(?:{'|'.join(list(_WORD_NUMBERS) + list(_TENS))})(?:[- ](?:{'|'.join(list(_WORD_NUMBERS)[1:10])}))?)\s+({_CLASS_RE})\b", blanked, re.I):
        raw, word = m.group(1).lower(), m.group(2).lower()
        cls = _CLASS_WORDS[word]
        if raw[0].isdigit():
            val = int(raw.replace(",", ""))
        else:
            parts = re.split(r"[- ]", raw)
            val = sum(_TENS.get(p, _WORD_NUMBERS.get(p, 0)) for p in parts)
        if cls not in class_counts:
            problems.append(f"class not in the snapshot: {m.group(0)!r}")
        elif class_counts[cls] != val:
            problems.append(f"wrong class: {m.group(0)!r} (that class has {class_counts[cls]})")
    return problems


def allowed_from_snapshot(snapshot, extra_dates: set[datetime.date] | None = None) -> tuple[set[int], set[datetime.date]]:
    nums = set(snapshot.closing.values())
    dates = set(extra_dates or ())
    if snapshot.as_of:
        dates.add(snapshot.as_of)
    return nums, dates


def check_narrative_full(text: str, snapshot) -> list[str]:
    nums, dates = allowed_from_snapshot(snapshot)
    return check_narrative(text, nums, dates) + check_narrative_classes(text, dict(snapshot.closing))
