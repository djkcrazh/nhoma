"""Command line for the routing + herd-counts evaluation (separate from `run.py`).

Run from the `evals/` folder:

    .venv/bin/python -m nhoma_evals.run_counts build                       # regenerate evals/corpus_counts/
    .venv/bin/python -m nhoma_evals.run_counts eval --arm oracle           # sanity: must be 100%
    .venv/bin/python -m nhoma_evals.run_counts eval --arm always_pig       # sanity: must score badly
    .venv/bin/python -m nhoma_evals.run_counts eval --arm rules --split dev --save
    .venv/bin/python -m nhoma_evals.run_counts eval --arm qwen --split dev --save      # needs Ollama + qwen3.5:4b
    .venv/bin/python -m nhoma_evals.run_counts eval --arm hybrid --split dev --save    # reuses cached qwen answers
    .venv/bin/python -m nhoma_evals.run_counts narrative --split dev --save            # model-written sentences, graded

`--tag v1` adds a suffix to the saved report name (use it to keep the first prompt's report next to the revised one).
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
from pathlib import Path

from .bridge import run_batched
from .counts_arms import ARMS
from .counts_corpus import DEFAULT_DIR, SEED, RoutingItem, build_counts_corpus, routing_items, write_counts_corpus
from .counts_extract import read_grid
from .counts_grade import FileResult, format_report, grade_file, tier_of

EVALS = Path(__file__).resolve().parents[1]
RESULTS_DIR = EVALS / "results"
RUNS_DIR = EVALS / "runs"
HINT_CACHE = RUNS_DIR / "counts-hints.json"


def pig_hints(items: list[RoutingItem]) -> dict[str, dict]:
    """What the importer's own `suggest` op finds in each file (read as an ordinary pig list): which of
    tagId / sex / dateOfBirth / breed it could map. Cached on disk by file hash; needs Node only the first time."""
    cache = json.loads(HINT_CACHE.read_text()) if HINT_CACHE.exists() else {}
    keyed = {it.id: hashlib.sha256(it.data).hexdigest() for it in items}
    todo = [it for it in items if keyed[it.id] not in cache]
    if todo:
        reads = run_batched([{"id": it.id, "op": "read", "bytesHex": it.data.hex()} for it in todo])
        ops = [{"id": i, "op": "suggest", "headers": r["headers"], "records": r["records"]} for i, r in reads.items() if "error" not in r]
        sugg = run_batched(ops)
        for it in todo:
            s = sugg.get(it.id)
            fields = s["mapping"]["fields"] if s and "mapping" in s else {}
            cache[keyed[it.id]] = {k: bool(fields.get(k, {}).get("source")) for k in ("tagId", "sex", "dateOfBirth", "breed")}
        RUNS_DIR.mkdir(exist_ok=True)
        HINT_CACHE.write_text(json.dumps(cache))
    return {it.id: cache[keyed[it.id]] for it in items}


def load_items(split: str) -> list[RoutingItem]:
    if not (DEFAULT_DIR / "manifest.json").exists():
        write_counts_corpus(build_counts_corpus(), DEFAULT_DIR, SEED)
    items = routing_items()
    return items if split == "all" else [i for i in items if i.split == split]


def evaluate(arm, items: list[RoutingItem]) -> tuple[list[FileResult], dict]:
    grids = {it.id: read_grid(it.data) for it in items}
    hints = pig_hints(items)
    decisions = arm.decide(items, grids, hints)
    results = [grade_file(it, grids[it.id], decisions[it.id], tier_of(it)) for it in items]
    return results, decisions


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="nhoma_evals.run_counts", description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    sub = p.add_subparsers(dest="command", required=True)
    sub.add_parser("build")
    e = sub.add_parser("eval")
    e.add_argument("--arm", choices=sorted(ARMS), required=True)
    e.add_argument("--split", choices=["all", "dev", "test"], default="all")
    e.add_argument("--save", action="store_true")
    e.add_argument("--tag", default="")
    nv = sub.add_parser("narrative")
    nv.add_argument("--split", choices=["all", "dev", "test"], default="dev")
    nv.add_argument("--save", action="store_true")
    nv.add_argument("--tag", default="")
    a = p.parse_args(argv)

    if a.command == "build":
        cases = build_counts_corpus()
        write_counts_corpus(cases, DEFAULT_DIR, SEED)
        print(f"wrote {len(cases)} files to {DEFAULT_DIR}")
        return 0

    items = load_items(a.split)
    if a.command == "narrative":
        from .counts_narrative_arm import run_narrative_eval
        text = run_narrative_eval(items, a.split)
        print(text)
        if a.save:
            RESULTS_DIR.mkdir(exist_ok=True)
            (RESULTS_DIR / f"counts-narrative-{a.split}{('-' + a.tag) if a.tag else ''}.md").write_text(text, encoding="utf-8")
        return 0

    arm = ARMS[a.arm]()
    results, decisions = evaluate(arm, items)
    extra = []
    rep = [d for d in decisions.values() if any(x.startswith("repair:") for x in d.reasons)]
    herd_model = [d for d in decisions.values() if d.route == "herd_counts" and d.model_calls]
    if herd_model:
        kinds = {}
        for d in rep:
            for x in dict.fromkeys(x for x in d.reasons if x.startswith("repair:")):
                kinds[x[8:]] = kinds.get(x[8:], 0) + 1
        extra = ["", "## What code had to repair in the model's layouts", "",
                 f"{len(rep)} of the {len(herd_model)} herd_counts answers from the model needed at least one code repair (`normalise_layout`):", ""]
        extra += [f"- {k}: {v}" for k, v in sorted(kinds.items(), key=lambda kv: -kv[1])]
    report = format_report(arm.name, a.split, results, extra)
    print(report)
    RUNS_DIR.mkdir(exist_ok=True)
    (RUNS_DIR / f"counts-{arm.name}-{a.split}.json").write_text(json.dumps(
        {i: {"route": d.route, "confidence": d.confidence, "reasons": d.reasons, "layout": d.layout, "source": d.source} for i, d in decisions.items()}, indent=1, default=str))
    if a.save:
        RESULTS_DIR.mkdir(exist_ok=True)
        path = RESULTS_DIR / f"counts-{arm.name}-{a.split}{('-' + a.tag) if a.tag else ''}.md"
        path.write_text(report, encoding="utf-8")
        print(f"saved {path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
