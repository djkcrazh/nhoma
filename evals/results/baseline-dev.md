# Arm `baseline`  (dev split, 86 cases: 84 supported + 2 gap)

## 1. The proposal on its own (no human yet; supported cases)

| measure | value |
|---|---|
| columns mapped correctly | 59% |
| files with at least one SILENT mistake (wrong, and the app would not flag it) | 62% |
| files read correctly (right headers, right row count) | 98% (all 86 cases) |

### Columns right, by header type

| header type | columns | mapped correctly |
|---|---|---|
| header the proposer was taught (SEEN) | 316 | 100% |
| header it was NOT taught (UNSEEN) | 223 | 2% |

*Read this before the headline above.* The baseline only knows the names in its list, so it is right on SEEN and wrong on UNSEEN almost by construction; its overall percentage mostly reflects how many unseen headers the corpus contains (an ASSUMPTION: 35% of Ghana-style and 60% of stress columns). The UNSEEN row is the real test for an AI proposer.

## 2. After the human step

| human model | actions / file | imports perfect | imports with wrong pigs | stuck | pigs exactly right |
|---|---|---|---|---|---|
| fixes only what the app flags | 3.1 | 39% | 56% | 5% | 52% |
| also checks every column by eye | 4.0 | 100% | 0% | 0% | 100% |

*imports with wrong pigs* = the import went through, nothing blocked it, but some pigs are wrong (for example a Weight column that was silently ignored). That is the dangerous outcome.

## 3. By category

| category | files | columns right | silent-mistake files | perfect (flagged-only human) | actions / file (diligent human) |
|---|---|---|---|---|---|
| ghana | 53 | 62% | 51% | 49% | 3.5 |
| stress | 10 | 53% | 80% | 20% | 4.4 |
| inject | 5 | 52% | 60% | 40% | 4.2 |
| classed | 16 | 56% | 88% | 19% | 5.4 |

## 4. By file feature (a file can have several)

| feature | files | columns right | silent-mistake files | perfect (flagged-only human) | actions / file (diligent human) |
|---|---|---|---|---|---|
| blank_rows | 12 | 62% | 50% | 58% | 4.0 |
| class:age | 3 | 59% | 100% | 0% | 4.7 |
| class:both | 5 | 64% | 100% | 20% | 5.8 |
| class:case_lower | 3 | 55% | 67% | 33% | 5.7 |
| class:case_mixed | 3 | 65% | 67% | 33% | 4.3 |
| class:case_upper | 4 | 32% | 100% | 0% | 7.0 |
| class:contradicts_dob | 4 | 48% | 100% | 0% | 6.0 |
| class:farm_words | 5 | 66% | 60% | 40% | 5.2 |
| class:gender | 3 | 60% | 67% | 33% | 4.3 |
| class:general | 5 | 43% | 80% | 20% | 6.0 |
| class:no_sex_column | 4 | 50% | 100% | 0% | 7.0 |
| class:plural | 3 | 70% | 100% | 33% | 5.0 |
| date:MM/dd/yyyy | 4 | 60% | 50% | 50% | 4.5 |
| date:dd-MM-yyyy | 5 | 61% | 80% | 20% | 4.2 |
| date:dd.MM.yyyy | 5 | 50% | 80% | 20% | 4.2 |
| date:dd/MM/yyyy | 54 | 59% | 54% | 46% | 4.1 |
| date:iso | 12 | 57% | 75% | 25% | 3.2 |
| enc:cp1252 | 11 | 63% | 55% | 55% | 4.1 |
| enc:utf-8 | 36 | 59% | 56% | 44% | 3.8 |
| enc:utf-8-sig | 37 | 59% | 70% | 30% | 4.1 |
| injection | 5 | 52% | 60% | 40% | 4.2 |
| junk_columns | 20 | 56% | 65% | 35% | 4.5 |
| lb | 5 | 46% | 80% | 20% | 4.4 |
| no_breed | 9 | 54% | 67% | 33% | 4.8 |
| no_weight | 15 | 59% | 47% | 53% | 3.7 |
| shuffled | 3 | 47% | 100% | 0% | 3.7 |
| unseen_headers | 81 | 58% | 64% | 37% | 4.1 |

## 5. Gap cases (a format the importer cannot read today)

2 case(s); stuck: 2. Reasons: `title_row` x2.

## 6. Most common silent mistakes (wrong, and nothing flagged them)

- `weightKg:dropped`: 27 file(s)
- `notes:dropped`: 15 file(s)
- `castrated:dropped`: 11 file(s)
- `fatherTagId:dropped`: 10 file(s)
- `motherTagId:dropped`: 9 file(s)
- `genderClassification:dropped`: 5 file(s)
- `sex:dropped`: 5 file(s)
- `ageClassMismatch:missed`: 2 file(s)
- `classification:dropped`: 1 file(s)

## 7. What the app asked a person to settle

- `missingField`: 74 file(s)
- `confirmDateOrder`: 39 file(s)
- `strayClassValues`: 4 file(s)
- `unknownCastratedValues`: 2 file(s)
- `ageClassMismatch`: 2 file(s)
- `straySexValues`: 1 file(s)

## 8. First cases that went wrong (flagged-only human)

| case | outcome | exact rows | silent mistakes |
|---|---|---|---|
| ghana-007 | wrong pigs imported | 0/13 | weightKg:dropped, motherTagId:dropped |
| ghana-008 | wrong pigs imported | 0/55 | weightKg:dropped, castrated:dropped |
| ghana-011 | wrong pigs imported | 8/12 | motherTagId:dropped |
| ghana-013 | wrong pigs imported | 27/55 | fatherTagId:dropped, castrated:dropped |
| ghana-015 | wrong pigs imported | 7/28 | motherTagId:dropped, castrated:dropped |
| ghana-017 | wrong pigs imported | 0/44 | weightKg:dropped, notes:dropped |
| ghana-018 | wrong pigs imported | 0/43 | weightKg:dropped, castrated:dropped, notes:dropped |
| ghana-020 | wrong pigs imported | 0/44 | weightKg:dropped, motherTagId:dropped |
| ghana-021 | wrong pigs imported | 0/49 | weightKg:dropped |
| ghana-023 | wrong pigs imported | 0/52 | weightKg:dropped, fatherTagId:dropped |

## 10. Class columns (the `classed` files)

| measure | value |
|---|---|
| class columns mapped correctly | 71% (21 columns in 16 files) |
|  ...with a header the proposer was taught (SEEN) | 100% (11) |
|  ...with a header it was NOT taught (UNSEEN) | 40% (10) |
| class columns invented in a file that has none, or in the wrong family (all files) | 0 |
| files whose class words are all read as the importer would need (13 files where the column was found) | 69% |
| files with age cells that contradict the birth date where the app WARNED | 50% of 4 |
| classed files with at least one SILENT mistake | 88% |

| feature | files | columns right | perfect (flagged-only human) | actions / file (diligent human) |
|---|---|---|---|---|
| age class only | 3 | 59% | 0% | 4.7 |
| sex class only | 3 | 60% | 33% | 4.3 |
| one mixed class column | 5 | 43% | 20% | 6.0 |
| age + sex class columns | 5 | 64% | 20% | 5.8 |
| no Sex column (sex comes from the class) | 4 | 50% | 0% | 7.0 |
| farm-specific words (Sucker, Porker ...) | 5 | 66% | 40% | 5.2 |
| age cells contradict the birth date | 4 | 48% | 0% | 6.0 |
| plural words | 3 | 70% | 33% | 5.0 |
| lower-case words | 3 | 55% | 33% | 5.7 |
| UPPER-CASE words | 4 | 32% | 0% | 7.0 |
| mixed capitalisation | 3 | 65% | 33% | 4.3 |
