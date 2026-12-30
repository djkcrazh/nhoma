# Arm `empty`  (all split, 130 cases: 127 supported + 3 gap)

## 1. The proposal on its own (no human yet; supported cases)

| measure | value |
|---|---|
| columns mapped correctly | 0% |
| files with at least one SILENT mistake (wrong, and the app would not flag it) | 19% |
| files read correctly (right headers, right row count) | 98% (all 130 cases) |

### Columns right, by header type

| header type | columns | mapped correctly |
|---|---|---|
| header the proposer was taught (SEEN) | 486 | 0% |
| header it was NOT taught (UNSEEN) | 330 | 0% |

*Read this before the headline above.* The baseline only knows the names in its list, so it is right on SEEN and wrong on UNSEEN almost by construction; its overall percentage mostly reflects how many unseen headers the corpus contains (an ASSUMPTION: 35% of Ghana-style and 60% of stress columns). The UNSEEN row is the real test for an AI proposer.

## 2. After the human step

| human model | actions / file | imports perfect | imports with wrong pigs | stuck | pigs exactly right |
|---|---|---|---|---|---|
| fixes only what the app flags | 10.6 | 83% | 12% | 6% | 90% |
| also checks every column by eye | 10.8 | 100% | 0% | 0% | 100% |

*imports with wrong pigs* = the import went through, nothing blocked it, but some pigs are wrong (for example a Weight column that was silently ignored). That is the dangerous outcome.

## 3. By category

| category | files | columns right | silent-mistake files | perfect (flagged-only human) | actions / file (diligent human) |
|---|---|---|---|---|---|
| ghana | 80 | 0% | 0% | 100% | 10.3 |
| stress | 17 | 0% | 0% | 76% | 11.1 |
| inject | 6 | 0% | 0% | 100% | 10.2 |
| classed | 24 | 0% | 100% | 25% | 12.2 |

## 4. By file feature (a file can have several)

| feature | files | columns right | silent-mistake files | perfect (flagged-only human) | actions / file (diligent human) |
|---|---|---|---|---|---|
| blank_rows | 20 | 0% | 15% | 75% | 10.9 |
| class:age | 6 | 0% | 100% | 100% | 12.3 |
| class:both | 6 | 0% | 100% | 0% | 13.2 |
| class:case_lower | 6 | 0% | 100% | 17% | 12.7 |
| class:case_mixed | 4 | 0% | 100% | 0% | 12.0 |
| class:case_upper | 4 | 0% | 100% | 25% | 11.8 |
| class:contradicts_dob | 4 | 0% | 100% | 50% | 12.5 |
| class:farm_words | 8 | 0% | 100% | 25% | 12.9 |
| class:gender | 7 | 0% | 100% | 0% | 11.7 |
| class:general | 5 | 0% | 100% | 0% | 11.6 |
| class:no_sex_column | 7 | 0% | 100% | 0% | 12.3 |
| class:plural | 6 | 0% | 100% | 17% | 12.0 |
| date:MM/dd/yyyy | 7 | 0% | 0% | 57% | 11.6 |
| date:dd-MM-yyyy | 7 | 0% | 0% | 100% | 10.9 |
| date:dd.MM.yyyy | 9 | 0% | 11% | 89% | 10.8 |
| date:dd/MM/yy | 4 | 0% | 50% | 75% | 12.0 |
| date:dd/MM/yyyy | 80 | 0% | 25% | 80% | 10.9 |
| date:iso | 17 | 0% | 6% | 94% | 9.6 |
| enc:cp1252 | 15 | 0% | 27% | 73% | 11.1 |
| enc:utf-8 | 64 | 0% | 19% | 83% | 10.8 |
| enc:utf-8-sig | 48 | 0% | 17% | 85% | 10.7 |
| injection | 6 | 0% | 0% | 100% | 10.2 |
| junk_columns | 34 | 0% | 21% | 79% | 11.0 |
| lb | 8 | 0% | 0% | 50% | 11.0 |
| no_breed | 11 | 0% | 18% | 82% | 10.9 |
| no_weight | 24 | 0% | 21% | 92% | 10.8 |
| shuffled | 4 | 0% | 0% | 100% | 10.5 |
| unseen_headers | 122 | 0% | 19% | 83% | 10.8 |

## 5. Gap cases (a format the importer cannot read today)

3 case(s); stuck: 3. Reasons: `title_row` x3.

## 6. Most common silent mistakes (wrong, and nothing flagged them)

- `genderClassification:dropped`: 13 file(s)
- `ageClassification:dropped`: 12 file(s)
- `classification:dropped`: 5 file(s)
- `ageClassMismatch:missed`: 4 file(s)

## 7. What the app asked a person to settle

- `unknownColumn`: 127 file(s)

## 8. First cases that went wrong (flagged-only human)

| case | outcome | exact rows | silent mistakes |
|---|---|---|---|
| stress-002 | wrong pigs imported | 0/29 | - |
| stress-007 | wrong pigs imported | 0/60 | - |
| stress-009 | wrong pigs imported | 0/25 | - |
| stress-010 | wrong pigs imported | 0/58 | - |
| classed-007 | wrong pigs imported | 50/56 | genderClassification:dropped |
| classed-008 | wrong pigs imported | 19/26 | genderClassification:dropped |
| classed-009 | wrong pigs imported | 28/36 | genderClassification:dropped |
| classed-010 | stuck | 0/42 | genderClassification:dropped |
| classed-011 | stuck | 0/43 | genderClassification:dropped |
| classed-012 | stuck | 0/43 | genderClassification:dropped |

## 10. Class columns (the `classed` files)

| measure | value |
|---|---|
| class columns mapped correctly | 0% (30 columns in 24 files) |
|  ...with a header the proposer was taught (SEEN) | 0% (18) |
|  ...with a header it was NOT taught (UNSEEN) | 0% (12) |
| class columns invented in a file that has none, or in the wrong family (all files) | 0 |
| files whose class words are all read as the importer would need (0 files where the column was found) | n/a |
| files with age cells that contradict the birth date where the app WARNED | 0% of 4 |
| classed files with at least one SILENT mistake | 100% |

| feature | files | columns right | perfect (flagged-only human) | actions / file (diligent human) |
|---|---|---|---|---|
| age class only | 6 | 0% | 100% | 12.3 |
| sex class only | 7 | 0% | 0% | 11.7 |
| one mixed class column | 5 | 0% | 0% | 11.6 |
| age + sex class columns | 6 | 0% | 0% | 13.2 |
| no Sex column (sex comes from the class) | 7 | 0% | 0% | 12.3 |
| farm-specific words (Sucker, Porker ...) | 8 | 0% | 25% | 12.9 |
| age cells contradict the birth date | 4 | 0% | 50% | 12.5 |
| plural words | 6 | 0% | 17% | 12.0 |
| lower-case words | 6 | 0% | 17% | 12.7 |
| UPPER-CASE words | 4 | 0% | 25% | 11.8 |
| mixed capitalisation | 4 | 0% | 0% | 12.0 |
