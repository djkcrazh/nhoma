# Arm `hybrid`  (dev split, 86 cases: 84 supported + 2 gap)

## 1. The proposal on its own (no human yet; supported cases)

| measure | value |
|---|---|
| columns mapped correctly | 98% |
| files with at least one SILENT mistake (wrong, and the app would not flag it) | 14% |
| files read correctly (right headers, right row count) | 98% (all 86 cases) |

### Columns right, by header type

| header type | columns | mapped correctly |
|---|---|---|
| header the proposer was taught (SEEN) | 316 | 100% |
| header it was NOT taught (UNSEEN) | 223 | 96% |

*Read this before the headline above.* The baseline only knows the names in its list, so it is right on SEEN and wrong on UNSEEN almost by construction; its overall percentage mostly reflects how many unseen headers the corpus contains (an ASSUMPTION: 35% of Ghana-style and 60% of stress columns). The UNSEEN row is the real test for an AI proposer.

## 2. After the human step

| human model | actions / file | imports perfect | imports with wrong pigs | stuck | pigs exactly right |
|---|---|---|---|---|---|
| fixes only what the app flags | 1.0 | 89% | 11% | 0% | 96% |
| also checks every column by eye | 1.2 | 100% | 0% | 0% | 100% |

*imports with wrong pigs* = the import went through, nothing blocked it, but some pigs are wrong (for example a Weight column that was silently ignored). That is the dangerous outcome.

## 3. By category

| category | files | columns right | silent-mistake files | perfect (flagged-only human) | actions / file (diligent human) |
|---|---|---|---|---|---|
| ghana | 53 | 100% | 4% | 96% | 1.0 |
| stress | 10 | 95% | 20% | 80% | 1.2 |
| inject | 5 | 100% | 0% | 100% | 1.2 |
| classed | 16 | 94% | 50% | 69% | 2.1 |

## 4. By file feature (a file can have several)

| feature | files | columns right | silent-mistake files | perfect (flagged-only human) | actions / file (diligent human) |
|---|---|---|---|---|---|
| blank_rows | 12 | 99% | 8% | 92% | 1.2 |
| class:age | 3 | 100% | 0% | 100% | 1.0 |
| class:both | 5 | 89% | 80% | 80% | 3.0 |
| class:case_lower | 3 | 91% | 67% | 67% | 2.3 |
| class:case_mixed | 3 | 95% | 67% | 33% | 2.3 |
| class:case_upper | 4 | 97% | 25% | 75% | 1.8 |
| class:contradicts_dob | 4 | 94% | 50% | 75% | 2.0 |
| class:farm_words | 5 | 94% | 60% | 60% | 2.8 |
| class:gender | 3 | 90% | 100% | 0% | 2.0 |
| class:general | 5 | 97% | 20% | 80% | 2.0 |
| class:no_sex_column | 4 | 85% | 100% | 50% | 3.8 |
| class:plural | 3 | 91% | 67% | 67% | 2.3 |
| date:MM/dd/yyyy | 4 | 100% | 0% | 100% | 1.2 |
| date:dd-MM-yyyy | 5 | 100% | 0% | 100% | 1.2 |
| date:dd.MM.yyyy | 5 | 100% | 0% | 100% | 1.2 |
| date:dd/MM/yyyy | 54 | 98% | 15% | 91% | 1.4 |
| date:iso | 12 | 97% | 25% | 75% | 0.3 |
| enc:cp1252 | 11 | 96% | 36% | 73% | 1.7 |
| enc:utf-8 | 36 | 99% | 11% | 92% | 1.1 |
| enc:utf-8-sig | 37 | 98% | 11% | 92% | 1.2 |
| injection | 5 | 100% | 0% | 100% | 1.2 |
| junk_columns | 20 | 97% | 25% | 85% | 1.6 |
| lb | 5 | 96% | 20% | 80% | 1.0 |
| no_breed | 9 | 94% | 44% | 67% | 2.4 |
| no_weight | 15 | 96% | 27% | 80% | 1.4 |
| shuffled | 3 | 94% | 33% | 67% | 0.7 |
| unseen_headers | 81 | 98% | 14% | 90% | 1.2 |

## 5. Gap cases (a format the importer cannot read today)

2 case(s); stuck: 2. Reasons: `title_row` x2.

## 6. Most common silent mistakes (wrong, and nothing flagged them)

- `genderClassification:dropped`: 5 file(s)
- `sex:invented`: 4 file(s)
- `weightKg:invented`: 2 file(s)
- `fatherTagId:dropped`: 2 file(s)
- `classValues:wrong`: 1 file(s)
- `ageClassification:invented`: 1 file(s)
- `classification:dropped`: 1 file(s)
- `sex:dropped`: 1 file(s)

## 7. What the app asked a person to settle

- `confirmDateOrder`: 70 file(s)
- `missingField`: 10 file(s)
- `ageClassMismatch`: 4 file(s)
- `strayClassValues`: 2 file(s)
- `unreadableDates`: 1 file(s)

## 8. First cases that went wrong (flagged-only human)

| case | outcome | exact rows | silent mistakes |
|---|---|---|---|
| ghana-045 | wrong pigs imported | 0/22 | weightKg:invented |
| ghana-073 | wrong pigs imported | 0/53 | weightKg:invented |
| stress-008 | wrong pigs imported | 16/32 | fatherTagId:dropped |
| stress-012 | wrong pigs imported | 15/16 | fatherTagId:dropped |
| classed-007 | wrong pigs imported | 50/56 | genderClassification:dropped |
| classed-009 | wrong pigs imported | 28/36 | classValues:wrong |
| classed-010 | wrong pigs imported | 27/42 | sex:invented, genderClassification:dropped |
| classed-018 | wrong pigs imported | 32/35 | ageClassification:invented, classification:dropped |
| classed-020 | wrong pigs imported | 44/60 | sex:invented, genderClassification:dropped |

## 10. Class columns (the `classed` files)

| measure | value |
|---|---|
| class columns mapped correctly | 71% (21 columns in 16 files) |
|  ...with a header the proposer was taught (SEEN) | 100% (11) |
|  ...with a header it was NOT taught (UNSEEN) | 40% (10) |
| class columns invented in a file that has none, or in the wrong family (all files) | 1 |
| files whose class words are all read as the importer would need (13 files where the column was found) | 85% |
| files with age cells that contradict the birth date where the app WARNED | 100% of 4 |
| classed files with at least one SILENT mistake | 50% |

| feature | files | columns right | perfect (flagged-only human) | actions / file (diligent human) |
|---|---|---|---|---|
| age class only | 3 | 100% | 100% | 1.0 |
| sex class only | 3 | 90% | 0% | 2.0 |
| one mixed class column | 5 | 97% | 80% | 2.0 |
| age + sex class columns | 5 | 89% | 80% | 3.0 |
| no Sex column (sex comes from the class) | 4 | 85% | 50% | 3.8 |
| farm-specific words (Sucker, Porker ...) | 5 | 94% | 60% | 2.8 |
| age cells contradict the birth date | 4 | 94% | 75% | 2.0 |
| plural words | 3 | 91% | 67% | 2.3 |
| lower-case words | 3 | 91% | 67% | 2.3 |
| UPPER-CASE words | 4 | 97% | 75% | 1.8 |
| mixed capitalisation | 3 | 95% | 33% | 2.3 |

## 9. What the model calls cost

| measure | value |
|---|---|
| files | 86 |
| seconds per file (median / slowest / total) | 35 / 199 / 71.9 min |
| tokens per file (prompt / answer) | 2058 / 259 |
| files that needed a retry | 0 |
| files with no usable answer even after the retry | 0 |
