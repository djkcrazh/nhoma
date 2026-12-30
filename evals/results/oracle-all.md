# Arm `oracle`  (all split, 130 cases: 127 supported + 3 gap)

## 1. The proposal on its own (no human yet; supported cases)

| measure | value |
|---|---|
| columns mapped correctly | 100% |
| files with at least one SILENT mistake (wrong, and the app would not flag it) | 0% |
| files read correctly (right headers, right row count) | 98% (all 130 cases) |

### Columns right, by header type

| header type | columns | mapped correctly |
|---|---|---|
| header the proposer was taught (SEEN) | 486 | 100% |
| header it was NOT taught (UNSEEN) | 330 | 100% |

*Read this before the headline above.* The baseline only knows the names in its list, so it is right on SEEN and wrong on UNSEEN almost by construction; its overall percentage mostly reflects how many unseen headers the corpus contains (an ASSUMPTION: 35% of Ghana-style and 60% of stress columns). The UNSEEN row is the real test for an AI proposer.

## 2. After the human step

| human model | actions / file | imports perfect | imports with wrong pigs | stuck | pigs exactly right |
|---|---|---|---|---|---|
| fixes only what the app flags | 0.8 | 100% | 0% | 0% | 100% |
| also checks every column by eye | 0.8 | 100% | 0% | 0% | 100% |

*imports with wrong pigs* = the import went through, nothing blocked it, but some pigs are wrong (for example a Weight column that was silently ignored). That is the dangerous outcome.

## 3. By category

| category | files | columns right | silent-mistake files | perfect (flagged-only human) | actions / file (diligent human) |
|---|---|---|---|---|---|
| ghana | 80 | 100% | 0% | 100% | 0.8 |
| stress | 17 | 100% | 0% | 100% | 0.7 |
| inject | 6 | 100% | 0% | 100% | 0.8 |
| classed | 24 | 100% | 0% | 100% | 1.0 |

## 4. By file feature (a file can have several)

| feature | files | columns right | silent-mistake files | perfect (flagged-only human) | actions / file (diligent human) |
|---|---|---|---|---|---|
| blank_rows | 20 | 100% | 0% | 100% | 0.9 |
| class:age | 6 | 100% | 0% | 100% | 1.0 |
| class:both | 6 | 100% | 0% | 100% | 1.0 |
| class:case_lower | 6 | 100% | 0% | 100% | 1.0 |
| class:case_mixed | 4 | 100% | 0% | 100% | 1.0 |
| class:case_upper | 4 | 100% | 0% | 100% | 1.0 |
| class:contradicts_dob | 4 | 100% | 0% | 100% | 1.0 |
| class:farm_words | 8 | 100% | 0% | 100% | 1.0 |
| class:gender | 7 | 100% | 0% | 100% | 0.9 |
| class:general | 5 | 100% | 0% | 100% | 1.0 |
| class:no_sex_column | 7 | 100% | 0% | 100% | 1.0 |
| class:plural | 6 | 100% | 0% | 100% | 0.8 |
| date:MM/dd/yyyy | 7 | 100% | 0% | 100% | 1.0 |
| date:dd-MM-yyyy | 7 | 100% | 0% | 100% | 1.0 |
| date:dd.MM.yyyy | 9 | 100% | 0% | 100% | 1.0 |
| date:dd/MM/yy | 4 | 100% | 0% | 100% | 1.0 |
| date:dd/MM/yyyy | 80 | 100% | 0% | 100% | 1.0 |
| date:iso | 17 | 100% | 0% | 100% | 0.0 |
| enc:cp1252 | 15 | 100% | 0% | 100% | 0.9 |
| enc:utf-8 | 64 | 100% | 0% | 100% | 0.8 |
| enc:utf-8-sig | 48 | 100% | 0% | 100% | 0.8 |
| injection | 6 | 100% | 0% | 100% | 0.8 |
| junk_columns | 34 | 100% | 0% | 100% | 0.8 |
| lb | 8 | 100% | 0% | 100% | 0.8 |
| no_breed | 11 | 100% | 0% | 100% | 0.8 |
| no_weight | 24 | 100% | 0% | 100% | 0.7 |
| shuffled | 4 | 100% | 0% | 100% | 0.2 |
| unseen_headers | 122 | 100% | 0% | 100% | 0.8 |

## 5. Gap cases (a format the importer cannot read today)

3 case(s); stuck: 3. Reasons: `title_row` x3.

## 6. Most common silent mistakes (wrong, and nothing flagged them)

- none

## 7. What the app asked a person to settle

- `confirmDateOrder`: 107 file(s)
- `ageClassMismatch`: 4 file(s)

## 8. First cases that went wrong (flagged-only human)

| case | outcome | exact rows | silent mistakes |
|---|---|---|---|
| (none) | | | |

## 10. Class columns (the `classed` files)

| measure | value |
|---|---|
| class columns mapped correctly | 100% (30 columns in 24 files) |
|  ...with a header the proposer was taught (SEEN) | 100% (18) |
|  ...with a header it was NOT taught (UNSEEN) | 100% (12) |
| class columns invented in a file that has none, or in the wrong family (all files) | 0 |
| files whose class words are all read as the importer would need (24 files where the column was found) | 100% |
| files with age cells that contradict the birth date where the app WARNED | 100% of 4 |
| classed files with at least one SILENT mistake | 0% |

| feature | files | columns right | perfect (flagged-only human) | actions / file (diligent human) |
|---|---|---|---|---|
| age class only | 6 | 100% | 100% | 1.0 |
| sex class only | 7 | 100% | 100% | 0.9 |
| one mixed class column | 5 | 100% | 100% | 1.0 |
| age + sex class columns | 6 | 100% | 100% | 1.0 |
| no Sex column (sex comes from the class) | 7 | 100% | 100% | 1.0 |
| farm-specific words (Sucker, Porker ...) | 8 | 100% | 100% | 1.0 |
| age cells contradict the birth date | 4 | 100% | 100% | 1.0 |
| plural words | 6 | 100% | 100% | 0.8 |
| lower-case words | 6 | 100% | 100% | 1.0 |
| UPPER-CASE words | 4 | 100% | 100% | 1.0 |
| mixed capitalisation | 4 | 100% | 100% | 1.0 |
