# Herd-counts routing: arm `qwen`, split `dev`

113 files: 72 pig_records, 32 herd_counts, 9 unsure.  Route correct: **99% (112/113)**.

## The two costly errors

- **herd_counts routed as pig_records** (a counts table would be imported as pigs, the worst): **0** of 32
- **pig_records routed as herd_counts** (a pig list filed as a counts snapshot, the pigs are lost): **0** of 72

## Routing confusion matrix (rows = truth, columns = chosen)

| truth \ chosen | herd_counts | pig_records | unsure | right |
|---|---|---|---|---|
| herd_counts | 32 | 0 | 0 | 100% (32/32) |
| pig_records | 0 | 72 | 0 | 100% (72/72) |
| unsure | 1 | 0 | 8 | 89% (8/9) |

## `unsure` handling

- hard negatives (truth unsure): sent to `unsure` 89% (8/9); sent anywhere else (a silent, confident error): 1  (neg-10)
- good files (pig list or counts table) sent to `unsure` (safe, but a person has to look): 0

Route correct by kind of file:

| kind | files | route correct |
|---|---|---|
| pig_corpus | 70 | 100% (70/70) |
| counts | 29 | 100% (29/29) |
| lookalike | 5 | 100% (5/5) |
| negative | 9 | 89% (8/9) |

## Counts tables: reading the numbers

Files that truly are counts tables: 32; routed to herd_counts with a layout: 32. Exactness is over ALL of them (a mis-routed file counts as wrong).

| tier | files | route right | every class exact | farm name | as-of right | narrative passes |
|---|---|---|---|---|---|---|
| A | 12 | 100% (12/12) | 100% (12/12) | 100% (12/12) | 100% (12/12) | 100% (12/12) |
| B | 10 | 100% (10/10) | 90% (9/10) | 100% (10/10) | 100% (10/10) | 100% (10/10) |
| C | 7 | 100% (7/7) | 100% (7/7) | 100% (7/7) | 100% (7/7) | 100% (7/7) |
| lookalike | 3 | 100% (3/3) | 100% (3/3) | 67% (2/3) | 100% (3/3) | 100% (3/3) |
| all | 32 | 100% (32/32) | 97% (31/32) | 97% (31/32) | 100% (32/32) | 100% (32/32) |

Closing count exactly right, per class (over all counts files that have the class; an unread file counts as wrong):

| class | exact / files with the class |
|---|---|
| boar | 100% (21/21) |
| sow | 100% (28/28) |
| gilt | 100% (15/15) |
| barrow | 100% (10/10) |
| piglet | 100% (22/22) |
| weaner | 100% (27/27) |
| grower | 100% (25/25) |
| finisher | 96% (23/24) |

Files where the arm read a class the file does not have: 1.
Files read with wrong or missing counts: 1; of those, code said nothing (no `problems` note, a SILENT error): 1 (count-b-01).

## As-of date

- date right after the simulated person confirmed day/month order: 100% (28/28) of all counts files (a file not read counts as wrong)
- files with NO date, answered `needs a person` correctly: 100% (4/4)
- confirmations the person had to make: 15 (not needed because the style was unambiguous: 0)
- silent date errors (code said the date was fine, it was wrong): 0

## Inconsistencies (injected: closing != opening+in-out-deaths-sales, Totals wrong, period not 7 days)

- found 7 of 7 injected issues (recall 100% (7/7)); reported 8 issues in all, 1 not real (precision 88% (7/8))
  - closing_mismatch: 3/3
  - period_not_7_days: 1/1
  - total_mismatch: 3/3

## Model cost

- model calls: 113 (files asked: 113 of 113); calls saved against asking about every file: 0 (0%)
- model time: 3360 s (mean 29.7 s per call; cached replies keep their original time)
- tokens: 224743 in, 18376 out

## What code had to repair in the model's layouts

30 of the 33 herd_counts answers from the model needed at least one code repair (`normalise_layout`):

- orientation/label_col set from the labels' position: 28
- totals label added: 21
- date_col held no dates: dropped: 13
- a measure column set from its header words: 12
- a measure column that the header names otherwise: dropped: 1
