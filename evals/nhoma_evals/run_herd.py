"""Command line for the herd-count comparison evaluation.

Run from the `evals/` folder:

    .venv/bin/python -m nhoma_evals.run_herd                    # all scenarios, all arms, printed
    .venv/bin/python -m nhoma_evals.run_herd --split dev        # tune on this one
    .venv/bin/python -m nhoma_evals.run_herd --save             # also write results/herd-compare.md (dev and test)
    .venv/bin/python -m nhoma_evals.run_herd --show file_typo-01   # one scenario, for debugging

`--show ID` prints one scenario's numbers and the findings of the compare arm.
No model, no network, no database.
"""
from __future__ import annotations

import argparse
from pathlib import Path

from .herd_grade import ARMS, ScenarioGrade, by_cause, grade_arm, summarize
from .herd_scenarios import DEFAULT_SEED, Scenario, build_scenarios
from .herd_compare import STALE_DAYS, TOLERANCE_FRACTION, TOLERANCE_PIGS

RESULTS_PATH = Path(__file__).resolve().parents[1] / "results" / "herd-compare.md"
ARM_ORDER = ("compare", "oracle", "trivial", "naive")


def _pct(x: float) -> str:
    return f"{100 * x:.0f}%"


def _arm_table(scenarios: list[Scenario]) -> tuple[list[str], dict[str, list[ScenarioGrade]]]:
    graded = {name: grade_arm(scenarios, ARMS[name]) for name in ARM_ORDER}
    rows = ["| arm | scenarios | recall | precision | kind recall | invented findings | false-confidence rate |",
            "|---|---|---|---|---|---|---|"]
    for name in ARM_ORDER:
        s = summarize(graded[name])
        rows.append(f"| {name} | {s.n} | {_pct(s.recall)} | {_pct(s.precision)} | {_pct(s.kind_recall)} | "
                    f"{s.invented} | {_pct(s.false_confidence)} ({s.findings} findings) |")
    return rows, graded


def _cause_table(grades: list[ScenarioGrade]) -> list[str]:
    rows = ["| true cause | n | recall | precision | kind recall | invented |", "|---|---|---|---|---|---|"]
    for cause, s in by_cause(grades).items():
        rows.append(f"| {cause} | {s.n} | {_pct(s.recall)} | {_pct(s.precision)} | {_pct(s.kind_recall)} | {s.invented} |")
    return rows


def _misses(scenarios: list[Scenario], grades: list[ScenarioGrade]) -> list[str]:
    by_id = {s.id: s for s in scenarios}
    out = []
    for g in grades:
        if g.right and not g.wrong and g.kinds_ok and not g.invented:
            continue
        flags = [n for n, bad in (("missed a required code", not g.right), ("wrong recommendation", g.wrong),
                                  ("missed a kind", not g.kinds_ok), ("invented finding", bool(g.invented))) if bad]
        out.append(f"- `{g.id}` ({', '.join(flags)}): {by_id[g.id].note}. Lead codes: {', '.join(g.leads)}; kinds: {', '.join(g.kinds)}")
    return out or ["- none"]


def build_report(scenarios: list[Scenario], splits: tuple[str, ...]) -> str:
    L = ["# Herd-count comparison: results", "",
         f"Synthetic scenarios (seed {DEFAULT_SEED}), {len(scenarios)} in all, split 70/30 by a hash of the id. "
         "No model and no database: the arm is `herd_compare.compare`. See `evals/README_herd.md` for definitions and assumptions.", "",
         f"Settings in force: tolerance = max({TOLERANCE_PIGS} pig, {int(TOLERANCE_FRACTION * 100)}% of the larger number); "
         f"stale after {STALE_DAYS} days; placeholder age cutoffs in the app are per scenario (the farm's own may differ).", ""]
    for split in splits:
        subset = [s for s in scenarios if split == "all" or s.split == split]
        table, graded = _arm_table(subset)
        L += [f"## {split.capitalize()} split ({len(subset)} scenarios)", "", *table, "",
              "Per true cause, `compare` arm:", "", *_cause_table(graded["compare"]), "",
              "Scenarios where `compare` did not fully pass:", "", *_misses(subset, graded["compare"]), ""]
    L += ["## How to read this", "",
          "- Process: the rules in `herd_compare.py` were written and unit-tested first; the dev split was run once and already "
          "passed, so nothing was tuned on dev. The test split was first run when this file was first saved. "
          "A perfect score on synthetic scenarios built to show their cause is weak evidence: expect real files to be harder.",
          "- recall: the required recommendation appeared (as the lead or as an alternative).",
          "- precision: no wrong recommendation appeared (a lead outside the allowed leads, or any code outside the allowed codes).",
          "- Some causes cannot be told apart from the numbers alone (a typo looks like new pigs). Their allowed leads include "
          "that ambiguity, so a pass there means the right check was OFFERED, not that the cause was identified.",
          "- invented findings: a finding about a class whose file number equals the app's. Must be 0.",
          "- false-confidence rate: a finding whose sentence claims one cause as fact. Must be 0 for `compare` and `oracle` by construction; "
          "`naive` shows the metric works.",
          "- The scenarios are synthetic and were written by the same author as the rules; the numbers show the logic is "
          "consistent with its own assumptions, not that real farms behave this way.", ""]
    return "\n".join(L)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="nhoma_evals.run_herd", description=__doc__,
                                 formatter_class=argparse.RawTextHelpFormatter)
    ap.add_argument("--seed", type=int, default=DEFAULT_SEED)
    ap.add_argument("--split", choices=["all", "dev", "test"], default="all")
    ap.add_argument("--save", action="store_true", help="write evals/results/herd-compare.md with dev and test")
    ap.add_argument("--show", metavar="ID", help="print one scenario and the compare arm's findings")
    args = ap.parse_args(argv)

    scenarios = build_scenarios(args.seed)
    if args.show:
        sc = next(s for s in scenarios if s.id == args.show)
        print(f"{sc.id} [{sc.split}] {sc.note}\nas_of {sc.as_of}  app cutoffs {sc.cutoffs}  farm cutoffs {sc.farm_cutoffs}")
        print(f"file {sc.file_counts} total {sc.file_total}\napp  {sc.db_counts}")
        for f in ARMS["compare"](sc):
            print(f"- {f.kind} {f.cls} lead={f.recommendation} alt={f.alternatives} sev={f.severity}\n  {f.text}")
        return 0
    if args.save:
        text = build_report(scenarios, ("dev", "test"))
        RESULTS_PATH.parent.mkdir(parents=True, exist_ok=True)
        RESULTS_PATH.write_text(text)
        print(text)
        print(f"saved to {RESULTS_PATH}")
        return 0
    print(build_report(scenarios, (args.split,)))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
