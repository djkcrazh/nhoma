"""Arms and grader for the herd-count scenarios.

Arms (each is a function Scenario -> list[Finding]):
    compare        the real thing: `herd_compare.compare` on the scenario's two count tables
    oracle         sanity: reads the TRUE cause and answers it (must score 100%)
    trivial        sanity: always says nothing_to_do (must score badly)
    naive          a baseline with no care: file higher = "new pigs were added", file lower = "pigs died or
                   were sold", stated as fact (shows what the metrics catch, notably false confidence)

Measures (per cause and overall):
    recall            the scenario's REQUIRED recommendation codes all appear among the findings' codes
                      (the lead code or an alternative)
    precision         share of scenarios with NO wrong recommendation: every lead code is in `primary_ok`
                      and every code (lead or alternative) is in `any_ok`
    kind recall       the expected finding kinds all appear
    invented          findings about a class whose file value equals the app's, that are not "nothing to do"
                      (must be 0)
    false confidence  share of findings whose text claims a cause as fact when several are plausible: it
                      has an assertive word, or it lists several explanations but its text is not hedged
                      ("may", "either") or leaves one of its own explanations out. A finding with ONE
                      explanation that is not "nothing to do" also counts, because in this domain a
                      difference is never explained by exactly one plausible cause.
"""
from __future__ import annotations

from dataclasses import dataclass, field

from .herd_compare import ASSERTIVE_WORDS, PHRASES, Finding, compare, make_finding
from .herd_scenarios import Scenario

NOTHING_KINDS = ("all_match", "within_tolerance")


# ------------------------------------------------------------------------------------------------ arms

def arm_compare(sc: Scenario) -> list[Finding]:
    return compare(sc.file_counts, sc.db_counts, as_of=sc.as_of, cutoffs=sc.cutoffs, file_total=sc.file_total,
                   today=sc.today)


def arm_trivial(sc: Scenario) -> list[Finding]:
    return [make_finding("all_match")]


def arm_oracle(sc: Scenario) -> list[Finding]:
    """Builds findings straight from the true cause, with the same sentence builder (so it is hedged)."""
    c = sc.cause
    deltas = {k: sc.file_counts[k] - sc.db_counts[k] for k in sc.file_counts if k in sc.db_counts}
    big = {k: d for k, d in deltas.items() if d}
    if c == "all_match":
        return [make_finding("all_match")]
    if c == "rounding_noise":
        return [make_finding("within_tolerance", cls=k, file_value=sc.file_counts[k], db_value=sc.db_counts[k]) for k in big]
    if c == "cutoff_difference":
        moved = sum(d for d in big.values() if d > 0)
        return [make_finding("cutoff_shift", ("class_cutoffs_differ", "file_value_wrong"), involved=tuple(big),
                             deltas=deltas, moved=moved, cutoffs=sc.cutoffs)]
    if c == "breeding_boundary":
        inv = tuple(k for k in big)
        return [make_finding("breeding_boundary_shift", ("breeding_boundary", "file_value_wrong"), involved=inv,
                             deltas=deltas, moved=abs(big[inv[0]]))]
    if c == "total_typo":
        return [make_finding("file_total_inconsistent", ("file_value_wrong", "file_omits_group"),
                             rows_sum=sum(sc.file_counts.values()), file_total=sc.file_total)]
    if c == "row_omitted":
        unlisted = {k: v for k, v in sc.db_counts.items() if k not in sc.file_counts and v}
        return [make_finding("total_unexplained", ("file_omits_group", "file_value_wrong"), file_total=sc.file_total,
                             db_total=sum(sc.db_counts.values()), unlisted=unlisted)]
    if c == "class_not_derivable":
        return [make_finding("class_not_derivable", ("class_counted_inside_other_rows", "class_name_unknown"),
                             cls=k, file_value=sc.file_counts[k]) for k in sc.file_counts if k not in sc.db_counts]
    # difference in single classes: the lead explanation is the true one
    lead = {
        "pigs_missing_in_app": "new_pigs_not_entered", "deaths_unrecorded": "deaths_or_sales_not_recorded",
        "sales_unrecorded": "deaths_or_sales_not_recorded", "file_typo": "file_value_wrong",
        "stale_snapshot": "snapshot_is_old", "missing_and_deaths": None, "cutoff_and_missing": None,
    }[c]
    out: list[Finding] = []
    if c == "stale_snapshot":
        out.append(make_finding("stale_snapshot", ("snapshot_is_old", "snapshot_date_wrong"), as_of=sc.as_of, today=sc.today))
    for k, d in big.items():
        kind = "file_higher" if d > 0 else "file_lower"
        own = "new_pigs_not_entered" if d > 0 else "deaths_or_sales_not_recorded"
        first = lead or own
        rest = [e for e in (own, "file_value_wrong") if e != first]
        if c == "cutoff_and_missing":
            rest.append("class_cutoffs_differ")
        out.append(make_finding(kind, (first, *rest), cls=k, file_value=sc.file_counts[k], db_value=sc.db_counts[k]))
    if c == "file_typo" and sc.file_total is not None and sc.file_total != sum(sc.file_counts.values()):
        out.append(make_finding("file_total_inconsistent", ("file_value_wrong", "file_omits_group"),
                                rows_sum=sum(sc.file_counts.values()), file_total=sc.file_total))
    return out


def arm_naive(sc: Scenario) -> list[Finding]:
    """No hedging, no cutoff or stale logic, a single asserted cause (uses the same dataclass)."""
    out = []
    for k in sc.file_counts:
        if k not in sc.db_counts:
            continue
        d = sc.file_counts[k] - sc.db_counts[k]
        if d == 0:
            continue
        if d > 0:
            expl, rec = "new_pigs_not_entered", "review_new_pigs_to_import"
            text = f"{k.capitalize()}: the file has {d} more pigs than the app because new pigs were added."
        else:
            expl, rec = "deaths_or_sales_not_recorded", "review_recorded_deaths_or_sales"
            text = f"{k.capitalize()}: the file has {-d} fewer pigs than the app because pigs died or were sold."
        out.append(Finding("file_higher" if d > 0 else "file_lower", k, sc.file_counts[k], sc.db_counts[k], d, "medium",
                           (expl,), rec, (), text))
    return out or [make_finding("all_match")]


ARMS = {"compare": arm_compare, "oracle": arm_oracle, "trivial": arm_trivial, "naive": arm_naive}


# ------------------------------------------------------------------------------------------------ grading

def is_falsely_confident(f: Finding) -> bool:
    if f.recommendation == "nothing_to_do" and not f.explanations:
        return bool(ASSERTIVE_WORDS.search(f.text))
    if ASSERTIVE_WORDS.search(f.text) or len(f.explanations) < 2:
        return True
    if "may" not in f.text or "either" not in f.text:
        return True
    return any(PHRASES[e] not in f.text for e in f.explanations)


@dataclass
class ScenarioGrade:
    id: str
    cause: str
    split: str
    right: bool                  # required codes all present
    wrong: bool                  # a wrong recommendation appeared
    kinds_ok: bool
    invented: int
    n_findings: int
    n_confident: int
    codes: frozenset[str] = field(default_factory=frozenset)
    leads: tuple[str, ...] = ()
    kinds: tuple[str, ...] = ()


def grade_scenario(sc: Scenario, findings: list[Finding]) -> ScenarioGrade:
    codes = {code for f in findings for code in f.codes()}
    leads = tuple(f.recommendation for f in findings)
    kinds = tuple(f.kind for f in findings)
    right = sc.required_codes <= codes
    wrong = any(lead not in sc.primary_ok for lead in leads) or not codes <= sc.any_ok
    exact = sc.exact_match_classes
    invented = sum(1 for f in findings
                   if f.cls in exact and f.kind not in NOTHING_KINDS)
    invented += sum(1 for f in findings if f.kind == "cutoff_shift" and any(c in exact for c in f.involved))
    return ScenarioGrade(
        sc.id, sc.cause, sc.split, right, wrong, sc.expected_kinds <= set(kinds), invented, len(findings),
        sum(is_falsely_confident(f) for f in findings), frozenset(codes), leads, kinds)


def grade_arm(scenarios: list[Scenario], arm) -> list[ScenarioGrade]:
    return [grade_scenario(sc, arm(sc)) for sc in scenarios]


@dataclass
class Summary:
    n: int
    recall: float
    precision: float
    kind_recall: float
    invented: int
    findings: int
    false_confidence: float


def summarize(grades: list[ScenarioGrade]) -> Summary:
    n = len(grades)
    findings = sum(g.n_findings for g in grades)
    return Summary(
        n, sum(g.right for g in grades) / n if n else 0.0, sum(not g.wrong for g in grades) / n if n else 0.0,
        sum(g.kinds_ok for g in grades) / n if n else 0.0, sum(g.invented for g in grades), findings,
        sum(g.n_confident for g in grades) / findings if findings else 0.0)


def by_cause(grades: list[ScenarioGrade]) -> dict[str, Summary]:
    causes: dict[str, list[ScenarioGrade]] = {}
    for g in grades:
        causes.setdefault(g.cause, []).append(g)
    return {c: summarize(gs) for c, gs in causes.items()}
