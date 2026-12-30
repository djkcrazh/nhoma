// Can two pigs be bred? The family tree decides, never a name or a tag.
//
// Every pig is a node in a family tree (a directed acyclic graph): it points at its mother
// and its father by id. For two pigs, find every ancestor they have in common. For one such
// ancestor X, "distance" is how many generations back it is: 0 = the pig itself, 1 = a
// parent, 2 = a grandparent, and so on. The pair is too closely related when, for some
// shared ancestor, the two distances add up to 4 or less. The shortest route counts.
//
//   distances   relationship
//   (0,0)       the same pig
//   (0,1)       parent and offspring
//   (1,1)       siblings or half-siblings (share a parent)
//   (0,2)       grandparent and grandchild
//   (1,2)       aunt/uncle and niece/nephew
//   (2,2)       first cousins (share a grandparent)
//   (0,3)       great-grandparent and great-grandchild
//   (1,3)       great-aunt/uncle and great-niece/nephew
//   (0,4)       great-great-grandparent and descendant
//
// Pairs that only share an ancestor further back, such as second cousins (3,3), are allowed.
// An unknown parent adds nothing: two pigs whose parents are not recorded cannot be shown to
// be related, so the check only knows what the records say.

/**
 * Distances adding up to this or less are too close. The ONE place this number lives: never
 * hard-code it elsewhere (see src/lib/domain/breeding-rules.md, rule 1).
 */
export const MAX_RELATEDNESS_SUM = 4;

/** An override reason must say something (at least this many letters or digits)... */
export const MIN_OVERRIDE_REASON_LENGTH = 3;
/** ...and fit on a breeding record. Checked in the service, not only in the form. */
export const MAX_OVERRIDE_REASON_LENGTH = 500;

/**
 * A written override reason (too closely related, or below the breeding age/weight), cleaned
 * the same way for every kind of override. `reason` is null when nothing usable was written:
 * blank, or fewer than MIN_OVERRIDE_REASON_LENGTH letters or digits ("." and "??" are not a
 * reason). `tooLong` is true when it is over MAX_OVERRIDE_REASON_LENGTH characters.
 */
export function cleanOverrideReason(raw: string | null | undefined): { reason: string | null; tooLong: boolean } {
  const reason = raw?.trim() || null;
  if (!reason) return { reason: null, tooLong: false };
  if (reason.length > MAX_OVERRIDE_REASON_LENGTH) return { reason: null, tooLong: true };
  if ((reason.match(/[\p{L}\p{N}]/gu) ?? []).length < MIN_OVERRIDE_REASON_LENGTH)
    return { reason: null, tooLong: false };
  return { reason, tooLong: false };
}

export interface ParentLinks {
  motherId: string | null;
  fatherId: string | null;
}

/** Looks up the parent links of a batch of pigs. Missing ids are simply absent from the map. */
export type ParentLookup = (ids: string[]) => Promise<Map<string, ParentLinks>>;

/**
 * Every ancestor of a pig within `maxDepth` generations, with the FEWEST generations back
 * (the pig itself is 0). Looks up one generation per call, so it costs at most `maxDepth`
 * lookups. It cannot loop forever, even on bad data, because each pig is visited once.
 */
export async function ancestorDistances(
  pigId: string,
  lookup: ParentLookup,
  maxDepth: number = MAX_RELATEDNESS_SUM,
): Promise<Map<string, number>> {
  const distance = new Map<string, number>([[pigId, 0]]);
  let frontier = [pigId];
  for (let depth = 1; depth <= maxDepth && frontier.length > 0; depth++) {
    const links = await lookup(frontier);
    const next: string[] = [];
    for (const id of frontier) {
      const l = links.get(id);
      if (!l) continue;
      for (const parent of [l.motherId, l.fatherId]) {
        if (parent && !distance.has(parent)) {
          distance.set(parent, depth);
          next.push(parent);
        }
      }
    }
    frontier = next;
  }
  return distance;
}

export interface Relatedness {
  related: boolean;
  /** The closest shared ancestor (could be one of the two pigs), when related. */
  ancestorId?: string;
  distanceA?: number;
  distanceB?: number;
  /** e.g. "siblings or half-siblings (they share a parent)", when related. */
  description?: string;
}

/** Plain-words name for a pair of distances whose sum is at most 4. */
export function describeRelationship(distanceA: number, distanceB: number): string {
  const lo = Math.min(distanceA, distanceB);
  const hi = Math.max(distanceA, distanceB);
  if (lo === 0) {
    const names = [
      "the same pig",
      "parent and offspring",
      "grandparent and grandchild",
      "great-grandparent and great-grandchild",
      "great-great-grandparent and descendant",
    ];
    return names[hi] ?? "direct ancestor and descendant";
  }
  if (lo === 1 && hi === 1) return "siblings or half-siblings (they share a parent)";
  if (lo === 1 && hi === 2) return "aunt or uncle and niece or nephew";
  if (lo === 1 && hi === 3) return "great-aunt or great-uncle and great-niece or great-nephew";
  if (lo === 2 && hi === 2) return "first cousins (they share a grandparent)";
  return `share an ancestor ${distanceA} and ${distanceB} generations back`;
}

/** The pure decision, given each pig's ancestors and distances. */
export function compareAncestry(a: Map<string, number>, b: Map<string, number>): Relatedness {
  let best: { id: string; da: number; db: number } | null = null;
  for (const [id, da] of a) {
    const db = b.get(id);
    if (db === undefined || da + db > MAX_RELATEDNESS_SUM) continue;
    // Closest by total distance; on a tie prefer the more balanced pair.
    if (!best || da + db < best.da + best.db || (da + db === best.da + best.db && Math.max(da, db) < Math.max(best.da, best.db)))
      best = { id, da, db };
  }
  if (!best) return { related: false };
  return {
    related: true,
    ancestorId: best.id,
    distanceA: best.da,
    distanceB: best.db,
    description: describeRelationship(best.da, best.db),
  };
}

/** Can these two pigs be bred? Walks the family tree up to MAX_RELATEDNESS_SUM generations for each. */
export async function checkRelatedness(aId: string, bId: string, lookup: ParentLookup): Promise<Relatedness> {
  if (aId === bId) return { related: true, ancestorId: aId, distanceA: 0, distanceB: 0, description: describeRelationship(0, 0) };
  const [a, b] = await Promise.all([ancestorDistances(aId, lookup), ancestorDistances(bId, lookup)]);
  return compareAncestry(a, b);
}
