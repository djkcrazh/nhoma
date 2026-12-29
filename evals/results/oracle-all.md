# Arm `oracle`  (all split, 106 cases: 103 supported + 3 gap)

## 1. The proposal on its own (no human yet; supported cases)

| measure | value |
|---|---|
| columns mapped correctly | 100% |
| files with at least one SILENT mistake (wrong, and the app would not flag it) | 0% |
| files read correctly (right headers, right row count) | 97% (all 106 cases) |

### Columns right, by header type

| header type | columns | mapped correctly |
|---|---|---|
| header the proposer was taught (SEEN) | 388 | 100% |
| header it was NOT taught (UNSEEN) | 258 | 100% |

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

## 4. By file feature (a file can have several)

| feature | files | columns right | silent-mistake files | perfect (flagged-only human) | actions / file (diligent human) |
|---|---|---|---|---|---|
| blank_rows | 17 | 100% | 0% | 100% | 1.0 |
| date:MM/dd/yyyy | 7 | 100% | 0% | 100% | 1.0 |
| date:dd-MM-yyyy | 7 | 100% | 0% | 100% | 1.0 |
| date:dd.MM.yyyy | 8 | 100% | 0% | 100% | 1.0 |
| date:dd/MM/yyyy | 60 | 100% | 0% | 100% | 1.0 |
| date:iso | 16 | 100% | 0% | 100% | 0.0 |
| enc:cp1252 | 11 | 100% | 0% | 100% | 0.9 |
| enc:utf-8 | 52 | 100% | 0% | 100% | 0.8 |
| enc:utf-8-sig | 40 | 100% | 0% | 100% | 0.8 |
| injection | 6 | 100% | 0% | 100% | 0.8 |
| junk_columns | 27 | 100% | 0% | 100% | 0.7 |
| lb | 8 | 100% | 0% | 100% | 0.8 |
| no_breed | 9 | 100% | 0% | 100% | 0.8 |
| no_weight | 19 | 100% | 0% | 100% | 0.6 |
| shuffled | 4 | 100% | 0% | 100% | 0.2 |
| unseen_headers | 99 | 100% | 0% | 100% | 0.8 |

## 5. Gap cases (a format the importer cannot read today)

3 case(s); stuck: 3. Reasons: `title_row` x3.

## 6. Most common silent mistakes (wrong, and nothing flagged them)

- none

## 7. What the app asked a person to settle

- `confirmDateOrder`: 84 file(s)

## 8. First cases that went wrong (flagged-only human)

| case | outcome | exact rows | silent mistakes |
|---|---|---|---|
| (none) | | | |
