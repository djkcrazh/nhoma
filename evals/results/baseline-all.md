# Arm `baseline`  (all split, 106 cases: 103 supported + 3 gap)

## 1. The proposal on its own (no human yet; supported cases)

| measure | value |
|---|---|
| columns mapped correctly | 60% |
| files with at least one SILENT mistake (wrong, and the app would not flag it) | 56% |
| files read correctly (right headers, right row count) | 97% (all 106 cases) |

### Columns right, by header type

| header type | columns | mapped correctly |
|---|---|---|
| header the proposer was taught (SEEN) | 388 | 100% |
| header it was NOT taught (UNSEEN) | 258 | 0% |

*Read this before the headline above.* The baseline only knows the names in its list, so it is right on SEEN and wrong on UNSEEN almost by construction; its overall percentage mostly reflects how many unseen headers the corpus contains (an ASSUMPTION: 35% of Ghana-style and 60% of stress columns). The UNSEEN row is the real test for an AI proposer.

## 2. After the human step

| human model | actions / file | imports perfect | imports with wrong pigs | stuck | pigs exactly right |
|---|---|---|---|---|---|
| fixes only what the app flags | 2.9 | 44% | 56% | 0% | 56% |
| also checks every column by eye | 3.7 | 100% | 0% | 0% | 100% |

*imports with wrong pigs* = the import went through, nothing blocked it, but some pigs are wrong (for example a Weight column that was silently ignored). That is the dangerous outcome.

## 3. By category

| category | files | columns right | silent-mistake files | perfect (flagged-only human) | actions / file (diligent human) |
|---|---|---|---|---|---|
| ghana | 80 | 63% | 51% | 49% | 3.4 |
| stress | 17 | 45% | 82% | 18% | 5.1 |
| inject | 6 | 56% | 50% | 50% | 3.7 |

## 4. By file feature (a file can have several)

| feature | files | columns right | silent-mistake files | perfect (flagged-only human) | actions / file (diligent human) |
|---|---|---|---|---|---|
| blank_rows | 17 | 60% | 35% | 65% | 3.9 |
| date:MM/dd/yyyy | 7 | 47% | 71% | 29% | 5.1 |
| date:dd-MM-yyyy | 7 | 54% | 71% | 29% | 4.6 |
| date:dd.MM.yyyy | 8 | 55% | 50% | 50% | 4.0 |
| date:dd/MM/yyyy | 60 | 62% | 50% | 50% | 3.6 |
| date:iso | 16 | 59% | 62% | 38% | 3.2 |
| enc:cp1252 | 11 | 63% | 36% | 64% | 3.6 |
| enc:utf-8 | 52 | 59% | 56% | 44% | 3.8 |
| enc:utf-8-sig | 40 | 61% | 62% | 38% | 3.7 |
| injection | 6 | 56% | 50% | 50% | 3.7 |
| junk_columns | 27 | 53% | 70% | 30% | 4.3 |
| lb | 8 | 36% | 75% | 25% | 5.4 |
| no_breed | 9 | 57% | 56% | 44% | 4.6 |
| no_weight | 19 | 55% | 47% | 53% | 3.6 |
| shuffled | 4 | 50% | 100% | 0% | 4.0 |
| unseen_headers | 99 | 58% | 59% | 41% | 3.8 |

## 5. Gap cases (a format the importer cannot read today)

3 case(s); stuck: 3. Reasons: `title_row` x3.

## 6. Most common silent mistakes (wrong, and nothing flagged them)

- `weightKg:dropped`: 28 file(s)
- `motherTagId:dropped`: 19 file(s)
- `notes:dropped`: 16 file(s)
- `fatherTagId:dropped`: 14 file(s)
- `castrated:dropped`: 10 file(s)

## 7. What the app asked a person to settle

- `missingField`: 90 file(s)
- `confirmDateOrder`: 43 file(s)
- `unknownCastratedValues`: 3 file(s)
- `straySexValues`: 2 file(s)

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
