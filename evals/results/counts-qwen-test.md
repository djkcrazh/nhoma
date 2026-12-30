# Herd-counts routing: arm `qwen`, split `test`

49 files: 37 pig_records, 11 herd_counts, 1 unsure.  Route correct: **98% (48/49)**.

## The two costly errors

- **herd_counts routed as pig_records** (a counts table would be imported as pigs, the worst): **0** of 11
- **pig_records routed as herd_counts** (a pig list filed as a counts snapshot, the pigs are lost): **0** of 37

## Routing confusion matrix (rows = truth, columns = chosen)

| truth \ chosen | herd_counts | pig_records | unsure | right |
|---|---|---|---|---|
| herd_counts | 11 | 0 | 0 | 100% (11/11) |
| pig_records | 0 | 37 | 0 | 100% (37/37) |
| unsure | 1 | 0 | 0 | 0% (0/1) |

## `unsure` handling

- hard negatives (truth unsure): sent to `unsure` 0% (0/1); sent anywhere else (a silent, confident error): 1  (neg-03)
- good files (pig list or counts table) sent to `unsure` (safe, but a person has to look): 0

Route correct by kind of file:

| kind | files | route correct |
|---|---|---|
| pig_corpus | 36 | 100% (36/36) |
| counts | 11 | 100% (11/11) |
| lookalike | 1 | 100% (1/1) |
| negative | 1 | 0% (0/1) |

## Counts tables: reading the numbers

Files that truly are counts tables: 11; routed to herd_counts with a layout: 11. Exactness is over ALL of them (a mis-routed file counts as wrong).

| tier | files | route right | every class exact | farm name | as-of right | narrative passes |
|---|---|---|---|---|---|---|
| A | 4 | 100% (4/4) | 100% (4/4) | 100% (4/4) | 100% (4/4) | 100% (4/4) |
| B | 2 | 100% (2/2) | 100% (2/2) | 100% (2/2) | 100% (2/2) | 100% (2/2) |
| C | 5 | 100% (5/5) | 100% (5/5) | 100% (5/5) | 80% (4/5) | 100% (5/5) |
| all | 11 | 100% (11/11) | 100% (11/11) | 100% (11/11) | 91% (10/11) | 100% (11/11) |

Closing count exactly right, per class (over all counts files that have the class; an unread file counts as wrong):

| class | exact / files with the class |
|---|---|
| boar | 100% (6/6) |
| sow | 100% (10/10) |
| gilt | 100% (4/4) |
| barrow | 100% (4/4) |
| piglet | 100% (7/7) |
| weaner | 100% (9/9) |
| grower | 100% (7/7) |
| finisher | 100% (9/9) |

Files where the arm read a class the file does not have: 0.
Files read with wrong or missing counts: 0; of those, code said nothing (no `problems` note, a SILENT error): 0.

## As-of date

- date right after the simulated person confirmed day/month order: 91% (10/11) of all counts files (a file not read counts as wrong)
- files with NO date, answered `needs a person` correctly: n/a
- confirmations the person had to make: 6 (not needed because the style was unambiguous: 0)
- silent date errors (code said the date was fine, it was wrong): 0

## Inconsistencies (injected: closing != opening+in-out-deaths-sales, Totals wrong, period not 7 days)

- found 1 of 1 injected issues (recall 100% (1/1)); reported 1 issues in all, 0 not real (precision 100% (1/1))
  - total_mismatch: 1/1

## Model cost

- model calls: 49 (files asked: 49 of 49); calls saved against asking about every file: 0 (0%)
- model time: 874 s (mean 17.8 s per call; cached replies keep their original time)
- tokens: 104636 in, 7509 out

## What code had to repair in the model's layouts

11 of the 12 herd_counts answers from the model needed at least one code repair (`normalise_layout`):

- orientation/label_col set from the labels' position: 8
- totals label added: 8
- date_col held no dates: dropped: 5
- a measure column set from its header words: 1
- orientation/header_row set from the labels' position: 1
- opening_col was the label/date column: dropped: 1
- closing_col chosen as the only count column: 1
