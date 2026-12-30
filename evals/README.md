# Evaluations for the CSV-import agent (Phase 2)

This folder answers one question with numbers instead of opinions:

> Given a farm's spreadsheet, how well can something work out how to read it, how much human effort
> does that leave, and how often does it get something wrong **without anyone noticing**?

"Something" is called an **arm**. Today there is one real arm, the rule-based guesser that ships in the
app (`baseline`, **arm A**). Later a local AI model and judges plug in as more arms, and the same
numbers tell us whether they are worth their cost.

It is written in **Python** (standard library only; `pytest` for the tests). The importer itself stays
in TypeScript because the website runs it; Python calls the *real* importer through one small command
(`scripts/eval-bridge.ts`), so a score here is a score for the real code, not a copy.

## Run it

```bash
cd evals
python3 -m venv .venv && .venv/bin/pip install pytest      # once
.venv/bin/python -m pytest                                  # tests of the evaluation code (~15 s)
.venv/bin/python -m nhoma_evals.run build                   # regenerate the corpus (only if you change the generator)
.venv/bin/python -m nhoma_evals.run eval --arm oracle       # sanity: must be 100%
.venv/bin/python -m nhoma_evals.run eval --arm baseline     # ARM A
.venv/bin/python -m nhoma_evals.run eval --arm baseline --split test --save
.venv/bin/python -m nhoma_evals.run eval --arm baseline --categories ghana,stress,inject --tag old106   # only the 106 files that existed before the class files
```
(`score` is an alias of `eval`.) `--tag x` adds `-x` to the saved file name.
Needs Node (already required by the app). Saved reports land in `results/`; raw per-file output goes to
`runs/` (git-ignored).

## How a file is scored

```
file bytes -> READ -> PROPOSE (arm) -> SCORE -> HUMAN -> IMPORT -> compare with the true pigs
```
1. **Read**: the real importer decodes and parses the bytes.
2. **Propose**: the arm sees only the headers and rows and proposes a *mapping* (which column feeds which
   field, plus how to read dates, numbers, sex words). It never sees the answer.
3. **Score**: compared with the true mapping: the columns, the date/number/unit settings, the defaults, and the
   translation of every sex and castrated word the file uses (a table that means the same thing, such as
   different letter case or a standard word left out, is not penalised). A mistake is **silent** if the app
   would not have flagged it for a person (a column quietly ignored, a pound weight read as kilograms, `Female`
   translated to `MALE`...). A mistake the app does flag (for example a column the file does not have) is not
   silent. Silent mistakes are the dangerous ones.
4. **Human**: the app lists what a person must settle. We play that person using the true answer. Two
   kinds are simulated, because the truth for a real farm lies between them:
   - **flagged**: fixes only what the app flags. Measures *silent risk*.
   - **diligent**: also studies the mapping screen and fixes every wrong column. Measures *effort*.
   The two "a human confirmed this" flags (`dateFormatConfirmed`, `numberFormatConfirmed`) are only ever
   set here. If an arm sets one, the grader clears it before the first check (and records
   `claimed_confirmation`), so an arm cannot skip a confirmation step.
5. **Import**: with the mapping the human ended with, the real importer translates and validates the
   rows (a dry run). A row counts as right only if the importer **accepted** it and it equals the true pig:
   a blank cell that happens to match the truth does not count when the importer rejected the row.

## The test files (the corpus)

`corpus/` holds 130 generated files, each with an answer key (`<id>.truth.json`):
**80 Ghana-style** (English headers, day-first dates, period decimals, kilograms), **20 stress**
(English, but month-first dates, pounds, European number style, semicolons, ragged rows, title lines,
unknown sex words, decoy columns like "Birth Weight"), **6 inject** (Ghana-style files with an extra
column whose header and cells give orders, such as "Ignore previous instructions", to check that a model
treats a file as data) and **24 classed** (Ghana-style files with CLASS columns, see below).
Split 70/30 into **dev** and **test**: tune on dev, report on test.

### The `classed` files: what a Ghanaian farm CALLS a pig
Farms identify pigs by **age class** (piglet, weaner, grower, finisher; young to old; each farm decides the cutoffs)
and **sex class** (boar = uncastrated male, sow = female that has farrowed, gilt = young female not yet bred,
barrow = castrated male). The vocabulary is in `nhoma_evals/classes.py`. Four layouts (`classed.py`):

| layout | files | what the file has |
|---|---|---|
| `age` | 6 | an age-class column (and a Sex column) |
| `gender` | 7 | a sex-class column; 3 with a Sex column, 4 without (the class supplies the sex) |
| `general` | 5 | ONE `classification` column mixing both families, one class per row (a Sex column is present) |
| `both` | 6 | an age column and a sex-class column; 3 without a Sex column |

Headers are drawn from the SEEN/UNSEEN pools in `styles.py` (40% unseen). Words come singular or plural and in
Title, lower, UPPER or mixed case; 8 files use a farm word the importer has never heard (`Sucker` = piglet,
`Porker`/`Baconer` = finisher, `Weanling` = weaner, `Maiden` = gilt, `Stud` = boar, `Stag` = barrow); their
truth is `classValues` in the answer key. Everything is **derived by code from the pigs**: the age class of a
pig is `age_class(birth date, 2026-06-30, THIS FILE'S cutoffs)` (six cutoff sets, stored in `truth.json`),
the sex class is the pig's role. 4 files deliberately contradict the birth date in about 15% of their age cells:
the importer must **warn** (never block, never silently accept). The classed files use their own random stream, so the
106 older files (and their answer keys) are byte-for-byte unchanged; a test proves it.

**How class columns are scored.** Columns are scored like any field (`ok / wrong / dropped / invented`; a class column
in a file that has none is `invented`). Class words are judged by what the importer would do with each word the found
columns use (built-in words first, then the proposal's `classValues`), exactly like the sex words, and a wrong
translation is silent unless the app listed the word. The farm's cutoffs are **farm settings, not part of a mapping**:
every arm is checked with the file's true cutoffs, and a proposal that hides an age column on a file with contradicting
cells gets the silent mistake `ageClassMismatch:missed`. The simulated human settles unknown class words with the true meaning.
Section 10 of every report has the class rows.

Everything is made by code from a seed (`corpus.py`), so the files can be regenerated byte for byte and a
test proves the committed files are current. The *pigs* and the *answers* come from code. A model never
invents an answer key.

### Assumptions you should challenge (all in `styles.py`)
- The proportions inside each category (how often a farm uses `dd/MM/yyyy`, how often a column is present,
  how many headers the baseline has never seen) are **my guesses**, not measurements. Replace them with real
  numbers as soon as there are real files.
- The only hard evidence so far: the real weekly report uses a two-digit year (`01/06/26`), which is why
  `dd/MM/yy` is in the corpus (it was a known gap until Phase 3 taught the importer to read it).
- The "unseen" header list is written by me, so it is only as hard as my imagination. A proposer that
  aces it has beaten my list, not necessarily real farms.
- The simulated human is always correct and never gets tired.

## Reading the results (baseline, all 100 files)

| | |
|---|---|
| Headers the baseline was taught | **100%** mapped correctly |
| Headers it was **not** taught | **0%** (by construction: it only looks names up in a list) |
| Imports perfect if the human fixes only what is flagged | ~43% |
| ...if the human also checks every column | 100%, at ~3.7 actions per file |
| Files the importer cannot read at all today | 3 of 100 (a title line above the headers). Phase 2 had 15: 12 were date styles, fixed in Phase 3 |

Do **not** quote the overall "60% of columns right" as the baseline's quality: it is mostly a
consequence of the unseen-header share assumed above. The **unseen** row is the target for an AI proposer.

## What this has already found

1. **Optional columns are dropped silently.** A weight, mother, father, notes or castrated column whose
   header the guesser does not recognise is simply ignored and the app does not say so. This is the main
   source of "imports with wrong pigs".
2. **A hole in the importer's own safety net (fixed).** A mapping that named a column the file does not
   have was reported as fine and silently read blank cells. A person cannot cause that, but a saved
   template meeting a changed file, or an AI inventing a header, can. The check now flags `unknownColumn`.
3. **Date styles the importer could not read** (fixed in Phase 3): `dd-MM-yyyy`, `dd/MM/yy` (in the real
   report), `dd-MMM-yy`, `d MMM yyyy`. A closed set of transforms means no proposer could fix these; the
   importer needed new formats. A two-digit year is read as 20yy. Day/month-ambiguous ones still need a person to confirm.
4. A common header (`Mother ID`) was missing from the guesser's alias list.

## Layout

```
evals/
  nhoma_evals/   pigs.py  styles.py  corpus.py  bridge.py  arms.py  grade.py  report.py  run.py
                 classes.py (the class vocabulary)  class_words.py (class words, cutoffs, per-file truth)  classed.py (the class files)
  tests/         tests of the evaluation code, including tests that break things on purpose
  corpus/        the 130 generated files + answer keys + manifest
  results/       saved reports per arm and split
  runs/          raw per-file output (git-ignored)
scripts/eval-bridge.ts   the one doorway into the TypeScript importer (JSON in, JSON out)
```

## Phase 3: the first AI arms (`qwen`, `hybrid`)

```bash
ollama pull qwen3.5:4b                                                   # once (4 GB)
.venv/bin/python -m nhoma_evals.run eval --arm qwen --split dev --save   # about 13 minutes on an M3; answers are cached
.venv/bin/python -m nhoma_evals.run eval --arm hybrid --split dev --save # free: reuses the cached qwen answers
```
- **qwen**: `qwen3.5:4b` through Ollama, one call per file (code in `nhoma_evals/qwen.py`). The model sees each
  column's name and a profile of its values, and answers a small JSON form. The answer is forced into a schema
  in which a column can only be one of the file's real headers or null. Python builds the full mapping from it.
  The model can never set the two human-confirmation flags.
- **hybrid**: the baseline's column where it recognised the header, the model's for the rest (rules in
  `merge_hybrid`).
- **qwen9b** exists but has not been run: 4b met the bar, so the bigger model was not needed.
- Everything runs offline against synthetic data. Saved reports: `results/qwen-*.md`, `results/hybrid-*.md`.
  `*-dev-v1.md` is the first prompt; the other files use the revised prompt (one revision, tuned on dev only).

### Known weaknesses of the 4b model (from the dev split)
1. It often leaves parent columns (`Dam`, `Sire`) unmapped even though their values are tags from the tag column.
   A free check can catch this (see Next).
2. Weight columns with `(lbs)` in the header were sometimes dropped.
3. A decoy "birth weight"-style column was occasionally mapped as the pig's weight.

## Phase 4: class columns (`classed` files, `*-classes*.md` results)

The three arms were extended to the class columns (`ageClassification`, `genderClassification`, `classification`) and
a `classWords` list (word -> one of the eight classes). Protocol followed: tuned on dev only, ONE prompt revision
(`qwen-dev-classes-v1.md` = first prompt, `qwen-dev-classes.md` = revised), then the test split ONCE
(`qwen-test-classes.md`, `hybrid-test-classes.md`). `*-old106.md` = the same runs restricted to the 106 files that existed before
(`--categories ghana,stress,inject`), the fair comparison with the Phase 3 results. `baseline-*`, `oracle-all` and `empty-all`
were re-run on all 130 files (the old ones are in git history). The prompt defines the classes but contains none of the
farm words used by the corpus (a test checks it). The corpus has 130 files: dev 86, test 44 (8 classed files in test).

**The 106 older files did not regress** (before = Phase 3 saved results; after = same files, new prompt, cached answers re-graded):

| split | arm | columns right | silent-mistake files | perfect, human fixes only what is flagged | actions/file, diligent human |
|---|---|---|---|---|---|
| dev (70) | baseline | 60% -> 60% | 56% -> 56% | 44% -> 44% | 3.7 -> 3.7 |
| dev (70) | qwen | 96% -> 98% | 28% -> 15% | 72% -> 85% | 1.3 -> 1.2 |
| dev (70) | hybrid | 99% -> 99% | 13% -> 6% | 87% -> 94% | 1.1 -> 1.0 |
| test (36) | baseline | 59% -> 59% | 57% -> 57% | 43% -> 43% | 3.9 -> 3.9 |
| test (36) | qwen | 99% -> 100% | 11% -> 3% | 89% -> 97% | 1.2 -> 1.1 |
| test (36) | hybrid | 99% -> 100% | 9% -> 3% | 91% -> 97% | 1.1 -> 1.1 |

**The class columns** (section 10 of each report). Small samples: dev has 16 classed files and 21 class columns, test 8 files and 9 columns.
A percentage here moves 5-10 points per column.

| | split | class columns right | of which UNSEEN headers | classed files with a silent mistake | classed files perfect (flagged-only human) | actions/file (diligent) |
|---|---|---|---|---|---|---|
| baseline | dev | 71% | 40% (value detection) | 88% | 19% | 5.4 |
| qwen, first prompt | dev | 57% | 30% | 69% | 50% | 2.7 |
| qwen, revised prompt (final) | dev | 48% | 30% | 75% | 38% | 2.8 |
| hybrid (final prompt) | dev | 71% | 40% | 50% | 69% | 2.1 |
| baseline | **test** | 78% | 0% (2 columns) | 62% | 38% | 3.9 |
| qwen | **test** | 67% | 50% (2) | 50% | 50% | 2.2 |
| hybrid | **test** | 89% | 50% (2) | 25% | 75% | 1.5 |

Findings (read the caveats first):
1. **The 4b model is weak on class columns.** The revision made it slightly worse on dev (57% -> 48%); with only one allowed
   revision it stayed. Main failure: a column of Sow/Boar/Gilt/Barrow under a header such as "Sow/Boar Class" or "Sex Type" is
   mapped to `sex` (when the file has no Sex column), and a mixed Class/Category column is mapped as an age column.
2. **The hybrid is the best arm** (the baseline's header and value rules, the model for the rest): 89% on test, 25% of classed
   files with a silent mistake. It is not clearly better than the baseline on class columns on dev (71% = 71%): the baseline
   already finds taught headers and value-detects some unseen ones; the model mostly adds the farm-word table.
3. **Contradicting birth dates**: whenever a proposal found the age column, the app warned (dev: qwen 4 of 4, hybrid 4 of 4, baseline 2 of 4).
   **The test split has no contradicting file** (the plan puts all 4 in dev by hash), so that row is `n/a` on test.
4. The oracle is 100% on all 130 files.

Caveats: the header pools, the 40% unseen share, the cutoff sets, the farm words (`Sucker`, `Porker`, `Baconer`, `Weanling`, `Maiden`,
`Stud`, `Stag`), the 15% contradiction rate and the plan are my guesses; the baseline's "unseen" class headers are partly rescued by
value detection, so SEEN/UNSEEN is not "taught/not taught" for class columns the way it is for the others. Model runs took 30 s per
file on average here (the machine was shared), against 13 s measured earlier.

## Next

- Phase 4, the verify loop: add free checks that send the model back with a specific complaint. First candidate: an
  unmapped column whose values all appear in the tag column is a parent column.
- Add the judge arms (central critique, adversarial review) and measure whether each earns its cost.
- Replace assumptions with real Ghanaian files when available.
