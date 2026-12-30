# Herd-counts routing: arm `qwen`, split `dev`

113 files: 72 pig_records, 32 herd_counts, 9 unsure.  Route correct: **96% (109/113)**.

## The two costly errors

- **herd_counts routed as pig_records** (a counts table would be imported as pigs, the worst): **0** of 32
- **pig_records routed as herd_counts** (a pig list filed as a counts snapshot, the pigs are lost): **0** of 72

## Routing confusion matrix (rows = truth, columns = chosen)

| truth \ chosen | herd_counts | pig_records | unsure | right |
|---|---|---|---|---|
| herd_counts | 30 | 0 | 2 | 94% (30/32) |
| pig_records | 0 | 72 | 0 | 100% (72/72) |
| unsure | 2 | 0 | 7 | 78% (7/9) |

## `unsure` handling

- hard negatives (truth unsure): sent to `unsure` 78% (7/9); sent anywhere else (a silent, confident error): 2  (neg-08, neg-10)
- good files (pig list or counts table) sent to `unsure` (safe, but a person has to look): 2  (count-c-11, look-04)

Route correct by kind of file:

| kind | files | route correct |
|---|---|---|
| pig_corpus | 70 | 100% (70/70) |
| counts | 29 | 97% (28/29) |
| lookalike | 5 | 80% (4/5) |
| negative | 9 | 78% (7/9) |

## Counts tables: reading the numbers

Files that truly are counts tables: 32; routed to herd_counts with a layout: 30. Exactness is over ALL of them (a mis-routed file counts as wrong).

| tier | files | route right | every class exact | farm name | as-of right | narrative passes |
|---|---|---|---|---|---|---|
| A | 12 | 100% (12/12) | 100% (12/12) | 100% (12/12) | 100% (12/12) | 100% (12/12) |
| B | 10 | 100% (10/10) | 90% (9/10) | 100% (10/10) | 100% (10/10) | 100% (10/10) |
| C | 7 | 86% (6/7) | 86% (6/7) | 86% (6/7) | 86% (6/7) | 86% (6/7) |
| lookalike | 3 | 67% (2/3) | 67% (2/3) | 67% (2/3) | 67% (2/3) | 67% (2/3) |
| all | 32 | 94% (30/32) | 91% (29/32) | 94% (30/32) | 94% (30/32) | 94% (30/32) |

Closing count exactly right, per class (over all counts files that have the class; an unread file counts as wrong):

| class | exact / files with the class |
|---|---|
| boar | 95% (20/21) |
| sow | 93% (26/28) |
| gilt | 93% (14/15) |
| barrow | 90% (9/10) |
| piglet | 100% (22/22) |
| weaner | 96% (26/27) |
| grower | 100% (25/25) |
| finisher | 92% (22/24) |

Files where the arm read a class the file does not have: 1.
Files read with wrong or missing counts: 1; of those, code said nothing (no `problems` note, a SILENT error): 1 (count-b-01).

## As-of date

- date right after the simulated person confirmed day/month order: 93% (26/28) of all counts files (a file not read counts as wrong)
- files with NO date, answered `needs a person` correctly: 100% (4/4)
- confirmations the person had to make: 15 (not needed because the style was unambiguous: 0)
- silent date errors (code said the date was fine, it was wrong): 0

## Inconsistencies (injected: closing != opening+in-out-deaths-sales, Totals wrong, period not 7 days)

- found 6 of 7 injected issues (recall 86% (6/7)); reported 20 issues in all, 14 not real (precision 30% (6/20))
  - closing_mismatch: 3/3
  - period_not_7_days: 1/1
  - total_mismatch: 2/3

## Model cost

- model calls: 113 (files asked: 113 of 113); calls saved against asking about every file: 0 (0%)
- model time: 3360 s (mean 29.7 s per call; cached replies keep their original time)
- tokens: 224743 in, 18376 out

## What code had to repair in the model's layouts

29 of the 32 herd_counts answers from the model needed at least one code repair (`normalise_layout`):

- orientation/label_col set from the labels' position: 27
- totals label added: 22
- plus_col was the label/date column: dropped: 2
- opening_col was the label/date column: dropped: 2
- sales_col was the label/date column: dropped: 1
