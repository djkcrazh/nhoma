# Arm `qwen`  (test split, 36 cases: 35 supported + 1 gap)

## 1. The proposal on its own (no human yet; supported cases)

| measure | value |
|---|---|
| columns mapped correctly | 99% |
| files with at least one SILENT mistake (wrong, and the app would not flag it) | 11% |
| files read correctly (right headers, right row count) | 97% (all 36 cases) |

### Columns right, by header type

| header type | columns | mapped correctly |
|---|---|---|
| header the proposer was taught (SEEN) | 132 | 99% |
| header it was NOT taught (UNSEEN) | 90 | 98% |

*Read this before the headline above.* The baseline only knows the names in its list, so it is right on SEEN and wrong on UNSEEN almost by construction; its overall percentage mostly reflects how many unseen headers the corpus contains (an ASSUMPTION: 35% of Ghana-style and 60% of stress columns). The UNSEEN row is the real test for an AI proposer.

## 2. After the human step

| human model | actions / file | imports perfect | imports with wrong pigs | stuck | pigs exactly right |
|---|---|---|---|---|---|
| fixes only what the app flags | 1.0 | 89% | 11% | 0% | 90% |
| also checks every column by eye | 1.2 | 100% | 0% | 0% | 100% |

*imports with wrong pigs* = the import went through, nothing blocked it, but some pigs are wrong (for example a Weight column that was silently ignored). That is the dangerous outcome.

## 3. By category

| category | files | columns right | silent-mistake files | perfect (flagged-only human) | actions / file (diligent human) |
|---|---|---|---|---|---|
| ghana | 27 | 100% | 0% | 100% | 1.0 |
| stress | 7 | 93% | 57% | 43% | 2.0 |
| inject | 1 | 100% | 0% | 100% | 0.0 |

## 4. By file feature (a file can have several)

| feature | files | columns right | silent-mistake files | perfect (flagged-only human) | actions / file (diligent human) |
|---|---|---|---|---|---|
| blank_rows | 8 | 96% | 25% | 75% | 1.6 |
| date:MM/dd/yyyy | 3 | 90% | 67% | 33% | 2.3 |
| date:dd.MM.yyyy | 3 | 100% | 0% | 100% | 1.0 |
| date:dd/MM/yyyy | 20 | 99% | 10% | 90% | 1.2 |
| date:iso | 5 | 100% | 0% | 100% | 0.2 |
| enc:cp1252 | 4 | 100% | 0% | 100% | 1.8 |
| enc:utf-8 | 23 | 99% | 13% | 87% | 1.0 |
| enc:utf-8-sig | 8 | 98% | 12% | 88% | 1.4 |
| junk_columns | 11 | 97% | 27% | 73% | 1.5 |
| lb | 3 | 89% | 67% | 33% | 1.7 |
| no_weight | 6 | 97% | 33% | 67% | 1.7 |
| unseen_headers | 33 | 99% | 12% | 88% | 1.2 |

## 5. Gap cases (a format the importer cannot read today)

1 case(s); stuck: 1. Reasons: `title_row` x1.

## 6. Most common silent mistakes (wrong, and nothing flagged them)

- `weightKg:dropped`: 2 file(s)
- `weightKg:invented`: 1 file(s)
- `fatherTagId:dropped`: 1 file(s)

## 7. What the app asked a person to settle

- `confirmDateOrder`: 30 file(s)
- `unreadableDates`: 4 file(s)
- `missingField`: 2 file(s)

## 8. First cases that went wrong (flagged-only human)

| case | outcome | exact rows | silent mistakes |
|---|---|---|---|
| stress-001 | wrong pigs imported | 0/58 | weightKg:invented |
| stress-009 | wrong pigs imported | 0/25 | weightKg:dropped |
| stress-010 | wrong pigs imported | 0/58 | weightKg:dropped |
| stress-020 | wrong pigs imported | 18/30 | fatherTagId:dropped |

## 9. What the model calls cost

| measure | value |
|---|---|
| files | 36 |
| seconds per file (median / slowest / total) | 13 / 22 / 7.9 min |
| tokens per file (prompt / answer) | 1639 / 210 |
| files that needed a retry | 0 |
| files with no usable answer even after the retry | 0 |
