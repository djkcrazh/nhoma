<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

# The farm is a family tree (read before touching pigs, breeding, or breeds)

- **Primary structure: a directed acyclic graph.** Every `Pig` row is a node. `motherId` and `fatherId` are its two parent edges (stored on the child; `childrenOfMother` / `childrenOfFather` walk downward and are indexed). Every parent is strictly older than its offspring, which is what keeps the graph acyclic. `createPig`, `updatePig` (parent links *and* birth-date edits) and the CSV import all enforce it. Keep it that way on any new write path.
- **The tree is the only source of truth for lineage.** Names and tag IDs are optional labels (`src/server/services/pig-label.ts`). Never parse a name or tag to learn anything about a pig's family.
- **Breeding rules:** `src/lib/domain/breeding-rules.md`. Rule 1 (block a pair whose shared-ancestor distances add up to `MAX_RELATEDNESS_SUM` = 4 or less) is built in `src/lib/domain/relatedness.ts`. Rule 2 (rank recommended mates by path length) is for the agent layer and is not built yet. An agent must never supply an override reason on its own: overrides are a person's decision.
- **Coming next, on a separate branch: breed percentages.** Each pig will store its breed as percentages derived from its parents along these edges: the offspring is the average of its parents (Landrace mother x Duroc father = 50% Landrace, 50% Duroc). Any breed strictly above 75% counts as 100% (a 75% Duroc x 100% Duroc = 87.5%, recorded as purebred 100% Duroc; exactly 75% stays 75%). Until then `Pig.breed` is a single label. Do not build percentages on another branch without the owner.
