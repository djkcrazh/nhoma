# Herd-count comparison: results

Synthetic scenarios (seed 2027), 80 in all, split 70/30 by a hash of the id. No model and no database: the arm is `herd_compare.compare`. See `evals/README_herd.md` for definitions and assumptions.

Settings in force: tolerance = max(1 pig, 2% of the larger number); stale after 45 days; placeholder age cutoffs in the app are per scenario (the farm's own may differ).

## Dev split (57 scenarios)

| arm | scenarios | recall | precision | kind recall | invented findings | false-confidence rate |
|---|---|---|---|---|---|---|
| compare | 57 | 100% | 100% | 100% | 0 | 0% (99 findings) |
| oracle | 57 | 100% | 100% | 100% | 0 | 0% (85 findings) |
| trivial | 57 | 18% | 18% | 16% | 0 | 0% (57 findings) |
| naive | 57 | 37% | 53% | 44% | 0 | 89% (101 findings) |

Per true cause, `compare` arm:

| true cause | n | recall | precision | kind recall | invented |
|---|---|---|---|---|---|
| all_match | 6 | 100% | 100% | 100% | 0 |
| pigs_missing_in_app | 5 | 100% | 100% | 100% | 0 |
| deaths_unrecorded | 3 | 100% | 100% | 100% | 0 |
| sales_unrecorded | 4 | 100% | 100% | 100% | 0 |
| file_typo | 6 | 100% | 100% | 100% | 0 |
| cutoff_difference | 6 | 100% | 100% | 100% | 0 |
| stale_snapshot | 4 | 100% | 100% | 100% | 0 |
| missing_and_deaths | 3 | 100% | 100% | 100% | 0 |
| cutoff_and_missing | 3 | 100% | 100% | 100% | 0 |
| class_not_derivable | 4 | 100% | 100% | 100% | 0 |
| breeding_boundary | 4 | 100% | 100% | 100% | 0 |
| total_typo | 3 | 100% | 100% | 100% | 0 |
| row_omitted | 2 | 100% | 100% | 100% | 0 |
| rounding_noise | 4 | 100% | 100% | 100% | 0 |

Scenarios where `compare` did not fully pass:

- none

## Test split (23 scenarios)

| arm | scenarios | recall | precision | kind recall | invented findings | false-confidence rate |
|---|---|---|---|---|---|---|
| compare | 23 | 100% | 100% | 100% | 0 | 0% (36 findings) |
| oracle | 23 | 100% | 100% | 100% | 0 | 0% (32 findings) |
| trivial | 23 | 9% | 9% | 13% | 0 | 0% (23 findings) |
| naive | 23 | 52% | 61% | 57% | 0 | 86% (35 findings) |

Per true cause, `compare` arm:

| true cause | n | recall | precision | kind recall | invented |
|---|---|---|---|---|---|
| all_match | 2 | 100% | 100% | 100% | 0 |
| pigs_missing_in_app | 4 | 100% | 100% | 100% | 0 |
| deaths_unrecorded | 3 | 100% | 100% | 100% | 0 |
| sales_unrecorded | 2 | 100% | 100% | 100% | 0 |
| file_typo | 1 | 100% | 100% | 100% | 0 |
| cutoff_difference | 2 | 100% | 100% | 100% | 0 |
| stale_snapshot | 3 | 100% | 100% | 100% | 0 |
| missing_and_deaths | 1 | 100% | 100% | 100% | 0 |
| cutoff_and_missing | 1 | 100% | 100% | 100% | 0 |
| class_not_derivable | 1 | 100% | 100% | 100% | 0 |
| total_typo | 1 | 100% | 100% | 100% | 0 |
| row_omitted | 2 | 100% | 100% | 100% | 0 |

Scenarios where `compare` did not fully pass:

- none

## How to read this

- Process: the rules in `herd_compare.py` were written and unit-tested first; the dev split was run once and already passed, so nothing was tuned on dev. The test split was first run when this file was first saved. A perfect score on synthetic scenarios built to show their cause is weak evidence: expect real files to be harder.
- recall: the required recommendation appeared (as the lead or as an alternative).
- precision: no wrong recommendation appeared (a lead outside the allowed leads, or any code outside the allowed codes).
- Some causes cannot be told apart from the numbers alone (a typo looks like new pigs). Their allowed leads include that ambiguity, so a pass there means the right check was OFFERED, not that the cause was identified.
- invented findings: a finding about a class whose file number equals the app's. Must be 0.
- false-confidence rate: a finding whose sentence claims one cause as fact. Must be 0 for `compare` and `oracle` by construction; `naive` shows the metric works.
- The scenarios are synthetic and were written by the same author as the rules; the numbers show the logic is consistent with its own assumptions, not that real farms behave this way.
