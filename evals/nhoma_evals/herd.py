"""A plain-data model of a farm's herd, and the count of each class the app would show on a date.

This file has NO database and NO language model: pigs are small frozen dataclasses, and the counting
rule is one pure function (`db_counts`). It is the "what does the app say?" half of the herd-count
comparison (`herd_compare.py`); the "what does the farm's file say?" half is a dated snapshot.

THE PARTITION DECISION (read this before trusting any number)
=============================================================
A farm's weekly stock return splits the WHOLE herd into six rows: Boars, Sows (the breeding stock) and
Piglets, Weaners, Growers, Finishers (everything else, by age). So every alive pig must land in exactly
one row. The database does not store a "class" (age class is derived from the birth date, see
`classes.py`), so the app's count of a row is DERIVED from `Pig` columns. The rules below are the
assumptions the derivation rests on; each is a guess the owner should confirm (see README_herd.md):

1. ALIVE ON THE AS-OF DATE. A pig counts on date D when it was born on or before D and none of
   `sold_on`, `died_on`, `deleted_on` is on or before D (a pig sold on D is gone at the end of D),
   and it is not `inactive`. `inactive` mirrors the app's status INACTIVE, which carries NO date, so an
   inactive pig is left out whatever the as-of date (a risk for old snapshots).
   `status` (SOLD/DEAD) is NOT used: only the dated columns soldAt/diedAt/deletedAt are, because only
   they can be placed on a date.
2. SOW (default partition) = an alive FEMALE that has farrowed on or before D (its first litter is
   dated on or before D), whatever the `breeding_stock` flag says; OR an alive female flagged
   `breeding_stock` that has not farrowed yet (a gilt kept for breeding is counted in the breeding
   herd, as a stock return usually does). A female not flagged and not farrowed is counted by age.
3. BOAR = an alive MALE flagged `breeding_stock` and not castrated. An uncastrated male that is NOT
   flagged as breeding stock is a young male and is counted by age (the owner's sex-class definition
   "boar = entire male" would otherwise put every young entire male in the Boars row; a stock return
   does not). `castrated` unknown (None) counts as not castrated.
4. EVERY OTHER pig is counted by AGE CLASS from its birth date with the farm's cutoffs
   (piglet < weaner < grower < finisher). Castrated males (barrows) and non-breeding females (gilts
   not kept for breeding) are therefore inside the age rows.
5. OPTION `with_sex_classes=True`, for files that have GILT and BARROW rows. Then the sex rows take
   precedence over the age rows, so that each pig is still counted exactly once:
       sow     = alive female that has farrowed
       gilt    = alive female flagged breeding_stock that has not farrowed
       boar    = alive uncastrated male flagged breeding_stock
       barrow  = alive castrated male (any age, not already a boar), so young castrated males leave the age rows
   and the age rows hold what is left. Whether a real farm's age rows exclude its barrows and gilts is
   an OPEN QUESTION for the owner.
6. `ready_for_crossing` is NOT used (it is a manual eligibility flag, not a class).

`db_counts` always returns every row of its partition, zeros included, so "the app has none" is a fact
and not a missing key.
"""
from __future__ import annotations

import datetime
import math
import random
from dataclasses import dataclass, replace

from .classes import AGE_CLASSES, AgeCutoffs, age_class

DEFAULT_PARTITION = ("boar", "sow", "piglet", "weaner", "grower", "finisher")
SEX_PARTITION = ("boar", "sow", "gilt", "barrow", "piglet", "weaner", "grower", "finisher")
BREEDING_CLASSES = ("boar", "sow", "gilt")


@dataclass(frozen=True)
class FarmPig:
    """One pig, with only the columns that matter for counting (names follow prisma `Pig`)."""

    id: str
    sex: str                                          # "MALE" | "FEMALE"
    date_of_birth: datetime.date
    castrated: bool | None = None                     # males only; None = unknown or female
    breeding_stock: bool = False
    first_farrowed_on: datetime.date | None = None    # date of the first litter (a mother of a litter)
    ready_for_crossing: bool = False                  # carried for completeness; not used for counting
    sold_on: datetime.date | None = None              # prisma soldAt
    died_on: datetime.date | None = None              # prisma diedAt
    deleted_on: datetime.date | None = None           # prisma deletedAt (soft delete)
    inactive: bool = False                            # status INACTIVE (has no date in the schema)

    def has_farrowed(self, as_of: datetime.date) -> bool:
        return self.first_farrowed_on is not None and self.first_farrowed_on <= as_of


def alive_on(pig: FarmPig, as_of: datetime.date) -> bool:
    """Rule 1: born by the date, and not sold, dead or deleted by the date (inactive pigs never count)."""
    if pig.date_of_birth > as_of or pig.inactive:
        return False
    for gone in (pig.sold_on, pig.died_on, pig.deleted_on):
        if gone is not None and gone <= as_of:
            return False
    return True


def class_of(pig: FarmPig, as_of: datetime.date, cutoffs: AgeCutoffs, with_sex_classes: bool = False) -> str:
    """The row of the stock return this ALIVE pig is counted in (rules 2 to 5)."""
    if pig.sex == "FEMALE":
        if pig.has_farrowed(as_of):
            return "sow"
        if pig.breeding_stock:
            return "gilt" if with_sex_classes else "sow"
    elif pig.sex == "MALE":
        if pig.breeding_stock and pig.castrated is not True:
            return "boar"
        if with_sex_classes and pig.castrated is True:
            return "barrow"
    else:
        raise ValueError(f"sex must be MALE or FEMALE, got {pig.sex!r}")
    return age_class(pig.date_of_birth, as_of, cutoffs)


def db_counts(
    pigs: list[FarmPig],
    as_of: datetime.date,
    cutoffs: AgeCutoffs,
    with_sex_classes: bool = False,
) -> dict[str, int]:
    """Canonical class -> number of alive pigs on `as_of`. Every row of the partition is present."""
    rows = SEX_PARTITION if with_sex_classes else DEFAULT_PARTITION
    counts = {c: 0 for c in rows}
    for pig in pigs:
        if alive_on(pig, as_of):
            counts[class_of(pig, as_of, cutoffs, with_sex_classes)] += 1
    return counts


# --------------------------------------------------------------------------------------------------
# A seeded builder of realistic synthetic herds
# --------------------------------------------------------------------------------------------------

def random_cutoffs(rng: random.Random) -> AgeCutoffs:
    """A farm's own cutoffs: near the 56/112/168 placeholder but not the same for every farm."""
    weaner = rng.randint(35, 70)
    grower = weaner + rng.randint(40, 70)
    finisher = grower + rng.randint(40, 70)
    return AgeCutoffs(weaner, grower, finisher)


def random_size(rng: random.Random) -> int:
    """Alive herd size, 20 to 400, spread evenly on a log scale (many small farms, a few large)."""
    return int(round(math.exp(rng.uniform(math.log(20), math.log(400)))))


def make_herd(rng: random.Random, size: int, as_of: datetime.date, prefix: str = "p") -> list[FarmPig]:
    """A herd whose alive count on `as_of` is exactly `size`, plus pigs that must NOT be counted.

    Alive on `as_of`: breeding sows (farrowed), a few breeding gilts, boars, and young stock aged 0 to
    260 days (males mostly castrated after three weeks). Not alive on `as_of` (they test the filter):
    pigs sold or dead before it, pigs deleted before it, pigs born after it. Also pigs that are alive
    on `as_of` but leave LATER (sold or dead after it), which must still be counted.
    """
    pigs: list[FarmPig] = []
    n = 0

    def new_id() -> str:
        nonlocal n
        n += 1
        return f"{prefix}{n:04d}"

    def days_ago(d: int) -> datetime.date:
        return as_of - datetime.timedelta(days=d)

    n_sows = max(2, round(size * rng.uniform(0.08, 0.16)))
    n_boars = max(1, round(n_sows / rng.uniform(8, 15)))
    n_gilts = round(n_sows * rng.uniform(0.0, 0.25))
    n_young = max(0, size - n_sows - n_boars - n_gilts)

    for _ in range(n_sows):
        age = rng.randint(330, 1500)
        first = min(as_of, days_ago(age) + datetime.timedelta(days=rng.randint(330, 420)))
        pigs.append(FarmPig(new_id(), "FEMALE", days_ago(age), breeding_stock=True, first_farrowed_on=first,
                            ready_for_crossing=rng.random() < 0.3))
    for _ in range(n_boars):
        pigs.append(FarmPig(new_id(), "MALE", days_ago(rng.randint(300, 1200)), castrated=False, breeding_stock=True))
    for _ in range(n_gilts):
        pigs.append(FarmPig(new_id(), "FEMALE", days_ago(rng.randint(200, 330)), breeding_stock=True,
                            ready_for_crossing=rng.random() < 0.4))

    def young_pig(age: int, **extra) -> FarmPig:
        male = rng.random() < 0.5
        castrated = (rng.random() < 0.85 if age >= 21 else False) if male else None
        return FarmPig(new_id(), "MALE" if male else "FEMALE", days_ago(age), castrated=castrated, **extra)

    for _ in range(n_young):
        age = rng.randint(0, 260)
        later = {}
        if age > 150 and rng.random() < 0.3:                 # will be sold after the as-of date
            later = {"sold_on": as_of + datetime.timedelta(days=rng.randint(1, 40))}
        elif rng.random() < 0.03:                            # will die after the as-of date
            later = {"died_on": as_of + datetime.timedelta(days=rng.randint(1, 40))}
        pigs.append(young_pig(age, **later))

    # Not alive on the as-of date.
    for _ in range(round(size * rng.uniform(0.05, 0.25))):   # sold before: finishers
        age = rng.randint(170, 300)
        pigs.append(young_pig(age, sold_on=days_ago(rng.randint(0, min(age, 120)))))
    for _ in range(round(size * rng.uniform(0.02, 0.12))):   # died before: mostly young
        age = rng.randint(3, 140)
        pigs.append(young_pig(age, died_on=days_ago(rng.randint(0, age))))
    for _ in range(rng.randint(0, 3)):                       # entered by mistake, deleted before
        age = rng.randint(10, 200)
        pigs.append(young_pig(age, deleted_on=days_ago(rng.randint(0, age))))
    for _ in range(rng.randint(0, max(1, size // 20))):      # born after the as-of date
        pigs.append(replace(young_pig(0), date_of_birth=as_of + datetime.timedelta(days=rng.randint(1, 30))))
    return pigs


def replace_pig(pigs: list[FarmPig], changed: dict[str, FarmPig]) -> list[FarmPig]:
    """A copy of the herd where the pigs named in `changed` (by id) are swapped for the given versions."""
    return [changed.get(p.id, p) for p in pigs]


__all__ = [
    "AGE_CLASSES", "BREEDING_CLASSES", "DEFAULT_PARTITION", "FarmPig", "SEX_PARTITION", "alive_on",
    "class_of", "db_counts", "make_herd", "random_cutoffs", "random_size", "replace_pig",
]
