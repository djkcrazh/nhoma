# Breeding rules: instructions for agents

Audience: any Claude agent that works on, or later runs inside, the breeding features.
Status: rule 1 is already implemented. Rule 2 is a note for the future agent layer. Nothing in rule 2 is built yet.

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
6. A blocked pair can still be saved, but only with a written override reason, stored on the breeding record and in the audit log. Never skip the reason, and an agent must never choose to override on its own. A person decides.
7. Tests must cover every row of the table above that is 4 or less (blocked) and the 5 and 6 rows (allowed), plus unknown parents.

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
