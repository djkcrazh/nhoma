# Breeding rules: instructions for agents

Audience: any Claude agent that works on, or later runs inside, the breeding features.
Status: rule 1 and the crossing and farrowing rules (below) are implemented. Rule 2 is a note for the future agent layer. Nothing in rule 2 is built yet.

## Vocabulary (read this first)

- The **family tree is the only source of truth**. Every pig points at its mother and father by id. Names and tag IDs are labels and must never be used to decide relatedness.
- **Distance** is how many generations back a shared ancestor is from a pig: 0 = the pig itself, 1 = a parent, 2 = a grandparent, 3 = a great-grandparent, and so on.
- **Path length** of a pair is `distanceA + distanceB` for a shared ancestor. If the pair has several shared ancestors, use the one with the smallest sum (the closest relationship wins).
- Code lives in `src/lib/domain/relatedness.ts`. The constant is `MAX_RELATEDNESS_SUM`.

| Pair | Distances | Path length |
| --- | --- | --- |
| Parent x offspring | (0,1) | 1 |
| Siblings or half-siblings | (1,1) | 2 |
| Grandparent x grandchild | (0,2) | 2 |
| Aunt/uncle x niece/nephew | (1,2) | 3 |
| Great-grandparent x great-grandchild | (0,3) | 3 |
| First cousins (share a grandparent) | (2,2) | 4 |
| Great-aunt/uncle x great-niece/nephew | (1,3) | 4 |
| First cousin once removed | (2,3) | 5 |
| Second cousins (share a great-grandparent) | (3,3) | 6 |

## Rule 1: block every pairing with a path length of 4 or less

**Requirement.** A crossing is blocked when the two pigs have a shared ancestor whose distances add up to **4 or less**. A path length of **5 or more is acceptable** and must not be blocked or warned about.

**What this means in practice**
- Blocked: itself, parent/offspring, siblings, half-siblings, grandparent/grandchild, aunt/uncle and niece/nephew, great-grandparent/great-grandchild, first cousins, great-aunt/uncle and great-niece/nephew, and a great-great-grandparent with a descendant (0,4).
- Allowed: first cousins once removed (5), second cousins (6) and anything more distant.
- Note that **first cousins are length 4, so they are blocked**. If someone says "accept first cousins", that contradicts "block 4 or less". The numeric rule (block 4 or less) is the decision of record. Do not change it without the owner confirming.

**Rules for implementers**
1. Keep one constant, `MAX_RELATEDNESS_SUM = 4`. Do not hard-code 4 anywhere else.
2. Decide from the family tree only. Never parse a name or a tag.
3. Compare the pig itself as distance 0, so parent x offspring and the pig x itself are caught.
4. An unknown parent adds nothing. Two pigs whose parents are not recorded cannot be shown to be related, so they pass.
5. The ancestor walk goes up at most 4 generations per pig and visits each pig once, so bad data cannot cause a loop.
6. A blocked pair can still be saved, but only with a written override reason, stored on the breeding record and in the audit log. Never skip the reason, and an agent must never choose to override on its own. A person decides. The same goes for the eligibility override (see "Recording a crossing" below): it is also a person's decision, and an agent must never supply either reason.
7. Tests must cover every row of the table above that is 4 or less (blocked) and the 5 and 6 rows (allowed), plus unknown parents.

## Recording a crossing (`recordCrossing`, `src/server/services/breeding.service.ts`)

Pure rules: `src/lib/domain/crossing-rules.ts`, `breedingShortfall` in `src/lib/domain/compute.ts`. Dates are calendar days (see `src/lib/domain/dates.ts`).

**Hard blocks: no reason can override these** (error code `INVALID_INPUT`, or `CONFLICT` for the second one):
1. The sow or the boar is removed, sold, dead or **inactive**; the sow is not female; the boar is not male or is castrated. An inactive pig raises no alerts and is skipped by the daily reconcile, so a pregnancy on an inactive sow would never be watched: the message is "S1 is inactive: set her active before crossing" ("him" for a boar). The check is `unavailableReason` in `crossing-rules.ts` (it reads the dates and the status). It runs again inside the crossing's transaction with the pig rows locked, so setting a sow inactive at the same moment either wins (the crossing is refused) or waits and closes the new pregnancy. If an inactive sow already carries an ACTIVE breeding (it should not), she can still farrow and the breeding can still be closed: nothing is stranded.
2. The crossing date is before the sow's or the boar's date of birth.
3. The crossing date is in the future (one day of slack for time zones, `isFutureDay`).
4. The sow already has an ACTIVE pregnancy (`CONFLICT`). One active pregnancy per sow is a database rule too: a partial unique index, `Breeding_sowId_active_key`, so two requests at the same moment cannot both win. The loser gets the same plain message ("... already has an active pregnancy").
5. The crossing overlaps the sow's earlier pregnancy (see below).

**Overlap rule.** A pregnancy that ended in a litter occupies the sow from its crossing day THROUGH its farrowing day, both included (the litter's `farrowedAt` is the end, not crossing + gestation). A new crossing is refused when its date is on or before the sow's most recent farrowing day. So: same day as the farrowing is blocked, the day after is allowed. Crossings are entered in date order. A FAILED or ABORTED breeding ends on its own crossing day (nothing records when it was lost) and never blocks, not even a new crossing dated the same day. A farrowed breeding with no litter on file (should not happen) lasts `gestationDays` from its crossing.

**Soft block: below the breeding age or weight** (error code `NOT_ELIGIBLE`). The thresholds are the farm's `breedingMinAgeDaysFemale` and `breedingMinWeightKgFemale`, the same ones `isBreedingEligible` uses. Age is measured AT the crossing date; weight is the sow's latest weight, and a sow with no weight at all counts as too light. The error says which threshold is missed, for example "S1 is 120 days old; crossing normally starts at 240 days and 120 kg." A written `eligibilityOverrideReason` lets the crossing go ahead. It follows the same rules as the relatedness reason (trimmed, at least 3 letters or digits, at most 500 characters; "." or "??" is not a reason, and `cleanOverrideReason` is the one function that decides). It is stored in `Breeding.eligibilityOverrideReason` and in the audit summary ONLY when it was needed: a reason sent for an eligible sow is dropped. **This override is a person's decision. An agent must never supply it.**

**Both overrides at once.** A pair can be too related AND the sow too young. Then ONE error describes both problems and its `data.needs` lists `eligibility` and/or `relatedness`; its `code` is `NOT_ELIGIBLE` when the eligibility reason is missing, otherwise `TOO_RELATED`. The person gives each reason in the same form.

**Atomic.** The breeding, the sow's `readyForCrossing = false` and her status are saved in one transaction.

## Farrowing (`recordFarrowing`)

- The farrowing date must be strictly AFTER the crossing date (a same-day farrowing is not a pregnancy) and not in the future (`isFutureDay`).
- `bornAlive` and `stillborn` are whole numbers, 0 or more, each at most 40, and together at least 1. A litter of only stillborn is allowed; an empty litter is not.
- The litter gets its number from `Farm.litterSeq` (incremented inside the same transaction, so two farrowings never get the same number and a failed attempt wastes none). Shown as `L-0012` (`formatLitterNumber`). `Litter.id` is the identity, the number is the label, unique per farm.
- The check "breeding is ACTIVE and has no litter", the litter, the breeding going to FARROWED and the sow's status are one transaction. Two farrowings of the same breeding: exactly one wins.
- Closing a breeding (FAILED or ABORTED) is also one transaction, and only an ACTIVE breeding can be closed.
- Both end the pregnancy's open "overdue" and "ending soon" alerts at once; the daily reconcile also resolves any alert whose condition no longer holds.

## When a sow or boar leaves, and the dates of its own events

- Selling, killing, removing or setting inactive a sow closes her ACTIVE breeding as FAILED and resolves her "overdue" and "ending soon" alerts in the same transaction (`failActiveBreedings`), the same as farrowing and closing a breeding do. Nothing waits for the next reconcile.
- A sold or died date cannot be before the pig's birth, its latest weight, its latest crossing (as sow or as boar), its latest farrowing, or the birth of any of its offspring (live or removed). The message names the event and its date. The same day is allowed.
- When no day is given (the Sold and Dead buttons, bulk sold), the day is the later of today (UTC) and the pig's latest dated event, never more than one day beyond today's UTC day (the slack `isFutureDay` allows). A farm ahead of UTC, which weighs and crosses on its own later "today", can therefore still sell the pig that day. A day a person gives is used as given and checked against the rules above.

## Litters: the boar

A piglet joins a litter only if its mother is the litter's sow, it was born on the farrowing day, there is room (`bornAlive`), and, when its father is set, the father is the boar of the litter's breeding (error `INVALID_LITTER`: "This litter's father is B1"). Left empty, the father defaults to that boar. The same rules apply when a removed piglet is restored: it is refused (nothing changes) if the litter filled up meanwhile ("Restoring K1 would put 2 piglets in a litter of 1: remove one first, or unlink this piglet"), if its mother, father or birth day no longer match, or if a parent link is no longer valid (parent removed, not older, wrong sex, cycle: `INVALID_PARENT`). A restored pig comes back active ("Restored as an active pig"); a pig that was sold or dead stays so.

## Gestation length

`gestationDays` is a farm setting (Settings page), a whole number from 100 to 130, default 114 (3 months, 3 weeks, 3 days). Every expected farrowing date, countdown and overdue check reads it; nothing hard-codes 114. Changing it moves all open pregnancies at once. A stored value that cannot be read falls back to 114.

## Ready for crossing vs ready for market

A sow that is breeding-eligible (or flagged ready for crossing by hand) shows READY_FOR_CROSSING even when she also meets the market weight and age: a market-ready sow that can breed is a decision the farmer must see. A sow that is NOT eligible still shows READY_FOR_MARKET; breeding stock never does. The alerts follow the same order: BREEDING_READY and MARKET_READY are never raised together, and a pregnant pig gets no market alert. Everything that shows "Market ready" (the pig table, the profile, the CSV export, the dashboard, the filter, the alert) uses one predicate, `isReadyForMarket` in `compute.ts`, which is true exactly when the status is READY_FOR_MARKET. `isMarketReady` is only the weight and age test: do not use it to label a pig.

## Rule 2 (note for the future agent): rank recommended mates by path length

**Context.** When the agent recommends who to cross a pig with (call it the target pig), it ranks the candidate pigs. This ranking is separate from rule 1: rule 1 decides what is allowed, rule 2 only decides the order of what is allowed.

**Steps, in this order**
1. **Filter hard.** Keep only candidates that are the right sex, healthy, and ready to mate, using the app's existing eligibility data (status, age, health, breeding state). Do not invent new fields. If a check is missing, say so instead of guessing.
2. **Drop blocked pairs.** Remove any candidate whose path length to the target is 4 or less (rule 1). Never recommend a blocked pair.
3. **Rank the rest by tier.**

| Tier | Path length to the target | Order |
| --- | --- | --- |
| Preferred | 6 or above, or no shared ancestor found | Recommend first |
| Acceptable | exactly 5 | Recommend after all preferred candidates |

4. **Order inside a tier.** Within the preferred tier, put the longer path first, and treat "no shared ancestor found" as the most distant. Break remaining ties with whatever the app already uses (for example, age or availability), not with names or tags.

**Notes**
- To tell 5 from 6 or above, the walk must reach **5 generations**, one more than rule 1 needs. Anything not found at a total of 5 or less counts as "6 or above".
- "No shared ancestor found" can mean the pigs are unrelated or that parents are missing. Where a pig in the pair has an unrecorded parent, show the result as "no known relation (family tree incomplete)". Do not present it as proof of no relationship.
- Always show the reason for each recommendation in plain words, such as "second cousins (path length 6)", using the same wording as the relatedness check.
- Cap the cost: ranking many candidates should use batched lookups, one query per generation across all candidates, not a walk per pair.
- If the preferred tier is empty, say so and offer the acceptable tier. If both are empty, say there is no allowed mate and do not suggest an override. Overrides are the farmer's call.
