"""Scoring the route + herd-counts arms, and the markdown report.

Per file the arm gives a Decision (route + layout). For a file whose route is herd_counts, CODE reads the snapshot with the
layout; then a SIMULATED PERSON does the one thing a person is allowed to do here: confirm the day/month order of the date
(`needs_confirmation` -> re-read with the file's TRUE order). Nothing else is corrected for the arm.

What is scored
  routing        confusion matrix (true route x chosen route); the two COSTLY errors are counted on their own:
                   herd_counts -> pig_records   a counts table would be imported as pigs (the worst)
                   pig_records -> herd_counts   a pig list would be filed as a counts snapshot: the pigs are lost
                 plus `unsure` handling: a hard negative sent anywhere but `unsure` is a silent error; a good file sent to
                 `unsure` costs a person's attention but is safe.
  extraction     closing count per class exactly right, per file and per class (only files that truly are counts tables)
  as-of          the final date right (after the simulated confirmation), `needs_person` right when the file has no date,
                 and how many confirmations the person had to make (and how many were not needed)
  issues         the file's inconsistencies found: recall and precision (counts of issue records)
  narrative      the sentence built from the snapshot passes check_narrative_full
  cost           model seconds, tokens, calls; for the hybrid, calls saved against asking the model about every file
"""
from __future__ import annotations

import datetime
from collections import Counter, defaultdict
from dataclasses import dataclass, field

from .counts_arms import Decision
from .counts_classes import CLASSES
from .counts_extract import Grid, Snapshot, extract
from .narrative import build_narrative, check_narrative_full

ROUTES = ("herd_counts", "pig_records", "unsure")


@dataclass
class FileResult:
    id: str
    source: str
    tier: str
    split: str
    true_route: str
    route: str
    source_of_decision: str
    model_calls: int
    seconds: float
    prompt_tokens: int
    output_tokens: int
    extracted: bool = False                      # a snapshot was read (route herd_counts with a layout)
    closing_exact: bool = False
    class_ok: dict[str, bool] = field(default_factory=dict)       # truth class -> read exactly right
    invented_classes: list[str] = field(default_factory=list)
    farm_ok: bool = False
    asof_ok: bool = False
    asof_kind: str = ""                          # "date" | "no_date"
    confirmations: int = 0
    unneeded_confirmations: int = 0
    silent_date_error: bool = False              # the code said the date was fine and it was not
    issues_expected: list[tuple[str, str]] = field(default_factory=list)
    issues_found: list[tuple[str, str]] = field(default_factory=list)
    narrative_ok: bool | None = None
    problems: list[str] = field(default_factory=list)
    truth_classes: list[str] = field(default_factory=list)


def tier_of(item) -> str:
    return item.truth["tier"] if item.truth else item.source


def grade_file(item, grid: Grid, d: Decision, tier: str) -> FileResult:
    r = FileResult(item.id, item.source, tier, item.split, item.route, d.route, d.source, d.model_calls, d.seconds,
                   d.prompt_tokens, d.output_tokens)
    if item.route == "herd_counts":
        r.truth_classes = list(item.truth["closing"])
        r.asof_kind = "date" if item.truth["date"]["as_of"] else "no_date"
    if item.route != "herd_counts" or d.route != "herd_counts" or not d.layout:
        return r
    t = item.truth
    snap: Snapshot = extract(grid, d.layout)
    td = t["date"]
    true_order = td["order"]
    if snap.date_status == "needs_confirmation":
        r.confirmations = 1
        if not td["needs_confirmation"]:
            r.unneeded_confirmations = 1
        snap = extract(grid, d.layout, true_order or "day")
    elif td["needs_confirmation"] and snap.as_of is not None:
        r.silent_date_error = snap.as_of.isoformat() != td["as_of"]
    r.extracted = True
    r.problems = snap.problems
    truth_closing = t["closing"]
    r.closing_exact = snap.closing == truth_closing
    r.class_ok = {c: snap.closing.get(c) == n for c, n in truth_closing.items()}
    r.invented_classes = [c for c in snap.closing if c not in truth_closing]
    r.farm_ok = (snap.farm_name or None) == (t["farm_name"] or None)
    if td["as_of"] is None:
        r.asof_kind = "no_date"
        r.asof_ok = snap.as_of is None and snap.date_status == "needs_person"
    else:
        r.asof_kind = "date"
        r.asof_ok = snap.as_of is not None and snap.as_of.isoformat() == td["as_of"]
    r.issues_expected = [tuple(i) for i in t["issues"]]
    r.issues_found = sorted(snap.issue_set())
    r.narrative_ok = not check_narrative_full(build_narrative(snap), snap)
    return r


def _pct(n: float, d: float) -> str:
    return "n/a" if not d else f"{100 * n / d:.0f}% ({int(n)}/{int(d)})"


def summarize(results: list[FileResult]) -> dict:
    s: dict = {}
    s["n"] = len(results)
    s["matrix"] = Counter((r.true_route, r.route) for r in results)
    s["correct"] = sum(r.true_route == r.route for r in results)
    s["worst"] = [r.id for r in results if r.true_route == "herd_counts" and r.route == "pig_records"]
    s["pigs_lost"] = [r.id for r in results if r.true_route == "pig_records" and r.route == "herd_counts"]
    s["silent_neg"] = [r.id for r in results if r.true_route == "unsure" and r.route != "unsure"]
    s["good_to_unsure"] = [r.id for r in results if r.true_route != "unsure" and r.route == "unsure"]
    return s


def format_report(arm: str, split: str, results: list[FileResult], extra: list[str] | None = None) -> str:
    S = summarize(results)
    n = S["n"]
    out = [f"# Herd-counts routing: arm `{arm}`, split `{split}`", ""]
    by_true = Counter(r.true_route for r in results)
    out.append(f"{n} files: {by_true['pig_records']} pig_records, {by_true['herd_counts']} herd_counts, {by_true['unsure']} unsure.  "
               f"Route correct: **{_pct(S['correct'], n)}**.")
    out += ["", "## The two costly errors", "",
            f"- **herd_counts routed as pig_records** (a counts table would be imported as pigs, the worst): **{len(S['worst'])}** of {by_true['herd_counts']}"
            + (f"  ({', '.join(S['worst'][:8])}{'...' if len(S['worst']) > 8 else ''})" if S["worst"] else ""),
            f"- **pig_records routed as herd_counts** (a pig list filed as a counts snapshot, the pigs are lost): **{len(S['pigs_lost'])}** of {by_true['pig_records']}"
            + (f"  ({', '.join(S['pigs_lost'][:8])}{'...' if len(S['pigs_lost']) > 8 else ''})" if S["pigs_lost"] else ""),
            "", "## Routing confusion matrix (rows = truth, columns = chosen)", "",
            "| truth \\ chosen | herd_counts | pig_records | unsure | right |", "|---|---|---|---|---|"]
    for t in ROUTES:
        row = [S["matrix"][(t, c)] for c in ROUTES]
        out.append(f"| {t} | {row[0]} | {row[1]} | {row[2]} | {_pct(S['matrix'][(t, t)], by_true[t])} |")
    hn = [r for r in results if r.source == "negative"]
    out += ["", "## `unsure` handling", "",
            f"- hard negatives (truth unsure): sent to `unsure` {_pct(sum(r.route == 'unsure' for r in hn), len(hn))}; "
            f"sent anywhere else (a silent, confident error): {len(S['silent_neg'])}" + (f"  ({', '.join(S['silent_neg'])})" if S["silent_neg"] else ""),
            f"- good files (pig list or counts table) sent to `unsure` (safe, but a person has to look): {len(S['good_to_unsure'])}"
            + (f"  ({', '.join(S['good_to_unsure'][:8])}{'...' if len(S['good_to_unsure']) > 8 else ''})" if S["good_to_unsure"] else "")]
    by_src = defaultdict(list)
    for r in results:
        by_src[r.source].append(r)
    out += ["", "Route correct by kind of file:", "", "| kind | files | route correct |", "|---|---|---|"]
    for src in ("pig_corpus", "counts", "lookalike", "negative"):
        g = by_src.get(src, [])
        if g:
            out.append(f"| {src} | {len(g)} | {_pct(sum(r.true_route == r.route for r in g), len(g))} |")

    herd = [r for r in results if r.true_route == "herd_counts"]
    out += ["", "## Counts tables: reading the numbers", "",
            f"Files that truly are counts tables: {len(herd)}; routed to herd_counts with a layout: {sum(r.extracted for r in herd)}. "
            "Exactness is over ALL of them (a mis-routed file counts as wrong).", "",
            "| tier | files | route right | every class exact | farm name | as-of right | narrative passes |", "|---|---|---|---|---|---|---|"]
    tiers = sorted({r.tier for r in herd})
    for tier in tiers + ["all"]:
        g = herd if tier == "all" else [r for r in herd if r.tier == tier]
        out.append(f"| {tier} | {len(g)} | {_pct(sum(r.route == 'herd_counts' for r in g), len(g))} | {_pct(sum(r.closing_exact and not r.invented_classes for r in g), len(g))} | "
                   f"{_pct(sum(r.farm_ok for r in g), len(g))} | {_pct(sum(r.asof_ok for r in g), len(g))} | {_pct(sum(bool(r.narrative_ok) for r in g), len(g))} |")
    cls_ok, cls_have = Counter(), Counter()
    for r in herd:
        cls_have.update(r.truth_classes)
        for c, ok in r.class_ok.items():
            cls_ok[c] += ok
    out += ["", "Closing count exactly right, per class (over all counts files that have the class; an unread file counts as wrong):", "",
            "| class | exact / files with the class |", "|---|---|"]
    for c in CLASSES:
        if cls_have[c]:
            out.append(f"| {c} | {_pct(cls_ok[c], cls_have[c])} |")
    out.append("")
    inv = sum(bool(r.invented_classes) for r in herd)
    wrong = [r for r in herd if r.extracted and not (r.closing_exact and not r.invented_classes)]
    silent = [r for r in wrong if not r.problems]
    out.append(f"Files where the arm read a class the file does not have: {inv}.")
    out.append(f"Files read with wrong or missing counts: {len(wrong)}; of those, code said nothing (no `problems` note, a SILENT error): {len(silent)}"
               + (f" ({', '.join(r.id for r in silent[:8])})" if silent else "") + ".")

    dated = [r for r in herd if r.asof_kind == "date"]
    nodate = [r for r in herd if r.asof_kind == "no_date"]
    out += ["", "## As-of date", "",
            f"- date right after the simulated person confirmed day/month order: {_pct(sum(r.asof_ok for r in dated), len(dated))} of all counts files (a file not read counts as wrong)",
            f"- files with NO date, answered `needs a person` correctly: {_pct(sum(r.asof_ok for r in nodate), len(nodate))}",
            f"- confirmations the person had to make: {sum(r.confirmations for r in herd)} (not needed because the style was unambiguous: {sum(r.unneeded_confirmations for r in herd)})",
            f"- silent date errors (code said the date was fine, it was wrong): {sum(r.silent_date_error for r in herd)}"]

    ex = [r for r in herd]
    tp = sum(len(set(r.issues_expected) & set(r.issues_found)) for r in ex)
    fn = sum(len(set(r.issues_expected) - set(r.issues_found)) for r in ex)
    fp = sum(len(set(r.issues_found) - set(r.issues_expected)) for r in ex)
    by_kind: dict[str, list[int]] = defaultdict(lambda: [0, 0])
    for r in ex:
        for k in r.issues_expected:
            by_kind[k[0]][1] += 1
            by_kind[k[0]][0] += k in r.issues_found
    out += ["", "## Inconsistencies (injected: closing != opening+in-out-deaths-sales, Totals wrong, period not 7 days)", "",
            f"- found {tp} of {tp + fn} injected issues (recall {_pct(tp, tp + fn)}); reported {tp + fp} issues in all, {fp} not real (precision {_pct(tp, tp + fp)})"]
    for k, (a, b) in sorted(by_kind.items()):
        out.append(f"  - {k}: {a}/{b}")

    calls = sum(r.model_calls for r in results)
    out += ["", "## Model cost", ""]
    if calls == 0:
        out.append("No model used (free).")
    else:
        asked = sum(r.model_calls > 0 for r in results)
        out += [f"- model calls: {calls} (files asked: {asked} of {n}); calls saved against asking about every file: {n - asked} ({100 * (n - asked) / n:.0f}%)",
                f"- model time: {sum(r.seconds for r in results):.0f} s (mean {sum(r.seconds for r in results) / max(1, calls):.1f} s per call; cached replies keep their original time)",
                f"- tokens: {sum(r.prompt_tokens for r in results)} in, {sum(r.output_tokens for r in results)} out"]
    out += extra or []
    return "\n".join(out) + "\n"
