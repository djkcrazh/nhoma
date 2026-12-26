# Arm `qwen`  (dev split, 65 cases: 63 supported + 2 gap)

## 1. The proposal on its own (no human yet; supported cases)

| measure | value |
|---|---|
| columns mapped correctly | 90% |
| files with at least one SILENT mistake (wrong, and the app would not flag it) | 29% |
| files read correctly (right headers, right row count) | 97% (all 65 cases) |

### Columns right, by header type

| header type | columns | mapped correctly |
|---|---|---|
| header the proposer was taught (SEEN) | 240 | 92% |
| header it was NOT taught (UNSEEN) | 153 | 88% |

*Read this before the headline above.* The baseline only knows the names in its list, so it is right on SEEN and wrong on UNSEEN almost by construction; its overall percentage mostly reflects how many unseen headers the corpus contains (an ASSUMPTION: 35% of Ghana-style and 60% of stress columns). The UNSEEN row is the real test for an AI proposer.

## 2. After the human step

| human model | actions / file | imports perfect | imports with wrong pigs | stuck | pigs exactly right |
|---|---|---|---|---|---|
| fixes only what the app flags | 1.7 | 71% | 29% | 0% | 82% |
| also checks every column by eye | 2.1 | 100% | 0% | 0% | 100% |

*imports with wrong pigs* = the import went through, nothing blocked it, but some pigs are wrong (for example a Weight column that was silently ignored). That is the dangerous outcome.

## 3. By category

| category | files | columns right | silent-mistake files | perfect (flagged-only human) | actions / file (diligent human) |
|---|---|---|---|---|---|
| ghana | 53 | 92% | 23% | 77% | 2.0 |
| stress | 10 | 82% | 60% | 40% | 2.2 |

## 4. By file feature (a file can have several)

| feature | files | columns right | silent-mistake files | perfect (flagged-only human) | actions / file (diligent human) |
|---|---|---|---|---|---|
| blank_rows | 9 | 89% | 11% | 89% | 2.2 |
| date:MM/dd/yyyy | 4 | 80% | 50% | 50% | 2.8 |
| date:dd-MM-yyyy | 5 | 88% | 20% | 80% | 3.0 |
| date:dd.MM.yyyy | 4 | 92% | 25% | 75% | 2.2 |
| date:dd/MM/yyyy | 36 | 94% | 14% | 86% | 2.1 |
| date:iso | 11 | 84% | 64% | 36% | 1.3 |
| enc:cp1252 | 5 | 93% | 20% | 80% | 1.8 |
| enc:utf-8 | 27 | 89% | 26% | 74% | 1.9 |
| enc:utf-8-sig | 31 | 90% | 32% | 68% | 2.2 |
| junk_columns | 11 | 88% | 45% | 55% | 2.2 |
| lb | 5 | 75% | 80% | 20% | 2.4 |
| no_breed | 6 | 94% | 50% | 50% | 2.8 |
| no_weight | 12 | 86% | 42% | 58% | 1.8 |
| shuffled | 3 | 82% | 100% | 0% | 1.3 |
| unseen_headers | 61 | 90% | 30% | 70% | 2.0 |

## 5. Gap cases (a format the importer cannot read today)

2 case(s); stuck: 2. Reasons: `title_row` x2.

## 6. Most common silent mistakes (wrong, and nothing flagged them)

- `fatherTagId:dropped`: 8 file(s)
- `motherTagId:dropped`: 7 file(s)
- `weightKg:invented`: 3 file(s)
- `weightKg:dropped`: 2 file(s)

## 7. What the app asked a person to settle

- `confirmDateOrder`: 47 file(s)
- `unreadableWeights`: 26 file(s)
- `missingField`: 26 file(s)
- `unreadableDates`: 5 file(s)

## 8. First cases that went wrong (flagged-only human)

| case | outcome | exact rows | silent mistakes |
|---|---|---|---|
| ghana-007 | wrong pigs imported | 8/13 | motherTagId:dropped |
| ghana-011 | wrong pigs imported | 8/12 | motherTagId:dropped |
| ghana-024 | wrong pigs imported | 13/51 | motherTagId:dropped, fatherTagId:dropped |
| ghana-026 | wrong pigs imported | 32/60 | fatherTagId:dropped |
| ghana-045 | wrong pigs imported | 0/22 | weightKg:invented |
| ghana-047 | wrong pigs imported | 7/14 | motherTagId:dropped |
| ghana-048 | wrong pigs imported | 14/36 | motherTagId:dropped |
| ghana-052 | wrong pigs imported | 0/14 | weightKg:invented |
| ghana-053 | wrong pigs imported | 26/54 | fatherTagId:dropped |
| ghana-063 | wrong pigs imported | 14/32 | motherTagId:dropped |

## 9. What the model calls cost

| measure | value |
|---|---|
| files | 65 |
| seconds per file (median / slowest / total) | 12 / 17 / 12.9 min |
| tokens per file (prompt / answer) | 1543 / 201 |
| files that needed a retry | 0 |
| files with no usable answer even after the retry | 0 |
