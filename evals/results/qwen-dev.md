# Arm `qwen`  (dev split, 70 cases: 68 supported + 2 gap)

## 1. The proposal on its own (no human yet; supported cases)

| measure | value |
|---|---|
| columns mapped correctly | 96% |
| files with at least one SILENT mistake (wrong, and the app would not flag it) | 28% |
| files read correctly (right headers, right row count) | 97% (all 70 cases) |

### Columns right, by header type

| header type | columns | mapped correctly |
|---|---|---|
| header the proposer was taught (SEEN) | 256 | 96% |
| header it was NOT taught (UNSEEN) | 168 | 96% |

*Read this before the headline above.* The baseline only knows the names in its list, so it is right on SEEN and wrong on UNSEEN almost by construction; its overall percentage mostly reflects how many unseen headers the corpus contains (an ASSUMPTION: 35% of Ghana-style and 60% of stress columns). The UNSEEN row is the real test for an AI proposer.

## 2. After the human step

| human model | actions / file | imports perfect | imports with wrong pigs | stuck | pigs exactly right |
|---|---|---|---|---|---|
| fixes only what the app flags | 0.9 | 72% | 28% | 0% | 82% |
| also checks every column by eye | 1.3 | 100% | 0% | 0% | 100% |

*imports with wrong pigs* = the import went through, nothing blocked it, but some pigs are wrong (for example a Weight column that was silently ignored). That is the dangerous outcome.

## 3. By category

| category | files | columns right | silent-mistake files | perfect (flagged-only human) | actions / file (diligent human) |
|---|---|---|---|---|---|
| ghana | 53 | 96% | 26% | 74% | 1.2 |
| stress | 10 | 93% | 40% | 60% | 1.5 |
| inject | 5 | 100% | 20% | 80% | 1.4 |

## 4. By file feature (a file can have several)

| feature | files | columns right | silent-mistake files | perfect (flagged-only human) | actions / file (diligent human) |
|---|---|---|---|---|---|
| blank_rows | 9 | 98% | 11% | 89% | 1.3 |
| date:MM/dd/yyyy | 4 | 92% | 50% | 50% | 2.0 |
| date:dd-MM-yyyy | 5 | 94% | 40% | 60% | 1.4 |
| date:dd.MM.yyyy | 5 | 100% | 0% | 100% | 1.2 |
| date:dd/MM/yyyy | 40 | 98% | 18% | 82% | 1.3 |
| date:iso | 11 | 90% | 64% | 36% | 0.8 |
| enc:cp1252 | 7 | 98% | 29% | 71% | 1.4 |
| enc:utf-8 | 29 | 96% | 28% | 72% | 1.1 |
| enc:utf-8-sig | 32 | 96% | 28% | 72% | 1.3 |
| injection | 5 | 100% | 20% | 80% | 1.4 |
| junk_columns | 16 | 96% | 44% | 56% | 1.6 |
| lb | 5 | 89% | 60% | 40% | 1.6 |
| no_breed | 7 | 94% | 43% | 57% | 2.4 |
| no_weight | 13 | 96% | 38% | 62% | 1.3 |
| shuffled | 3 | 94% | 33% | 67% | 0.7 |
| unseen_headers | 66 | 96% | 29% | 71% | 1.3 |

## 5. Gap cases (a format the importer cannot read today)

2 case(s); stuck: 2. Reasons: `title_row` x2.

## 6. Most common silent mistakes (wrong, and nothing flagged them)

- `fatherTagId:dropped`: 8 file(s)
- `motherTagId:dropped`: 7 file(s)
- `weightKg:invented`: 3 file(s)
- `weightKg:dropped`: 2 file(s)
- `notes:invented`: 1 file(s)

## 7. What the app asked a person to settle

- `confirmDateOrder`: 55 file(s)
- `missingField`: 7 file(s)
- `unreadableDates`: 2 file(s)

## 8. First cases that went wrong (flagged-only human)

| case | outcome | exact rows | silent mistakes |
|---|---|---|---|
| ghana-004 | wrong pigs imported | 31/51 | fatherTagId:dropped |
| ghana-011 | wrong pigs imported | 8/12 | motherTagId:dropped |
| ghana-024 | wrong pigs imported | 13/51 | motherTagId:dropped, fatherTagId:dropped |
| ghana-026 | wrong pigs imported | 32/60 | fatherTagId:dropped |
| ghana-041 | wrong pigs imported | 16/45 | motherTagId:dropped |
| ghana-045 | wrong pigs imported | 0/22 | weightKg:invented |
| ghana-047 | wrong pigs imported | 7/14 | motherTagId:dropped |
| ghana-052 | wrong pigs imported | 0/14 | weightKg:invented |
| ghana-053 | wrong pigs imported | 26/54 | fatherTagId:dropped |
| ghana-054 | wrong pigs imported | 19/42 | motherTagId:dropped |

## 9. What the model calls cost

| measure | value |
|---|---|
| files | 70 |
| seconds per file (median / slowest / total) | 12 / 18 / 14.5 min |
| tokens per file (prompt / answer) | 1625 / 199 |
| files that needed a retry | 0 |
| files with no usable answer even after the retry | 0 |
