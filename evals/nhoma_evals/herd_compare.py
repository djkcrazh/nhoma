"""Compare a farm's dated herd-count snapshot with what the app's database says, and recommend checks.

This is deterministic code. It has no language model, no database and no chat: it takes two plain
dictionaries and returns structured `Finding`s that a review screen can show, each with one plain
sentence built by code. It only RECOMMENDS: it never writes anything, and it never names ONE cause when
several fit (every difference lists its plausible causes, ranked, and the sentence says "either ... or").

Inputs
    file_counts   what the farm's file says, canonical class -> count (e.g. {"boar": 4, "sow": 31, ...})
    db_counts     what the app derives for the SAME date (`herd.db_counts`), canonical class -> count
    as_of         the date the file is a snapshot of (human-confirmed upstream)
    cutoffs       the app's age cutoffs (the farm's own may differ: that is one of the causes)
    file_total    the total printed in the file, if any (checked against its rows and the app)
    today         the current date; only used for the stale/future-snapshot checks (defaults to date.today())

What it detects (finding `kind`)
    all_match               every class the file lists equals the app: nothing to do
    within_tolerance        small differences (see TOLERANCE_*): nothing to do
    file_higher/file_lower  a class differs by more than the tolerance
    cutoff_shift            age classes move in opposite directions and the changes add up to ZERO: the
                            pigs only sit in a neighbouring class, so the farm's cutoffs may differ
                            (a distinct cause: it is NOT reported as missing pigs)
    breeding_boundary_shift a breeding class (boar/sow/gilt) and the finisher class move in opposite
                            directions by the same number: the farm may count some pigs as breeding stock
    class_not_derivable     the file has a class the chosen partition cannot count (e.g. gilt)
    file_total_inconsistent the file's rows do not add up to its own total
    total_unexplained       the rows match but the total differs because the app has classes the file omits
    stale_snapshot          the file is older than STALE_DAYS and differences exist: old is weak evidence
    snapshot_date_in_future the file is dated after today
    nothing_to_compare      the file lists no row at all

Assumptions that are choices (all documented in evals/README_herd.md; change them in one place here)
    TOLERANCE: a difference is "tiny" when it is at most max(1 pig, 2% of the larger of the two numbers).
    STALE_DAYS: a snapshot more than 45 days older than today is "stale".
    Severity: high when a class is off by 25% or more or by 25 pigs; medium from 10% or 8 pigs; else low.
"""
from __future__ import annotations

import datetime
import re
from dataclasses import asdict, dataclass

from .classes import AGE_CLASSES, AgeCutoffs

TOLERANCE_PIGS = 1
TOLERANCE_FRACTION = 0.02
STALE_DAYS = 45

CLASS_ORDER = ("boar", "sow", "gilt", "barrow") + AGE_CLASSES
BREEDING_CLASSES = ("boar", "sow", "gilt")

RECOMMENDATIONS = (
    "nothing_to_do",
    "review_new_pigs_to_import",
    "review_recorded_deaths_or_sales",
    "check_file_values",
    "check_class_cutoffs",
    "review_class_definitions",
    "confirm_snapshot_date",
)

KINDS = (
    "all_match", "within_tolerance", "file_higher", "file_lower", "cutoff_shift", "breeding_boundary_shift",
    "class_not_derivable", "file_total_inconsistent", "total_unexplained", "stale_snapshot",
    "snapshot_date_in_future", "nothing_to_compare",
)

# explanation code -> the sentence part used after "either ..." (no digits: numbers live in the data sentence)
PHRASES = {
    "new_pigs_not_entered": "new pigs have not been added to the app yet",
    "deaths_or_sales_not_recorded": "pigs that died or were sold have not been recorded in the app",
    "file_value_wrong": "a number in the file is wrong",
    "file_omits_group": "the file leaves out a group of pigs that the app counts",
    "class_cutoffs_differ": "the farm's age cutoffs differ from the app's",
    "separate_changes_cancel": "pigs were added in one group and removed in another by the same number",
    "snapshot_is_old": "the file is old, so changes made since or records entered late may explain the difference",
    "snapshot_date_wrong": "the date written on the file is wrong",
    "file_is_forecast": "the file is a plan or a forecast and not a count",
    "groups_counted_differently": "the file counts some groups separately (such as gilts or barrows) that the app counts inside other rows",
    "class_counted_inside_other_rows": "the app counts this group inside other rows, such as gilts with sows and barrows by age",
    "class_name_unknown": "the file uses a group name that the app does not know",
    "breeding_boundary": "the farm counts some pigs as breeding stock that the app counts by age, or the other way round",
}

# explanation code -> the recommendation codes that explanation points to (first = its own)
REC_FOR = {
    "new_pigs_not_entered": ("review_new_pigs_to_import",),
    "deaths_or_sales_not_recorded": ("review_recorded_deaths_or_sales",),
    "file_value_wrong": ("check_file_values",),
    "file_omits_group": ("check_file_values",),
    "class_cutoffs_differ": ("check_class_cutoffs",),
    "separate_changes_cancel": ("review_new_pigs_to_import", "review_recorded_deaths_or_sales"),
    "snapshot_is_old": ("confirm_snapshot_date",),
    "snapshot_date_wrong": ("confirm_snapshot_date",),
    "file_is_forecast": ("confirm_snapshot_date",),
    "groups_counted_differently": ("review_class_definitions",),
    "class_counted_inside_other_rows": ("review_class_definitions",),
    "class_name_unknown": ("review_class_definitions",),
    "breeding_boundary": ("review_class_definitions",),
}

# Words a sentence must never use: they would claim a cause where several are plausible.
ASSERTIVE_WORDS = re.compile(
    r"\b(definitely|certainly|clearly|obviously|must have|proves?|proof|is due to|caused by|the reason is|the cause is)\b", re.I)


@dataclass(frozen=True)
class Finding:
    kind: str
    cls: str | None                       # the class this is about (None = the whole file / several classes)
    file_value: int | None
    db_value: int | None
    delta: int | None                     # file_value - db_value (for cutoff_shift: pigs that would move)
    severity: str                         # "info" | "low" | "medium" | "high"
    explanations: tuple[str, ...]         # plausible causes, most plausible first (keys of PHRASES)
    recommendation: str                   # the primary suggested check (one of RECOMMENDATIONS)
    alternatives: tuple[str, ...]         # other recommendation codes that also apply, in rank order
    text: str                             # one plain sentence (or two) built by code
    involved: tuple[str, ...] = ()        # classes a multi-class finding is about

    def codes(self) -> tuple[str, ...]:
        return (self.recommendation, *self.alternatives)

    def to_dict(self) -> dict:
        return asdict(self)


def tolerance(file_value: int, db_value: int) -> int:
    """How many pigs of difference are 'tiny': at least 1, or 2% of the larger number."""
    return max(TOLERANCE_PIGS, int(TOLERANCE_FRACTION * max(file_value, db_value)))


def severity_of(delta: int, file_value: int, db_value: int, stale: bool = False) -> str:
    size = abs(delta)
    rel = size / max(file_value, db_value, 1)
    if rel >= 0.25 or size >= 25:
        level = "high"
    elif rel >= 0.10 or size >= 8:
        level = "medium"
    else:
        level = "low"
    return "medium" if stale and level == "high" else level


def _label(cls: str) -> str:
    return cls.capitalize()


def _because(explanations: tuple[str, ...]) -> str:
    phrases = [PHRASES[c] for c in explanations]
    if len(phrases) == 1:
        return f"This may be because {phrases[0]}."
    return f"This may be because either {', '.join(phrases[:-1])} or {phrases[-1]}."


def _recs(explanations: tuple[str, ...]) -> tuple[str, tuple[str, ...]]:
    ordered: list[str] = []
    for code in explanations:
        for rec in REC_FOR[code]:
            if rec not in ordered:
                ordered.append(rec)
    return ordered[0], tuple(ordered[1:])


def make_finding(
    kind: str,
    explanations: tuple[str, ...] = (),
    *,
    cls: str | None = None,
    file_value: int | None = None,
    db_value: int | None = None,
    involved: tuple[str, ...] = (),
    deltas: dict[str, int] | None = None,
    moved: int | None = None,
    rows_sum: int | None = None,
    file_total: int | None = None,
    db_total: int | None = None,
    unlisted: dict[str, int] | None = None,
    as_of: datetime.date | None = None,
    today: datetime.date | None = None,
    cutoffs: AgeCutoffs | None = None,
    stale: bool = False,
    severity: str | None = None,
) -> Finding:
    """Build one Finding and its sentence. The only place a sentence is written (so the hedging rules
    cannot be bypassed): every sentence that has several explanations ends with 'This may be because
    either A, B or C.' and no sentence states a cause as a fact."""
    delta = None if file_value is None or db_value is None else file_value - db_value
    if moved is not None:
        delta = moved
    default_sev = "info"

    if kind == "all_match":
        text = "The counts in the file match the app for every group the file lists, so nothing needs checking."
    elif kind == "nothing_to_compare":
        text = f"The file lists no counts that can be compared with the app. {_because(explanations)}"
        default_sev = "low"
    elif kind == "within_tolerance":
        text = (f"{_label(cls)}: the file says {file_value} and the app shows {db_value}. "
                f"A difference of {abs(delta)} is within the tolerance, so nothing needs checking.")
    elif kind in ("file_higher", "file_lower"):
        more = "more" if kind == "file_higher" else "fewer"
        text = (f"{_label(cls)}: the file says {file_value} and the app shows {db_value} "
                f"({abs(delta)} {more} in the file). {_because(explanations)}")
        default_sev = severity_of(delta, file_value, db_value, stale)
    elif kind == "cutoff_shift":
        parts = [f"{_label(c) if i == 0 else c} is {abs(deltas[c])} {'higher' if deltas[c] > 0 else 'lower'} in the file"
                 for i, c in enumerate(involved)]
        c = cutoffs
        text = (f"{', '.join(parts)}, and the changes add up to zero, so {moved} pigs may simply sit in a neighbouring age group. "
                f"The app moves a pig up a group at {c.weaner_from}, {c.grower_from} and {c.finisher_from} days. "
                f"{_because(explanations)}")
        default_sev = "medium" if moved >= 8 else "low"
    elif kind == "breeding_boundary_shift":
        parts = [f"{_label(c) if i == 0 else c} is {abs(deltas[c])} {'higher' if deltas[c] > 0 else 'lower'} in the file"
                 for i, c in enumerate(involved)]
        text = f"{' and '.join(parts)}. {_because(explanations)}"
        default_sev = "medium" if moved >= 8 else "low"
    elif kind == "class_not_derivable":
        text = (f"{_label(cls)}: the file lists {file_value} but the app cannot count this group "
                f"in the way it was asked to. {_because(explanations)}")
        default_sev = "low"
    elif kind == "file_total_inconsistent":
        text = (f"The rows in the file add up to {rows_sum} but the file's own total says {file_total}. "
                f"{_because(explanations)}")
        default_sev = "medium"
    elif kind == "total_unexplained":
        groups = ", ".join(f"{_label(c)} ({n})" for c, n in unlisted.items())
        text = (f"The file's total says {file_total} and every group it lists matches, but the app has {db_total} pigs in all. "
                f"The app also counts pigs in {groups}, which the file does not list. {_because(explanations)}")
        default_sev = "medium"
    elif kind == "stale_snapshot":
        days = (today - as_of).days
        text = (f"The file is dated {as_of.isoformat()}, which is {days} days before {today.isoformat()}, and some counts differ. "
                f"{_because(explanations)}")
        default_sev = "low"
    elif kind == "snapshot_date_in_future":
        text = f"The file is dated {as_of.isoformat()}, which is after today ({today.isoformat()}). {_because(explanations)}"
        default_sev = "medium"
    else:
        raise ValueError(f"unknown finding kind {kind!r}")

    rec, alternatives = _recs(explanations) if explanations else ("nothing_to_do", ())
    return Finding(kind, cls, file_value, db_value, delta, severity or default_sev, tuple(explanations),
                   rec, alternatives, text, tuple(involved))


def _class_explanations(direction: str, *, inconsistent_total: bool, adjacent_opposite: bool,
                        stale: bool, groups_differ: bool) -> tuple[str, ...]:
    """Ranked plausible causes for ONE class that differs. Ranking only reorders; it never drops the
    alternatives (the owner's example: a higher file means new pigs to import OR a wrong file)."""
    if direction == "file_higher":
        ranked = ["new_pigs_not_entered", "file_value_wrong"]
    else:
        ranked = ["deaths_or_sales_not_recorded", "file_value_wrong"]
    if inconsistent_total:
        ranked.remove("file_value_wrong")
        ranked.insert(0, "file_value_wrong")
    if adjacent_opposite:
        ranked.append("class_cutoffs_differ")
    if stale:
        ranked.insert(0, "snapshot_is_old")
    if groups_differ:
        ranked.insert(0, "groups_counted_differently")
    return tuple(ranked)


def compare(
    file_counts: dict[str, int],
    db_counts: dict[str, int],
    *,
    as_of: datetime.date,
    cutoffs: AgeCutoffs,
    file_total: int | None = None,
    today: datetime.date | None = None,
) -> list[Finding]:
    """The findings for one snapshot. See the module docstring for what each kind means."""
    today = today or datetime.date.today()
    days_old = (today - as_of).days
    stale = days_old > STALE_DAYS
    future = days_old < 0

    listed = [c for c in CLASS_ORDER if c in file_counts and c in db_counts]
    extra = [c for c in file_counts if c not in db_counts]                # classes the app cannot count
    deltas = {c: file_counts[c] - db_counts[c] for c in listed}
    tol = {c: tolerance(file_counts[c], db_counts[c]) for c in listed}
    big = {c for c in listed if abs(deltas[c]) > tol[c]}
    small = [c for c in listed if deltas[c] != 0 and c not in big]
    unlisted = {c: db_counts[c] for c in CLASS_ORDER if c in db_counts and c not in file_counts and db_counts[c] > 0}
    rows_sum = sum(file_counts.values())
    inconsistent_total = file_total is not None and rows_sum != file_total

    date_findings: list[Finding] = []
    if future:
        date_findings.append(make_finding(
            "snapshot_date_in_future", ("snapshot_date_wrong", "file_is_forecast"), as_of=as_of, today=today))

    # Classes the app cannot count (a gilt row when the app was asked for the weekly-report partition).
    not_derivable = []
    for c in extra:
        known = c in CLASS_ORDER
        expl = ("class_counted_inside_other_rows", "class_name_unknown") if known else (
            "class_name_unknown", "class_counted_inside_other_rows")
        not_derivable.append(make_finding("class_not_derivable", expl, cls=c, file_value=file_counts[c]))
    groups_differ = bool(extra)

    consumed: set[str] = set()
    pattern_findings: list[Finding] = []

    # Age classes that move in opposite directions and add up to zero: the cutoffs may differ.
    age_listed = [c for c in AGE_CLASSES if c in listed]
    nonzero_age = [c for c in age_listed if deltas[c] != 0]
    big_age = [c for c in nonzero_age if c in big]
    if len(big_age) >= 2 and sum(deltas[c] for c in age_listed) == 0:
        idx = [AGE_CLASSES.index(c) for c in nonzero_age]
        contiguous = idx == list(range(idx[0], idx[0] + len(idx)))
        expl = ("class_cutoffs_differ", "file_value_wrong") if contiguous else (
            "class_cutoffs_differ", "separate_changes_cancel", "file_value_wrong")
        moved = sum(d for d in (deltas[c] for c in nonzero_age) if d > 0)
        pattern_findings.append(make_finding(
            "cutoff_shift", expl, involved=tuple(nonzero_age), deltas=deltas, moved=moved, cutoffs=cutoffs))
        consumed.update(nonzero_age)

    # A breeding class and the finishers move in opposite directions by the same number.
    if "finisher" in big and "finisher" not in consumed:
        for b in BREEDING_CLASSES:
            if b in big and b not in consumed and deltas[b] == -deltas["finisher"]:
                pattern_findings.append(make_finding(
                    "breeding_boundary_shift", ("breeding_boundary", "file_value_wrong"),
                    involved=(b, "finisher"), deltas=deltas, moved=abs(deltas[b])))
                consumed.update((b, "finisher"))
                break

    # One finding per remaining class that differs by more than the tolerance.
    class_findings: list[Finding] = []
    for c in listed:
        if c not in big or c in consumed:
            continue
        direction = "file_higher" if deltas[c] > 0 else "file_lower"
        adjacent_opposite = False
        if c in AGE_CLASSES:
            i = AGE_CLASSES.index(c)
            for j in (i - 1, i + 1):
                if 0 <= j < len(AGE_CLASSES):
                    n = AGE_CLASSES[j]
                    if n in big and n in listed and deltas[n] * deltas[c] < 0:
                        adjacent_opposite = True
        expl = _class_explanations(direction, inconsistent_total=inconsistent_total,
                                   adjacent_opposite=adjacent_opposite, stale=stale, groups_differ=groups_differ)
        class_findings.append(make_finding(
            direction, expl, cls=c, file_value=file_counts[c], db_value=db_counts[c], stale=stale))

    # Totals.
    total_findings: list[Finding] = []
    db_total = sum(db_counts.values())
    if inconsistent_total:
        total_findings.append(make_finding(
            "file_total_inconsistent", ("file_value_wrong", "file_omits_group"), rows_sum=rows_sum, file_total=file_total))
    elif file_total is not None and unlisted and sum(unlisted.values()) > tolerance(file_total, db_total):
        total_findings.append(make_finding(
            "total_unexplained", ("file_omits_group", "file_value_wrong"),
            file_total=file_total, db_total=db_total, unlisted=unlisted))

    difference = bool(pattern_findings or class_findings or total_findings)
    stale_findings = []
    if stale and difference:
        stale_findings.append(make_finding(
            "stale_snapshot", ("snapshot_is_old", "snapshot_date_wrong"), as_of=as_of, today=today))

    findings = date_findings + stale_findings + not_derivable + pattern_findings + class_findings + total_findings

    if not findings:
        if small:
            findings = [make_finding("within_tolerance", cls=c, file_value=file_counts[c], db_value=db_counts[c]) for c in small]
        elif listed:
            findings = [make_finding("all_match")]
        else:
            findings = [make_finding("nothing_to_compare", ("file_value_wrong", "file_omits_group"))]
    return findings


# --------------------------------------------------------------------------------------------------
# Local fallback for Agent B's `nhoma_evals.narrative.check_narrative` (same signature).
# SWAP THIS FOR B'S when both branches are merged: `from .narrative import check_narrative`.
# --------------------------------------------------------------------------------------------------

_DATE = re.compile(r"\b(\d{4})-(\d{2})-(\d{2})\b")
_NUMBER = re.compile(r"(?<![\w.])\d[\d,]*(?:\.\d+)?")


def check_narrative(text: str, allowed_numbers: set[int], allowed_dates: set[datetime.date]) -> list[str]:
    """Violations in `text`: a date or a number that is not in the allowed sets. Empty list = fine.

    Dates are read in ISO form (2026-12-01) and removed before numbers are read. A number with a
    decimal part is always a violation (the findings never print one)."""
    violations: list[str] = []
    for m in _DATE.finditer(text):
        try:
            d = datetime.date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
        except ValueError:
            violations.append(f"invalid date {m.group(0)}")
            continue
        if d not in allowed_dates:
            violations.append(f"date not in the inputs: {m.group(0)}")
    rest = _DATE.sub(" ", text)
    for m in _NUMBER.finditer(rest):
        raw = m.group(0)
        if "." in raw:
            violations.append(f"decimal number: {raw}")
            continue
        if int(raw.replace(",", "")) not in allowed_numbers:
            violations.append(f"number not in the inputs: {raw}")
    return violations
