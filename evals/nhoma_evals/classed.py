"""The "classed" category: Ghana-style files with CLASSIFICATION columns (what a farm CALLS a pig).

Ghanaian farms identify pigs by age class (piglet, weaner, grower, finisher) and sex class (boar, sow, gilt,
barrow). These 24 files carry such columns in four layouts, so we can measure whether a proposer recognises the
columns, the class WORDS (including a farm's own, like "Sucker"), and what the importer then does with them:

    age      an age-class column only                       (a Sex column is present)
    gender   a sex-class column only                         (some files with a Sex column, some without)
    general  ONE column mixing both families, one class per row (a Sex column is present: an age word says nothing about sex)
    both     an age column AND a sex-class column            (some files with a Sex column, some without)

EVERYTHING IS DECIDED BY CODE from the generated pigs:
  * the age class of a pig = age_class(birth date, REFERENCE_DAY, THIS FILE'S cutoffs)   (classes.py; cutoffs vary per file)
  * the sex class of a pig = its role (sow / gilt / boar / barrow) from pigs.py
  * a few files deliberately CONTRADICT the birth date in some age cells: the importer should warn, not accept silently.

This category has its own random stream per file (`seed:classed-NNN`) and the generator code of the other three
categories is untouched, so the older 106 files stay identical byte for byte (tests/test_corpus.py proves it).

ASSUMPTIONS (all mine, change them here): the plan below, the header names (styles.py), 40% unseen headers, the
cutoff choices and farm words (class_words.py), 15% of age cells contradicting the birth date in those files.
"""
from __future__ import annotations

import random
from dataclasses import replace

from .class_words import CUTOFF_CHOICES, AGE_SYNONYMS, SEX_SYNONYMS, ClassSpec, derived_age_class, resolve_class, write_word
from .classes import AGE_CLASSES
from .pigs import REFERENCE_DAY, Pig
from .styles import UNSEEN_HEADERS, Style, _pick_header, random_style

N_CLASSED = 24
P_UNSEEN_CLASS_HEADER = 0.40       # ASSUMPTION: how often a farm names its class column something the baseline has not been taught
P_CONTRADICT = 0.15                # in a "contradicting" file, the share of age cells that disagree with the birth date
MAX_OFFSPRING_AGE = 300            # younger herds than the older categories (so piglets and weaners actually appear)

# (scenario, has a Sex column, some age cells contradict the birth date)  : file number 1..24 in this order
PLAN: list[tuple[str, bool, bool]] = (
    [("age", True, False)] * 4 + [("age", True, True)] * 2
    + [("gender", True, False)] * 3 + [("gender", False, False)] * 4
    + [("general", True, False)] * 4 + [("general", True, True)]
    + [("both", True, False), ("both", False, False), ("both", True, False), ("both", False, False), ("both", True, True), ("both", False, False)]
)
assert len(PLAN) == N_CLASSED

_ALL_UNSEEN = {h for headers in UNSEEN_HEADERS.values() for h in headers}


def make_classed_style(rng: random.Random, index: int) -> Style:
    """A Ghana-style file plus the class columns the plan asks for. Class cells are filled in by `attach_class_spec`."""
    scenario, has_sex, contradict = PLAN[index - 1]
    style = replace(random_style(rng, "ghana"), category="classed")
    columns, headers = list(style.columns), dict(style.headers)
    if not has_sex:
        columns.remove("sex")
        del headers["sex"]
    wanted = {"age": ["ageClassification"], "gender": ["genderClassification"], "general": ["classification"],
              "both": ["ageClassification", "genderClassification"]}[scenario]
    for f in wanted:
        headers[f], _ = _pick_header(rng, f, P_UNSEEN_CLASS_HEADER)
        columns.insert(rng.randint(1 if columns[0] == "tagId" else 0, len(columns)), f)
    style.columns, style.headers = columns, headers

    # labels for slicing the results: the old ones that still hold, plus the class ones
    tags = [t for t in style.tags if t not in ("unseen_headers",) and not t.startswith("sex:")]
    tags.append("sex:" + (style.sex_set if has_sex else "none"))
    if any(headers[c] in _ALL_UNSEEN for c in columns if not c.startswith("junk:") and c in headers):
        tags.append("unseen_headers")
    tags += [f"class:{scenario}"] + (["class:no_sex_column"] if not has_sex else []) + (["class:contradicts_dob"] if contradict else [])
    style.tags = tags
    return style


def attach_class_spec(rng: random.Random, style: Style, index: int, pigs: list[Pig]) -> None:
    """Decide every class cell of the file (and the truth about them) and store it on the style."""
    scenario, has_sex, contradict = PLAN[index - 1]
    cutoffs = rng.choice(CUTOFF_CHOICES)
    case = rng.choice(["title", "title", "lower", "upper", "mixed"])
    plural = rng.random() < 0.40
    farm_words = index % 3 == 0                       # 8 of the 24 files use a farm word or two (a different word for a class)

    # farm-specific words: 1-2 classes of the families this file shows get a word the importer has never heard
    synonyms: dict[str, str] = {}
    if farm_words:
        pool = {**({} if scenario == "gender" else AGE_SYNONYMS), **({} if scenario == "age" else SEX_SYNONYMS)}
        for cls in rng.sample(sorted(pool), k=min(2, len(pool))):
            synonyms[cls] = rng.choice(pool[cls])

    spec = ClassSpec(scenario=scenario, has_sex_column=has_sex, cutoffs=cutoffs, as_of=REFERENCE_DAY)
    jitter = random.Random(f"{index}:jitter")        # a private stream, so the choices above never depend on how many cells there are
    wrong_rows = set(rng.sample(range(len(pigs)), k=max(2, round(P_CONTRADICT * len(pigs))))) if contradict else set()

    for i, pig in enumerate(pigs):
        age = derived_age_class(pig.date_of_birth, spec)
        sex_cls = pig.role                             # sow / gilt / boar / barrow: the pig's own class
        claim = age
        if i in wrong_rows:
            claim = rng.choice([c for c in AGE_CLASSES if c != age])      # the file says something the birth date does not
        cells: dict[str, str] = {}
        shows_sex = False
        if scenario in ("age", "both"):
            cells["ageClassification"] = write_word(claim, plural, case, synonyms, jitter)
        if scenario in ("gender", "both"):
            cells["genderClassification"] = write_word(sex_cls, plural, case, synonyms, jitter)
            shows_sex = True
        if scenario == "general":                       # one class per row, either family
            shows_sex = jitter.random() < 0.5
            cells["classification"] = write_word(sex_cls if shows_sex else claim, plural, case, synonyms, jitter)
        spec.cells[pig.tag] = cells
        if shows_sex:
            spec.shows_sex_class.add(pig.tag)           # a Boar / Barrow cell tells the importer the pig's castrated answer

    # the farm's own words, as written (title case of the singular or plural form), mapped to their class
    for cls, word in synonyms.items():
        spec.class_values[(word + ("s" if plural else "")).capitalize()] = cls
    # how many age cells really disagree with the birth date (counted from the words, not assumed)
    for pig in pigs:
        text = spec.cells[pig.tag].get("ageClassification") or spec.cells[pig.tag].get("classification")
        if text is None:
            continue
        cls = resolve_class(text, spec.class_values)
        if cls in AGE_CLASSES and cls != derived_age_class(pig.date_of_birth, spec):
            spec.wrong_age_claims += 1

    style.class_spec = spec
    if farm_words:
        style.tags.append("class:farm_words")
    if plural:
        style.tags.append("class:plural")
    if case in ("lower", "upper", "mixed"):
        style.tags.append(f"class:case_{case}")
