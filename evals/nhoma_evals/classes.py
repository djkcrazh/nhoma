"""The class vocabulary shared by every part of the evals: what a pig can be CALLED on a Ghanaian farm.

Two families (from the owner, 2026-12-29):

    AGE classes     piglet -> weaner -> grower -> finisher      (young to old; the CUTOFFS are decided by each farm)
    SEX classes     boar, sow, gilt, barrow                      (how Ghanaian farms use them, confirmed by the owner:
                                                                  boar = entire (uncastrated) male, sow = a female that has
                                                                  farrowed, gilt = a young female not yet bred,
                                                                  barrow = a castrated male)

A "classification" column may hold either family, so its values must be sorted into the right one.

Age class is DERIVED from the birth date and the farm's cutoffs; it is never a stored fact about a pig. A class
written in a file is therefore a CLAIM that can be checked against the birth date.
"""
from __future__ import annotations

import datetime
from dataclasses import dataclass

AGE_CLASSES = ("piglet", "weaner", "grower", "finisher")       # young to old
SEX_CLASSES = ("boar", "sow", "gilt", "barrow")
ALL_CLASSES = AGE_CLASSES + SEX_CLASSES

# What a sex class implies about the pig (None = the class says nothing about it).
SEX_CLASS_IMPLIES = {
    "boar": {"sex": "MALE", "castrated": False},
    "barrow": {"sex": "MALE", "castrated": True},
    "sow": {"sex": "FEMALE", "castrated": None},
    "gilt": {"sex": "FEMALE", "castrated": None},
}


def family_of(cls: str) -> str:
    """'age' or 'sex' for a canonical class name. Raises KeyError for anything else."""
    if cls in AGE_CLASSES:
        return "age"
    if cls in SEX_CLASSES:
        return "sex"
    raise KeyError(cls)


@dataclass(frozen=True)
class AgeCutoffs:
    """Days of age at which a pig MOVES UP a class. Each farm chooses its own.

    piglet: 0 .. weaner_from-1 days   weaner: weaner_from .. grower_from-1   grower: grower_from .. finisher_from-1
    finisher: finisher_from onwards.

    DEFAULTS ARE AN ASSUMPTION (8 / 16 / 24 weeks), a placeholder until a real Ghanaian farm gives its numbers.
    """

    weaner_from: int = 56
    grower_from: int = 112
    finisher_from: int = 168

    def __post_init__(self):
        if not 0 < self.weaner_from < self.grower_from < self.finisher_from:
            raise ValueError("cutoffs must be increasing positive numbers of days")


DEFAULT_CUTOFFS = AgeCutoffs()


def age_class(date_of_birth: datetime.date, as_of: datetime.date, cutoffs: AgeCutoffs = DEFAULT_CUTOFFS) -> str:
    """The age class of a pig on `as_of`. A pig not yet born on that day is an error, not a piglet."""
    days = (as_of - date_of_birth).days
    if days < 0:
        raise ValueError("pig was not born yet on the as-of date")
    if days < cutoffs.weaner_from:
        return "piglet"
    if days < cutoffs.grower_from:
        return "weaner"
    if days < cutoffs.finisher_from:
        return "grower"
    return "finisher"
