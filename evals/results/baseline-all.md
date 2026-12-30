# Arm `baseline`  (all split, 130 cases: 127 supported + 3 gap)

## 1. The proposal on its own (no human yet; supported cases)

| measure | value |
|---|---|
| columns mapped correctly | 60% |
| files with at least one SILENT mistake (wrong, and the app would not flag it) | 61% |
| files read correctly (right headers, right row count) | 98% (all 130 cases) |

### Columns right, by header type

| header type | columns | mapped correctly |
|---|---|---|
| header the proposer was taught (SEEN) | 486 | 100% |
| header it was NOT taught (UNSEEN) | 330 | 1% |

*Read this before the headline above.* The baseline only knows the names in its list, so it is right on SEEN and wrong on UNSEEN almost by construction; its overall percentage mostly reflects how many unseen headers the corpus contains (an ASSUMPTION: 35% of Ghana-style and 60% of stress columns). The UNSEEN row is the real test for an AI proposer.

## 2. After the human step

| human model | actions / file | imports perfect | imports with wrong pigs | stuck | pigs exactly right |
|---|---|---|---|---|---|
| fixes only what the app flags | 3.0 | 40% | 56% | 4% | 52% |
| also checks every column by eye | 3.9 | 100% | 0% | 0% | 100% |

*imports with wrong pigs* = the import went through, nothing blocked it, but some pigs are wrong (for example a Weight column that was silently ignored). That is the dangerous outcome.

## 3. By category

| category | files | columns right | silent-mistake files | perfect (flagged-only human) | actions / file (diligent human) |
|---|---|---|---|---|---|
| ghana | 80 | 63% | 51% | 49% | 3.4 |
| stress | 17 | 45% | 82% | 18% | 5.1 |
| inject | 6 | 56% | 50% | 50% | 3.7 |
| classed | 24 | 60% | 79% | 25% | 4.9 |

## 4. By file feature (a file can have several)

| feature | files | columns right | silent-mistake files | perfect (flagged-only human) | actions / file (diligent human) |
|---|---|---|---|---|---|
| blank_rows | 20 | 61% | 45% | 60% | 4.0 |
| class:age | 6 | 68% | 67% | 33% | 3.8 |
| class:both | 6 | 65% | 100% | 17% | 5.7 |
| class:case_lower | 6 | 66% | 67% | 33% | 4.7 |
| class:case_mixed | 4 | 62% | 75% | 25% | 4.8 |
| class:case_upper | 4 | 32% | 100% | 0% | 7.0 |
| class:contradicts_dob | 4 | 48% | 100% | 0% | 6.0 |
| class:farm_words | 8 | 68% | 62% | 38% | 4.9 |
| class:gender | 7 | 61% | 71% | 29% | 4.3 |
| class:general | 5 | 43% | 80% | 20% | 6.0 |
| class:no_sex_column | 7 | 53% | 86% | 14% | 6.0 |
| class:plural | 6 | 69% | 83% | 33% | 4.2 |
| date:MM/dd/yyyy | 7 | 47% | 71% | 29% | 5.1 |
| date:dd-MM-yyyy | 7 | 54% | 71% | 29% | 4.6 |
| date:dd.MM.yyyy | 9 | 57% | 56% | 44% | 4.1 |
| date:dd/MM/yy | 4 | 86% | 50% | 75% | 3.0 |
| date:dd/MM/yyyy | 80 | 61% | 58% | 42% | 4.0 |
| date:iso | 17 | 58% | 65% | 35% | 3.3 |
| enc:cp1252 | 15 | 65% | 47% | 60% | 3.9 |
| enc:utf-8 | 64 | 59% | 59% | 41% | 3.9 |
| enc:utf-8-sig | 48 | 59% | 67% | 33% | 4.0 |
| injection | 6 | 56% | 50% | 50% | 3.7 |
| junk_columns | 34 | 55% | 71% | 29% | 4.6 |
| lb | 8 | 36% | 75% | 25% | 5.4 |
| no_breed | 11 | 56% | 64% | 36% | 4.8 |
| no_weight | 24 | 59% | 50% | 50% | 3.7 |
| shuffled | 4 | 50% | 100% | 0% | 4.0 |
| unseen_headers | 122 | 58% | 63% | 38% | 4.1 |

## 5. Gap cases (a format the importer cannot read today)

3 case(s); stuck: 3. Reasons: `title_row` x3.

## 6. Most common silent mistakes (wrong, and nothing flagged them)

- `weightKg:dropped`: 38 file(s)
- `notes:dropped`: 23 file(s)
- `motherTagId:dropped`: 20 file(s)
- `fatherTagId:dropped`: 16 file(s)
- `castrated:dropped`: 12 file(s)
- `genderClassification:dropped`: 7 file(s)
- `sex:dropped`: 5 file(s)
- `ageClassMismatch:missed`: 2 file(s)
- `classification:dropped`: 1 file(s)

## 7. What the app asked a person to settle

- `missingField`: 111 file(s)
- `confirmDateOrder`: 57 file(s)
- `strayClassValues`: 5 file(s)
- `unknownCastratedValues`: 4 file(s)
- `straySexValues`: 2 file(s)
- `unknownClassValues`: 2 file(s)
- `ageClassMismatch`: 2 file(s)

## 8. First cases that went wrong (flagged-only human)

| case | outcome | exact rows | silent mistakes |
|---|---|---|---|
| ghana-002 | wrong pigs imported | 6/20 | notes:dropped |
| ghana-003 | wrong pigs imported | 0/47 | weightKg:dropped |
| ghana-005 | wrong pigs imported | 13/34 | motherTagId:dropped, fatherTagId:dropped |
| ghana-007 | wrong pigs imported | 0/13 | weightKg:dropped, motherTagId:dropped |
| ghana-008 | wrong pigs imported | 0/55 | weightKg:dropped, castrated:dropped |
| ghana-009 | wrong pigs imported | 3/13 | motherTagId:dropped, notes:dropped |
| ghana-011 | wrong pigs imported | 8/12 | motherTagId:dropped |
| ghana-013 | wrong pigs imported | 27/55 | fatherTagId:dropped, castrated:dropped |
| ghana-015 | wrong pigs imported | 7/28 | motherTagId:dropped, castrated:dropped |
| ghana-017 | wrong pigs imported | 0/44 | weightKg:dropped, notes:dropped |

## 10. Class columns (the `classed` files)

| measure | value |
|---|---|
| class columns mapped correctly | 73% (30 columns in 24 files) |
|  ...with a header the proposer was taught (SEEN) | 100% (18) |
|  ...with a header it was NOT taught (UNSEEN) | 33% (12) |
| class columns invented in a file that has none, or in the wrong family (all files) | 0 |
| files whose class words are all read as the importer would need (20 files where the column was found) | 65% |
| files with age cells that contradict the birth date where the app WARNED | 50% of 4 |
| classed files with at least one SILENT mistake | 79% |

| feature | files | columns right | perfect (flagged-only human) | actions / file (diligent human) |
|---|---|---|---|---|
| age class only | 6 | 68% | 33% | 3.8 |
| sex class only | 7 | 61% | 29% | 4.3 |
| one mixed class column | 5 | 43% | 20% | 6.0 |
| age + sex class columns | 6 | 65% | 17% | 5.7 |
| no Sex column (sex comes from the class) | 7 | 53% | 14% | 6.0 |
| farm-specific words (Sucker, Porker ...) | 8 | 68% | 38% | 4.9 |
| age cells contradict the birth date | 4 | 48% | 0% | 6.0 |
| plural words | 6 | 69% | 33% | 4.2 |
| lower-case words | 6 | 66% | 33% | 4.7 |
| UPPER-CASE words | 4 | 32% | 0% | 7.0 |
| mixed capitalisation | 4 | 62% | 25% | 4.8 |
