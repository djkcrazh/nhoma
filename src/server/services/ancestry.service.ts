// Grandparent lookup cache. See "Grandparent lookup" in Nhoma-pig-naming-system.md.
//
// Pig.grandparentIds holds up to four pig ids: the mother's parents and the
// father's parents. It is DERIVED from motherId/fatherId and is never the source
// of truth. If the two ever disagree, the links win and this file repairs the list.
//
// EVERY code path that sets motherId or fatherId must call refreshGrandparents()
// in the same transaction as the link change. Today those paths are createPig and
// updatePig (pig.service.ts), importPigs (import.service.ts), and prisma/seed.ts.

import type { Prisma } from "@prisma/client";

/**
 * Recompute grandparentIds for the given pigs AND for their direct children.
 * A child's grandparents include its parent's parents, so a change to a pig's
 * links changes its children's lists. Grandchildren are unaffected: their
 * grandparents are the pig and the pig's mate, not the pig's parents.
 *
 * Reads the links as they are in `tx`, so call it after the links are saved.
 * Set-based and order-independent, so a CSV import can run it once at the end.
 */
export async function refreshGrandparents(tx: Prisma.TransactionClient, pigIds: string[]): Promise<void> {
  if (pigIds.length === 0) return;
  const children = await tx.pig.findMany({
    where: { OR: [{ motherId: { in: pigIds } }, { fatherId: { in: pigIds } }] },
    select: { id: true },
  });
  const targets = [...new Set([...pigIds, ...children.map((c) => c.id)])];
  await tx.$executeRaw`
    UPDATE "Pig" p
    SET "grandparentIds" = ARRAY(
      SELECT DISTINCT g
      FROM "Pig" parent
      CROSS JOIN LATERAL unnest(ARRAY[parent."motherId", parent."fatherId"]) AS g
      WHERE parent."id" IN (p."motherId", p."fatherId")
        AND g IS NOT NULL
    )
    WHERE p."id" = ANY(${targets}::text[])`;
}

/** Ids of pigs whose stored grandparent list does not match their links. */
export async function findGrandparentDrift(tx: Prisma.TransactionClient): Promise<string[]> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT p."id"
    FROM "Pig" p
    WHERE ARRAY(SELECT unnest(p."grandparentIds") ORDER BY 1) IS DISTINCT FROM ARRAY(
      SELECT DISTINCT g
      FROM "Pig" parent
      CROSS JOIN LATERAL unnest(ARRAY[parent."motherId", parent."fatherId"]) AS g
      WHERE parent."id" IN (p."motherId", p."fatherId")
        AND g IS NOT NULL
      ORDER BY g
    )`;
  return rows.map((r) => r.id);
}

/** Recompute every pig's grandparent list from the links. Returns how many were wrong. */
export async function repairAllGrandparents(tx: Prisma.TransactionClient): Promise<number> {
  const drifted = await findGrandparentDrift(tx);
  if (drifted.length === 0) return 0;
  await tx.$executeRaw`
    UPDATE "Pig" p
    SET "grandparentIds" = ARRAY(
      SELECT DISTINCT g
      FROM "Pig" parent
      CROSS JOIN LATERAL unnest(ARRAY[parent."motherId", parent."fatherId"]) AS g
      WHERE parent."id" IN (p."motherId", p."fatherId")
        AND g IS NOT NULL
    )
    WHERE p."id" = ANY(${drifted}::text[])`;
  return drifted.length;
}
