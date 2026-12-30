# Arm `baseline`  (test split, 44 cases: 43 supported + 1 gap)

## 1. The proposal on its own (no human yet; supported cases)

| measure | value |
|---|---|
| columns mapped correctly | 61% |
| files with at least one SILENT mistake (wrong, and the app would not flag it) | 58% |
| files read correctly (right headers, right row count) | 98% (all 44 cases) |

### Columns right, by header type

| header type | columns | mapped correctly |
|---|---|---|
| header the proposer was taught (SEEN) | 170 | 100% |
| header it was NOT taught (UNSEEN) | 107 | 0% |

*Read this before the headline above.* The baseline only knows the names in its list, so it is right on SEEN and wrong on UNSEEN almost by construction; its overall percentage mostly reflects how many unseen headers the corpus contains (an ASSUMPTION: 35% of Ghana-style and 60% of stress columns). The UNSEEN row is the real test for an AI proposer.

## 2. After the human step

| human model | actions / file | imports perfect | imports with wrong pigs | stuck | pigs exactly right |
|---|---|---|---|---|---|
| fixes only what the app flags | 3.0 | 42% | 56% | 2% | 52% |
| also checks every column by eye | 3.9 | 100% | 0% | 0% | 100% |

*imports with wrong pigs* = the import went through, nothing blocked it, but some pigs are wrong (for example a Weight column that was silently ignored). That is the dangerous outcome.

## 3. By category

| category | files | columns right | silent-mistake files | perfect (flagged-only human) | actions / file (diligent human) |
|---|---|---|---|---|---|
| ghana | 27 | 65% | 52% | 48% | 3.4 |
| stress | 7 | 33% | 86% | 14% | 6.1 |
| inject | 1 | 80% | 0% | 100% | 1.0 |
| classed | 8 | 69% | 62% | 38% | 3.9 |

## 4. By file feature (a file can have several)

| feature | files | columns right | silent-mistake files | perfect (flagged-only human) | actions / file (diligent human) |
|---|---|---|---|---|---|
| blank_rows | 8 | 59% | 38% | 62% | 3.9 |
| class:age | 3 | 77% | 33% | 67% | 3.0 |
| class:case_lower | 3 | 77% | 67% | 33% | 3.7 |
| class:farm_words | 3 | 71% | 67% | 33% | 4.3 |
| class:gender | 4 | 62% | 75% | 25% | 4.2 |
| class:no_sex_column | 3 | 58% | 67% | 33% | 4.7 |
| class:plural | 3 | 68% | 67% | 33% | 3.3 |
| date:MM/dd/yyyy | 3 | 30% | 100% | 0% | 6.0 |
| date:dd.MM.yyyy | 4 | 65% | 25% | 75% | 4.0 |
| date:dd/MM/yyyy | 26 | 64% | 65% | 35% | 3.6 |
| date:iso | 5 | 60% | 40% | 60% | 3.4 |
| enc:cp1252 | 4 | 71% | 25% | 75% | 3.2 |
| enc:utf-8 | 28 | 60% | 64% | 36% | 4.0 |
| enc:utf-8-sig | 11 | 61% | 55% | 45% | 3.8 |
| junk_columns | 14 | 53% | 79% | 21% | 4.8 |
| lb | 3 | 21% | 67% | 33% | 7.0 |
| no_weight | 9 | 59% | 56% | 44% | 3.8 |
| unseen_headers | 41 | 59% | 61% | 39% | 4.0 |

## 5. Gap cases (a format the importer cannot read today)

1 case(s); stuck: 1. Reasons: `title_row` x1.

## 6. Most common silent mistakes (wrong, and nothing flagged them)

- `weightKg:dropped`: 11 file(s)
- `motherTagId:dropped`: 11 file(s)
- `notes:dropped`: 8 file(s)
- `fatherTagId:dropped`: 6 file(s)
- `genderClassification:dropped`: 2 file(s)
- `castrated:dropped`: 1 file(s)

## 7. What the app asked a person to settle

- `missingField`: 37 file(s)
- `confirmDateOrder`: 18 file(s)
- `unknownCastratedValues`: 2 file(s)
- `unknownClassValues`: 2 file(s)
- `straySexValues`: 1 file(s)
- `strayClassValues`: 1 file(s)

## 8. First cases that went wrong (flagged-only human)

| case | outcome | exact rows | silent mistakes |
|---|---|---|---|
| ghana-002 | wrong pigs imported | 6/20 | notes:dropped |
| ghana-003 | wrong pigs imported | 0/47 | weightKg:dropped |
| ghana-005 | wrong pigs imported | 13/34 | motherTagId:dropped, fatherTagId:dropped |
| ghana-009 | wrong pigs imported | 3/13 | motherTagId:dropped, notes:dropped |
| ghana-030 | wrong pigs imported | 10/51 | notes:dropped |
| ghana-031 | wrong pigs imported | 4/26 | notes:dropped |
| ghana-032 | wrong pigs imported | 3/14 | motherTagId:dropped, notes:dropped |
| ghana-033 | wrong pigs imported | 0/20 | weightKg:dropped, fatherTagId:dropped |
| ghana-038 | wrong pigs imported | 0/57 | weightKg:dropped |
| ghana-042 | wrong pigs imported | 9/42 | motherTagId:dropped, fatherTagId:dropped |

## 10. Class columns (the `classed` files)

| measure | value |
|---|---|
| class columns mapped correctly | 78% (9 columns in 8 files) |
|  ...with a header the proposer was taught (SEEN) | 100% (7) |
|  ...with a header it was NOT taught (UNSEEN) | 0% (2) |
| class columns invented in a file that has none, or in the wrong family (all files) | 0 |
| files whose class words are all read as the importer would need (7 files where the column was found) | 57% |
| files with age cells that contradict the birth date where the app WARNED | n/a of 0 |
| classed files with at least one SILENT mistake | 62% |

| feature | files | columns right | perfect (flagged-only human) | actions / file (diligent human) |
|---|---|---|---|---|
| age class only | 3 | 77% | 67% | 3.0 |
| sex class only | 4 | 62% | 25% | 4.2 |
| age + sex class columns | 1 | 71% | 0% | 5.0 |
| no Sex column (sex comes from the class) | 3 | 58% | 33% | 4.7 |
| farm-specific words (Sucker, Porker ...) | 3 | 71% | 33% | 4.3 |
| plural words | 3 | 68% | 33% | 3.3 |
| lower-case words | 3 | 77% | 33% | 3.7 |
| mixed capitalisation | 1 | 50% | 0% | 6.0 |
