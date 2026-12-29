"""OPTIONAL arm: the local model WRITES the one-sentence summary, and `check_narrative_full` grades it.

The input is the snapshot read by CODE from the true layout (so this isolates the writing step). The model is given the
numbers and the date as JSON and asked for one sentence. Anything it gets wrong (a number not in the snapshot, a date not
the as-of date, a count attached to the wrong class) is a violation. The deterministic `build_narrative` is the reference:
it passes by construction. Production would use the deterministic sentence; this arm measures whether a small model could
be trusted to word it, and whether the checker catches it when it cannot.
"""
from __future__ import annotations

import json

from .counts_classes import CLASSES
from .counts_dates import format_long
from .counts_extract import extract, read_grid
from .narrative import build_narrative, check_narrative_full
from .qwen import OllamaClient

SYSTEM = """You write one short plain-English sentence summarising a pig farm's herd from a table of counts.
Use ONLY the numbers and the date given in the JSON. Do not add, total, round or estimate any number. Attach each number to its own class.
Start with "This farm as of <date>" if a date is given, and mention that the numbers come from a recent CSV import. One sentence, no lists, no extra commentary."""
SCHEMA = {"type": "object", "properties": {"sentence": {"type": "string"}}, "required": ["sentence"], "additionalProperties": False}


def run_narrative_eval(items, split: str, model: str = "qwen3.5:4b") -> str:
    client = OllamaClient(model)
    rows, passed, ref_passed, secs, toks = [], 0, 0, 0.0, 0
    herd = [it for it in items if it.route == "herd_counts"]
    for it in herd:
        t = it.truth
        snap = extract(read_grid(it.data), t["layout"], t["date"]["order"])
        payload = {"as_of": format_long(snap.as_of) if snap.as_of else None,
                   "counts": {c: snap.closing[c] for c in CLASSES if c in snap.closing}}
        msgs = [{"role": "system", "content": SYSTEM}, {"role": "user", "content": json.dumps(payload) + "\n\nAnswer with the JSON."}]
        reply = client.chat(msgs, SCHEMA)
        secs += reply.seconds
        toks += reply.output_tokens
        try:
            text = json.loads(reply.text)["sentence"]
        except (ValueError, KeyError, TypeError):
            text = ""
        bad = check_narrative_full(text, snap) if text else ["no sentence"]
        passed += not bad
        ref_passed += not check_narrative_full(build_narrative(snap), snap)
        rows.append((it.id, bad, text))
    n = len(herd)
    out = [f"# Narrative: model-written sentences, split `{split}`", "",
           f"- deterministic sentence passes the checker: {ref_passed}/{n}",
           f"- `{model}` sentence passes the checker: {passed}/{n}; model time {secs:.0f} s, {toks} output tokens", ""]
    for i, bad, text in rows:
        if bad:
            out.append(f"- {i}: {'; '.join(bad)}  <- {text!r}")
    return "\n".join(out) + "\n"
