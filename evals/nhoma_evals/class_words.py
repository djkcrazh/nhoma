"""The WORDS for the eight classes, in Python: what the importer's built-in table understands, how a test
file writes them, and what a ClassSpec (the truth about one file's class columns) holds.

`classes.py` (owner-supplied) holds the vocabulary itself: AGE_CLASSES, SEX_CLASSES, AgeCutoffs, age_class().
This file adds the part the importer has in TypeScript (`src/lib/import/classes.ts`): which WORDS mean which
class. A test (tests/test_class_words.py) asks the real TypeScript importer through the bridge and checks the
two tables agree, so this Python copy cannot silently drift.
"""
from __future__ import annotations

import datetime
from dataclasses import dataclass, field

from .classes import AGE_CLASSES, ALL_CLASSES, SEX_CLASSES, AgeCutoffs, age_class, family_of

# ---------------------------------------------------------------------------------------------
# 1. WHAT THE IMPORTER ALREADY UNDERSTANDS (mirror of BUILTIN_CLASS_WORDS in classes.ts)
# ---------------------------------------------------------------------------------------------
BUILTIN_WORDS: dict[str, str] = {w: c for c in ALL_CLASSES for w in (c, c + "s")}


def normalize_word(raw: str) -> str:
    """Lower-case, trim, squeeze inner spaces: the importer compares class words this way."""
    return " ".join(raw.lower().split())


def builtin_class(raw: str) -> str | None:
    return BUILTIN_WORDS.get(normalize_word(raw))


def resolve_class(raw: str, class_values: dict | None = None) -> str | None:
    """What the importer would make of a class word: the built-in words first, then the file's own table."""
    hit = builtin_class(raw)
    if hit:
        return hit
    table = {normalize_word(k): v for k, v in (class_values or {}).items()}
    return table.get(normalize_word(raw))


# ---------------------------------------------------------------------------------------------
# 2. FARM-SPECIFIC WORDS used by some corpus files (ASSUMPTION: examples the owner gave, plus a few more I made up)
# ---------------------------------------------------------------------------------------------
# The prompt of the model arms does NOT contain these words (that would leak the answer key).
AGE_SYNONYMS: dict[str, list[str]] = {"piglet": ["Sucker"], "weaner": ["Weanling"], "finisher": ["Porker", "Baconer"]}
SEX_SYNONYMS: dict[str, list[str]] = {"barrow": ["Stag"], "gilt": ["Maiden"], "boar": ["Stud"]}
# "Hog" is deliberately NOT here: the older prompt already tells the model that Hog means male (the stress files use it
# for sex), which would make a class test of it a giveaway.

# Age cutoffs a farm may choose (days at which a pig becomes a weaner / grower / finisher). ASSUMPTION: invented
# but plausible values; the default set 56/112/168 is one of them.
CUTOFF_CHOICES = [
    AgeCutoffs(42, 84, 140), AgeCutoffs(56, 112, 168), AgeCutoffs(35, 91, 154),
    AgeCutoffs(28, 70, 140), AgeCutoffs(60, 120, 180), AgeCutoffs(49, 105, 175),
]


def cutoffs_to_json(c: AgeCutoffs) -> dict:
    return {"weanerFrom": c.weaner_from, "growerFrom": c.grower_from, "finisherFrom": c.finisher_from}


def cutoffs_from_json(d: dict) -> AgeCutoffs:
    return AgeCutoffs(d["weanerFrom"], d["growerFrom"], d["finisherFrom"])


def write_word(cls: str, plural: bool, case: str, synonyms: dict[str, str], jitter=None) -> str:
    """The text a farm writes for a class. `case` is title / lower / upper / mixed (mixed picks one per cell with `jitter`)."""
    base = synonyms.get(cls, cls)
    if plural:
        base += "s"
    if case == "mixed":
        case = jitter.choice(["title", "lower", "upper"])
    return {"title": base.capitalize(), "lower": base.lower(), "upper": base.upper()}[case]


# ---------------------------------------------------------------------------------------------
# 3. THE TRUTH ABOUT ONE FILE'S CLASS COLUMNS
# ---------------------------------------------------------------------------------------------
@dataclass
class ClassSpec:
    """Everything the corpus knows about the class columns of one file. Built by code from the pigs."""

    scenario: str                                   # "age" | "gender" | "general" | "both"
    has_sex_column: bool
    cutoffs: AgeCutoffs                             # THIS farm's age cutoffs
    as_of: datetime.date                            # the day ages are measured on
    cells: dict[str, dict[str, str]] = field(default_factory=dict)   # tag -> {class field: text written in the file}
    class_values: dict[str, str] = field(default_factory=dict)       # farm words used (as written, title case) -> class
    shows_sex_class: set[str] = field(default_factory=set)           # tags whose row names a sex class (so castrated is derivable)
    wrong_age_claims: int = 0                       # age cells that disagree with the birth date

    def words(self) -> dict[str, str]:
        """Every distinct word written in a class column -> the class it means (judged by the importer's rules)."""
        out: dict[str, str] = {}
        for row in self.cells.values():
            for text in row.values():
                cls = resolve_class(text, self.class_values)
                assert cls is not None, text
                out[text] = cls
        return dict(sorted(out.items()))

    def to_json(self) -> dict:
        return {
            "scenario": self.scenario, "has_sex_column": self.has_sex_column,
            "cutoffs": cutoffs_to_json(self.cutoffs), "as_of": self.as_of.isoformat(),
            "class_values": self.class_values, "words": self.words(), "wrong_age_claims": self.wrong_age_claims,
        }


def derived_age_class(dob: datetime.date, spec: ClassSpec) -> str:
    return age_class(dob, spec.as_of, spec.cutoffs)


__all__ = ["AGE_CLASSES", "SEX_CLASSES", "ALL_CLASSES", "family_of", "BUILTIN_WORDS", "builtin_class", "resolve_class",
           "ClassSpec", "write_word", "CUTOFF_CHOICES", "cutoffs_to_json", "cutoffs_from_json", "derived_age_class"]
