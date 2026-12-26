# Arm `baseline`  (dev split, 70 cases: 68 supported + 2 gap)

## 1. The proposal on its own (no human yet; supported cases)

| measure | value |
|---|---|
| columns mapped correctly | 60% |
| files with at least one SILENT mistake (wrong, and the app would not flag it) | 56% |
| files read correctly (right headers, right row count) | 97% (all 70 cases) |

### Columns right, by header type

| header type | columns | mapped correctly |
|---|---|---|
| header the proposer was taught (SEEN) | 256 | 100% |
| header it was NOT taught (UNSEEN) | 168 | 0% |

*Read this before the headline above.* The baseline only knows the names in its list, so it is right on SEEN and wrong on UNSEEN almost by construction; its overall percentage mostly reflects how many unseen headers the corpus contains (an ASSUMPTION: 35% of Ghana-style and 60% of stress columns). The UNSEEN row is the real test for an AI proposer.

## 2. After the human step

| human model | actions / file | imports perfect | imports with wrong pigs | stuck | pigs exactly right |
|---|---|---|---|---|---|
| fixes only what the app flags | 2.8 | 44% | 56% | 0% | 58% |
| also checks every column by eye | 3.7 | 100% | 0% | 0% | 100% |

*imports with wrong pigs* = the import went through, nothing blocked it, but some pigs are wrong (for example a Weight column that was silently ignored). That is the dangerous outcome.

## 3. By category

| category | files | columns right | silent-mistake files | perfect (flagged-only human) | actions / file (diligent human) |
|---|---|---|---|---|---|
| ghana | 53 | 62% | 51% | 49% | 3.5 |
| stress | 10 | 53% | 80% | 20% | 4.4 |
| inject | 5 | 52% | 60% | 40% | 4.2 |

## 4. By file feature (a file can have several)

| feature | files | columns right | silent-mistake files | perfect (flagged-only human) | actions / file (diligent human) |
|---|---|---|---|---|---|
| blank_rows | 9 | 60% | 33% | 67% | 4.0 |
| date:MM/dd/yyyy | 4 | 60% | 50% | 50% | 4.5 |
| date:dd-MM-yyyy | 5 | 61% | 80% | 20% | 4.2 |
| date:dd.MM.yyyy | 5 | 50% | 80% | 20% | 4.2 |
| date:dd/MM/yyyy | 40 | 61% | 42% | 58% | 3.6 |
| date:iso | 11 | 58% | 73% | 27% | 3.2 |
| enc:cp1252 | 7 | 59% | 43% | 57% | 3.9 |
| enc:utf-8 | 29 | 60% | 48% | 52% | 3.6 |
| enc:utf-8-sig | 32 | 61% | 66% | 34% | 3.7 |
| injection | 5 | 52% | 60% | 40% | 4.2 |
| junk_columns | 16 | 57% | 62% | 38% | 3.8 |
| lb | 5 | 46% | 80% | 20% | 4.4 |
| no_breed | 7 | 54% | 57% | 43% | 4.4 |
| no_weight | 13 | 57% | 38% | 62% | 3.4 |
| shuffled | 3 | 47% | 100% | 0% | 3.7 |
| unseen_headers | 66 | 59% | 58% | 42% | 3.7 |

## 5. Gap cases (a format the importer cannot read today)

2 case(s); stuck: 2. Reasons: `title_row` x2.

## 6. Most common silent mistakes (wrong, and nothing flagged them)

- `weightKg:dropped`: 18 file(s)
- `notes:dropped`: 10 file(s)
- `motherTagId:dropped`: 9 file(s)
- `castrated:dropped`: 9 file(s)
- `fatherTagId:dropped`: 8 file(s)

## 7. What the app asked a person to settle

- `missingField`: 61 file(s)
- `confirmDateOrder`: 29 file(s)
- `unknownCastratedValues`: 1 file(s)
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
