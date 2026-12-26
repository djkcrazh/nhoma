# Arm `hybrid`  (dev split, 70 cases: 68 supported + 2 gap)

## 1. The proposal on its own (no human yet; supported cases)

| measure | value |
|---|---|
| columns mapped correctly | 95% |
| files with at least one SILENT mistake (wrong, and the app would not flag it) | 16% |
| files read correctly (right headers, right row count) | 97% (all 70 cases) |

### Columns right, by header type

| header type | columns | mapped correctly |
|---|---|---|
| header the proposer was taught (SEEN) | 256 | 100% |
| header it was NOT taught (UNSEEN) | 168 | 88% |

*Read this before the headline above.* The baseline only knows the names in its list, so it is right on SEEN and wrong on UNSEEN almost by construction; its overall percentage mostly reflects how many unseen headers the corpus contains (an ASSUMPTION: 35% of Ghana-style and 60% of stress columns). The UNSEEN row is the real test for an AI proposer.

## 2. After the human step

| human model | actions / file | imports perfect | imports with wrong pigs | stuck | pigs exactly right |
|---|---|---|---|---|---|
| fixes only what the app flags | 1.3 | 84% | 16% | 0% | 90% |
| also checks every column by eye | 1.5 | 100% | 0% | 0% | 100% |

*imports with wrong pigs* = the import went through, nothing blocked it, but some pigs are wrong (for example a Weight column that was silently ignored). That is the dangerous outcome.

## 3. By category

| category | files | columns right | silent-mistake files | perfect (flagged-only human) | actions / file (diligent human) |
|---|---|---|---|---|---|
| ghana | 53 | 96% | 13% | 87% | 1.5 |
| stress | 10 | 90% | 30% | 70% | 1.5 |
| inject | 5 | 97% | 20% | 80% | 1.6 |

## 4. By file feature (a file can have several)

| feature | files | columns right | silent-mistake files | perfect (flagged-only human) | actions / file (diligent human) |
|---|---|---|---|---|---|
| blank_rows | 9 | 94% | 0% | 100% | 1.8 |
| date:MM/dd/yyyy | 4 | 92% | 0% | 100% | 1.8 |
| date:dd-MM-yyyy | 5 | 97% | 0% | 100% | 1.8 |
| date:dd.MM.yyyy | 5 | 93% | 20% | 80% | 2.0 |
| date:dd/MM/yyyy | 40 | 97% | 10% | 90% | 1.6 |
| date:iso | 11 | 93% | 45% | 55% | 0.7 |
| enc:cp1252 | 7 | 93% | 29% | 71% | 1.7 |
| enc:utf-8 | 29 | 96% | 7% | 93% | 1.3 |
| enc:utf-8-sig | 32 | 96% | 22% | 78% | 1.6 |
| injection | 5 | 97% | 20% | 80% | 1.6 |
| junk_columns | 16 | 95% | 31% | 69% | 1.6 |
| lb | 5 | 86% | 40% | 60% | 1.6 |
| no_breed | 7 | 91% | 43% | 57% | 2.7 |
| no_weight | 13 | 91% | 38% | 62% | 1.6 |
| shuffled | 3 | 88% | 67% | 33% | 1.0 |
| unseen_headers | 66 | 95% | 17% | 83% | 1.5 |

## 5. Gap cases (a format the importer cannot read today)

2 case(s); stuck: 2. Reasons: `title_row` x2.

## 6. Most common silent mistakes (wrong, and nothing flagged them)

- `fatherTagId:dropped`: 5 file(s)
- `motherTagId:dropped`: 3 file(s)
- `weightKg:invented`: 3 file(s)
- `notes:invented`: 1 file(s)

## 7. What the app asked a person to settle

- `confirmDateOrder`: 51 file(s)
- `missingField`: 18 file(s)
- `unreadableWeights`: 12 file(s)
- `unreadableDates`: 1 file(s)

## 8. First cases that went wrong (flagged-only human)

| case | outcome | exact rows | silent mistakes |
|---|---|---|---|
| ghana-007 | wrong pigs imported | 8/13 | motherTagId:dropped |
| ghana-011 | wrong pigs imported | 8/12 | motherTagId:dropped |
| ghana-026 | wrong pigs imported | 32/60 | fatherTagId:dropped |
| ghana-045 | wrong pigs imported | 0/22 | weightKg:invented |
| ghana-047 | wrong pigs imported | 7/14 | motherTagId:dropped |
| ghana-052 | wrong pigs imported | 0/14 | weightKg:invented |
| ghana-073 | wrong pigs imported | 0/53 | weightKg:invented, fatherTagId:dropped |
| stress-008 | wrong pigs imported | 16/32 | fatherTagId:dropped |
| stress-012 | wrong pigs imported | 15/16 | fatherTagId:dropped |
| stress-015 | wrong pigs imported | 34/53 | fatherTagId:dropped |

## 9. What the model calls cost

| measure | value |
|---|---|
| files | 70 |
| seconds per file (median / slowest / total) | 12 / 17 / 13.9 min |
| tokens per file (prompt / answer) | 1553 / 202 |
| files that needed a retry | 0 |
| files with no usable answer even after the retry | 0 |
