# Arm `baseline`  (test split, 36 cases: 35 supported + 1 gap)

## 1. The proposal on its own (no human yet; supported cases)

| measure | value |
|---|---|
| columns mapped correctly | 59% |
| files with at least one SILENT mistake (wrong, and the app would not flag it) | 57% |
| files read correctly (right headers, right row count) | 97% (all 36 cases) |

### Columns right, by header type

| header type | columns | mapped correctly |
|---|---|---|
| header the proposer was taught (SEEN) | 132 | 100% |
| header it was NOT taught (UNSEEN) | 90 | 0% |

*Read this before the headline above.* The baseline only knows the names in its list, so it is right on SEEN and wrong on UNSEEN almost by construction; its overall percentage mostly reflects how many unseen headers the corpus contains (an ASSUMPTION: 35% of Ghana-style and 60% of stress columns). The UNSEEN row is the real test for an AI proposer.

## 2. After the human step

| human model | actions / file | imports perfect | imports with wrong pigs | stuck | pigs exactly right |
|---|---|---|---|---|---|
| fixes only what the app flags | 2.9 | 43% | 57% | 0% | 51% |
| also checks every column by eye | 3.9 | 100% | 0% | 0% | 100% |

*imports with wrong pigs* = the import went through, nothing blocked it, but some pigs are wrong (for example a Weight column that was silently ignored). That is the dangerous outcome.

## 3. By category

| category | files | columns right | silent-mistake files | perfect (flagged-only human) | actions / file (diligent human) |
|---|---|---|---|---|---|
| ghana | 27 | 65% | 52% | 48% | 3.4 |
| stress | 7 | 33% | 86% | 14% | 6.1 |
| inject | 1 | 80% | 0% | 100% | 1.0 |

## 4. By file feature (a file can have several)

| feature | files | columns right | silent-mistake files | perfect (flagged-only human) | actions / file (diligent human) |
|---|---|---|---|---|---|
| blank_rows | 8 | 59% | 38% | 62% | 3.9 |
| date:MM/dd/yyyy | 3 | 30% | 100% | 0% | 6.0 |
| date:dd.MM.yyyy | 3 | 63% | 0% | 100% | 3.7 |
| date:dd/MM/yyyy | 20 | 64% | 65% | 35% | 3.5 |
| date:iso | 5 | 60% | 40% | 60% | 3.4 |
| enc:cp1252 | 4 | 71% | 25% | 75% | 3.2 |
| enc:utf-8 | 23 | 57% | 65% | 35% | 4.0 |
| enc:utf-8-sig | 8 | 61% | 50% | 50% | 3.8 |
| junk_columns | 11 | 48% | 82% | 18% | 5.0 |
| lb | 3 | 21% | 67% | 33% | 7.0 |
| no_weight | 6 | 52% | 67% | 33% | 4.2 |
| unseen_headers | 33 | 57% | 61% | 39% | 4.0 |

## 5. Gap cases (a format the importer cannot read today)

1 case(s); stuck: 1. Reasons: `title_row` x1.

## 6. Most common silent mistakes (wrong, and nothing flagged them)

- `weightKg:dropped`: 10 file(s)
- `motherTagId:dropped`: 10 file(s)
- `notes:dropped`: 6 file(s)
- `fatherTagId:dropped`: 6 file(s)
- `castrated:dropped`: 1 file(s)

## 7. What the app asked a person to settle

- `missingField`: 29 file(s)
- `confirmDateOrder`: 14 file(s)
- `unknownCastratedValues`: 2 file(s)
- `straySexValues`: 1 file(s)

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
