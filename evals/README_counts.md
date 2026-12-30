# Herd counts: routing every CSV, and reading a counts table

The CSV agent now makes a decision BEFORE it maps any columns: what kind of file is this?

| route | meaning | what happens |
|---|---|---|
| `pig_records` | one row per pig | the existing import path |
| `herd_counts` | a table of how many boars, sows, piglets, weaners, growers, finishers the farm has | kept as a dated snapshot; **never creates pigs** |
| `unsure` | feed, money, sales, other animals, an empty table, or "I cannot tell" | a person decides |

For a counts table the agent also extracts the closing count per class, the as-of date and the farm name, checks the
numbers against each other, and writes one sentence ("This farm as of 7 June 2026, based on a recent CSV import, has 2 boars,
16 sows, ..."). **Numbers come from code. The model never types a number**: it only fills a small form that points at cells.

Everything is Python (standard library + pytest). No database, no schema, no TypeScript change. Free and local only
(`qwen3.5:4b` through Ollama). Excel is not read here: the owner decided Excel will be converted to CSV first, so this works on CSV
exports of each sheet.

## Run it

```bash
cd evals
.venv/bin/python -m pytest -q                                                    # all tests (the counts ones are tests/test_counts_*.py)
.venv/bin/python -m nhoma_evals.run_counts build                                 # regenerate corpus_counts/ (only if you change the generator)
.venv/bin/python -m nhoma_evals.run_counts eval --arm oracle                     # sanity: must be 100%
.venv/bin/python -m nhoma_evals.run_counts eval --arm always_pig                 # sanity: must score badly
.venv/bin/python -m nhoma_evals.run_counts eval --arm rules --split dev --save   # free
.venv/bin/python -m nhoma_evals.run_counts eval --arm qwen --split dev --save    # needs Ollama + qwen3.5:4b
.venv/bin/python -m nhoma_evals.run_counts eval --arm hybrid --split dev --save  # reuses the cached qwen answers
.venv/bin/python -m nhoma_evals.run_counts narrative --split dev --save          # model-written sentences, graded by the checker
```
Reports go to `results/counts-*.md`. The routing set needs Node only the first time (it asks the importer's `suggest` op what
header rules find, then caches that in `runs/`).

## The new files (nothing existing was edited)

```
nhoma_evals/counts_classes.py   the 8 classes, the word table the rules use
nhoma_evals/counts_dates.py     reads dates out of title text ("PERIOD: 01/06/26 - 07/06/26"); the importer's 13 formats
nhoma_evals/counts_corpus.py    the generator: 40 count tables + 6 look-alikes + 10 hard negatives, and the routing set
nhoma_evals/counts_extract.py   grid reader, the LAYOUT form, the code that reads numbers, the consistency checks
nhoma_evals/counts_rules.py     arm `rules`: the free router and layout detector
nhoma_evals/counts_arms.py      arms oracle, always_pig, rules, qwen, hybrid; the model's prompt and schema
nhoma_evals/counts_grade.py     grader + markdown report
nhoma_evals/narrative.py        build_narrative, check_narrative (Agent C imports this), check_narrative_full
nhoma_evals/counts_narrative_arm.py   optional: the model writes the sentence, the checker grades it
nhoma_evals/run_counts.py       command line
corpus_counts/                  the generated files and answer keys (committed; a test proves they are current)
tests/test_counts_*.py
```
The class list is copied from `classes.py` (Agent A's file, not in this branch) into `counts_classes.py` so the two branches do
not collide. Once both are merged, make `counts_classes.py` import from `classes.py`.

## The counts corpus (40 files), and what I assumed

| tier | files | what it is |
|---|---|---|
| A | 16 (40%) | **exactly** the real weekly report: same 12 rows and 7 columns, same words. Only the farm name, the period text (7 date styles incl. two-digit years and ranges), the numbers, encoding, delimiter and trailing blank lines vary. File 1 reproduces the real June week 1 number for number. |
| B | 12 (30%) | classes still rows, but different rows and row names, other titles, other date lines (`As at:`, `Week ending`, `Period: a to b`), other column names (`Brought forward`, `Add`, `Less`, `Sold`, `Closing balance`), fewer or more classes (Gilts, Barrows), 3 with a Notes column holding numbers (`2 sold to Mr Mensah`), 2 with an S/N column, zeros as blank, `0` or `-` |
| C | 12 (30%) | 8 **wide** tables (class names as headers; 4 with one row, 4 with one row per date; optional Farm, Date and Total columns; one has the newest row first, one has month-first dates) and 4 other shapes (3 tidy `Class,Count` tables, 1 long `Date,Class,Count`) |

- **Injected inconsistencies: 8 of 40 (20%)**: 3 in A, 3 in B, 2 in C; kinds: a closing figure that is not opening + in - out - deaths - sales (3),
  a Totals figure that is not the sum (4), a "weekly" period of 5, 7, 8 or 13 days instead of 7 (1). The closing and period kinds only
  appear in layouts that have the columns to detect them (the generator makes sure).
- **No date at all: 4 files** (A15 prints `PERIOD:` with nothing after it; B08; C01; C07). The expected answer is "needs a person".
- Day/month: 20 of the 40 use a day/month-ambiguous style. The truth is read with the farm real order (two files are month-first: count-a-13, count-c-06).
- Other assumptions, all mine: farm names (20 Ghanaian-sounding names, two with an en dash or curly apostrophe so a wrong encoding really breaks
  them), class sizes, the flow numbers (births, moves, deaths, sales), weeks of Sept 2025 to June 2026; I aimed at 50/30/20 utf-8 / utf-8-sig / cp1252 and got 18/13/9 files,
  delimiters aimed at 80% comma, 15% semicolon, 5% tab (got 33/6/1 files). Tune them when real files arrive.
- **Split (hash, as in the existing corpus):** the 40 files are 29 dev / 11 test; tier B has only 2 files in test. That is small.
- `Transfer +/-` is never interpreted. The check closing = opening + plus - minus - deaths - sales is only a report-family check; a
  mismatch is shown to a person, never "fixed". The as-of snapshot uses CLOSING only.

### The class word table (my guess; in `counts_classes.py`)
Known to the rules: piglet, suckling -> piglet; weaner; grower, growing -> grower; finisher, finishing -> finisher; boar; sow; gilt;
barrow; plural or singular, "pigs"/"breeding"/"stud" and similar filler words ignored; total/totals/grand/sum -> "total".
**Deliberately missing** (the corpus uses them): Suckers, Sucklers, Nursery pigs (weaner), Porkers, Baconers, Fatteners (finisher).
Without them the rules cannot name every row of about a third of tier B/C files, say so (confidence 0.5, a `problems` note, and the hybrid
asks the model). If you add them to the table the rules look better and the model looks less useful; the gap is by design.

## The routing test set (162 files)

| source | files | true route |
|---|---|---|
| the existing per-pig corpus (read only, untouched) | 106 | `pig_records` |
| the 40 count tables | 40 | `herd_counts` |
| look-alikes I invented | 6 | 3 `pig_records`, 3 `herd_counts` |
| hard negatives | 10 | `unsure` |

**Hard negatives (`neg-01`..`neg-10`), all `unsure`:** feed purchases; a **sales ledger by class** (class words and numbers, but pigs
sold, and a class repeats down the column); unrecognisable code headers; the **exact weekly-report layout with feed rows**; a
mortality log; a vaccination schedule; an expense ledger; the weekly layout for **cattle, goats, sheep, poultry**; an empty shell
(headers, no rows); a **pen inventory** (Pen, Sows, Piglets, Weaners per pen). The pen inventory is the arguable one: it IS pig counts.
I called it `unsure` because per-pen figures need a person to say how they should be used. The rules call it `herd_counts`.
**Decision for the owner:** should a per-pen table be a counts snapshot?

**Look-alikes (`look-01`..`look-06`):** `look-01` per-pig file with a Class column of sow/gilt/boar words (`pig_records`, tests
that class words alone do not mean a counts table); `look-02` per-pig file with 4 rows; `look-03` per-pig file whose Notes mention counts
("sold 3 piglets"); `look-04` breeding stock only (Boars, Sows, Gilts) as a counts table; `look-05` a counts table that starts at B3 (two blank
lines and a blank column on the left); `look-06` a big commercial herd with `1,480`, `-` as zero and a Notes column.

## How the arms work

- **oracle**: the truth route and truth layout. Must be 100% (it is: a test).
- **always_pig**: always `pig_records`, i.e. what the importer does with every file today. Must score badly (it does: 67% route-correct
  only because 109 of 162 files are pig lists, and all 43 counts tables are the worst error).
- **rules** (free): finds the class words (>= 3 different classes, each named once, in one column or one row), checks that numbers
  line up, finds the closing column from header words, and looks for per-pig evidence (unique ID-like column, sex-like words, a date
  column, a breed header, and what the importer's `suggest` op mapped). Both kinds of evidence, or neither: `unsure`.
- **qwen**: the model sees the first 40 non-empty lines (cells numbered `c3="Sows"`, clipped to 60 characters) and answers a JSON form: route,
  orientation, column/row numbers, a label -> class table, the date cell and the farm-name cell (verbatim). A schema built per file means a
  number can only be a real column or row, a label only a real cell. **Code then**: reads the numbers, repairs a few slips from the model's
  own pointers (`normalise_layout`: rows vs columns from where its labels sit, an unlabelled Totals row, a measure pointing at the label
  column, a missing closing column when one count column is obvious), and verifies a `herd_counts` claim (code must read at least 2 class
  counts, otherwise the file becomes `unsure`). The report says how many answers needed a repair.
- **hybrid**: rules first; the model only when the rules say `unsure` or are under confidence 0.8; the layout that reads more classes wins (rules on
  a tie, they are free); a model `pig_records` is refused when the rules found a counts table (-> `unsure`).

## Dates (the one rule that never bends)

Day-first or month-first is **never decided by an arm**. Code may guess day-first, but every day/month-ambiguous style
(`dd/MM/yy`, `MM/dd/yyyy`...) is always flagged `needs_confirmation`, even when only one order can work, exactly like the importer
(`dateFormatConfirmed`). The grader plays the person: it re-reads with the file's true order and counts the confirmations. A file
with no date gets as-of "needs a person" and the narrative says so.

## The narrative

`build_narrative(snapshot)` is deterministic. `check_narrative(text, allowed_numbers, allowed_dates) -> list[str]` (the exact
signature Agent C imports) rejects any number (digits or English words) outside the allowed set, any written date outside the
allowed dates (7 June 2026, 2026-06-07, 07/06/2026 all understood; either day/month reading may match), and decimals. It ignores numbers
inside an allowed date, so a year is never mistaken for a count. The "no count on the wrong class" rule needs per-class numbers, which that
signature cannot carry, so it lives in `check_narrative_classes(text, class_counts)`; `check_narrative_full(text, snapshot)` runs both.

## Protocol

Rules were written while looking at the whole corpus (I checked all 162 files before any split discipline), so the rules numbers on
test are NOT blind. The model arms follow the protocol: first prompt run on dev, at most one revision, test once.

## Results

Full reports: `results/counts-<arm>-<split>.md` (`counts-qwen-dev-v1.md` is the first run on dev, `-v2` the revised one).
Sanity arms on all 162 files: **oracle 100%** on every measure; **always_pig 67%** route-correct with **43 of 43 counts tables sent to
pig_records** (the worst error) and 0 of 10 hard negatives sent to `unsure`.

**The one revision (tuned on dev only).** The first dev run of `qwen` (v1) was 96% route-correct but its layouts were often wrong in
the same ways: `date_col` pointed at a count column and the flow columns (in/out/deaths/sales) were mixed up, so 14 of 20 reported
inconsistencies were false (precision 30%), and two good files became `unsure`. The prompt was NOT changed, so no new model run was
needed. The revision is in code (`normalise_layout`, `verify`): a `date_col` must hold dates, a measure column named by a header word
(Closing, Sold, Deaths...) takes that role, and a `herd_counts` claim needs >= 3 readable classes (was 2). The v2 numbers re-score the SAME model answers.

### Routing, all kinds of file (dev = 113 files, test = 49 files)

| arm | split | route correct | counts table sent to pig_records (worst) | pig list sent to herd_counts | hard negatives sent to `unsure` | good files sent to `unsure` |
|---|---|---|---|---|---|---|
| rules | dev | 99% (112/113) | 0 of 32 | 0 of 72 | 8 of 9 (missed: neg-10 pen inventory) | 0 |
| rules | test | 100% (49/49) | 0 of 11 | 0 of 37 | 1 of 1 | 0 |
| qwen v1 | dev | 96% (109/113) | 0 of 32 | 0 of 72 | 7 of 9 | 2 |
| qwen v2 | dev | 99% (112/113) | 0 of 32 | 0 of 72 | 8 of 9 (missed: neg-10) | 0 |
| **qwen v2** | **test** | 98% (48/49) | 0 of 11 | 0 of 37 | **0 of 1 (neg-03)** | 0 |
| hybrid | dev | 99% (112/113) | 0 of 32 | 0 of 72 | 8 of 9 (missed: neg-10) | 0 |
| **hybrid** | **test** | 98% (48/49) | 0 of 11 | 0 of 37 | **0 of 1 (neg-03)** | 0 |

### Reading the counts table (files that really are counts tables: dev 32, test 11; every class exactly right)

| arm | split | tier A (exact weekly report) | tier B | tier C | look-alikes | all | farm name | as-of date | silent wrong counts |
|---|---|---|---|---|---|---|---|---|---|
| rules | dev | 100% (12/12) | 40% (4/10) | 71% (5/7) | 100% (3/3) | 75% (24/32) | 100% | 100% | 0 (all 8 wrong reads carry a `problems` note) |
| rules | test | 100% (4/4) | 0% (0/2) | 100% (5/5) | n/a | 82% (9/11) | 100% | 100% | 0 |
| qwen v2 | dev | 100% (12/12) | 90% (9/10) | 100% (7/7) | 100% (3/3) | 97% (31/32) | 97% | 100% | 1 (count-b-01) |
| qwen v2 | test | 100% (4/4) | 100% (2/2) | 100% (5/5) | n/a | 100% (11/11) | 91% (10/11) | 100% | 0 |
| hybrid | dev | 100% (12/12) | 90% (9/10) | 100% (7/7) | 100% (3/3) | 97% (31/32) | 100% | 100% | 1 (count-b-01) |
| hybrid | test | 100% (4/4) | 100% (2/2) | 100% (5/5) | n/a | 100% (11/11) | 100% | 100% | 0 |

- **The rules read the weekly-report tier exactly: 16 of 16 files (dev 12, test 4): every class, farm name, date and issue.** They fail tiers B/C only
  on rows named with words the word table lacks (Suckers, Baconers...), and say so (confidence 0.5 and a note); none of those errors is silent.
- Dates: 100% right after the simulated person confirmed the day/month order, for every arm. The person had to confirm 15 dates on dev and 6 on test;
  none was avoidable (each was an order-sensitive style) and there were 0 silent date errors. The 4 no-date files all correctly came back "needs a person".
- Inconsistencies (injected: 7 in dev, 1 in test): every arm found all of them. False alarms: rules 0, hybrid 0, qwen v2 1 (qwen v1: 14).
- The sentence from `build_narrative` passed `check_narrative_full` on every counts file that was read.

### Cost

| arm | split | model calls | files asked | model time | saved vs asking about every file |
|---|---|---|---|---|---|
| qwen v2 (same answers as v1) | dev | 113 | 113 of 113 | 3360 s (29.7 s per call) | 0% |
| qwen v2 | test | 49 | 49 of 49 | 874 s (17.8 s per call) | 0% |
| hybrid | dev | 17 | 17 of 113 | 449 s | **96 calls saved (85%)** |
| hybrid | test | 3 | 3 of 49 | 67 s | **46 calls saved (94%)** |

(Seconds per call are noisy: other jobs shared the Ollama server. A cached reply keeps the time of the run that made it.)

### What the results do and do not show (read before quoting any number)

1. **Small samples.** The test split is 49 files: 11 counts tables (4 tier A, 2 tier B, 5 tier C) and **one** hard negative. "100% on test" is 11 of 11.
   The hash split put 9 of the 10 hard negatives in dev. Look at dev and test together, and at the failures named below.
2. **My corpus, my words.** I wrote the generator, the labels and the rules' word table. Tier A is the real report with random numbers, so reading it
   exactly proves the rules read that layout, not other farms'. Tiers B and C are my idea of what farms do. The label words were chosen to be hard for
   the rules; real farms may use words neither the rules nor the model know.
3. **The rules were written while looking at all 162 files**, so their test numbers are not blind. Only the model arm followed dev -> one revision -> test once.
4. **The one real model failure on test: `neg-03`**, a table of codes (`R0,963,BBB,5`). The model invented class labels for the codes (`R0` = piglet, ..., `R8` = piglet again) and
   the check "code reads >= 3 class counts" passed because the model pointed at real cells. `qwen` and `hybrid` both routed it to `herd_counts`; the rules alone said
   `unsure`. **A cheap fix exists that I did NOT apply, because I found it on test**: reject a layout where two different labels name the same class (the extractor already notes "two
   rows name the class"), outside the dated long format. Apply it and re-check on fresh files. Until then a model-routed `herd_counts` deserves a person's look.
5. `neg-10` (a pen inventory) is read as counts by every arm. Whether it is a hard negative is the owner's call (below).
6. `count-b-01` (dev): the model labelled "Baconers" as `barrow`; code read the file without a warning. A wrong label from the model cannot be caught by code unless it contradicts the numbers.
7. The model-written narrative arm (`counts_narrative_arm.py`, `run_counts narrative`) is written but I did **not** run it against the model. The checker itself is unit-tested.
8. The deterministic sentence always passes its own checker: that is a consistency test, not evidence about a model writing sentences.

## Decisions for the owner

1. Is a **per-pen table** (Pen, Sows, Piglets, Weaners) a counts snapshot or `unsure`? I assumed `unsure`.
2. Day/month: I followed the importer (any order-sensitive style asks a person, even when the text allows only one order). Say if a date like `19/06/26` should skip the question.
3. Should a counts file with fewer than 3 recognisable classes always go to a person? (I made 3 the minimum.)
4. Should the model's `herd_counts` route be accepted alone, or only when the rules or a second check agree? The `neg-03` failure argues for the second.
5. The class word table: add Suckers/Porkers/Baconers/Fatteners/Nursery pigs? It would make the rules better and the model less necessary; real Ghanaian words should come from real files.
6. `Transfer +/-`: what do they mean? I only use them in the check closing = opening + in - out - deaths - sales.
7. Merge `counts_classes.py` with Agent A's `classes.py` once both branches are in.
