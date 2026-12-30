# Arm `qwen`  (test split, 44 cases: 43 supported + 1 gap)

## 1. The proposal on its own (no human yet; supported cases)

| measure | value |
|---|---|
| columns mapped correctly | 99% |
| files with at least one SILENT mistake (wrong, and the app would not flag it) | 12% |
| files read correctly (right headers, right row count) | 98% (all 44 cases) |

### Columns right, by header type

| header type | columns | mapped correctly |
|---|---|---|
| header the proposer was taught (SEEN) | 170 | 98% |
| header it was NOT taught (UNSEEN) | 107 | 99% |

*Read this before the headline above.* The baseline only knows the names in its list, so it is right on SEEN and wrong on UNSEEN almost by construction; its overall percentage mostly reflects how many unseen headers the corpus contains (an ASSUMPTION: 35% of Ghana-style and 60% of stress columns). The UNSEEN row is the real test for an AI proposer.

## 2. After the human step

| human model | actions / file | imports perfect | imports with wrong pigs | stuck | pigs exactly right |
|---|---|---|---|---|---|
| fixes only what the app flags | 1.1 | 88% | 12% | 0% | 94% |
| also checks every column by eye | 1.3 | 100% | 0% | 0% | 100% |

*imports with wrong pigs* = the import went through, nothing blocked it, but some pigs are wrong (for example a Weight column that was silently ignored). That is the dangerous outcome.

## 3. By category

| category | files | columns right | silent-mistake files | perfect (flagged-only human) | actions / file (diligent human) |
|---|---|---|---|---|---|
| ghana | 27 | 100% | 0% | 100% | 1.1 |
| stress | 7 | 100% | 14% | 86% | 1.6 |
| inject | 1 | 100% | 0% | 100% | 0.0 |
| classed | 8 | 93% | 50% | 50% | 2.2 |

## 4. By file feature (a file can have several)

| feature | files | columns right | silent-mistake files | perfect (flagged-only human) | actions / file (diligent human) |
|---|---|---|---|---|---|
| blank_rows | 8 | 100% | 0% | 100% | 1.4 |
| class:age | 3 | 95% | 33% | 67% | 1.7 |
| class:case_lower | 3 | 95% | 33% | 67% | 1.7 |
| class:farm_words | 3 | 90% | 67% | 33% | 2.7 |
| class:gender | 4 | 88% | 75% | 25% | 3.0 |
| class:no_sex_column | 3 | 84% | 100% | 0% | 3.7 |
| class:plural | 3 | 95% | 33% | 67% | 2.0 |
| date:MM/dd/yyyy | 3 | 100% | 0% | 100% | 1.7 |
| date:dd.MM.yyyy | 4 | 100% | 0% | 100% | 1.0 |
| date:dd/MM/yyyy | 26 | 98% | 15% | 85% | 1.4 |
| date:iso | 5 | 100% | 0% | 100% | 0.2 |
| enc:cp1252 | 4 | 100% | 0% | 100% | 1.8 |
| enc:utf-8 | 28 | 99% | 11% | 89% | 1.1 |
| enc:utf-8-sig | 11 | 97% | 18% | 82% | 1.7 |
| junk_columns | 14 | 99% | 14% | 86% | 1.5 |
| lb | 3 | 100% | 0% | 100% | 1.0 |
| no_weight | 9 | 98% | 22% | 78% | 1.7 |
| unseen_headers | 41 | 98% | 12% | 88% | 1.3 |

## 5. Gap cases (a format the importer cannot read today)

1 case(s); stuck: 1. Reasons: `title_row` x1.

## 6. Most common silent mistakes (wrong, and nothing flagged them)

- `sex:invented`: 3 file(s)
- `genderClassification:dropped`: 3 file(s)
- `weightKg:invented`: 2 file(s)
- `fatherTagId:dropped`: 1 file(s)

## 7. What the app asked a person to settle

- `confirmDateOrder`: 38 file(s)
- `unreadableDates`: 6 file(s)
- `missingField`: 2 file(s)

## 8. First cases that went wrong (flagged-only human)

| case | outcome | exact rows | silent mistakes |
|---|---|---|---|
| stress-001 | wrong pigs imported | 0/58 | weightKg:invented |
| classed-003 | wrong pigs imported | 19/31 | fatherTagId:dropped |
| classed-011 | wrong pigs imported | 0/43 | sex:invented, weightKg:invented, genderClassification:dropped |
| classed-012 | wrong pigs imported | 35/43 | sex:invented, genderClassification:dropped |
| classed-013 | wrong pigs imported | 48/58 | sex:invented, genderClassification:dropped |

## 10. Class columns (the `classed` files)

| measure | value |
|---|---|
| class columns mapped correctly | 67% (9 columns in 8 files) |
|  ...with a header the proposer was taught (SEEN) | 71% (7) |
|  ...with a header it was NOT taught (UNSEEN) | 50% (2) |
| class columns invented in a file that has none, or in the wrong family (all files) | 0 |
| files whose class words are all read as the importer would need (5 files where the column was found) | 100% |
| files with age cells that contradict the birth date where the app WARNED | n/a of 0 |
| classed files with at least one SILENT mistake | 50% |

| feature | files | columns right | perfect (flagged-only human) | actions / file (diligent human) |
|---|---|---|---|---|
| age class only | 3 | 95% | 67% | 1.7 |
| sex class only | 4 | 88% | 25% | 3.0 |
| age + sex class columns | 1 | 100% | 100% | 1.0 |
| no Sex column (sex comes from the class) | 3 | 84% | 0% | 3.7 |
| farm-specific words (Sucker, Porker ...) | 3 | 90% | 33% | 2.7 |
| plural words | 3 | 95% | 67% | 2.0 |
| lower-case words | 3 | 95% | 67% | 1.7 |
| mixed capitalisation | 1 | 83% | 0% | 3.0 |

## 9. What the model calls cost

| measure | value |
|---|---|
| files | 44 |
| seconds per file (median / slowest / total) | 20 / 33 / 15.0 min |
| tokens per file (prompt / answer) | 2069 / 257 |
| files that needed a retry | 0 |
| files with no usable answer even after the retry | 0 |
