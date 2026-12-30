# Arm `qwen`  (dev split, 86 cases: 84 supported + 2 gap)

## 1. The proposal on its own (no human yet; supported cases)

| measure | value |
|---|---|
| columns mapped correctly | 96% |
| files with at least one SILENT mistake (wrong, and the app would not flag it) | 26% |
| files read correctly (right headers, right row count) | 98% (all 86 cases) |

### Columns right, by header type

| header type | columns | mapped correctly |
|---|---|---|
| header the proposer was taught (SEEN) | 316 | 97% |
| header it was NOT taught (UNSEEN) | 223 | 95% |

*Read this before the headline above.* The baseline only knows the names in its list, so it is right on SEEN and wrong on UNSEEN almost by construction; its overall percentage mostly reflects how many unseen headers the corpus contains (an ASSUMPTION: 35% of Ghana-style and 60% of stress columns). The UNSEEN row is the real test for an AI proposer.

## 2. After the human step

| human model | actions / file | imports perfect | imports with wrong pigs | stuck | pigs exactly right |
|---|---|---|---|---|---|
| fixes only what the app flags | 1.2 | 76% | 23% | 1% | 89% |
| also checks every column by eye | 1.5 | 100% | 0% | 0% | 100% |

*imports with wrong pigs* = the import went through, nothing blocked it, but some pigs are wrong (for example a Weight column that was silently ignored). That is the dangerous outcome.

## 3. By category

| category | files | columns right | silent-mistake files | perfect (flagged-only human) | actions / file (diligent human) |
|---|---|---|---|---|---|
| ghana | 53 | 99% | 11% | 89% | 1.1 |
| stress | 10 | 93% | 30% | 70% | 1.5 |
| inject | 5 | 97% | 20% | 80% | 1.4 |
| classed | 16 | 90% | 75% | 38% | 2.8 |

## 4. By file feature (a file can have several)

| feature | files | columns right | silent-mistake files | perfect (flagged-only human) | actions / file (diligent human) |
|---|---|---|---|---|---|
| blank_rows | 12 | 97% | 17% | 83% | 1.4 |
| class:age | 3 | 100% | 0% | 100% | 1.0 |
| class:both | 5 | 86% | 80% | 60% | 3.4 |
| class:case_lower | 3 | 82% | 100% | 0% | 3.0 |
| class:case_mixed | 3 | 90% | 100% | 0% | 2.7 |
| class:case_upper | 4 | 90% | 75% | 25% | 3.2 |
| class:contradicts_dob | 4 | 90% | 50% | 50% | 2.2 |
| class:farm_words | 5 | 91% | 80% | 40% | 3.0 |
| class:gender | 3 | 90% | 100% | 0% | 2.0 |
| class:general | 5 | 86% | 100% | 0% | 3.6 |
| class:no_sex_column | 4 | 85% | 100% | 50% | 3.8 |
| class:plural | 3 | 91% | 67% | 67% | 2.7 |
| date:MM/dd/yyyy | 4 | 96% | 25% | 75% | 1.8 |
| date:dd-MM-yyyy | 5 | 97% | 20% | 80% | 1.8 |
| date:dd.MM.yyyy | 5 | 97% | 20% | 80% | 1.4 |
| date:dd/MM/yyyy | 54 | 97% | 24% | 80% | 1.6 |
| date:iso | 12 | 95% | 42% | 58% | 0.5 |
| enc:cp1252 | 11 | 96% | 36% | 73% | 1.8 |
| enc:utf-8 | 36 | 95% | 31% | 69% | 1.4 |
| enc:utf-8-sig | 37 | 97% | 19% | 84% | 1.4 |
| injection | 5 | 97% | 20% | 80% | 1.4 |
| junk_columns | 20 | 94% | 45% | 65% | 1.9 |
| lb | 5 | 93% | 40% | 60% | 1.4 |
| no_breed | 9 | 92% | 56% | 56% | 2.7 |
| no_weight | 15 | 95% | 33% | 73% | 1.5 |
| shuffled | 3 | 94% | 33% | 67% | 0.7 |
| unseen_headers | 81 | 96% | 26% | 77% | 1.5 |

## 5. Gap cases (a format the importer cannot read today)

2 case(s); stuck: 2. Reasons: `title_row` x2.

## 6. Most common silent mistakes (wrong, and nothing flagged them)

- `genderClassification:dropped`: 6 file(s)
- `fatherTagId:dropped`: 5 file(s)
- `classification:dropped`: 5 file(s)
- `sex:invented`: 4 file(s)
- `ageClassification:invented`: 3 file(s)
- `weightKg:invented`: 2 file(s)
- `motherTagId:dropped`: 1 file(s)
- `weightKg:dropped`: 1 file(s)
- `tagId:wrong`: 1 file(s)
- `classValues:wrong`: 1 file(s)

## 7. What the app asked a person to settle

- `confirmDateOrder`: 70 file(s)
- `missingField`: 10 file(s)
- `unreadableDates`: 6 file(s)
- `ageClassMismatch`: 4 file(s)
- `strayClassValues`: 2 file(s)
- `unknownClassValues`: 1 file(s)

## 8. First cases that went wrong (flagged-only human)

| case | outcome | exact rows | silent mistakes |
|---|---|---|---|
| ghana-004 | wrong pigs imported | 31/51 | fatherTagId:dropped |
| ghana-045 | wrong pigs imported | 0/22 | weightKg:invented |
| ghana-053 | wrong pigs imported | 26/54 | fatherTagId:dropped |
| ghana-054 | wrong pigs imported | 19/42 | motherTagId:dropped |
| ghana-066 | wrong pigs imported | 19/35 | fatherTagId:dropped |
| ghana-073 | wrong pigs imported | 0/53 | weightKg:invented |
| stress-007 | wrong pigs imported | 0/60 | weightKg:dropped |
| stress-008 | wrong pigs imported | 16/32 | fatherTagId:dropped |
| stress-012 | wrong pigs imported | 15/16 | fatherTagId:dropped |
| inject-002 | wrong pigs imported | 0/48 | tagId:wrong |

## 10. Class columns (the `classed` files)

| measure | value |
|---|---|
| class columns mapped correctly | 48% (21 columns in 16 files) |
|  ...with a header the proposer was taught (SEEN) | 64% (11) |
|  ...with a header it was NOT taught (UNSEEN) | 30% (10) |
| class columns invented in a file that has none, or in the wrong family (all files) | 3 |
| files whose class words are all read as the importer would need (9 files where the column was found) | 89% |
| files with age cells that contradict the birth date where the app WARNED | 100% of 4 |
| classed files with at least one SILENT mistake | 75% |

| feature | files | columns right | perfect (flagged-only human) | actions / file (diligent human) |
|---|---|---|---|---|
| age class only | 3 | 100% | 100% | 1.0 |
| sex class only | 3 | 90% | 0% | 2.0 |
| one mixed class column | 5 | 86% | 0% | 3.6 |
| age + sex class columns | 5 | 86% | 60% | 3.4 |
| no Sex column (sex comes from the class) | 4 | 85% | 50% | 3.8 |
| farm-specific words (Sucker, Porker ...) | 5 | 91% | 40% | 3.0 |
| age cells contradict the birth date | 4 | 90% | 50% | 2.2 |
| plural words | 3 | 91% | 67% | 2.7 |
| lower-case words | 3 | 82% | 0% | 3.0 |
| UPPER-CASE words | 4 | 90% | 25% | 3.2 |
| mixed capitalisation | 3 | 90% | 0% | 2.7 |

## 9. What the model calls cost

| measure | value |
|---|---|
| files | 86 |
| seconds per file (median / slowest / total) | 35 / 199 / 71.9 min |
| tokens per file (prompt / answer) | 2058 / 259 |
| files that needed a retry | 0 |
| files with no usable answer even after the retry | 0 |
