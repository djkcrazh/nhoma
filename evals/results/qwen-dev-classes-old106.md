# Arm `qwen`  (dev split, 70 cases: 68 supported + 2 gap)

## 1. The proposal on its own (no human yet; supported cases)

| measure | value |
|---|---|
| columns mapped correctly | 98% |
| files with at least one SILENT mistake (wrong, and the app would not flag it) | 15% |
| files read correctly (right headers, right row count) | 97% (all 70 cases) |

### Columns right, by header type

| header type | columns | mapped correctly |
|---|---|---|
| header the proposer was taught (SEEN) | 256 | 98% |
| header it was NOT taught (UNSEEN) | 168 | 98% |

*Read this before the headline above.* The baseline only knows the names in its list, so it is right on SEEN and wrong on UNSEEN almost by construction; its overall percentage mostly reflects how many unseen headers the corpus contains (an ASSUMPTION: 35% of Ghana-style and 60% of stress columns). The UNSEEN row is the real test for an AI proposer.

## 2. After the human step

| human model | actions / file | imports perfect | imports with wrong pigs | stuck | pigs exactly right |
|---|---|---|---|---|---|
| fixes only what the app flags | 1.0 | 85% | 15% | 0% | 90% |
| also checks every column by eye | 1.2 | 100% | 0% | 0% | 100% |

*imports with wrong pigs* = the import went through, nothing blocked it, but some pigs are wrong (for example a Weight column that was silently ignored). That is the dangerous outcome.

## 3. By category

| category | files | columns right | silent-mistake files | perfect (flagged-only human) | actions / file (diligent human) |
|---|---|---|---|---|---|
| ghana | 53 | 99% | 11% | 89% | 1.1 |
| stress | 10 | 93% | 30% | 70% | 1.5 |
| inject | 5 | 97% | 20% | 80% | 1.4 |

## 4. By file feature (a file can have several)

| feature | files | columns right | silent-mistake files | perfect (flagged-only human) | actions / file (diligent human) |
|---|---|---|---|---|---|
| blank_rows | 9 | 100% | 0% | 100% | 1.2 |
| date:MM/dd/yyyy | 4 | 96% | 25% | 75% | 1.8 |
| date:dd-MM-yyyy | 5 | 97% | 20% | 80% | 1.8 |
| date:dd.MM.yyyy | 5 | 97% | 20% | 80% | 1.4 |
| date:dd/MM/yyyy | 40 | 100% | 5% | 95% | 1.1 |
| date:iso | 11 | 96% | 36% | 64% | 0.5 |
| enc:cp1252 | 7 | 98% | 14% | 86% | 1.3 |
| enc:utf-8 | 29 | 97% | 21% | 79% | 1.1 |
| enc:utf-8-sig | 32 | 99% | 9% | 91% | 1.2 |
| injection | 5 | 97% | 20% | 80% | 1.4 |
| junk_columns | 16 | 95% | 38% | 62% | 1.6 |
| lb | 5 | 93% | 40% | 60% | 1.4 |
| no_breed | 7 | 94% | 43% | 57% | 2.4 |
| no_weight | 13 | 96% | 31% | 69% | 1.2 |
| shuffled | 3 | 94% | 33% | 67% | 0.7 |
| unseen_headers | 66 | 98% | 15% | 85% | 1.2 |

## 5. Gap cases (a format the importer cannot read today)

2 case(s); stuck: 2. Reasons: `title_row` x2.

## 6. Most common silent mistakes (wrong, and nothing flagged them)

- `fatherTagId:dropped`: 5 file(s)
- `weightKg:invented`: 2 file(s)
- `motherTagId:dropped`: 1 file(s)
- `weightKg:dropped`: 1 file(s)
- `tagId:wrong`: 1 file(s)

## 7. What the app asked a person to settle

- `confirmDateOrder`: 55 file(s)
- `missingField`: 8 file(s)
- `unreadableDates`: 5 file(s)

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

## 9. What the model calls cost

| measure | value |
|---|---|
| files | 70 |
| seconds per file (median / slowest / total) | 37 / 199 / 66.6 min |
| tokens per file (prompt / answer) | 2033 / 239 |
| files that needed a retry | 0 |
| files with no usable answer even after the retry | 0 |
