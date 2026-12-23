// Reads the family tree from the database for the breeding check.
// The rule itself lives in src/lib/domain/relatedness.ts and is pure.

import { db } from "@/server/db";
import { Ctx } from "@/server/auth/auth";
import { assertCan } from "@/server/auth/permissions";
import { checkRelatedness, type ParentLookup, type Relatedness } from "@/lib/domain/relatedness";

/** Parent links of a batch of pigs, one query per generation. Never reads another farm's pigs. */
export function farmParentLookup(farmId: string): ParentLookup {
  return async (ids) => {
    const rows = await db.pig.findMany({
      where: { farmId, id: { in: ids } },
      select: { id: true, motherId: true, fatherId: true },
    });
    return new Map(rows.map((r) => [r.id, { motherId: r.motherId, fatherId: r.fatherId }]));
  };
}

/** Are these two pigs too closely related to breed? Walks up to MAX_RELATEDNESS_SUM generations for each. */
export function pairRelatedness(farmId: string, aId: string, bId: string): Promise<Relatedness> {
  return checkRelatedness(aId, bId, farmParentLookup(farmId));
}

/** For the Record crossing form: warn as soon as a sow and a boar are both picked. */
export async function getPairRelatedness(ctx: Ctx, aId: string, bId: string) {
  assertCan(ctx.role, "pig:view");
  const r = await pairRelatedness(ctx.farmId, aId, bId);
  return { related: r.related, description: r.description ?? null };
}
