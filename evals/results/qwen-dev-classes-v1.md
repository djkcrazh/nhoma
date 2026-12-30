# Arm `qwen`  (dev split, 86 cases: 84 supported + 2 gap)

## 1. The proposal on its own (no human yet; supported cases)

| measure | value |
|---|---|
| columns mapped correctly | 97% |
| files with at least one SILENT mistake (wrong, and the app would not flag it) | 27% |
| files read correctly (right headers, right row count) | 98% (all 86 cases) |

### Columns right, by header type

| header type | columns | mapped correctly |
|---|---|---|
| header the proposer was taught (SEEN) | 316 | 97% |
| header it was NOT taught (UNSEEN) | 223 | 96% |

*Read this before the headline above.* The baseline only knows the names in its list, so it is right on SEEN and wrong on UNSEEN almost by construction; its overall percentage mostly reflects how many unseen headers the corpus contains (an ASSUMPTION: 35% of Ghana-style and 60% of stress columns). The UNSEEN row is the real test for an AI proposer.

## 2. After the human step

| human model | actions / file | imports perfect | imports with wrong pigs | stuck | pigs exactly right |
|---|---|---|---|---|---|
| fixes only what the app flags | 1.2 | 76% | 21% | 2% | 86% |
| also checks every column by eye | 1.4 | 100% | 0% | 0% | 100% |

*imports with wrong pigs* = the import went through, nothing blocked it, but some pigs are wrong (for example a Weight column that was silently ignored). That is the dangerous outcome.

## 3. By category

| category | files | columns right | silent-mistake files | perfect (flagged-only human) | actions / file (diligent human) |
|---|---|---|---|---|---|
| ghana | 53 | 98% | 13% | 87% | 1.1 |
| stress | 10 | 95% | 30% | 70% | 1.4 |
| inject | 5 | 97% | 40% | 60% | 1.6 |
| classed | 16 | 92% | 69% | 50% | 2.7 |

## 4. By file feature (a file can have several)

| feature | files | columns right | silent-mistake files | perfect (flagged-only human) | actions / file (diligent human) |
|---|---|---|---|---|---|
| blank_rows | 12 | 96% | 25% | 75% | 1.7 |
| class:age | 3 | 100% | 0% | 100% | 1.0 |
| class:both | 5 | 92% | 60% | 80% | 3.0 |
| class:case_lower | 3 | 91% | 67% | 33% | 2.3 |
| class:case_mixed | 3 | 90% | 100% | 0% | 3.3 |
| class:case_upper | 4 | 94% | 75% | 50% | 3.0 |
| class:contradicts_dob | 4 | 97% | 25% | 75% | 1.8 |
| class:farm_words | 5 | 91% | 80% | 40% | 3.0 |
| class:gender | 3 | 90% | 100% | 0% | 2.0 |
| class:general | 5 | 89% | 100% | 20% | 3.8 |
| class:no_sex_column | 4 | 85% | 100% | 50% | 3.8 |
| class:plural | 3 | 91% | 67% | 67% | 2.7 |
| date:MM/dd/yyyy | 4 | 92% | 50% | 50% | 2.0 |
| date:dd-MM-yyyy | 5 | 97% | 20% | 80% | 1.4 |
| date:dd.MM.yyyy | 5 | 97% | 20% | 80% | 1.4 |
| date:dd/MM/yyyy | 54 | 97% | 26% | 80% | 1.6 |
| date:iso | 12 | 96% | 33% | 67% | 0.4 |
| enc:cp1252 | 11 | 97% | 36% | 73% | 1.8 |
| enc:utf-8 | 36 | 97% | 31% | 72% | 1.3 |
| enc:utf-8-sig | 37 | 97% | 22% | 81% | 1.4 |
| injection | 5 | 97% | 40% | 60% | 1.6 |
| junk_columns | 20 | 94% | 50% | 60% | 1.9 |
| lb | 5 | 93% | 40% | 60% | 1.4 |
| no_breed | 9 | 94% | 56% | 56% | 2.9 |
| no_weight | 15 | 98% | 33% | 73% | 1.4 |
| shuffled | 3 | 100% | 0% | 100% | 0.3 |
| unseen_headers | 81 | 97% | 27% | 77% | 1.4 |

## 5. Gap cases (a format the importer cannot read today)

2 case(s); stuck: 2. Reasons: `title_row` x2.

## 6. Most common silent mistakes (wrong, and nothing flagged them)

- `genderClassification:dropped`: 5 file(s)
- `fatherTagId:dropped`: 4 file(s)
- `sex:invented`: 4 file(s)
- `ageClassification:invented`: 4 file(s)
- `classification:dropped`: 4 file(s)
- `weightKg:invented`: 2 file(s)
- `motherTagId:dropped`: 2 file(s)
- `weightKg:dropped`: 2 file(s)
- `tagId:wrong`: 1 file(s)
- `genderClassification:invented`: 1 file(s)

## 7. What the app asked a person to settle

- `confirmDateOrder`: 70 file(s)
- `missingField`: 9 file(s)
- `unreadableDates`: 4 file(s)
- `ageClassMismatch`: 4 file(s)
- `unknownClassValues`: 2 file(s)
- `strayClassValues`: 2 file(s)

## 8. First cases that went wrong (flagged-only human)

| case | outcome | exact rows | silent mistakes |
|---|---|---|---|
| ghana-004 | wrong pigs imported | 31/51 | fatherTagId:dropped |
| ghana-045 | wrong pigs imported | 0/22 | weightKg:invented |
| ghana-053 | wrong pigs imported | 26/54 | fatherTagId:dropped |
| ghana-054 | wrong pigs imported | 19/42 | motherTagId:dropped |
| ghana-066 | wrong pigs imported | 19/35 | fatherTagId:dropped |
| ghana-073 | wrong pigs imported | 0/53 | weightKg:invented |
| ghana-075 | wrong pigs imported | 7/19 | motherTagId:dropped |
| stress-002 | wrong pigs imported | 0/29 | weightKg:dropped |
| stress-007 | wrong pigs imported | 0/60 | weightKg:dropped |
| stress-008 | wrong pigs imported | 16/32 | fatherTagId:dropped |

## 10. Class columns (the `classed` files)

| measure | value |
|---|---|
| class columns mapped correctly | 57% (21 columns in 16 files) |
|  ...with a header the proposer was taught (SEEN) | 82% (11) |
|  ...with a header it was NOT taught (UNSEEN) | 30% (10) |
| class columns invented in a file that has none, or in the wrong family (all files) | 5 |
| files whose class words are all read as the importer would need (10 files where the column was found) | 90% |
| files with age cells that contradict the birth date where the app WARNED | 100% of 4 |
| classed files with at least one SILENT mistake | 69% |

| feature | files | columns right | perfect (flagged-only human) | actions / file (diligent human) |
|---|---|---|---|---|
| age class only | 3 | 100% | 100% | 1.0 |
| sex class only | 3 | 90% | 0% | 2.0 |
| one mixed class column | 5 | 89% | 20% | 3.8 |
| age + sex class columns | 5 | 92% | 80% | 3.0 |
| no Sex column (sex comes from the class) | 4 | 85% | 50% | 3.8 |
| farm-specific words (Sucker, Porker ...) | 5 | 91% | 40% | 3.0 |
| age cells contradict the birth date | 4 | 97% | 75% | 1.8 |
| plural words | 3 | 91% | 67% | 2.7 |
| lower-case words | 3 | 91% | 33% | 2.3 |
| UPPER-CASE words | 4 | 94% | 50% | 3.0 |
| mixed capitalisation | 3 | 90% | 0% | 3.3 |

## 9. What the model calls cost

| measure | value |
|---|---|
| files | 86 |
| seconds per file (median / slowest / total) | 32 / 80 / 47.6 min |
| tokens per file (prompt / answer) | 1985 / 261 |
| files that needed a retry | 0 |
| files with no usable answer even after the retry | 0 |
