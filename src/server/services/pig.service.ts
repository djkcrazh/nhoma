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
  isMarketReady,
  resolveStatus,
} from "@/lib/domain/compute";
import { DomainPig, FarmSettings, PigStatus, Sex } from "@/lib/domain/types";
import { PigCreateInput, PigUpdateInput } from "@/lib/validations/pig";
import { Prisma } from "@prisma/client";
import { displayTag } from "./pig-label";
import { nameKey, suggestNextName as lowestFreeName } from "@/lib/domain/names";

export class ServiceError extends Error {
  constructor(public code: string, message: string) {
    super(message);
    this.name = "ServiceError";
  }
}

export const pigInclude = {
  mother: { select: { id: true, tagId: true, name: true, breed: true, deletedAt: true, farmId: true } },
  father: { select: { id: true, tagId: true, name: true, breed: true, deletedAt: true, farmId: true } },
  weightRecords: { orderBy: { measuredAt: "desc" as const }, take: 1 },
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
    marketReady: isMarketReady(d, settings, now) && !pig.breedingStock,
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
    createdAt: pig.createdAt.toISOString(),
    updatedAt: pig.updatedAt.toISOString(),
  };
}

export type EnrichedPig = ReturnType<typeof enrichPig>;

/** Recompute + persist materialized status. Call inside every mutation. */
export async function syncStatus(pigId: string, settings: FarmSettings) {
  const pig = await db.pig.findUnique({ where: { id: pigId }, include: pigInclude });
  if (!pig) return;
  const next = resolveStatus(toDomainPig(pig), settings);
  if (next !== pig.status) {
    await db.pig.update({ where: { id: pigId }, data: { status: next } });
  }
  return next;
}

// ---------- validation helpers ----------

async function validateParents(
  farmId: string,
  pigId: string | null,
  motherId?: string | null,
  fatherId?: string | null,
  childDob?: Date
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

/**
 * Tags are unique per farm, ignoring case (the CSV import matches them that way). A pig with no
 * tag is linked to by its name, so a new tag must not be such a pig's name either.
 */
/** Who already answers to this tag: a pig with that tag (any case), or a tagless pig with that name. */
export async function findTagClash(farmId: string, tagId: string, excludeId?: string) {
  return db.pig.findFirst({
    where: {
      farmId,
      ...notSelf(excludeId),
      OR: [{ tagId: { equals: tagId, mode: "insensitive" } }, { tagId: null, nameKey: nameKey(tagId) }],
    },
    select: { tagId: true },
  });
}

async function assertUniqueTag(farmId: string, tagId: string, excludeId?: string) {
  const clash = await findTagClash(farmId, tagId, excludeId);
  if (clash)
    throw new ServiceError(
      "DUPLICATE_TAG_ID",
      clash.tagId ? `Tag ID "${tagId}" already exists` : `"${tagId}" is the name of a pig with no tag. Use another Tag ID.`,
    );
}

/** Is this name used by another pig on the farm? Case and surrounding spaces do not matter. */
async function isNameTaken(farmId: string, name: string, excludeId?: string) {
  const other = await db.pig.findFirst({ where: { farmId, nameKey: nameKey(name), ...notSelf(excludeId) }, select: { id: true } });
  return other !== null;
}

async function assertUniqueName(farmId: string, name: string, excludeId?: string) {
  if (await isNameTaken(farmId, name, excludeId))
    throw new ServiceError("DUPLICATE_NAME", `Can't have two pigs with the same name. "${name}" is already used.`);
}

/** A pig with no tag is shown and linked to by its name, so that name must not be another pig's tag. */
async function assertNameNotATag(farmId: string, name: string, excludeId?: string) {
  const clash = await db.pig.findFirst({
    where: { farmId, tagId: { equals: name, mode: "insensitive" }, ...notSelf(excludeId) },
    select: { id: true },
  });
  if (clash)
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

// ---------- queries ----------

export interface PigListParams {
  search?: string;
  status?: string[];
  sex?: Sex;
  breed?: string;
  quick?: string; // named quick filters
  page?: number;
  pageSize?: number;
  sort?: string; // field:dir
  includeClosed?: boolean; // sold/dead/inactive
}

export async function listPigs(ctx: Ctx, params: PigListParams) {
  assertCan(ctx.role, "pig:view");
  const settings = await getSettings(ctx.farmId);
  const page = Math.max(1, params.page ?? 1);
  const pageSize = Math.min(100, Math.max(10, params.pageSize ?? 25));

  const where: Prisma.PigWhereInput = { farmId: ctx.farmId, deletedAt: null };

  if (params.search) {
    const q = params.search.trim();
    where.OR = [
      { tagId: { contains: q, mode: "insensitive" } },
      { name: { contains: q, mode: "insensitive" } },
      { breed: { contains: q } },
      { mother: { tagId: { contains: q, mode: "insensitive" } } },
      { mother: { name: { contains: q, mode: "insensitive" } } },
      { father: { tagId: { contains: q, mode: "insensitive" } } },
      { father: { name: { contains: q, mode: "insensitive" } } },
      { notes: { some: { body: { contains: q } } } },
      { status: { contains: q.toUpperCase().replace(/ /g, "_") } },
    ];
  }
  if (params.status?.length) where.status = { in: params.status };
  if (params.sex) where.sex = params.sex;
  if (params.breed) where.breed = params.breed;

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
  // Hide closed pigs by default unless explicitly requested
  if (!params.includeClosed && !["sold", "inactive", "dead"].includes(params.quick ?? "") && !params.status?.some((s) => ["SOLD", "DEAD", "INACTIVE"].includes(s))) {
    where.AND = [{ status: { notIn: ["SOLD", "DEAD", "INACTIVE"] } }];
  }

  const [field, dir] = (params.sort ?? "tagId:asc").split(":");
  const dirTyped = dir === "desc" ? ("desc" as const) : ("asc" as const);
  const sortable: Record<string, Prisma.PigOrderByWithRelationInput> = {
    tagId: { tagId: dirTyped },
    breed: { breed: dirTyped },
    sex: { sex: dirTyped },
    age: { dateOfBirth: dir === "desc" ? "asc" : "desc" }, // older = greater age
    status: { status: dirTyped },
    createdAt: { createdAt: dirTyped },
  };

  const [total, rows] = await Promise.all([
    db.pig.count({ where }),
    db.pig.findMany({
      where,
      include: pigInclude,
      orderBy: sortable[field] ?? { tagId: "asc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
  ]);

  return {
    pigs: rows.map((r) => enrichPig(r, settings)),
    total,
    page,
    pageSize,
    pageCount: Math.ceil(total / pageSize),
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
      weightRecords: { orderBy: { measuredAt: "desc" as const } },
      breedingsAsSow: { orderBy: { crossingDate: "desc" as const }, include: { litter: true, boar: { select: { tagId: true, name: true } } } },
      breedingsAsBoar: { orderBy: { crossingDate: "desc" as const }, include: { sow: { select: { tagId: true, name: true } } } },
      notes: { orderBy: { createdAt: "desc" as const }, include: { author: { select: { name: true } } } },
    },
  });
  if (!pig) return null;

  const safePig = {
    ...pig,
    mother: pig.mother && pig.mother.farmId === pig.farmId ? pig.mother : null,
    father: pig.father && pig.father.farmId === pig.farmId ? pig.father : null,
  };

  const [offspring, siblings, activity] = await Promise.all([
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
  ]);

  const activeBreedingRow = safePig.breedingsAsSow.find((b) => b.status === "ACTIVE") ?? null;
  return {
    ...enrichPig({ ...safePig, breedingsAsSow: activeBreedingRow ? [activeBreedingRow] : [] } as PigRow, settings),
    deletedAt: safePig.deletedAt?.toISOString() ?? null,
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

/** Autocomplete for parent pickers etc. */
export async function searchPigOptions(ctx: Ctx, query: string, sex?: Sex) {
  assertCan(ctx.role, "pig:view");
  const rows = await db.pig.findMany({
    where: {
      farmId: ctx.farmId,
      deletedAt: null,
      diedAt: null,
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
    orderBy: [{ name: "asc" }, { tagId: "asc" }],
    take: 12,
  });
  return rows.map((r) => ({ ...r, tagId: displayTag(r) }));
}

/** The name to pre-fill for the next new pig: the lowest free A100-style name. Reserves nothing. */
export async function suggestNextName(ctx: Ctx): Promise<string | null> {
  assertCan(ctx.role, "pig:view");
  // Includes removed pigs (they keep their name and tag). A name already used as some pig's
  // tag is skipped too, so the suggested name and its plain tag are both free.
  const rows = await db.pig.findMany({ where: { farmId: ctx.farmId }, select: { name: true, tagId: true } });
  return lowestFreeName(rows.flatMap((r) => [r.name, r.tagId]).filter((x): x is string => !!x));
}

/** Is this name still free on the farm? (Case does not matter: "Bella" and "bella" are the same.) */
export async function checkName(ctx: Ctx, name: string, excludePigId?: string) {
  assertCan(ctx.role, "pig:view");
  if (!name.trim()) return { available: true };
  return { available: !(await isNameTaken(ctx.farmId, name, excludePigId)) };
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
  if (tagId) await assertUniqueTag(ctx.farmId, tagId);
  if (name) await assertUniqueName(ctx.farmId, name);
  if (name && !tagId) await assertNameNotATag(ctx.farmId, name);
  await validateParents(ctx.farmId, null, input.motherId, input.fatherId, input.dateOfBirth);

  const breed = input.breed;

  const pig = await db.pig
    .create({
      data: {
        farmId: ctx.farmId,
        tagId,
        name,
        nameKey: name ? nameKey(name) : null,
        breed,
        sex: input.sex,
        dateOfBirth: input.dateOfBirth,
        motherId: input.motherId || null,
        fatherId: input.fatherId || null,
        castrated: input.sex === "MALE" ? input.castrated ?? false : null,
        breedingStock: input.breedingStock ?? false,
      },
    })
    .catch(translateUniqueViolation);

  if (input.weightKg) {
    const wr = await db.weightRecord.create({
      data: {
        farmId: ctx.farmId,
        pigId: pig.id,
        weightKg: input.weightKg,
        measuredAt: new Date(),
        recordedById: ctx.userId,
      },
    });
    await db.pig.update({ where: { id: pig.id }, data: { currentWeightId: wr.id } });
  }
  if (input.notes?.trim()) {
    await db.note.create({
      data: { farmId: ctx.farmId, pigId: pig.id, authorId: ctx.userId, body: input.notes.trim() },
    });
  }

  // Ensure the breed exists in the lookup list for future autocomplete
  await db.breed.upsert({
    where: { farmId_name: { farmId: ctx.farmId, name: breed } },
    create: { farmId: ctx.farmId, name: breed },
    update: {},
  });

  await syncStatus(pig.id, settings);
  await logAudit(ctx, {
    action: "CREATE",
    entityType: "Pig",
    entityId: pig.id,
    summary: `Added pig ${displayTag(pig)} (${breed}, ${input.sex.toLowerCase()})`,
    after: { ...input, breed },
  });
  return pig;
}

export async function updatePig(ctx: Ctx, pigId: string, input: PigUpdateInput) {
  assertCan(ctx.role, "pig:update");
  const settings = await getSettings(ctx.farmId);
  const existing = await db.pig.findFirst({ where: { id: pigId, farmId: ctx.farmId } });
  if (!existing) throw new ServiceError("NOT_FOUND", "Pig not found");

  const sex = input.sex ?? (existing.sex as Sex);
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
  // The farm is a family tree (a directed acyclic graph): every parent is strictly older than
  // its offspring. Check it whenever a parent link OR the birth date changes, in both
  // directions, so the tree can never be bent into a loop or out of time order.
  // Compared by calendar day: the form sends a date without a time, and a pig stored with a
  // time of day must not count as "changed" (or have its time wiped) by an unrelated edit.
  const day = (d: Date) => d.toISOString().slice(0, 10);
  const dobChanged = input.dateOfBirth !== undefined && day(input.dateOfBirth) !== day(existing.dateOfBirth);
  if (input.motherId !== undefined || input.fatherId !== undefined || dobChanged) {
    await validateParents(
      ctx.farmId,
      pigId,
      input.motherId === undefined ? existing.motherId : input.motherId,
      input.fatherId === undefined ? existing.fatherId : input.fatherId,
      input.dateOfBirth ?? existing.dateOfBirth
    );
  }
  if (dobChanged) {
    const youngerOrSame = await db.pig.findFirst({
      where: {
        farmId: ctx.farmId,
        OR: [{ motherId: pigId }, { fatherId: pigId }],
        // born on or before the new birth day
        dateOfBirth: { lt: new Date(Date.parse(day(input.dateOfBirth!)) + 86_400_000) },
      },
      select: { tagId: true, name: true, dateOfBirth: true },
    });
    if (youngerOrSame)
      throw new ServiceError(
        "INVALID_PARENT",
        `A pig must be born before its offspring: ${displayTag(youngerOrSame)} was born ${youngerOrSame.dateOfBirth
          .toISOString()
          .slice(0, 10)}`,
      );
  }
  if (input.sex && input.sex !== existing.sex) {
    const [asMother, asFather, asSow] = await Promise.all([
      db.pig.count({ where: { motherId: pigId, farmId: ctx.farmId } }),
      db.pig.count({ where: { fatherId: pigId, farmId: ctx.farmId } }),
      db.breeding.count({ where: { sowId: pigId, farmId: ctx.farmId } }),
    ]);
    if ((input.sex === "MALE" && (asMother > 0 || asSow > 0)) || (input.sex === "FEMALE" && asFather > 0))
      throw new ServiceError("INVALID_INPUT", "Cannot change sex: pig has lineage or breeding records as the other sex");
  }

  const updated = await db.pig
    .update({
      where: { id: pigId },
      data: {
        ...(input.tagId !== undefined ? { tagId: nextTag } : {}),
        ...(input.name !== undefined ? { name: nextName, nameKey: nextName ? nameKey(nextName) : null } : {}),
        ...(input.breed !== undefined ? { breed: input.breed } : {}),
        ...(input.sex !== undefined ? { sex: input.sex } : {}),
        ...(dobChanged ? { dateOfBirth: input.dateOfBirth } : {}),
        ...(input.motherId !== undefined ? { motherId: input.motherId } : {}),
        ...(input.fatherId !== undefined ? { fatherId: input.fatherId } : {}),
        ...(input.castrated !== undefined ? { castrated: sex === "MALE" ? input.castrated : null } : {}),
        ...(input.readyForCrossing !== undefined ? { readyForCrossing: input.readyForCrossing } : {}),
        ...(input.breedingStock !== undefined ? { breedingStock: input.breedingStock } : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
      },
    })
    .catch(translateUniqueViolation);

  await syncStatus(pigId, settings);
  await logAudit(ctx, {
    action: "UPDATE",
    entityType: "Pig",
    entityId: pigId,
    summary: `Updated pig ${displayTag(updated)}`,
    before: existing,
    after: input,
  });
  return updated;
}

export async function markSold(ctx: Ctx, pigId: string, soldAt: Date) {
  return closePig(ctx, pigId, { soldAt }, "SOLD");
}

export async function markDead(ctx: Ctx, pigId: string, diedAt: Date) {
  return closePig(ctx, pigId, { diedAt }, "DEAD");
}

async function closePig(
  ctx: Ctx,
  pigId: string,
  data: { soldAt?: Date; diedAt?: Date },
  status: "SOLD" | "DEAD"
) {
  assertCan(ctx.role, "pig:update");
  const pig = await db.pig.findFirst({ where: { id: pigId, farmId: ctx.farmId } });
  if (!pig) throw new ServiceError("NOT_FOUND", "Pig not found");

  // A pregnant sow being closed must have its active breeding resolved
  const active = await db.breeding.findFirst({
    where: { sowId: pigId, status: "ACTIVE", farmId: ctx.farmId },
  });
  if (active) {
    await db.breeding.update({ where: { id: active.id }, data: { status: "FAILED" } });
  }

  await db.pig.update({ where: { id: pigId }, data: { ...data, status } });
  await logAudit(ctx, {
    action: "STATUS_CHANGE",
    entityType: "Pig",
    entityId: pigId,
    summary: `Marked ${displayTag(pig)} as ${status.toLowerCase()}${active ? " (active breeding closed)" : ""}`,
    before: { status: pig.status },
    after: { status, ...data },
  });
}

export async function deletePig(ctx: Ctx, pigId: string) {
  assertCan(ctx.role, "pig:delete");
  const pig = await db.pig.findFirst({ where: { id: pigId, farmId: ctx.farmId } });
  if (!pig) throw new ServiceError("NOT_FOUND", "Pig not found");
  await db.pig.update({
    where: { id: pigId },
    data: { deletedAt: new Date(), status: "INACTIVE" },
  });
  await logAudit(ctx, {
    action: "DELETE",
    entityType: "Pig",
    entityId: pigId,
    summary: `Removed pig ${displayTag(pig)}`,
    before: pig,
  });
}

export async function bulkUpdateStatus(ctx: Ctx, pigIds: string[], action: "SOLD" | "INACTIVE" | "DELETE") {
  const results = { ok: 0, failed: 0 };
  for (const id of pigIds) {
    try {
      if (action === "SOLD") await markSold(ctx, id, new Date());
      else if (action === "DELETE") await deletePig(ctx, id);
      else {
        await updatePig(ctx, id, { status: "INACTIVE" });
      }
      results.ok++;
    } catch {
      results.failed++;
    }
  }
  return results;
}
