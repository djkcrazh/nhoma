import { db } from "@/server/db";
import { Ctx } from "@/server/auth/auth";
import { assertCan } from "@/server/auth/permissions";
import { logAudit } from "./audit.service";
import { getSettings } from "./settings.service";
import {
  ageDays,
  ageLabel,
  computeWarnings,
  gestation,
  isReadyForMarket,
  resolveStatus,
} from "@/lib/domain/compute";
import { DomainPig, FarmSettings, PigStatus, Sex } from "@/lib/domain/types";
import { EARLIEST_DAY, PigCreateInput, PigUpdateInput, pigStatusSchema } from "@/lib/validations/pig";
import { Prisma } from "@prisma/client";
import { displayTag } from "./pig-label";
import { nameKey, suggestNextName as lowestFreeName } from "@/lib/domain/names";
import { addDays, isFutureDay, toDateInput, utcMidnight } from "@/lib/domain/dates";
import { BREEDING_ALERT_TYPES } from "@/lib/domain/alert-keys";
import { formatLitterNumber } from "@/lib/domain/litter";
import {
  buildOrderBy,
  clampPage,
  coercePage,
  coercePageSize,
} from "@/lib/domain/pig-list";
import {
  MAX_BREED_LENGTH,
  canonicalBreed,
  cleanBreed,
  emptyToNull,
  litterLinkProblem,
  removedClashMessage,
} from "@/lib/domain/pig-rules";

/**
 * A failure the caller should show to a person. `code` is stable (the UI switches on it);
 * `data` carries extra facts, e.g. CLASH_WITH_REMOVED has data.removedPigId.
 * Codes used here: NOT_FOUND, INVALID_INPUT, INVALID_PARENT, INVALID_LITTER, DUPLICATE_TAG_ID,
 * DUPLICATE_NAME, NAME_IS_A_TAG, CONFLICT (someone else saved first), ALREADY_CLOSED,
 * CLASH_WITH_REMOVED (the tag or name belongs to a removed pig).
 */
export class ServiceError extends Error {
  constructor(
    public code: string,
    message: string,
    public data?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "ServiceError";
  }
}

/** Latest weight = measuredAt desc, then createdAt desc (two weigh-ins on one day: the later entry wins). */
export const LATEST_WEIGHT_ORDER = [{ measuredAt: "desc" as const }, { createdAt: "desc" as const }];

type Tx = Prisma.TransactionClient;

export const pigInclude = {
  mother: { select: { id: true, tagId: true, name: true, breed: true, deletedAt: true, farmId: true } },
  father: { select: { id: true, tagId: true, name: true, breed: true, deletedAt: true, farmId: true } },
  weightRecords: { orderBy: LATEST_WEIGHT_ORDER, take: 1 },
  breedingsAsSow: {
    where: { status: "ACTIVE" },
    orderBy: { crossingDate: "desc" as const },
    take: 1,
  },
};

type PigRow = Prisma.PigGetPayload<{ include: typeof pigInclude }>;

export function toDomainPig(pig: PigRow): DomainPig {
  const latest = pig.weightRecords[0] ?? null;
  const active = pig.breedingsAsSow[0] ?? null;
  return {
    id: pig.id,
    sex: pig.sex as Sex,
    dateOfBirth: pig.dateOfBirth,
    status: pig.status as PigStatus,
    readyForCrossing: pig.readyForCrossing,
    breedingStock: pig.breedingStock,
    castrated: pig.castrated,
    soldAt: pig.soldAt,
    diedAt: pig.diedAt,
    currentWeightKg: latest?.weightKg ?? null,
    lastWeighedAt: latest?.measuredAt ?? null,
    motherId: pig.motherId,
    fatherId: pig.fatherId,
    activeBreeding: active ? { crossingDate: active.crossingDate } : null,
  };
}

/** UI-facing pig with all derived fields attached. */
export function enrichPig(pig: PigRow, settings: FarmSettings, now = new Date()) {
  const d = toDomainPig(pig);
  const g = d.activeBreeding ? gestation(d.activeBreeding.crossingDate, settings, now) : null;
  return {
    id: pig.id,
    // DISPLAY LABEL, not necessarily a tag: the tag, or the pig's name when it has no tag. Use
    // it to show or link to the pig. Never write it back as a tag: check `hasTag` first (as
    // EditPigModal does) or read the raw row. Kept under this name so every screen that shows
    // a pig gets a string without changing.
    tagId: displayTag(pig),
    name: pig.name,
    hasTag: pig.tagId !== null,
    litterId: pig.litterId,
    breed: pig.breed,
    sex: d.sex,
    dateOfBirth: pig.dateOfBirth.toISOString(),
    ageDays: ageDays(pig.dateOfBirth, now),
    ageLabel: ageLabel(pig.dateOfBirth, now),
    status: resolveStatus(d, settings, now),
    weightKg: d.currentWeightKg,
    lastWeighedAt: d.lastWeighedAt?.toISOString() ?? null,
    mother:
      pig.mother && pig.mother.farmId === pig.farmId
        ? { id: pig.mother.id, name: pig.mother.name, tagId: displayTag(pig.mother), breed: pig.mother.breed, removed: !!pig.mother.deletedAt }
        : null,
    father:
      pig.father && pig.father.farmId === pig.farmId
        ? { id: pig.father.id, name: pig.father.name, tagId: displayTag(pig.father), breed: pig.father.breed, removed: !!pig.father.deletedAt }
        : null,
    readyForCrossing: pig.readyForCrossing,
    breedingStock: pig.breedingStock,
    castrated: pig.castrated,
    // The same predicate as the status, the filter and the alert (an eligible sow is NOT market ready).
    marketReady: isReadyForMarket(d, settings, now),
    gestation: g
      ? {
          daysPregnant: g.daysPregnant,
          daysRemaining: g.daysRemaining,
          expectedFarrowingDate: g.expectedFarrowingDate.toISOString(),
          isOverdue: g.isOverdue,
          overdueDays: g.overdueDays,
        }
      : null,
    warnings: computeWarnings(d, settings, now),
    soldAt: pig.soldAt?.toISOString() ?? null,
    diedAt: pig.diedAt?.toISOString() ?? null,
    deletedAt: pig.deletedAt?.toISOString() ?? null,
    createdAt: pig.createdAt.toISOString(),
    updatedAt: pig.updatedAt.toISOString(),
  };
}

export type EnrichedPig = ReturnType<typeof enrichPig>;

/** Recompute + persist materialized status. Call inside every mutation. */
export async function syncStatus(pigId: string, settings: FarmSettings, client: Tx = db) {
  const pig = await client.pig.findUnique({ where: { id: pigId }, include: pigInclude });
  if (!pig) return;
  const next = resolveStatus(toDomainPig(pig), settings);
  if (next !== pig.status) {
    await client.pig.update({ where: { id: pigId }, data: { status: next } });
  }
  return next;
}

/**
 * Keep Pig.currentWeightId pointing at the latest weight (LATEST_WEIGHT_ORDER). Raw SQL so the
 * pointer move does not bump Pig.updatedAt: a weigh-in must not make an open edit form stale.
 */
export async function syncCurrentWeight(pigId: string, client: Tx = db) {
  const latest = await client.weightRecord.findFirst({
    where: { pigId },
    orderBy: LATEST_WEIGHT_ORDER,
    select: { id: true },
  });
  await client.$executeRaw`UPDATE "Pig" SET "currentWeightId" = ${latest?.id ?? null} WHERE "id" = ${pigId}`;
}

// ---------- validation helpers ----------

/** A calendar day a person typed, checked again here for every caller that skips the form schema. */
function assertDayInRange(d: Date, what: string) {
  if (Number.isNaN(d.getTime())) throw new ServiceError("INVALID_INPUT", `${what} is not a valid date`);
  if (d.getTime() < EARLIEST_DAY.getTime()) throw new ServiceError("INVALID_INPUT", `${what} cannot be before 1990`);
  if (isFutureDay(d)) throw new ServiceError("INVALID_INPUT", `${what} cannot be in the future`);
}

async function validateParents(
  farmId: string,
  pigId: string | null,
  motherId?: string | null,
  fatherId?: string | null,
  childDob?: Date,
  opts: { skipRemovedCheck?: (string | null)[] } = {},
) {
  for (const [parentId, expectedSex, label] of [
    [motherId, "FEMALE", "Mother"],
    [fatherId, "MALE", "Father"],
  ] as const) {
    if (!parentId) continue;
    if (pigId && parentId === pigId)
      throw new ServiceError("INVALID_PARENT", "A pig cannot be its own parent");
    const parent = await db.pig.findFirst({ where: { id: parentId, farmId } });
    if (!parent) throw new ServiceError("INVALID_PARENT", `${label} not found`);
    // A removed pig cannot be chosen as a parent. A SOLD or DEAD one can: historical litters
    // have parents that are long gone from the farm.
    if (parent.deletedAt && !opts.skipRemovedCheck?.includes(parentId))
      throw new ServiceError("INVALID_PARENT", `${label} (${displayTag(parent)}) was removed. Restore it or choose another pig.`);
    if (parent.sex !== expectedSex)
      throw new ServiceError("INVALID_PARENT", `${label} must be ${expectedSex === "FEMALE" ? "female" : "male"}`);
    // By calendar day, like the CSV import and birth-date edits: the same day is refused too.
    if (childDob && parent.dateOfBirth.toISOString().slice(0, 10) >= childDob.toISOString().slice(0, 10))
      throw new ServiceError("INVALID_PARENT", `${label} must be born before the pig`);
    // Cycle detection: walk this parent's ancestors; the pig must not appear.
    if (pigId) {
      const seen = new Set<string>();
      let frontier = [parentId];
      while (frontier.length) {
        const rows = await db.pig.findMany({
          where: { id: { in: frontier }, farmId },
          select: { motherId: true, fatherId: true },
        });
        frontier = [];
        for (const r of rows) {
          for (const anc of [r.motherId, r.fatherId]) {
            if (!anc || seen.has(anc)) continue;
            if (anc === pigId)
              throw new ServiceError("INVALID_PARENT", "Lineage cycle detected");
            seen.add(anc);
            frontier.push(anc);
          }
        }
      }
    }
  }
}

const notSelf = (excludeId?: string) => (excludeId ? { id: { not: excludeId } } : {});

function removedClash(kind: "name" | "tag", value: string, removedPigId: string): never {
  throw new ServiceError("CLASH_WITH_REMOVED", removedClashMessage(kind, value), { removedPigId, kind, value });
}

/**
 * Tags are unique per farm, ignoring case (the CSV import matches them that way). A pig with no
 * tag is linked to by its name, so a new tag must not be such a pig's name either.
 * REMOVED pigs count: their tag and name stay reserved (restoring them must always work).
 */
/** Who already answers to this tag: a pig with that tag (any case), or a tagless pig with that name. */
export async function findTagClash(farmId: string, tagId: string, excludeId?: string) {
  const row = await db.pig.findFirst({
    where: {
      farmId,
      ...notSelf(excludeId),
      OR: [{ tagId: { equals: tagId, mode: "insensitive" } }, { tagId: null, nameKey: nameKey(tagId) }],
    },
    select: { id: true, tagId: true, deletedAt: true },
  });
  return row ? { id: row.id, tagId: row.tagId, removed: row.deletedAt !== null } : null;
}

async function assertUniqueTag(farmId: string, tagId: string, excludeId?: string) {
  const clash = await findTagClash(farmId, tagId, excludeId);
  if (!clash) return;
  if (clash.removed) removedClash("tag", tagId, clash.id);
  throw new ServiceError(
    "DUPLICATE_TAG_ID",
    clash.tagId ? `Tag ID "${tagId}" already exists` : `"${tagId}" is the name of a pig with no tag. Use another Tag ID.`,
  );
}

/** Who already has this name? Case and surrounding spaces do not matter. Removed pigs count. */
async function findNameClash(farmId: string, name: string, excludeId?: string) {
  const row = await db.pig.findFirst({
    where: { farmId, nameKey: nameKey(name), ...notSelf(excludeId) },
    select: { id: true, deletedAt: true },
  });
  return row ? { id: row.id, removed: row.deletedAt !== null } : null;
}

async function assertUniqueName(farmId: string, name: string, excludeId?: string) {
  const clash = await findNameClash(farmId, name, excludeId);
  if (!clash) return;
  if (clash.removed) removedClash("name", name, clash.id);
  throw new ServiceError("DUPLICATE_NAME", `Can't have two pigs with the same name. "${name}" is already used.`);
}

/** A pig with no tag is shown and linked to by its name, so that name must not be another pig's tag. */
async function assertNameNotATag(farmId: string, name: string, excludeId?: string) {
  const clash = await db.pig.findFirst({
    where: { farmId, tagId: { equals: name, mode: "insensitive" }, ...notSelf(excludeId) },
    select: { id: true, deletedAt: true },
  });
  if (!clash) return;
  if (clash.deletedAt) removedClash("name", name, clash.id);
  throw new ServiceError(
    "NAME_IS_A_TAG",
    `"${name}" is another pig's Tag ID. Give this pig a different name, or a Tag ID of its own.`,
  );
}

/** The pig a profile link points at: a tag match wins, otherwise the pig with no tag and that name. */
async function resolveLabel(farmId: string, label: string): Promise<string | null> {
  const byTag = await db.pig.findFirst({ where: { farmId, tagId: label }, select: { id: true } });
  if (byTag) return byTag.id;
  const byName = await db.pig.findFirst({ where: { farmId, tagId: null, name: label }, select: { id: true } });
  return byName?.id ?? null;
}

/** Two requests can both pass the checks above; the unique indexes stop the second one. */
function translateUniqueViolation(e: unknown): never {
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
    const target = String((e.meta as { target?: unknown } | undefined)?.target ?? "");
    if (target.includes("name"))
      throw new ServiceError("DUPLICATE_NAME", "Can't have two pigs with the same name.");
    if (target.includes("labelKey"))
      throw new ServiceError("DUPLICATE_TAG_ID", "That Tag ID (or the name of a pig without a tag) is already used.");
    if (target.includes("tagId")) throw new ServiceError("DUPLICATE_TAG_ID", "That Tag ID already exists.");
  }
  throw e;
}

/**
 * The breed to store: the farm's own spelling if the same breed (ignoring case) is already in
 * its list, else the cleaned text, which is added to the list. Breed percentages are NOT here:
 * AGENTS.md says that is a separate branch.
 */
async function resolveBreed(tx: Tx, farmId: string, raw: string): Promise<string> {
  const clean = cleanBreed(raw ?? "");
  if (!clean) throw new ServiceError("INVALID_INPUT", "Breed is required");
  if (clean.length > MAX_BREED_LENGTH)
    throw new ServiceError("INVALID_INPUT", `A breed can be at most ${MAX_BREED_LENGTH} characters`);
  const known = await tx.breed.findMany({ where: { farmId }, select: { name: true } });
  const canonical = canonicalBreed(clean, known.map((b) => b.name));
  if (!known.some((b) => b.name === canonical))
    await tx.breed.createMany({ data: [{ farmId, name: canonical }], skipDuplicates: true });
  return canonical;
}

/** Take the litter row's lock until the transaction ends, so two pigs cannot both take the last place. */
async function lockLitter(tx: Tx, litterId: string) {
  await tx.$queryRaw`SELECT "id" FROM "Litter" WHERE "id" = ${litterId} FOR UPDATE`;
}

async function loadLitter(client: Tx, farmId: string, litterId: string) {
  const litter = await client.litter.findFirst({
    where: { id: litterId, farmId },
    include: { breeding: { select: { sowId: true, boarId: true, boar: { select: { tagId: true, name: true } } } } },
  });
  if (!litter) throw new ServiceError("INVALID_LITTER", "Litter not found");
  return litter;
}

/** Check a pig against its litter (inside the transaction, litter row locked). Throws with a clear message. */
async function assertLitterLink(
  tx: Tx,
  farmId: string,
  litterId: string,
  pigId: string | null,
  motherId: string | null,
  dateOfBirth: Date,
  prefix = "",
  fatherId: string | null = null,
  restoring?: string,
) {
  await lockLitter(tx, litterId);
  const litter = await loadLitter(tx, farmId, litterId);
  const otherLinkedCount = await tx.pig.count({
    where: { litterId, farmId, deletedAt: null, ...(pigId ? { id: { not: pigId } } : {}) },
  });
  const problem = litterLinkProblem({
    litter: {
      sowId: litter.breeding.sowId,
      boarId: litter.breeding.boarId,
      boarLabel: litter.breeding.boar ? displayTag(litter.breeding.boar) : undefined,
      farrowedAt: litter.farrowedAt,
      bornAlive: litter.bornAlive,
    },
    motherId,
    fatherId,
    dateOfBirth,
    otherLinkedCount,
    restoring,
  });
  // (the restore message already starts with "Restoring <tag> would...": no prefix in front of it)
  if (problem) throw new ServiceError("INVALID_LITTER", `${restoring && problem.startsWith("Restoring") ? "" : prefix}${problem}`);
  return litter;
}

/** A pregnancy that ended: its open "overdue" / "ending soon" alerts no longer hold. */
export async function resolvePregnancyAlerts(tx: Tx, farmId: string, pigId: string) {
  await tx.notification.updateMany({
    where: { farmId, pigId, type: { in: [...BREEDING_ALERT_TYPES] }, resolvedAt: null },
    data: { resolvedAt: new Date() },
  });
}

/**
 * Close the sow's ACTIVE breeding as FAILED, inside the caller's transaction, and resolve its
 * pregnancy alerts there too (not at the next reconcile). Returns how many breedings closed.
 */
async function failActiveBreedings(tx: Tx, farmId: string, sowId: string) {
  const r = await tx.breeding.updateMany({
    where: { farmId, sowId, status: "ACTIVE" },
    data: { status: "FAILED" },
  });
  await resolvePregnancyAlerts(tx, farmId, sowId);
  return r.count;
}

// ---------- queries ----------

export interface PigListParams {
  search?: string;
  status?: string[];
  sex?: Sex;
  breed?: string;
  quick?: string; // named quick filters
  // Untrusted input (a URL query string): numbers or text, anything is coerced to a safe value.
  page?: number | string;
  pageSize?: number | string;
  sort?: string; // field:dir
  includeClosed?: boolean; // sold/dead/inactive
  /** true = ONLY removed pigs (the "Removed pigs" view). ADMIN only: anyone else gets FORBIDDEN. */
  removed?: boolean;
}

/**
 * Result of listPigs. `page` is the page actually returned: a page past the end is clamped to the
 * last one (`requestedPage` is what was asked for, `clamped` says they differ).
 * `pageSize` is 1..100. `pageCount` is at least 1.
 */
export async function listPigs(ctx: Ctx, params: PigListParams) {
  assertCan(ctx.role, "pig:view");
  const removedOnly = params.removed === true;
  if (removedOnly) assertCan(ctx.role, "pig:delete"); // admins only
  const settings = await getSettings(ctx.farmId);
  const requestedPage = coercePage(params.page);
  const pageSize = coercePageSize(params.pageSize);

  const where: Prisma.PigWhereInput = {
    farmId: ctx.farmId,
    deletedAt: removedOnly ? { not: null } : null,
  };

  const q = typeof params.search === "string" ? params.search.trim() : "";
  if (q) {
    where.OR = [
      { tagId: { contains: q, mode: "insensitive" } },
      { name: { contains: q, mode: "insensitive" } },
      { breed: { contains: q, mode: "insensitive" } },
      { mother: { tagId: { contains: q, mode: "insensitive" } } },
      { mother: { name: { contains: q, mode: "insensitive" } } },
      { father: { tagId: { contains: q, mode: "insensitive" } } },
      { father: { name: { contains: q, mode: "insensitive" } } },
      { notes: { some: { body: { contains: q, mode: "insensitive" } } } },
    ];
  }
  const statuses = Array.isArray(params.status)
    ? params.status.filter((s) => pigStatusSchema.safeParse(s).success)
    : [];
  if (statuses.length) where.status = { in: statuses };
  if (params.sex === "MALE" || params.sex === "FEMALE") where.sex = params.sex;
  if (typeof params.breed === "string" && params.breed.trim())
    where.breed = { equals: params.breed.trim(), mode: "insensitive" };

  switch (params.quick) {
    case "male": where.sex = "MALE"; break;
    case "female": where.sex = "FEMALE"; break;
    case "piglets": where.status = "PIGLET"; break;
    case "pregnant": where.status = { in: ["PREGNANT", "READY_TO_FARROW"] }; break;
    case "crossing": where.status = "READY_FOR_CROSSING"; break;
    case "market": where.status = "READY_FOR_MARKET"; break;
    case "farrow": where.status = "READY_TO_FARROW"; break;
    case "castrated": where.castrated = true; break;
    case "recent": where.createdAt = { gte: new Date(Date.now() - 30 * 86_400_000) }; break;
    case "sold": where.status = "SOLD"; break;
    case "inactive": where.status = "INACTIVE"; break;
    case "dead": where.status = "DEAD"; break;
    case "adults": where.status = { notIn: ["PIGLET"] }; break;
  }
  // Hide closed pigs by default unless explicitly requested (the removed view shows them all)
  if (!removedOnly && !params.includeClosed && !["sold", "inactive", "dead"].includes(params.quick ?? "") && !statuses.some((s) => ["SOLD", "DEAD", "INACTIVE"].includes(s))) {
    where.AND = [{ status: { notIn: ["SOLD", "DEAD", "INACTIVE"] } }];
  }

  const total = await db.pig.count({ where });
  const page = clampPage(requestedPage, total, pageSize);
  const rows = await db.pig.findMany({
    where,
    include: pigInclude,
    orderBy: buildOrderBy(params.sort),
    skip: (page - 1) * pageSize,
    take: pageSize,
  });

  return {
    pigs: rows.map((r) => enrichPig(r, settings)),
    total,
    page,
    requestedPage,
    clamped: page !== requestedPage,
    pageSize,
    pageCount: Math.max(1, Math.ceil(total / pageSize)),
  };
}

export async function getPigByTag(ctx: Ctx, tagId: string) {
  assertCan(ctx.role, "pig:view");
  const settings = await getSettings(ctx.farmId);
  // A pig is found by its tag, or by its name when it has no tag.
  const id = await resolveLabel(ctx.farmId, tagId);
  if (!id) return null;
  const pig = await db.pig.findFirst({
    where: { farmId: ctx.farmId, id },
    include: {
      ...pigInclude,
      weightRecords: { orderBy: LATEST_WEIGHT_ORDER },
      breedingsAsSow: { orderBy: { crossingDate: "desc" as const }, include: { litter: true, boar: { select: { tagId: true, name: true } } } },
      breedingsAsBoar: { orderBy: { crossingDate: "desc" as const }, include: { sow: { select: { tagId: true, name: true } } } },
      notes: { orderBy: { createdAt: "desc" as const }, include: { author: { select: { name: true } } } },
      litter: { select: { id: true, number: true, farrowedAt: true, bornAlive: true } },
    },
  });
  if (!pig) return null;

  const safePig = {
    ...pig,
    mother: pig.mother && pig.mother.farmId === pig.farmId ? pig.mother : null,
    father: pig.father && pig.father.farmId === pig.farmId ? pig.father : null,
  };

  const [offspring, siblings, activity, litterSiblingCount] = await Promise.all([
    db.pig.findMany({
      where: { farmId: ctx.farmId, deletedAt: null, OR: [{ motherId: pig.id }, { fatherId: pig.id }] },
      include: pigInclude,
      orderBy: { dateOfBirth: "desc" },
    }),
    safePig.motherId || safePig.fatherId
      ? db.pig.findMany({
          where: {
            farmId: ctx.farmId,
            deletedAt: null,
            id: { not: pig.id },
            OR: [
              ...(safePig.motherId ? [{ motherId: safePig.motherId }] : []),
              ...(safePig.fatherId ? [{ fatherId: safePig.fatherId }] : []),
            ],
          },
          include: pigInclude,
          orderBy: { dateOfBirth: "desc" },
        })
      : Promise.resolve([]),
    db.auditLog.findMany({
      where: { farmId: ctx.farmId, entityType: "Pig", entityId: pig.id },
      orderBy: { createdAt: "desc" },
      take: 30,
      include: { user: { select: { name: true } } },
    }),
    pig.litterId
      ? db.pig.count({ where: { farmId: ctx.farmId, litterId: pig.litterId, deletedAt: null, id: { not: pig.id } } })
      : Promise.resolve(0),
  ]);

  const activeBreedingRow = safePig.breedingsAsSow.find((b) => b.status === "ACTIVE") ?? null;
  return {
    ...enrichPig({ ...safePig, breedingsAsSow: activeBreedingRow ? [activeBreedingRow] : [] } as PigRow, settings),
    deletedAt: safePig.deletedAt?.toISOString() ?? null,
    /** The litter this pig was born into, or null. `siblingCount` = OTHER live piglets linked to it. */
    litter: pig.litter
      ? {
          id: pig.litter.id,
          number: pig.litter.number,
          numberLabel: formatLitterNumber(pig.litter.number),
          farrowedAt: pig.litter.farrowedAt.toISOString(),
          bornAlive: pig.litter.bornAlive,
          siblingCount: litterSiblingCount,
        }
      : null,
    weightHistory: safePig.weightRecords.map((w) => ({
      id: w.id,
      weightKg: w.weightKg,
      measuredAt: w.measuredAt.toISOString(),
    })),
    breedingHistory: safePig.breedingsAsSow.map((b) => ({
      id: b.id,
      crossingDate: b.crossingDate.toISOString(),
      boarTag: b.boar ? displayTag(b.boar) : null,
      status: b.status,
      litter: b.litter
        ? { farrowedAt: b.litter.farrowedAt.toISOString(), bornAlive: b.litter.bornAlive, stillborn: b.litter.stillborn }
        : null,
    })),
    siredBreedings: safePig.breedingsAsBoar.map((b) => ({
      id: b.id,
      crossingDate: b.crossingDate.toISOString(),
      sowTag: displayTag(b.sow),
      status: b.status,
    })),
    offspring: offspring.map((o) => enrichPig(o, settings)),
    siblings: siblings.map((s) => enrichPig(s, settings)),
    notes: safePig.notes.map((n) => ({
      id: n.id,
      body: n.body,
      author: n.author?.name ?? "Unknown",
      createdAt: n.createdAt.toISOString(),
    })),
    activity: activity.map((a) => ({
      id: a.id,
      action: a.action,
      summary: a.summary,
      user: a.user?.name ?? "System",
      createdAt: a.createdAt.toISOString(),
    })),
  };
}

const lineageSelect = {
  id: true,
  tagId: true,
  breed: true,
  sex: true,
  dateOfBirth: true,
  status: true,
  deletedAt: true,
  farmId: true,
  name: true,
};

type LineageRow = Prisma.PigGetPayload<{ select: typeof lineageSelect }>;

function toLineageNode(pig: LineageRow) {
  return {
    id: pig.id,
    tagId: displayTag(pig),
    breed: pig.breed,
    sex: pig.sex as Sex,
    ageLabel: ageLabel(pig.dateOfBirth),
    status: pig.status as PigStatus,
    removed: !!pig.deletedAt,
  };
}

/** Lightweight parents + siblings lookup for the family tree explorer — re-fetched on every node click. */
export async function getPigLineage(ctx: Ctx, tagId: string) {
  assertCan(ctx.role, "pig:view");
  const id = await resolveLabel(ctx.farmId, tagId);
  if (!id) return null;
  const pig = await db.pig.findFirst({
    where: { farmId: ctx.farmId, id },
    select: { ...lineageSelect, motherId: true, fatherId: true, mother: { select: lineageSelect }, father: { select: lineageSelect } },
  });
  if (!pig) return null;

  const motherId = pig.mother && pig.mother.farmId === ctx.farmId ? pig.motherId : null;
  const fatherId = pig.father && pig.father.farmId === ctx.farmId ? pig.fatherId : null;

  const LINEAGE_ROW_CAP = 30; // a large litter/breeder history shouldn't blow up the scroll row

  const siblingsWhere = {
    farmId: ctx.farmId,
    deletedAt: null,
    id: { not: pig.id },
    OR: [
      ...(motherId ? [{ motherId }] : []),
      ...(fatherId ? [{ fatherId }] : []),
    ],
  };
  const offspringWhere = {
    farmId: ctx.farmId,
    deletedAt: null,
    OR: [{ motherId: pig.id }, { fatherId: pig.id }],
  };

  const [siblings, siblingCount, offspring, offspringCount] = await Promise.all([
    motherId || fatherId
      ? db.pig.findMany({
          where: siblingsWhere,
          select: lineageSelect,
          orderBy: { dateOfBirth: "desc" as const },
          take: LINEAGE_ROW_CAP,
        })
      : Promise.resolve([]),
    motherId || fatherId ? db.pig.count({ where: siblingsWhere }) : Promise.resolve(0),
    db.pig.findMany({
      where: offspringWhere,
      select: lineageSelect,
      orderBy: { dateOfBirth: "desc" as const },
      take: LINEAGE_ROW_CAP,
    }),
    db.pig.count({ where: offspringWhere }),
  ]);

  return {
    self: toLineageNode(pig),
    mother: pig.mother && pig.mother.farmId === ctx.farmId ? toLineageNode(pig.mother) : null,
    father: pig.father && pig.father.farmId === ctx.farmId ? toLineageNode(pig.father) : null,
    siblings: siblings.map(toLineageNode),
    siblingCount,
    offspring: offspring.map(toLineageNode),
    offspringCount,
  };
}

/**
 * Autocomplete for pickers. Removed pigs are never offered. By default dead pigs are left out
 * (you cannot cross or weigh a dead pig); `forParent: true` (the Mother/Father picker) keeps
 * sold and dead pigs in, because a historical litter has parents that are long gone.
 */
export async function searchPigOptions(ctx: Ctx, query: string, sex?: Sex, opts: { forParent?: boolean } = {}) {
  assertCan(ctx.role, "pig:view");
  const rows = await db.pig.findMany({
    where: {
      farmId: ctx.farmId,
      deletedAt: null,
      ...(opts.forParent ? {} : { diedAt: null }),
      ...(sex ? { sex } : {}),
      ...(query
        ? {
            OR: [
              { tagId: { contains: query, mode: "insensitive" } },
              { name: { contains: query, mode: "insensitive" } },
            ],
          }
        : {}),
    },
    select: { id: true, tagId: true, name: true, breed: true, sex: true, status: true },
    orderBy: [{ name: "asc" }, { tagId: "asc" }, { id: "asc" }],
    take: 12,
  });
  return rows.map((r) => ({ ...r, tagId: displayTag(r) }));
}

/**
 * The name to pre-fill for the next new pig: the lowest free A100-style name. Reserves nothing.
 * Names held by REMOVED pigs are reserved too, so they are skipped (the query has no deletedAt filter).
 */
export async function suggestNextName(ctx: Ctx): Promise<string | null> {
  assertCan(ctx.role, "pig:view");
  // A name already used as some pig's tag is skipped too, so the suggested name and its plain tag are both free.
  const rows = await db.pig.findMany({ where: { farmId: ctx.farmId }, select: { name: true, tagId: true } });
  return lowestFreeName(rows.flatMap((r) => [r.name, r.tagId]).filter((x): x is string => !!x));
}

export interface AvailabilityResult {
  available: boolean;
  /** true when the clash is a REMOVED pig (then `message` has the exact wording and `removedPigId` is set). */
  removed?: boolean;
  removedPigId?: string;
  message?: string;
}

/** Is this name still free on the farm? (Case does not matter: "Bella" and "bella" are the same.) */
export async function checkName(ctx: Ctx, name: string, excludePigId?: string): Promise<AvailabilityResult> {
  assertCan(ctx.role, "pig:view");
  if (!name.trim()) return { available: true };
  const clash = await findNameClash(ctx.farmId, name, excludePigId);
  if (!clash) return { available: true };
  if (clash.removed)
    return { available: false, removed: true, removedPigId: clash.id, message: removedClashMessage("name", name.trim()) };
  return { available: false };
}

/** Is this tag still free (same rule as saving: any case, names of tagless pigs, removed pigs reserved)? */
export async function checkTag(ctx: Ctx, tagId: string, excludePigId?: string): Promise<AvailabilityResult> {
  assertCan(ctx.role, "pig:view");
  const tag = tagId.trim();
  if (!tag) return { available: true };
  const clash = await findTagClash(ctx.farmId, tag, excludePigId);
  if (!clash) return { available: true };
  if (clash.removed)
    return { available: false, removed: true, removedPigId: clash.id, message: removedClashMessage("tag", tag) };
  return { available: false };
}

/** Names (and display tags) for a few pig ids, e.g. to pre-fill the parents of a new litter. */
export async function getPigNames(ctx: Ctx, ids: string[]) {
  assertCan(ctx.role, "pig:view");
  const rows = await db.pig.findMany({
    where: { farmId: ctx.farmId, id: { in: ids } },
    select: { id: true, tagId: true, name: true },
  });
  return rows.map((r) => ({ id: r.id, name: r.name, tagId: displayTag(r) }));
}

// ---------- mutations ----------

export async function createPig(ctx: Ctx, input: PigCreateInput) {
  assertCan(ctx.role, "pig:create");
  const settings = await getSettings(ctx.farmId);
  const name = input.name?.trim() || null;
  const tagId = input.tagId?.trim() || null;
  // The form schema says this too; the service says it again for every other caller.
  if (!tagId && !name) throw new ServiceError("INVALID_INPUT", "A pig needs a Tag ID or a name");
  // Calendar day, midnight UTC (src/lib/domain/dates.ts)
  assertDayInRange(input.dateOfBirth, "Date of birth");
  const dateOfBirth = utcMidnight(input.dateOfBirth);
  if (tagId) await assertUniqueTag(ctx.farmId, tagId);
  if (name) await assertUniqueName(ctx.farmId, name);
  if (name && !tagId) await assertNameNotATag(ctx.farmId, name);

  // Parents: what was given; a litter fills the gaps (the litter's sow and boar become REAL parent
  // links, because the family tree is the only source of lineage).
  let motherId = emptyToNull(input.motherId);
  let fatherId = emptyToNull(input.fatherId);
  const litterId = emptyToNull(input.litterId);
  if (litterId) {
    const litter = await loadLitter(db, ctx.farmId, litterId);
    motherId ??= litter.breeding.sowId;
    fatherId ??= litter.breeding.boarId;
  }
  await validateParents(ctx.farmId, null, motherId, fatherId, dateOfBirth);

  // The first weight is dated by the calendar day the form gives (its local day), else today's
  // day (midnight UTC), like every other weigh-in. Never a raw `new Date()`: a 15:00 timestamp
  // would sort AFTER a same-day weigh-in recorded later (stored at midnight) and hide it.
  let weightDay: Date | null = null;
  if (input.weightKg) {
    weightDay = utcMidnight(input.weightMeasuredAt ?? new Date());
    assertDayInRange(weightDay, "Weigh date");
    if (weightDay.getTime() < dateOfBirth.getTime()) {
      if (input.weightMeasuredAt) throw new ServiceError("INVALID_INPUT", "The weigh date cannot be before the birth date");
      weightDay = dateOfBirth; // only when the default "today" is before a birth date a day ahead
    }
  }

  const { pig, breed } = await db
    .$transaction(async (tx) => {
      if (litterId) await assertLitterLink(tx, ctx.farmId, litterId, null, motherId, dateOfBirth, "", fatherId);
      const breed = await resolveBreed(tx, ctx.farmId, input.breed);
      const pig = await tx.pig.create({
        data: {
          farmId: ctx.farmId,
          tagId,
          name,
          nameKey: name ? nameKey(name) : null,
          breed,
          sex: input.sex,
          dateOfBirth,
          motherId,
          fatherId,
          litterId,
          castrated: input.sex === "MALE" ? input.castrated ?? false : null,
          breedingStock: input.breedingStock ?? false,
        },
      });
      if (input.weightKg && weightDay) {
        await tx.weightRecord.create({
          data: { farmId: ctx.farmId, pigId: pig.id, weightKg: input.weightKg, measuredAt: weightDay, recordedById: ctx.userId },
        });
        await syncCurrentWeight(pig.id, tx);
      }
      if (input.notes?.trim()) {
        await tx.note.create({
          data: { farmId: ctx.farmId, pigId: pig.id, authorId: ctx.userId, body: input.notes.trim() },
        });
      }
      await syncStatus(pig.id, settings, tx);
      return { pig, breed };
    })
    .catch(translateUniqueViolation);

  await logAudit(ctx, {
    action: "CREATE",
    entityType: "Pig",
    entityId: pig.id,
    summary: `Added pig ${displayTag(pig)} (${breed}, ${input.sex.toLowerCase()})`,
    after: { ...input, breed },
  });
  return pig;
}

const dayOf = (d: Date) => toDateInput(d);

/**
 * Edit a pig. Optimistic concurrency: pass `expectedUpdatedAt` (the pig's updatedAt the editor
 * loaded). The write is a single `UPDATE ... WHERE id AND updatedAt = expected`, so of two edits
 * made from the same base exactly one wins and the other gets CONFLICT. Without it the edit is
 * unconditional (agents, scripts).
 */
export async function updatePig(ctx: Ctx, pigId: string, input: PigUpdateInput) {
  assertCan(ctx.role, "pig:update");
  const settings = await getSettings(ctx.farmId);
  const existing = await db.pig.findFirst({ where: { id: pigId, farmId: ctx.farmId } });
  if (!existing) throw new ServiceError("NOT_FOUND", "Pig not found");
  if (existing.deletedAt)
    throw new ServiceError("INVALID_INPUT", "This pig was removed. Restore it before editing.");

  let expectedUpdatedAt: Date | null = null;
  if (input.expectedUpdatedAt) {
    expectedUpdatedAt = new Date(input.expectedUpdatedAt);
    if (Number.isNaN(expectedUpdatedAt.getTime()))
      throw new ServiceError("INVALID_INPUT", "expectedUpdatedAt is not a valid date");
    if (expectedUpdatedAt.getTime() !== existing.updatedAt.getTime())
      throw new ServiceError("CONFLICT", "Someone else changed this pig. Reload and try again.");
  }

  const sexChanged = input.sex !== undefined && input.sex !== existing.sex;
  const sex = (input.sex ?? existing.sex) as Sex;
  if (sex === "FEMALE" && input.castrated)
    throw new ServiceError("INVALID_INPUT", "Female pigs cannot be castrated");
  if (input.tagId && input.tagId !== existing.tagId) await assertUniqueTag(ctx.farmId, input.tagId, pigId);
  if (input.name && nameKey(input.name) !== existing.nameKey) await assertUniqueName(ctx.farmId, input.name, pigId);
  // A pig needs a tag or a name, or nothing could identify it on screen or in a link.
  const nextTag = input.tagId === undefined ? existing.tagId : input.tagId || null;
  const nextName = input.name === undefined ? existing.name : input.name || null;
  if (!nextTag && !nextName)
    throw new ServiceError("INVALID_INPUT", "A pig needs a Tag ID or a name");
  if (!nextTag && nextName && (input.tagId !== undefined || input.name !== undefined))
    await assertNameNotATag(ctx.farmId, nextName, pigId);

  // ----- birth date -----
  // Compared by calendar day: the form sends a date without a time, and a pig stored with a
  // time of day must not count as "changed" (or have its time wiped) by an unrelated edit.
  let newDob: Date | undefined;
  if (input.dateOfBirth !== undefined) {
    if (Number.isNaN(new Date(input.dateOfBirth).getTime()))
      throw new ServiceError("INVALID_INPUT", "Date of birth is not a valid date");
    assertDayInRange(input.dateOfBirth, "Date of birth");
    newDob = utcMidnight(input.dateOfBirth);
  }
  const dobChanged = newDob !== undefined && dayOf(newDob) !== dayOf(existing.dateOfBirth);
  const effectiveDob = dobChanged ? newDob! : existing.dateOfBirth;

  if (dobChanged) {
    const [earlyWeight, earlyAsSow, earlyAsBoar, youngerOrSame] = await Promise.all([
      db.weightRecord.findFirst({ where: { pigId, measuredAt: { lt: newDob! } }, orderBy: { measuredAt: "asc" }, select: { measuredAt: true } }),
      db.breeding.findFirst({ where: { sowId: pigId, crossingDate: { lt: newDob! } }, orderBy: { crossingDate: "asc" }, select: { crossingDate: true } }),
      db.breeding.findFirst({ where: { boarId: pigId, crossingDate: { lt: newDob! } }, orderBy: { crossingDate: "asc" }, select: { crossingDate: true } }),
      db.pig.findFirst({
        where: {
          farmId: ctx.farmId,
          OR: [{ motherId: pigId }, { fatherId: pigId }],
          // born on or before the new birth day
          dateOfBirth: { lt: new Date(newDob!.getTime() + 86_400_000) },
        },
        select: { tagId: true, name: true, dateOfBirth: true },
      }),
    ]);
    const to = dayOf(newDob!);
    if (earlyWeight)
      throw new ServiceError("INVALID_INPUT", `Cannot move the birth date to ${to}: a weight is recorded on ${dayOf(earlyWeight.measuredAt)}, before that.`);
    if (earlyAsSow)
      throw new ServiceError("INVALID_INPUT", `Cannot move the birth date to ${to}: a crossing as sow is recorded on ${dayOf(earlyAsSow.crossingDate)}, before that.`);
    if (earlyAsBoar)
      throw new ServiceError("INVALID_INPUT", `Cannot move the birth date to ${to}: a crossing as boar is recorded on ${dayOf(earlyAsBoar.crossingDate)}, before that.`);
    for (const [when, what] of [[existing.soldAt, "sold"], [existing.diedAt, "died"]] as const)
      if (when && dayOf(when) < to)
        throw new ServiceError("INVALID_INPUT", `Cannot move the birth date to ${to}: the pig is recorded as ${what} on ${dayOf(when)}, before that.`);
    if (youngerOrSame)
      throw new ServiceError(
        "INVALID_PARENT",
        `A pig must be born before its offspring: ${displayTag(youngerOrSame)} was born ${dayOf(youngerOrSame.dateOfBirth)}`,
      );
  }

  // ----- parents and litter -----
  let nextMother = input.motherId === undefined ? existing.motherId : emptyToNull(input.motherId);
  let nextFather = input.fatherId === undefined ? existing.fatherId : emptyToNull(input.fatherId);
  const nextLitter = input.litterId === undefined ? existing.litterId : emptyToNull(input.litterId);
  const relinking = nextLitter !== null && nextLitter !== existing.litterId;
  if (relinking) {
    // joining a litter: it fills in the parents that are missing
    const litter = await loadLitter(db, ctx.farmId, nextLitter!);
    nextMother ??= litter.breeding.sowId;
    if (input.fatherId === undefined) nextFather ??= litter.breeding.boarId;
  }
  const motherChanged = nextMother !== existing.motherId;
  const fatherChanged = nextFather !== existing.fatherId;
  // The farm is a family tree (a directed acyclic graph): every parent is strictly older than
  // its offspring. Check it whenever a parent link OR the birth date changes, in both
  // directions, so the tree can never be bent into a loop or out of time order.
  if (motherChanged || fatherChanged || dobChanged || input.motherId !== undefined || input.fatherId !== undefined) {
    // An unchanged parent that has been removed since is not a reason to refuse an unrelated edit.
    await validateParents(ctx.farmId, pigId, nextMother, nextFather, effectiveDob, {
      skipRemovedCheck: [...(motherChanged ? [] : [existing.motherId]), ...(fatherChanged ? [] : [existing.fatherId])],
    });
  }

  // ----- sex -----
  if (sexChanged) {
    const [asMother, asFather, asSow, asBoar] = await Promise.all([
      db.pig.count({ where: { motherId: pigId, farmId: ctx.farmId } }),
      db.pig.count({ where: { fatherId: pigId, farmId: ctx.farmId } }),
      db.breeding.count({ where: { sowId: pigId, farmId: ctx.farmId } }),
      db.breeding.count({ where: { boarId: pigId, farmId: ctx.farmId } }),
    ]);
    if (input.sex === "FEMALE" && (asFather > 0 || asBoar > 0))
      throw new ServiceError("INVALID_INPUT", "Cannot change sex to female: this boar is the father of other pigs or is recorded in a crossing.");
    if (input.sex === "MALE" && (asMother > 0 || asSow > 0))
      throw new ServiceError("INVALID_INPUT", "Cannot change sex to male: this sow is the mother of other pigs or is recorded in a crossing.");
  }
  // castrated only exists for males: FEMALE => null, FEMALE -> MALE => false, MALE -> FEMALE => null
  let castrated: boolean | null | undefined;
  if (sex === "FEMALE") castrated = existing.castrated !== null || sexChanged ? null : undefined;
  else if (sexChanged) castrated = input.castrated ?? false;
  else if (input.castrated !== undefined) castrated = input.castrated;

  const goingInactive = input.status === "INACTIVE" && existing.status !== "INACTIVE";

  const data: Prisma.PigUncheckedUpdateManyInput = {
    updatedAt: new Date(), // always touch the row, so an edit that changes nothing still moves the version
    ...(input.tagId !== undefined ? { tagId: nextTag } : {}),
    ...(input.name !== undefined ? { name: nextName, nameKey: nextName ? nameKey(nextName) : null } : {}),
    ...(input.sex !== undefined ? { sex: input.sex } : {}),
    ...(dobChanged ? { dateOfBirth: newDob } : {}),
    ...(motherChanged ? { motherId: nextMother } : {}),
    ...(fatherChanged ? { fatherId: nextFather } : {}),
    ...(nextLitter !== existing.litterId ? { litterId: nextLitter } : {}),
    ...(castrated !== undefined ? { castrated } : {}),
    ...(input.readyForCrossing !== undefined ? { readyForCrossing: input.readyForCrossing } : {}),
    ...(input.breedingStock !== undefined ? { breedingStock: input.breedingStock } : {}),
    ...(input.status !== undefined ? { status: input.status } : {}),
  };

  const closedBreedings = await db
    .$transaction(async (tx) => {
      // A pig in a litter must match it (mother = the litter's sow, born on its farrowing day, room for it).
      // Changing the mother or birth date away from the litter is refused: unlink the pig first.
      if (nextLitter && (relinking || motherChanged || fatherChanged || dobChanged))
        await assertLitterLink(
          tx, ctx.farmId, nextLitter, pigId, nextMother, effectiveDob,
          relinking ? "" : "This pig is part of a litter, so its parents and birth date cannot be changed away from the litter's. Unlink it from the litter first. ",
          nextFather,
        );
      if (input.breed !== undefined) data.breed = await resolveBreed(tx, ctx.farmId, input.breed);
      const res = await tx.pig.updateMany({
        where: { id: pigId, farmId: ctx.farmId, ...(expectedUpdatedAt ? { updatedAt: expectedUpdatedAt } : {}) },
        data,
      });
      if (res.count === 0) {
        throw expectedUpdatedAt
          ? new ServiceError("CONFLICT", "Someone else changed this pig. Reload and try again.")
          : new ServiceError("NOT_FOUND", "Pig not found");
      }
      // A sow set to inactive no longer carries a pregnancy: close it in the same transaction.
      return goingInactive && existing.sex === "FEMALE" ? failActiveBreedings(tx, ctx.farmId, pigId) : 0;
    })
    .catch(translateUniqueViolation);

  await syncStatus(pigId, settings);
  const updated = await db.pig.findUniqueOrThrow({ where: { id: pigId } });
  await logAudit(ctx, {
    action: "UPDATE",
    entityType: "Pig",
    entityId: pigId,
    summary: `Updated pig ${displayTag(updated)}${closedBreedings ? " (active breeding closed)" : ""}`,
    before: existing,
    after: input,
  });
  return updated;
}

/** Sold on `soldAt` (a calendar day), or on the default day (see closePig) when it is left out. */
export async function markSold(ctx: Ctx, pigId: string, soldAt?: Date) {
  return closePig(ctx, pigId, { soldAt }, "SOLD");
}

export async function markDead(ctx: Ctx, pigId: string, diedAt?: Date) {
  return closePig(ctx, pigId, { diedAt }, "DEAD");
}

/**
 * The pig's own dated events, latest of each kind, for checking a sold or died day against them.
 * (The mirror of the birth-date checks in updatePig: nothing the pig did may come after it left.)
 */
async function latestOwnEvents(farmId: string, pigId: string, dateOfBirth: Date) {
  const [weight, asSow, asBoar, farrowing, child] = await Promise.all([
    db.weightRecord.findFirst({ where: { pigId }, orderBy: { measuredAt: "desc" }, select: { measuredAt: true } }),
    db.breeding.findFirst({ where: { farmId, sowId: pigId }, orderBy: { crossingDate: "desc" }, select: { crossingDate: true } }),
    db.breeding.findFirst({ where: { farmId, boarId: pigId }, orderBy: { crossingDate: "desc" }, select: { crossingDate: true } }),
    db.litter.findFirst({ where: { farmId, breeding: { sowId: pigId } }, orderBy: { farrowedAt: "desc" }, select: { farrowedAt: true } }),
    // live AND removed offspring: a removed piglet still has a birth day
    db.pig.findFirst({
      where: { farmId, OR: [{ motherId: pigId }, { fatherId: pigId }] },
      orderBy: { dateOfBirth: "desc" },
      select: { tagId: true, name: true, dateOfBirth: true },
    }),
  ]);
  return {
    weight: weight?.measuredAt ?? null,
    asSow: asSow?.crossingDate ?? null,
    asBoar: asBoar?.crossingDate ?? null,
    farrowing: farrowing?.farrowedAt ?? null,
    child: child ? { label: displayTag(child), dateOfBirth: child.dateOfBirth } : null,
    latest: [weight?.measuredAt, asSow?.crossingDate, asBoar?.crossingDate, farrowing?.farrowedAt, child?.dateOfBirth, dateOfBirth]
      .filter((d): d is Date => !!d)
      .map(utcMidnight)
      .reduce((a, b) => (b.getTime() > a.getTime() ? b : a)),
  };
}

/** One audit line for a pregnancy that ended because its sow left the farm. */
async function auditBreedingClosed(ctx: Ctx, pig: { id: string; tagId: string | null; name: string | null }, why: string) {
  await logAudit(ctx, {
    action: "BREEDING",
    entityType: "Pig",
    entityId: pig.id,
    summary: `Pregnancy for ${displayTag(pig)} marked failed (${why})`,
    before: { status: "ACTIVE" },
    after: { status: "FAILED" },
  });
}

/**
 * Mark a pig sold or dead. Refused for a removed pig and for a pig already sold or dead (sold
 * then dead, dead then sold, or the same twice). The status change and the closing of the sow's
 * ACTIVE breeding (as FAILED) happen in ONE transaction; the status write is conditional
 * (`soldAt IS NULL AND diedAt IS NULL`), so two simultaneous requests cannot both succeed.
 */
async function closePig(
  ctx: Ctx,
  pigId: string,
  data: { soldAt?: Date; diedAt?: Date },
  status: "SOLD" | "DEAD"
) {
  assertCan(ctx.role, "pig:update");
  const pig = await db.pig.findFirst({ where: { id: pigId, farmId: ctx.farmId } });
  if (!pig) throw new ServiceError("NOT_FOUND", "Pig not found");
  const label = displayTag(pig);
  if (pig.deletedAt) throw new ServiceError("INVALID_INPUT", `${label} was removed. Restore it first.`);
  if (pig.soldAt || pig.diedAt || pig.status === "SOLD" || pig.status === "DEAD")
    throw new ServiceError("ALREADY_CLOSED", `${label} is already marked ${pig.diedAt || pig.status === "DEAD" ? "dead" : "sold"}`);

  const events = await latestOwnEvents(ctx.farmId, pigId, pig.dateOfBirth);
  const given = status === "SOLD" ? data.soldAt : data.diedAt;
  // No day given: today (UTC), or the pig's latest event if that is later (a farm ahead of UTC
  // weighs and crosses on its own, later "today"), but never more than the one day of slack
  // isFutureDay allows. A day a person gives is used as it is and checked below.
  const today = utcMidnight(new Date());
  const later = events.latest.getTime() > today.getTime() ? events.latest : today;
  const cap = addDays(today, 1);
  const day = given ? utcMidnight(given) : later.getTime() > cap.getTime() ? cap : later;
  const what = status === "SOLD" ? "sold" : "death";
  assertDayInRange(day, status === "SOLD" ? "Sold date" : "Date of death");
  if (day.getTime() < utcMidnight(pig.dateOfBirth).getTime())
    throw new ServiceError("INVALID_INPUT", `The ${what} date cannot be before the birth date`);
  if (events.weight && utcMidnight(events.weight).getTime() > day.getTime())
    throw new ServiceError("INVALID_INPUT", `A weight is recorded on ${dayOf(events.weight)}, after that date. Fix the date or the weight first.`);
  const after = (d: Date | null) => d !== null && utcMidnight(d).getTime() > day.getTime();
  const tooLate = (event: string) =>
    new ServiceError("INVALID_INPUT", `The ${what} date ${dayOf(day)} is too early: ${event}. Fix the date or that record first.`);
  if (after(events.asSow)) throw tooLate(`${label} was crossed as sow on ${dayOf(events.asSow!)}`);
  if (after(events.asBoar)) throw tooLate(`${label} was used as boar on ${dayOf(events.asBoar!)}`);
  if (after(events.farrowing)) throw tooLate(`${label} farrowed on ${dayOf(events.farrowing!)}`);
  if (events.child && after(events.child.dateOfBirth))
    throw tooLate(`its offspring ${events.child.label} was born on ${dayOf(events.child.dateOfBirth)}`);

  const dayData = status === "SOLD" ? { soldAt: day } : { diedAt: day };
  const closed = await db.$transaction(async (tx) => {
    const res = await tx.pig.updateMany({
      where: { id: pigId, farmId: ctx.farmId, deletedAt: null, soldAt: null, diedAt: null, status: { notIn: ["SOLD", "DEAD"] } },
      data: { ...dayData, status },
    });
    if (res.count === 0) throw new ServiceError("ALREADY_CLOSED", `${label} is already marked sold or dead`);
    return failActiveBreedings(tx, ctx.farmId, pigId);
  });

  await logAudit(ctx, {
    action: "STATUS_CHANGE",
    entityType: "Pig",
    entityId: pigId,
    summary: `Marked ${label} as ${status.toLowerCase()}${closed ? " (active breeding closed)" : ""}`,
    before: { status: pig.status },
    after: { status, ...dayData },
  });
  if (closed) await auditBreedingClosed(ctx, pig, `sow marked ${status.toLowerCase()}`);
}

/** Take a pig off the active list without selling it. Closes the sow's ACTIVE breeding in the same transaction. */
async function markInactive(ctx: Ctx, pigId: string) {
  assertCan(ctx.role, "pig:update");
  const pig = await db.pig.findFirst({ where: { id: pigId, farmId: ctx.farmId } });
  if (!pig) throw new ServiceError("NOT_FOUND", "Pig not found");
  const label = displayTag(pig);
  if (pig.deletedAt) throw new ServiceError("INVALID_INPUT", `${label} was removed`);
  if (pig.soldAt || pig.diedAt) throw new ServiceError("ALREADY_CLOSED", `${label} is already marked ${pig.diedAt ? "dead" : "sold"}`);
  if (pig.status === "INACTIVE") throw new ServiceError("ALREADY_CLOSED", `${label} is already inactive`);
  const closed = await db.$transaction(async (tx) => {
    const res = await tx.pig.updateMany({
      where: { id: pigId, farmId: ctx.farmId, deletedAt: null, soldAt: null, diedAt: null, status: { not: "INACTIVE" } },
      data: { status: "INACTIVE" },
    });
    if (res.count === 0) throw new ServiceError("ALREADY_CLOSED", `${label} is already closed`);
    return failActiveBreedings(tx, ctx.farmId, pigId);
  });
  await logAudit(ctx, {
    action: "STATUS_CHANGE",
    entityType: "Pig",
    entityId: pigId,
    summary: `Marked ${label} as inactive${closed ? " (active breeding closed)" : ""}`,
    before: { status: pig.status },
    after: { status: "INACTIVE" },
  });
  if (closed) await auditBreedingClosed(ctx, pig, "sow marked inactive");
}

/** Remove a pig (soft delete: hidden everywhere, tag and name stay reserved, an admin can restore it). */
export async function deletePig(ctx: Ctx, pigId: string) {
  assertCan(ctx.role, "pig:delete");
  const pig = await db.pig.findFirst({ where: { id: pigId, farmId: ctx.farmId } });
  if (!pig) throw new ServiceError("NOT_FOUND", "Pig not found");
  if (pig.deletedAt) throw new ServiceError("ALREADY_CLOSED", `${displayTag(pig)} is already removed`);
  const closed = await db.$transaction(async (tx) => {
    const res = await tx.pig.updateMany({
      where: { id: pigId, farmId: ctx.farmId, deletedAt: null },
      data: { deletedAt: new Date(), status: "INACTIVE" },
    });
    if (res.count === 0) throw new ServiceError("ALREADY_CLOSED", `${displayTag(pig)} is already removed`);
    return failActiveBreedings(tx, ctx.farmId, pigId);
  });
  await logAudit(ctx, {
    action: "DELETE",
    entityType: "Pig",
    entityId: pigId,
    summary: `Removed pig ${displayTag(pig)}${closed ? " (active breeding closed)" : ""}`,
    before: pig,
  });
  if (closed) await auditBreedingClosed(ctx, pig, "sow removed");
}

/**
 * Bring a removed pig back (ADMIN only, same permission as removing). Its sold/dead dates are kept;
 * otherwise it returns as an active pig and its status is recomputed. A closed pregnancy stays closed.
 * Refuses (and changes nothing) when
 *   - a live pig somehow holds its tag or name now (they are reserved while removed): DUPLICATE_TAG_ID,
 *   - a parent link is no longer valid (parent removed, wrong sex, not older, cycle): INVALID_PARENT,
 *   - its litter no longer has room for it, or the mother, father or birth day no longer match: INVALID_LITTER.
 * Returns { id, status, message }; `message` says "Restored as an active pig" (or that it is still sold or dead).
 */
export async function restorePig(ctx: Ctx, pigId: string) {
  assertCan(ctx.role, "pig:delete");
  const pig = await db.pig.findFirst({ where: { id: pigId, farmId: ctx.farmId, deletedAt: { not: null } } });
  if (!pig) throw new ServiceError("NOT_FOUND", "Removed pig not found");
  const label = displayTag(pig);
  const clash = await db.pig.findFirst({
    where: {
      farmId: ctx.farmId,
      deletedAt: null,
      id: { not: pigId },
      OR: [
        ...(pig.tagId ? [{ tagId: { equals: pig.tagId, mode: "insensitive" as const } }, { tagId: null, nameKey: nameKey(pig.tagId) }] : []),
        ...(pig.name ? [{ nameKey: nameKey(pig.name) }, { tagId: { equals: pig.name, mode: "insensitive" as const } }] : []),
      ],
    },
    select: { id: true },
  });
  if (clash)
    throw new ServiceError("DUPLICATE_TAG_ID", `Cannot restore ${label}: another pig now uses its tag or name.`);

  // The parent links must still be a valid family tree edge, exactly as updatePig checks them
  // (a parent removed since, of the wrong sex, not older any more, or a cycle): never bring back
  // a pig that would put a bad edge into the tree.
  try {
    await validateParents(ctx.farmId, pigId, pig.motherId, pig.fatherId, pig.dateOfBirth);
  } catch (e) {
    if (e instanceof ServiceError) throw new ServiceError(e.code, `Cannot restore ${label}: ${e.message}`, e.data);
    throw e;
  }

  const settings = await getSettings(ctx.farmId);
  const status = await db.$transaction(async (tx) => {
    // Its litter still has to fit it (mother, father, birth day, and room: piglets that joined
    // meanwhile may have taken its place). The litter lock makes two restores or a restore and a
    // new piglet take turns.
    if (pig.litterId)
      await assertLitterLink(tx, ctx.farmId, pig.litterId, pigId, pig.motherId, pig.dateOfBirth, `Cannot restore ${label}: `, pig.fatherId, label);
    const res = await tx.pig.updateMany({
      where: { id: pigId, farmId: ctx.farmId, deletedAt: { not: null } },
      data: { deletedAt: null, status: "HEALTHY" },
    });
    if (res.count === 0) throw new ServiceError("NOT_FOUND", "Removed pig not found");
    return syncStatus(pigId, settings, tx);
  });

  const closed = pig.soldAt ? "sold" : pig.diedAt ? "dead" : null;
  const message = closed ? `Restored; still marked ${closed}` : "Restored as an active pig";
  await logAudit(ctx, {
    action: "RESTORE",
    entityType: "Pig",
    entityId: pigId,
    summary: `Restored pig ${label}. ${message}${status ? ` (status ${status})` : ""}`,
    before: { deletedAt: pig.deletedAt },
  });
  return { id: pigId, status: status ?? null, message };
}

const BULK_MAX = 200;
const BULK_ACTIONS = ["SOLD", "INACTIVE", "DELETE"] as const;
export type BulkAction = (typeof BULK_ACTIONS)[number];

/**
 * Apply SOLD, INACTIVE or DELETE (remove) to many pigs, one transaction per pig (a sow's ACTIVE
 * breeding is closed as FAILED with its pig). At most 200 ids; `action` is checked at runtime.
 *
 * RESULT SHAPE (for the UI):
 *   {
 *     done: number,     // pigs changed. `ok` is the same number, kept for the old UI
 *     ok: number,
 *     failed: number,   // pigs that errored (see `failures`); NOT counting skipped ones
 *     skipped: { id, reason }[],   // nothing to do: already sold/dead/inactive/removed (never re-stamped)
 *     failures: { id, reason }[],  // not found, or an unexpected rule (e.g. a weight after the sold date)
 *   }
 * Permission is checked once up front (FORBIDDEN for the whole call), not once per pig.
 */
export async function bulkUpdateStatus(ctx: Ctx, pigIds: string[], action: BulkAction) {
  if (!BULK_ACTIONS.includes(action as BulkAction))
    throw new ServiceError("INVALID_INPUT", `Unknown action "${String(action)}". Use SOLD, INACTIVE or DELETE.`);
  assertCan(ctx.role, action === "DELETE" ? "pig:delete" : "pig:update");
  if (!Array.isArray(pigIds) || pigIds.some((id) => typeof id !== "string"))
    throw new ServiceError("INVALID_INPUT", "A list of pig ids is required");
  const ids = [...new Set(pigIds)];
  if (ids.length > BULK_MAX)
    throw new ServiceError("INVALID_INPUT", `Select at most ${BULK_MAX} pigs at a time (you selected ${ids.length}).`);

  const rows = await db.pig.findMany({
    where: { id: { in: ids }, farmId: ctx.farmId },
    select: { id: true, tagId: true, name: true, status: true, soldAt: true, diedAt: true, deletedAt: true },
  });
  const byId = new Map(rows.map((r) => [r.id, r]));
  const result = {
    done: 0,
    ok: 0,
    failed: 0,
    skipped: [] as { id: string; reason: string }[],
    failures: [] as { id: string; reason: string }[],
  };
  for (const id of ids) {
    const pig = byId.get(id);
    if (!pig) {
      result.failed++;
      result.failures.push({ id, reason: "Pig not found" });
      continue;
    }
    const label = displayTag(pig);
    const skip = (reason: string) => result.skipped.push({ id, reason: `${label}: ${reason}` });
    if (action === "DELETE") {
      if (pig.deletedAt) { skip("already removed"); continue; }
    } else {
      if (pig.deletedAt) { skip("removed"); continue; }
      if (pig.diedAt || pig.status === "DEAD") { skip("already marked dead"); continue; }
      if (pig.soldAt || pig.status === "SOLD") { skip("already marked sold"); continue; }
      if (action === "INACTIVE" && pig.status === "INACTIVE") { skip("already inactive"); continue; }
    }
    try {
      if (action === "SOLD") await markSold(ctx, id);
      else if (action === "DELETE") await deletePig(ctx, id);
      else await markInactive(ctx, id);
      result.done++;
      result.ok++;
    } catch (e) {
      if (e instanceof ServiceError && e.code === "ALREADY_CLOSED") {
        skip(e.message.replace(`${label} is `, ""));
      } else {
        result.failed++;
        result.failures.push({ id, reason: `${label}: ${e instanceof ServiceError ? e.message : "Something went wrong"}` });
      }
    }
  }
  return result;
}
