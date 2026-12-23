// Name issuance: hands out pig names on a farm.
// See "Name issuance" in Nhoma-pig-naming-system.md.
//
// Rules this file enforces:
//   * lowest unissued ordinal first (A100, B100, ... Z100, A101, ...)
//   * a batch gets its names in one go, inside the caller's transaction
//   * a person may pick a specific unissued name instead (claimName)
//   * two allocators on one farm take turns (a per-farm advisory lock held until
//     the transaction ends), so the same name can never be handed out twice
//
// Why an advisory lock and not `SELECT ... FOR UPDATE` on the Farm row: inserting a
// Pig takes a share lock on its Farm row (foreign key). Two transactions that each
// inserted a pig and then asked for FOR UPDATE would wait on each other forever
// (a deadlock). An advisory lock does not conflict with those foreign-key locks.

import type { Prisma } from "@prisma/client";
import { NAME_COUNT, isValidName, nameToOrdinal, ordinalToName } from "@/lib/domain/names";
import { ServiceError } from "./pig.service";

export type NameSource = "RECOMMENDED" | "IMPORT" | "CUSTOM" | "BACKFILL";

// Either a transaction client or the plain client: both can run raw queries.
type Queryable = Pick<Prisma.TransactionClient, "$queryRaw">;

/** The lowest `limit` unissued ordinals on a farm, ascending. Does not reserve them. */
async function freeOrdinals(client: Queryable, farmId: string, limit: number): Promise<number[]> {
  const rows = await client.$queryRaw<{ ordinal: number }[]>`
    SELECT g::int AS ordinal
    FROM generate_series(0, ${NAME_COUNT - 1}::int) AS g
    WHERE NOT EXISTS (
      SELECT 1 FROM "NameIssuance" n WHERE n."farmId" = ${farmId} AND n."ordinal" = g
    )
    ORDER BY g
    LIMIT ${limit}::int`;
  return rows.map((r) => Number(r.ordinal));
}

export async function lockFarmNames(tx: Prisma.TransactionClient, farmId: string) {
  // Queue behind any other allocator for this farm until our transaction ends.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"nhoma-names:" + farmId}, 0))`;
}

const exhausted = () =>
  new ServiceError(
    "NAMES_EXHAUSTED",
    `This farm has run out of pig names (${NAME_COUNT.toLocaleString("en-US")} per farm).`,
  );

/**
 * The name the next new pig would get. A preview only: it reserves nothing, so
 * another pig may take it before this one is saved.
 */
export async function peekNextName(client: Queryable, farmId: string): Promise<string> {
  const [ordinal] = await freeOrdinals(client, farmId, 1);
  if (ordinal === undefined) throw exhausted();
  return ordinalToName(ordinal);
}

/** Whether a name is well-formed and still unissued on this farm. */
export async function checkNameAvailable(
  client: Pick<Prisma.TransactionClient, "nameIssuance">,
  farmId: string,
  name: string,
): Promise<{ valid: boolean; available: boolean }> {
  if (!isValidName(name)) return { valid: false, available: false };
  const row = await client.nameIssuance.findUnique({ where: { farmId_name: { farmId, name } } });
  return { valid: true, available: row === null };
}

/**
 * Issue the lowest free names on a farm to the given pigs, in the order given.
 * Must run inside a transaction (`db.$transaction`) so the lock is held until
 * the names are saved. Returns pigId -> name.
 */
export async function allocateNames(
  tx: Prisma.TransactionClient,
  farmId: string,
  pigIds: string[],
  source: NameSource,
): Promise<Map<string, string>> {
  const issued = new Map<string, string>();
  if (pigIds.length === 0) return issued;

  await lockFarmNames(tx, farmId);
  const free = await freeOrdinals(tx, farmId, pigIds.length);
  if (free.length < pigIds.length) throw exhausted();

  const rows = pigIds.map((pigId, i) => {
    const name = ordinalToName(free[i]);
    issued.set(pigId, name);
    return { farmId, name, ordinal: free[i], pigId, source };
  });
  await tx.nameIssuance.createMany({ data: rows });
  return issued;
}

/**
 * Give a pig a name a person chose. The name must be well-formed and unissued.
 * Recorded as RECOMMENDED when it happens to be the next free name (the form
 * pre-filled it and nobody changed it), otherwise CUSTOM.
 */
export async function claimName(
  tx: Prisma.TransactionClient,
  farmId: string,
  pigId: string,
  name: string,
): Promise<void> {
  if (!isValidName(name))
    throw new ServiceError(
      "INVALID_NAME",
      `"${name}" is not a valid pig name. Use one letter (not I, O or X) and three digits from 100, like A100.`,
    );
  await lockFarmNames(tx, farmId);
  const { available } = await checkNameAvailable(tx, farmId, name);
  if (!available) throw new ServiceError("NAME_TAKEN", `The name ${name} is already used on this farm.`);
  const [lowest] = await freeOrdinals(tx, farmId, 1);
  const ordinal = nameToOrdinal(name);
  await tx.nameIssuance.create({
    data: { farmId, name, ordinal, pigId, source: ordinal === lowest ? "RECOMMENDED" : "CUSTOM" },
  });
}
