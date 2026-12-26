<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

# The farm is a family tree (read before touching pigs, breeding, or breeds)

- **Primary structure: a directed acyclic graph.** Every `Pig` row is a node. `motherId` and `fatherId` are its two parent edges (stored on the child; `childrenOfMother` / `childrenOfFather` walk downward and are indexed). Every parent is strictly older than its offspring, which is what keeps the graph acyclic. `createPig`, `updatePig` (parent links *and* birth-date edits) and the CSV import all enforce it. Keep it that way on any new write path.
- **The tree is the only source of truth for lineage.** Names and tag IDs are optional labels (`src/server/services/pig-label.ts`). Never parse a name or tag to learn anything about a pig's family.
- **Breeding rules:** `src/lib/domain/breeding-rules.md`. Rule 1 (block a pair whose shared-ancestor distances add up to `MAX_RELATEDNESS_SUM` = 4 or less) is built in `src/lib/domain/relatedness.ts`. Rule 2 (rank recommended mates by path length) is for the agent layer and is not built yet. An agent must never supply an override reason on its own: overrides are a person's decision.
- **Coming next, on a separate branch: breed percentages.** Each pig will store its breed as percentages derived from its parents along these edges: the offspring is the average of its parents (Landrace mother x Duroc father = 50% Landrace, 50% Duroc). Any breed strictly above 75% counts as 100% (a 75% Duroc x 100% Duroc = 87.5%, recorded as purebred 100% Duroc; exactly 75% stays 75%). Until then `Pig.breed` is a single label. Do not build percentages on another branch without the owner.

## Before any agent writes pig or breeding data (open items from the PR #6 review)

These are not built yet and must be, before agent tools can create pigs or record crossings:

1. **Overrides need proof that a person decided.** `recordCrossingAction` accepts `overrideReason` from any caller, and agents run on the user's session. Add an actor marker or a human-confirmation token, like the import's `dateFormatConfirmed`, and refuse an agent-supplied reason.
2. **Agent tools should return raw fields, not `enrichPig()` output.** `enrichPig().tagId` is a *display label* (the name when there is no tag). Return `label`, raw `tagId`, `name`, `motherId` and `fatherId` separately, so a tool can never write a label back as a tag.
3. **Never read family from a tag.** Composed tags spell out parent names (`NAME-SIRE-DAM`) and go stale when a parent link changes. Lineage comes only from `motherId` and `fatherId`.
4. **Rule 2 (rank mates) needs a batched API.** `checkRelatedness` handles one pair, stops at distance 4, and re-walks the target each time: 63 queries for 10 candidates. Rank with one lookup per generation across all candidates, walking 5 generations to tell path length 5 from 6+.

# Pull requests: wait for the Cursor review, then the owner

Every time you open a PR or push changes to one:

1. **Wait for the Cursor bot review** (`cursor[bot]`, "Risk assessment: ...") on the new head commit. It usually arrives within about 15 minutes. Do not merge, and do not treat the PR as done, before it arrives.
2. **Medium-High or higher:** iterate on what the review raises, push, and wait for the next review.
3. **Second review still at the same level (Medium-High or higher):** stop. Tell the owner the risk level and what was changed, and wait for their approval. Do not keep iterating on your own.
4. **Medium or lower:** still wait for the owner's approval before merging to `main`.

Never merge to `main` without the owner's explicit approval, whatever the risk level. If a PR changes the database, run the migration (after a backup) before the merge deploys the new code; see the PR's deploy notes.
