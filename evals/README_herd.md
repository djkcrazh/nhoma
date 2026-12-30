# Herd-count comparison: a snapshot against the app

A farm sends a file that says "N boars, M sows, X piglets ...". That file can never create pigs. It is kept
as a dated snapshot, and this code compares it with what the app's own records say, then **recommends** what
the farmer should check. It never writes anything, never names one cause when several fit, and does not chat:
the output is a list of structured findings (kind, class, numbers, severity, ranked explanations, a
recommendation code) plus one plain sentence per finding, built by code. No language model, no database.

Run it: `cd evals && .venv/bin/python -m nhoma_evals.run_herd` (add `--split dev`, `--save`, or `--show <id>`).
Tests: `.venv/bin/python -m pytest -q tests/test_herd.py tests/test_herd_compare.py tests/test_herd_scenarios.py`.
Results: `evals/results/herd-compare.md`.

| file | what it is |
|---|---|
| `nhoma_evals/herd.py` | plain-data pig (`FarmPig`), `db_counts` (the partition), a seeded herd builder |
| `nhoma_evals/herd_compare.py` | `compare(...)` and `Finding`, the sentences, a local `check_narrative` |
| `nhoma_evals/herd_scenarios.py` | 80 seeded scenarios with a known true cause, hash-split dev/test |
| `nhoma_evals/herd_grade.py` | arms (compare, oracle, trivial, naive) and the grader |
| `nhoma_evals/run_herd.py` | the command line |
| `nhoma_evals/classes.py` | the shared class vocabulary; a byte-identical copy of the one on `djkcrazh/classification-columns` so this branch runs alone (it merges without conflict) |

## The partition (what "the app says" means)

A farm's weekly stock return splits the whole herd into six rows: Boars, Sows, Piglets, Weaners, Growers,
Finishers. The database stores no class, so the app's number for a row is derived from `Pig` columns on the
snapshot's as-of date. Every rule below is an assumption for the owner to confirm.

1. **Alive on a date D**: born on or before D; `soldAt`, `diedAt`, `deletedAt` not on or before D (a pig sold
   on D is gone at the end of D); not status INACTIVE. INACTIVE has no date in the schema, so an inactive
   pig is left out whatever the date. `status` itself is not used, only the dated columns.
2. **Sow**: an alive female that has farrowed on or before D (a litter exists), whatever the
   `breedingStock` flag; or an alive female flagged `breedingStock` that has not farrowed (a gilt kept
   for breeding is counted in the breeding row, as a stock return usually does). A female that is neither is
   counted by age.
3. **Boar**: an alive male flagged `breedingStock` and not castrated. An entire male not flagged is a young
   male and is counted by age. (The owner's sex class "boar = entire male" taken literally would put every
   young entire male in the Boars row.)
4. **Everyone else** is counted by age class from the birth date with the farm's cutoffs. Barrows and
   non-breeding gilts are inside the age rows.
5. **Option `with_sex_classes=True`** for files with gilt and barrow rows. Each pig is still counted once, so
   the sex rows win over the age rows: sow = farrowed female, gilt = flagged female not yet farrowed, boar as
   above, barrow = castrated male of any age. The age rows then hold what is left.
6. `readyForCrossing` is not used.

Risks of this partition: (a) a real farm may count unfarrowed breeding gilts as a separate row, or in the
age rows; (b) it may count barrows inside the age rows even when it also prints a barrow row, which would make
the sex-class option disagree with it; (c) a male kept for breeding but never flagged `breedingStock` is
counted by age, so the Boars row can be too low; (d) old snapshots depend on `soldAt`/`diedAt` having been
entered with the real date. The bulk "sold" action stamps today's date, so history can be wrong; (e) INACTIVE.

## What the comparison says

| kind | when | lead recommendation |
|---|---|---|
| `all_match` | every listed class equals the app | `nothing_to_do` |
| `within_tolerance` | a difference of at most max(1 pig, 2% of the larger number) | `nothing_to_do` |
| `file_higher` | file above app by more than the tolerance. Causes: new pigs not yet entered, OR a wrong number | `review_new_pigs_to_import` (then `check_file_values`) |
| `file_lower` | file below app. Causes: deaths or sales not recorded, OR a wrong number | `review_recorded_deaths_or_sales` (then `check_file_values`) |
| `cutoff_shift` | the age classes' differences add up to exactly zero and at least two are beyond the tolerance. The pigs only sit in a neighbouring class: the farm's cutoffs may differ. Not reported as missing pigs | `check_class_cutoffs` |
| `breeding_boundary_shift` | a breeding class and the finishers differ in opposite directions by the same number | `review_class_definitions` |
| `class_not_derivable` | the file lists a class the partition cannot count (gilt/barrow by default, or an unknown name). Other classes then also list "the file counts some groups separately" first | `review_class_definitions` |
| `file_total_inconsistent` | the rows do not add up to the file's own total | `check_file_values` |
| `total_unexplained` | rows match, the printed total is the rows' sum, but the app has a class the file omits | `check_file_values` |
| `stale_snapshot` | any real difference, and the file is older than 45 days: an old file is weak evidence, so the date leads and new pigs are only an alternative | `confirm_snapshot_date` |
| `snapshot_date_in_future` | as-of after today | `confirm_snapshot_date` |
| `nothing_to_compare` | the file lists nothing | `check_file_values` |

Matching classes never get a finding. Tolerated differences are shown only when nothing else is found. A
finding's `recommendation` is the lead; `alternatives` are the other codes that also apply, in rank order.
The `cls` field is named `cls` (a Python keyword otherwise).

Wording is built in one place (`make_finding`): "This may be because either A, B or C." Every finding that
explains a difference lists at least two causes and says all of them. The test suite checks that no sentence
has an assertive word, that every explanation of a finding appears in its sentence, and (with the local
`check_narrative`) that every number and date in a sentence comes from the inputs (cell values, differences
and sums of them, the cutoffs, the printed total, the days between the as-of date and today).

## Assumptions that are choices (change them in `herd_compare.py`)

- Tolerance `max(1 pig, 2%)`, stale window 45 days, severity bands (high from 25% or 25 pigs, medium from
  10% or 8 pigs), tolerated differences hidden when something else differs.
- Default cutoffs 56/112/168 days are a placeholder (from `classes.py`); the scenarios give each farm its own.
- A class the file omits is not a finding unless the file prints a total.
- Breeding-boundary detection looks at the finisher row only.
- Two unrelated changes that happen to cancel exactly in the age classes (some pigs added in one, the same
  number removed in another) look like a cutoff difference. The finding then also lists "added in one group
  and removed in another" when the classes are not adjacent; when they are adjacent it cannot tell.
- `check_narrative` in `herd_compare.py` is a local fallback with Agent B's signature. Swap it for
  `nhoma_evals.narrative.check_narrative` after merging.

## What the scenarios are, and are not

80 synthetic farms (20 to 400 pigs, own cutoffs) with a snapshot built from a changed copy of the farm, so
the true cause is known. They were written by the same author as the rules and shaped so that the cause is
visible in the numbers (a draw where it was not visible is thrown away). A high score therefore proves the
logic is consistent with its own assumptions, not that real farms behave this way. Some causes cannot be told
apart from numbers alone (a typo looks exactly like new pigs); the grader accepts a recommendation that
offers the right check even when a different one leads.

## Open questions for the owner

1. Is the partition above how your farms count? Especially: unfarrowed breeding gilts (sow row, gilt row, or
   age rows), barrows (inside the age rows or separate), and males used for breeding but not flagged.
2. When a file has gilt and barrow rows, do its age rows exclude those pigs?
3. Tolerance: is one pig, or 2%, a difference a farmer would ignore? Stale window: is 45 days right?
4. Real age cutoffs from a Ghanaian farm (56/112/168 days is a placeholder).
5. Bulk "sold" stamps today's date. Should sale and death dates entered long after the event be flagged so a
   historical snapshot is not judged against wrong dates?
6. Should INACTIVE carry a date, so it can be placed on a snapshot date?
7. Who decides which partition to ask the app for: the presence of gilt/barrow rows in the file, or the farm's
   setting?
