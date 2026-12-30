"""About 80 seeded scenarios for the herd-count comparison, each with a KNOWN true cause.

A scenario is a synthetic farm (`herd.make_herd`) plus a snapshot built BY CODE from a changed copy of that
farm, so we know exactly why the snapshot and the app disagree:

    all_match             nothing differs (some with an old as-of date, some with gilt/barrow rows)
    pigs_missing_in_app   pigs the farm has that were never entered in the app            (file higher)
    deaths_unrecorded     pigs that died but the app still shows alive                     (file lower)
    sales_unrecorded      pigs that were sold but the app still shows alive                (file lower)
    file_typo             one number typed wrongly in the file (sometimes the total gives it away)
    cutoff_difference     the farm's age cutoffs differ from the app's (same pigs, different classes)
    stale_snapshot        a file dated long before today; the app's history is unreliable (records
                          entered late, or pigs removed since)
    missing_and_deaths    two causes at once, in different classes
    cutoff_and_missing    a cutoff difference AND pigs missing in the app
    class_not_derivable   the farm's file has gilt and barrow rows; the app was asked for the default partition
    breeding_boundary     the farm counts some young females as sows; the app counts them by age
    total_typo            every row matches but the printed total is wrong
    row_omitted           the file leaves out a whole row and prints a total of the rows it lists
    rounding_noise        a one-pig difference that is within the tolerance

Each cause has (1) the finding kinds that must appear, (2) the recommendation codes that must appear
(required), (3) which codes may be the LEAD (`primary_ok`), and (4) which codes may appear at all
(`any_ok`). Anything outside `any_ok` is a wrong recommendation. Ambiguity that cannot be removed (a typo
looks exactly like new pigs) is allowed in `primary_ok`; the grader reports it, not hides it.

The splits are decided by a hash of the scenario id (70% dev, 30% test): tune on dev, report test once.
Scenario sizes are chosen so the true difference is clearly larger than the tolerance (a generator margin
that is NOT read from herd_compare.py).
"""
from __future__ import annotations

import datetime
import hashlib
import random
from dataclasses import dataclass, replace

from .classes import AGE_CLASSES, AgeCutoffs
from .herd import FarmPig, class_of, alive_on, db_counts, make_herd, random_cutoffs, random_size

DEFAULT_SEED = 2027
SCENARIO_TODAY = datetime.date(2026, 12, 1)

CAUSE_COUNTS = {
    "all_match": 8, "pigs_missing_in_app": 9, "deaths_unrecorded": 6, "sales_unrecorded": 6, "file_typo": 7,
    "cutoff_difference": 8, "stale_snapshot": 7, "missing_and_deaths": 4, "cutoff_and_missing": 4,
    "class_not_derivable": 5, "breeding_boundary": 4, "total_typo": 4, "row_omitted": 4, "rounding_noise": 4,
}

NEW, DEATHS, FILE, CUTOFFS, DEFS, DATE, NOTHING = (
    "review_new_pigs_to_import", "review_recorded_deaths_or_sales", "check_file_values", "check_class_cutoffs",
    "review_class_definitions", "confirm_snapshot_date", "nothing_to_do")

# cause -> (required codes, primary_ok, any_ok)
SPEC = {
    "all_match": ({NOTHING}, {NOTHING}, {NOTHING}),
    "pigs_missing_in_app": ({NEW}, {NEW}, {NEW, FILE}),
    "deaths_unrecorded": ({DEATHS}, {DEATHS}, {DEATHS, FILE}),
    "sales_unrecorded": ({DEATHS}, {DEATHS}, {DEATHS, FILE}),
    "file_typo": ({FILE}, {NEW, DEATHS, FILE}, {NEW, DEATHS, FILE}),
    "cutoff_difference": ({CUTOFFS}, {CUTOFFS}, {CUTOFFS, FILE}),
    "stale_snapshot": ({DATE}, {DATE}, {DATE, NEW, DEATHS, FILE}),
    "missing_and_deaths": ({NEW, DEATHS}, {NEW, DEATHS}, {NEW, DEATHS, FILE, CUTOFFS}),
    "cutoff_and_missing": ({NEW, CUTOFFS}, {NEW, DEATHS, CUTOFFS}, {NEW, DEATHS, FILE, CUTOFFS}),
    "class_not_derivable": ({DEFS}, {DEFS}, {DEFS, NEW, DEATHS, FILE}),
    "breeding_boundary": ({DEFS}, {DEFS}, {DEFS, FILE}),
    "total_typo": ({FILE}, {FILE}, {FILE}),
    "row_omitted": ({FILE}, {FILE}, {FILE}),
    "rounding_noise": ({NOTHING}, {NOTHING}, {NOTHING}),
}


def split_of(case_id: str) -> str:
    """Stable 70/30 dev/test split by a hash of the id (same rule as the import corpus)."""
    return "dev" if int(hashlib.sha1(case_id.encode()).hexdigest(), 16) % 10 < 7 else "test"


@dataclass
class Scenario:
    id: str
    cause: str
    split: str
    today: datetime.date
    as_of: datetime.date
    cutoffs: AgeCutoffs              # the app's cutoffs
    farm_cutoffs: AgeCutoffs         # the farm's own (differs from the app's only for cutoff causes)
    with_sex_classes: bool
    true_pigs: list[FarmPig]         # what is really on the farm
    db_pigs: list[FarmPig]           # what the app has recorded
    file_counts: dict[str, int]      # the snapshot, as extracted from the farm's file
    db_counts: dict[str, int]        # what the app derives for the same date
    file_total: int | None
    expected_kinds: frozenset[str]
    required_codes: frozenset[str]
    primary_ok: frozenset[str]
    any_ok: frozenset[str]
    note: str                        # what was done, in words (for the report and for debugging)

    @property
    def exact_match_classes(self) -> set[str]:
        return {c for c, v in self.file_counts.items() if self.db_counts.get(c) == v}


class _Retry(Exception):
    """This draw cannot show the cause clearly; draw again (the next attempt is as deterministic)."""


def _lo(n: int) -> int:
    """Smallest difference that is clearly more than any reasonable tolerance for a class of size ~n."""
    return max(2, int(0.02 * n) + 2)


def _members(pigs, as_of, cutoffs, with_sex, cls):
    return [p for p in pigs if alive_on(p, as_of) and class_of(p, as_of, cutoffs, with_sex) == cls]


def _pick_class(rng, counts, need, exclude=()):
    options = [c for c, n in counts.items() if n >= need(n) and c not in exclude]
    if not options:
        raise _Retry
    return rng.choice(options)


def _amount(rng, n):
    lo = _lo(n)
    hi = max(lo, int(0.3 * n))
    if lo > n:
        raise _Retry
    return rng.randint(lo, min(hi, n))


def _typo_candidates(n: int) -> list[int]:
    s = str(n)
    out = {int(s + s[-1]), n + 10, max(0, n - 10), n * 10}
    if len(s) > 1 and s[0] != s[1]:
        out.add(int(s[1] + s[0] + s[2:]))
    return sorted(x for x in out if x != n and abs(x - n) >= _lo(max(x, n)))


def _rows_total(rng, file_counts):
    """The printed total: None (the file prints none, 40%) or the sum of its rows."""
    if rng.random() < 0.4:
        return None
    return sum(file_counts.values())


def _build(seed: int, cause: str, index: int, attempt: int) -> Scenario:
    rng = random.Random(f"{seed}/{cause}/{index}/{attempt}")
    sid = f"{cause}-{index:02d}"
    today = SCENARIO_TODAY
    stale_all_match = cause == "all_match" and index % 8 in (2, 5, 7)
    if cause == "stale_snapshot" or stale_all_match:
        as_of = today - datetime.timedelta(days=rng.randint(70, 400))
    else:
        as_of = today - datetime.timedelta(days=rng.randint(0, 21))
    size = random_size(rng)
    if cause in ("cutoff_difference", "cutoff_and_missing"):
        size = max(size, rng.randint(120, 400))
    cutoffs = random_cutoffs(rng)
    farm_cutoffs = cutoffs
    with_sex = cause in ("all_match", "pigs_missing_in_app", "deaths_unrecorded", "sales_unrecorded", "rounding_noise") \
        and rng.random() < 0.25
    base = make_herd(rng, size, as_of, prefix=f"{sid}-")
    base_counts = db_counts(base, as_of, cutoffs, with_sex)
    true_pigs, db_pigs = base, base
    expected: set[str] = set()
    file_total_mode = None
    note = ""

    def remove_from_db(pigs_to_remove):
        ids = {p.id for p in pigs_to_remove}
        return [p for p in base if p.id not in ids]

    if cause == "all_match":
        note = "no difference" + (" (as-of date is old)" if stale_all_match else "") + (" (gilt/barrow rows)" if with_sex else "")
        expected = {"all_match"}
    elif cause == "pigs_missing_in_app":
        c = _pick_class(rng, base_counts, lambda n: _lo(n))
        k = _amount(rng, base_counts[c])
        chosen = rng.sample(_members(base, as_of, cutoffs, with_sex, c), k)
        db_pigs = remove_from_db(chosen)
        note = f"{k} {c} pigs on the farm were never entered in the app"
        expected = {"file_higher"}
    elif cause in ("deaths_unrecorded", "sales_unrecorded"):
        sold = cause == "sales_unrecorded"
        pool = ("sow", "boar", "grower", "finisher", "gilt", "barrow") if sold else tuple(base_counts)
        c = _pick_class(rng, {k_: v for k_, v in base_counts.items() if k_ in pool}, lambda n: _lo(n))
        k = _amount(rng, base_counts[c])
        chosen = rng.sample(_members(base, as_of, cutoffs, with_sex, c), k)
        changed = {}
        for p in chosen:
            age = (as_of - p.date_of_birth).days
            day = as_of - datetime.timedelta(days=rng.randint(0, min(30, age)))
            changed[p.id] = replace(p, sold_on=day) if sold else replace(p, died_on=day)
        true_pigs = [changed.get(p.id, p) for p in base]
        note = f"{k} {c} pigs {'were sold' if sold else 'died'} before the date but the app still shows them alive"
        expected = {"file_lower"}
    elif cause == "file_typo":
        options = [c for c, n in base_counts.items() if n >= 1 and _typo_candidates(n)]
        if not options:
            raise _Retry
        c = rng.choice(options)
        wrong = rng.choice(_typo_candidates(base_counts[c]))
        note = f"{c} typed as {wrong} instead of {base_counts[c]}"
        expected = {"file_higher" if wrong > base_counts[c] else "file_lower"}
        file_total_mode = ("typo", c, wrong)
    elif cause in ("cutoff_difference", "cutoff_and_missing"):
        shifts = rng.sample([0, 1, 2], rng.randint(1, 3))
        w, g, f = cutoffs.weaner_from, cutoffs.grower_from, cutoffs.finisher_from
        delta = [0, 0, 0]
        for s in shifts:
            delta[s] = rng.choice([-1, 1]) * rng.randint(7, 24)
        try:
            farm_cutoffs = AgeCutoffs(w + delta[0], g + delta[1], f + delta[2])
        except ValueError:
            raise _Retry
        if farm_cutoffs == cutoffs:
            raise _Retry
        note = f"the farm's cutoffs are {farm_cutoffs.weaner_from}/{farm_cutoffs.grower_from}/{farm_cutoffs.finisher_from}, the app's {w}/{g}/{f}"
        if cause == "cutoff_difference":
            expected = {"cutoff_shift"}
        else:
            c = _pick_class(rng, base_counts, lambda n: _lo(n))
            k = _amount(rng, base_counts[c])
            chosen = rng.sample(_members(base, as_of, cutoffs, with_sex, c), k)
            db_pigs = remove_from_db(chosen)
            note += f"; and {k} {c} pigs were never entered in the app"
    elif cause == "stale_snapshot":
        late = rng.random() < 0.5
        if late:
            pool = ("grower", "finisher", "sow")
            c = _pick_class(rng, {k_: v for k_, v in base_counts.items() if k_ in pool}, lambda n: _lo(n))
            k = _amount(rng, base_counts[c])
            chosen = rng.sample(_members(base, as_of, cutoffs, False, c), k)
            true_changed, db_changed = {}, {}
            for p in chosen:
                age = (as_of - p.date_of_birth).days
                true_changed[p.id] = replace(p, sold_on=as_of - datetime.timedelta(days=rng.randint(0, min(30, age))))
                db_changed[p.id] = replace(p, sold_on=today - datetime.timedelta(days=rng.randint(0, 10)))
            true_pigs = [true_changed.get(p.id, p) for p in base]
            db_pigs = [db_changed.get(p.id, p) for p in base]
            note = f"{k} {c} pigs were sold before the date but the sale was entered in the app only recently"
        else:
            c = _pick_class(rng, base_counts, lambda n: _lo(n))
            k = _amount(rng, base_counts[c])
            chosen = rng.sample(_members(base, as_of, cutoffs, False, c), k)
            db_pigs = remove_from_db(chosen)
            note = f"{k} {c} pigs of that date were removed from the app since"
        expected = {"stale_snapshot"}
    elif cause == "missing_and_deaths":
        c1 = _pick_class(rng, base_counts, lambda n: _lo(n))
        c2 = _pick_class(rng, base_counts, lambda n: _lo(n), exclude=(c1,))
        k1, k2 = _amount(rng, base_counts[c1]), _amount(rng, base_counts[c2])
        if k1 == k2:
            raise _Retry
        chosen1 = rng.sample(_members(base, as_of, cutoffs, False, c1), k1)
        chosen2 = rng.sample(_members(base, as_of, cutoffs, False, c2), k2)
        db_pigs = remove_from_db(chosen1)
        ids2 = {p.id for p in chosen2}
        changed = {}
        for p in chosen2:
            age = (as_of - p.date_of_birth).days
            changed[p.id] = replace(p, died_on=as_of - datetime.timedelta(days=rng.randint(0, min(30, age))))
        true_pigs = [changed.get(p.id, p) for p in base]
        # the pigs removed from the app are not among the ones that died: keep the two causes separate
        if {p.id for p in chosen1} & ids2:
            raise _Retry
        note = f"{k1} {c1} pigs missing in the app, and {k2} {c2} pigs died but are still alive in the app"
        expected = {"file_higher", "file_lower"}
        with_sex = False
    elif cause == "class_not_derivable":
        with_sex = False
        if base_counts.get("sow", 0) < 3:
            raise _Retry
        note = "the farm's file has gilt and barrow rows; the app was asked for the default partition"
        expected = {"class_not_derivable"}
    elif cause == "breeding_boundary":
        pool = [p for p in _members(base, as_of, cutoffs, False, "finisher") if p.sex == "FEMALE" and not p.breeding_stock]
        if len(pool) < _lo(len(pool)) or len(pool) < 2:
            raise _Retry
        k = rng.randint(_lo(len(pool)), len(pool))
        if k < _lo(base_counts["sow"] + k):
            raise _Retry                                          # the effect must be clearly visible
        changed = {p.id: replace(p, breeding_stock=True) for p in rng.sample(pool, k)}
        true_pigs = [changed.get(p.id, p) for p in base]
        note = f"the farm counts {k} young females as sows; the app counts them as finishers"
        expected = {"breeding_boundary_shift"}
    elif cause == "total_typo":
        note = "every row matches but the printed total is wrong"
        expected = {"file_total_inconsistent"}
        file_total_mode = ("total_typo", None, None)
    elif cause == "row_omitted":
        total = sum(base_counts.values())
        options = [c for c, n in base_counts.items() if n >= _lo(total) + 1]
        if not options:
            raise _Retry
        c = rng.choice(options)
        note = f"the file leaves out its {c} row ({base_counts[c]} pigs) and prints a total of the rows it lists"
        expected = {"total_unexplained"}
        file_total_mode = ("row_omitted", c, None)
    elif cause == "rounding_noise":
        options = [c for c, n in base_counts.items() if 5 <= n <= 90]
        if not options:
            raise _Retry
        chosen_classes = rng.sample(options, min(len(options), rng.randint(1, 2)))
        removed = []
        changed = {}
        for c in chosen_classes:
            p = rng.choice(_members(base, as_of, cutoffs, with_sex, c))
            if rng.random() < 0.5:
                removed.append(p)                                   # app lacks one pig: file higher by 1
            else:
                age = (as_of - p.date_of_birth).days
                changed[p.id] = replace(p, died_on=as_of - datetime.timedelta(days=rng.randint(0, min(30, age))))
        db_pigs = remove_from_db(removed)
        true_pigs = [changed.get(p.id, p) for p in base]
        note = f"a one-pig difference in {', '.join(chosen_classes)}"
        expected = {"within_tolerance"}
    else:
        raise KeyError(cause)

    file_counts = db_counts(true_pigs, as_of, farm_cutoffs, with_sex)
    app_counts = db_counts(db_pigs, as_of, cutoffs, with_sex)
    file_total: int | None = None

    if cause == "class_not_derivable":
        file_counts = db_counts(base, as_of, cutoffs, True)
        app_counts = db_counts(base, as_of, cutoffs, False)
        if file_counts["gilt"] + file_counts["barrow"] < 3:
            raise _Retry
        file_total = _rows_total(rng, file_counts)
    elif file_total_mode is None:
        file_total = _rows_total(rng, file_counts)
    else:
        what, c, wrong = file_total_mode
        if what == "typo":
            file_counts[c] = wrong
            if rng.random() < 0.5:
                file_total = sum(app_counts.values())                          # printed from the true rows
                if file_total != sum(file_counts.values()):
                    expected.add("file_total_inconsistent")
            else:
                file_total = sum(file_counts.values())
        elif what == "total_typo":
            true_total = sum(file_counts.values())
            options = [x for x in _typo_candidates(true_total) if abs(x - true_total) >= 2]
            if not options:
                raise _Retry
            file_total = rng.choice(options)
        elif what == "row_omitted":
            del file_counts[c]
            file_total = sum(file_counts.values())

    sc = Scenario(
        id=sid, cause=cause, split=split_of(sid), today=today, as_of=as_of, cutoffs=cutoffs, farm_cutoffs=farm_cutoffs,
        with_sex_classes=with_sex, true_pigs=true_pigs, db_pigs=db_pigs, file_counts=file_counts, db_counts=app_counts,
        file_total=file_total, expected_kinds=frozenset(expected), required_codes=frozenset(SPEC[cause][0]),
        primary_ok=frozenset(SPEC[cause][1]), any_ok=frozenset(SPEC[cause][2]), note=note)
    _check_visible(sc)
    return sc


def _check_visible(sc: Scenario) -> None:
    """The cause must really show in the numbers (by plain arithmetic here, not by calling the arm)."""
    deltas = {c: sc.file_counts[c] - sc.db_counts[c] for c in sc.file_counts if c in sc.db_counts}
    exact = sc.exact_match_classes
    if sc.cause in ("all_match",):
        if deltas and any(deltas.values()):
            raise _Retry
    elif sc.cause in ("pigs_missing_in_app", "deaths_unrecorded", "sales_unrecorded", "stale_snapshot", "file_typo",
                      "breeding_boundary"):
        big = [c for c, d in deltas.items() if abs(d) >= _lo(max(sc.file_counts[c], sc.db_counts[c]))]
        if not big:
            raise _Retry
        if sum(deltas[c] for c in AGE_CLASSES if c in deltas) == 0 and sc.cause != "breeding_boundary" \
                and len([c for c in AGE_CLASSES if deltas.get(c)]) > 1:
            raise _Retry
    elif sc.cause == "cutoff_difference":
        big = [c for c in AGE_CLASSES if abs(deltas[c]) >= _lo(max(sc.file_counts[c], sc.db_counts[c]))]
        if len(big) < 2 or sum(deltas[c] for c in AGE_CLASSES) != 0 or any(deltas[c] for c in ("boar", "sow")):
            raise _Retry
    elif sc.cause == "cutoff_and_missing":
        big = {c: d for c, d in deltas.items() if abs(d) >= _lo(max(sc.file_counts[c], sc.db_counts[c]))}
        positive = any(d > 0 for d in big.values())
        opposite = any(a in big and b in big and big[a] * big[b] < 0 for a, b in zip(AGE_CLASSES, AGE_CLASSES[1:]))
        if not (positive and opposite):
            raise _Retry
    elif sc.cause == "missing_and_deaths":
        big = [d for d in deltas.values() if abs(d) >= 2]
        if not (any(d > 0 for d in big) and any(d < 0 for d in big)):
            raise _Retry
    elif sc.cause == "rounding_noise":
        if not any(deltas.values()) or any(abs(d) > 1 for d in deltas.values()):
            raise _Retry
    if sc.cause in ("pigs_missing_in_app", "deaths_unrecorded", "sales_unrecorded", "file_typo", "stale_snapshot",
                    "missing_and_deaths") and len(exact) == len(sc.file_counts):
        raise _Retry


def build_scenario(seed: int, cause: str, index: int) -> Scenario:
    for attempt in range(300):
        try:
            return _build(seed, cause, index, attempt)
        except _Retry:
            continue
    raise RuntimeError(f"could not build scenario {cause}-{index} (the draw never showed the cause)")


def build_scenarios(seed: int = DEFAULT_SEED) -> list[Scenario]:
    return [build_scenario(seed, cause, i) for cause, n in CAUSE_COUNTS.items() for i in range(n)]
