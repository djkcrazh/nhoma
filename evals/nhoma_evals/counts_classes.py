"""The class vocabulary for HERD COUNT tables, and the word list the rule-based router uses to recognise it.

The eight canonical classes mirror `classes.py` (Agent A's file, not in this branch yet):

    AGE classes   piglet, weaner, grower, finisher
    SEX classes   boar, sow, gilt, barrow

They are copied here (a test checks the two lists agree once both files exist) so this work does not edit or
depend on a file another branch is adding.

Two extra labels exist only inside a counts table: "total" (the Totals row/column) and "other" (anything else:
a notes column, a subtitle...). They are never a class of pig.

THE WORD TABLE (`LEXICON`) is MY GUESS at what a Ghanaian farm calls things. It is deliberately NOT complete:
the corpus labels some rows with farm-specific words (Suckers, Porkers, Baconers, Fatteners, Nursery pigs) that
are missing here on purpose, so the model arm has something the free rules cannot do. Do not "fix" the table to
close that gap before reading README_counts.md.
"""
from __future__ import annotations

import re

AGE_CLASSES = ("piglet", "weaner", "grower", "finisher")
SEX_CLASSES = ("boar", "sow", "gilt", "barrow")
CLASSES = SEX_CLASSES + AGE_CLASSES            # the order a sentence lists them in: breeding stock first, then by age
TOTAL = "total"
OTHER = "other"
LABEL_VALUES = CLASSES + (TOTAL, OTHER)        # what a row/column label can be mapped to

# singular word -> class.  Matching is done on lower-case letters-only words with a trailing "s" removed.
LEXICON: dict[str, str] = {
    "piglet": "piglet", "suckling": "piglet",
    "weaner": "weaner",
    "grower": "grower", "growing": "grower",
    "finisher": "finisher", "finishing": "finisher",
    "boar": "boar",
    "sow": "sow",
    "gilt": "gilt",
    "barrow": "barrow",
}
TOTAL_WORDS = {"total", "totals", "grand", "sum"}
# words that carry no class information ("Weaner pigs", "Breeding sows", "Sow (in-pig)")
FILLER = {"pig", "pigs", "stock", "breeding", "in", "pig", "young", "stud", "post", "weaning", "on", "farm", "the", "of", "and", "no", "number", "count", "head"}


def _words(label: str) -> list[str]:
    out = []
    for w in re.findall(r"[A-Za-z]+", label.lower()):
        out.append(w[:-1] if len(w) > 3 and w.endswith("s") and not w.endswith("ss") else w)
    return out


def class_of_label(label: str) -> str | None:
    """The class a row/column label names according to the word table, "total" for a totals label, or None.

    Several different classes in one label ("Sows & Gilts") give None: that is not one class.
    """
    words = _words(label)
    if not words:
        return None
    if any(w in TOTAL_WORDS or w == "total" for w in words):
        return TOTAL
    found = {LEXICON[w] for w in words if w in LEXICON}
    return next(iter(found)) if len(found) == 1 else None


# ---- plural/singular for sentences ----------------------------------------------------------
PLURAL = {"boar": "boars", "sow": "sows", "gilt": "gilts", "barrow": "barrows",
          "piglet": "piglets", "weaner": "weaners", "grower": "growers", "finisher": "finishers"}


def noun(cls: str, n: int) -> str:
    return cls if n == 1 else PLURAL[cls]
