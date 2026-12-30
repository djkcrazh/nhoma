import { Prisma } from "@prisma/client";
import { db } from "@/server/db";
import { Ctx } from "@/server/auth/auth";
import { assertCan } from "@/server/auth/permissions";
import { logAudit } from "./audit.service";
import { getSettings } from "./settings.service";
import { ServiceError, resolvePregnancyAlerts, syncStatus } from "./pig.service";
import { displayTag } from "./pig-label";
import { pairRelatedness } from "./relatedness.service";
import { cleanOverrideReason } from "@/lib/domain/relatedness";
import { breedingShortfall, gestation } from "@/lib/domain/compute";
import { eligibilityMessage, findOverlap, unavailableReason, type Unavailable } from "@/lib/domain/crossing-rules";
import { daysBetween, formatDay, isFutureDay, toDateInput, utcMidnight } from "@/lib/domain/dates";
import { formatLitterNumber } from "@/lib/domain/litter";
import { MAX_LITTER_COUNT } from "@/lib/validations/pig";

// The rules in words: src/lib/domain/breeding-rules.md.

const isUniqueViolation = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";

/**
 * An error that says which written reasons the person still has to give. `data.needs` lists
 * "eligibility" and/or "relatedness"; a client that cannot read `data` can use `code`
 * (NOT_ELIGIBLE when the eligibility reason is missing, otherwise TOO_RELATED).
 */
function overrideNeeded(code: string, message: string, needs: string[]) {
  return new ServiceError(code, message, { needs });
}

/** The hard block for a sow or boar that cannot be crossed, in words; null when it can. */
function blockMessage(pig: { tagId: string | null; name: string | null }, why: Unavailable | null, role: "sow" | "boar") {
  if (!why) return null;
  const tag = displayTag(pig);
  if (why === "inactive") return `${tag} is inactive: set ${role === "sow" ? "her" : "him"} active before crossing`;
  const state = why === "removed" ? "was removed" : why === "dead" ? "is dead" : "was sold";
  return role === "sow" ? `${tag} ${state}, so she cannot be crossed` : `${tag} ${state}, so he cannot be used`;
}

export async function recordCrossing(
  ctx: Ctx,
  input: {
    sowId: string;
    boarId?: string | null;
    crossingDate: Date;
    overrideReason?: string | null;
    eligibilityOverrideReason?: string | null;
  }
) {
  assertCan(ctx.role, "breeding:create");
  const settings = await getSettings(ctx.farmId);

  // A crossing date is a calendar day (midnight UTC).
  const crossingDate = utcMidnight(input.crossingDate);
  if (Number.isNaN(crossingDate.getTime())) throw new ServiceError("INVALID_INPUT", "Enter a valid crossing date");
  if (isFutureDay(crossingDate)) throw new ServiceError("INVALID_INPUT", "Crossing date cannot be in the future");

  // ---- Hard blocks: no reason can override these ----
  const sow = await db.pig.findFirst({
    where: { id: input.sowId, farmId: ctx.farmId },
    include: { weightRecords: { orderBy: [{ measuredAt: "desc" }, { createdAt: "desc" }], take: 1 } },
  });
  if (!sow) throw new ServiceError("NOT_FOUND", "Sow not found");
  if (sow.sex !== "FEMALE") throw new ServiceError("INVALID_INPUT", "Only female pigs can have crossing records");
  const sowBlock = blockMessage(sow, unavailableReason(sow), "sow");
  if (sowBlock) throw new ServiceError("INVALID_INPUT", sowBlock);
  if (daysBetween(sow.dateOfBirth, crossingDate) < 0)
    throw new ServiceError(
      "INVALID_INPUT",
      `Crossing date is before ${displayTag(sow)} was born (${formatDay(sow.dateOfBirth, undefined, "en")})`
    );

  const boar = input.boarId
    ? await db.pig.findFirst({ where: { id: input.boarId, farmId: ctx.farmId } })
    : null;
  if (input.boarId) {
    if (!boar) throw new ServiceError("NOT_FOUND", "Boar not found");
    if (boar.sex !== "MALE") throw new ServiceError("INVALID_INPUT", "Boar must be male");
    if (boar.castrated) throw new ServiceError("INVALID_INPUT", `${displayTag(boar)} is castrated`);
    const boarBlock = blockMessage(boar, unavailableReason(boar), "boar");
    if (boarBlock) throw new ServiceError("INVALID_INPUT", boarBlock);
    if (daysBetween(boar.dateOfBirth, crossingDate) < 0)
      throw new ServiceError(
        "INVALID_INPUT",
        `Crossing date is before ${displayTag(boar)} was born (${formatDay(boar.dateOfBirth, undefined, "en")})`
      );
  }

  // The friendly message. The real guard is the unique index, caught below.
  const alreadyActive = () => new ServiceError("CONFLICT", `${displayTag(sow)} already has an active pregnancy`);
  const active = await db.breeding.findFirst({ where: { sowId: sow.id, status: "ACTIVE", farmId: ctx.farmId } });
  if (active) throw alreadyActive();

  const earlier = await db.breeding.findMany({
    where: { sowId: sow.id, farmId: ctx.farmId },
    select: { crossingDate: true, status: true, litter: { select: { farrowedAt: true } } },
  });
  const overlap = findOverlap(
    crossingDate,
    earlier.map((b) => ({ crossingDate: b.crossingDate, status: b.status, farrowedAt: b.litter?.farrowedAt ?? null })),
    settings.gestationDays
  );
  if (overlap)
    throw new ServiceError(
      "INVALID_INPUT",
      `${displayTag(sow)} was still pregnant on ${formatDay(crossingDate, undefined, "en")} ` +
        `(crossed ${formatDay(overlap.breeding.crossingDate, undefined, "en")}, farrowed ${formatDay(overlap.end, undefined, "en")}). ` +
        `The next crossing must be dated after the farrowing.`
    );

  // ---- Soft blocks: each needs a person's written reason ----
  const needs: string[] = [];
  const problems: string[] = [];

  // Below the breeding age or weight (age measured on the crossing date, latest weight).
  const shortfall = breedingShortfall(
    { sex: "FEMALE", dateOfBirth: sow.dateOfBirth, currentWeightKg: sow.weightRecords[0]?.weightKg ?? null },
    settings,
    crossingDate
  );
  let eligibilityOverrideReason: string | null = null;
  if (shortfall) {
    const clean = cleanOverrideReason(input.eligibilityOverrideReason);
    if (clean.tooLong) throw new ServiceError("INVALID_INPUT", "The reason is too long");
    eligibilityOverrideReason = clean.reason;
    if (!eligibilityOverrideReason) {
      needs.push("eligibility");
      problems.push(eligibilityMessage(displayTag(sow), shortfall, settings));
    }
  }

  // Too closely related? Decided from the family tree alone (see src/lib/domain/relatedness.ts).
  let relatednessOverrideReason: string | null = null;
  if (boar) {
    const relation = await pairRelatedness(ctx.farmId, sow.id, boar.id);
    if (relation.related) {
      const clean = cleanOverrideReason(input.overrideReason);
      if (clean.tooLong) throw new ServiceError("INVALID_INPUT", "The reason is too long");
      relatednessOverrideReason = clean.reason;
      if (!relatednessOverrideReason) {
        needs.push("relatedness");
        problems.push(`${displayTag(sow)} and ${displayTag(boar)} are too closely related (${relation.description}).`);
      }
    }
  }

  if (needs.length > 0) {
    const ask =
      needs.length === 2
        ? "Enter a reason for each to go ahead anyway."
        : needs[0] === "eligibility"
          ? "Enter a reason to cross her anyway."
          : "Enter a reason to breed them anyway.";
    throw overrideNeeded(
      needs.includes("eligibility") ? "NOT_ELIGIBLE" : "TOO_RELATED",
      `${problems.join(" ")} ${ask}`,
      needs
    );
  }

  // ---- One unit: the breeding, the sow's flag and her status ----
  let breeding;
  try {
    breeding = await db.$transaction(async (tx) => {
      // Look again, with the rows locked: the checks above ran a moment ago, and someone may have
      // set the sow inactive, sold her or removed her since. (Setting her inactive takes the same
      // row lock, so it either finishes first and we stop here, or waits and closes this pregnancy.)
      const ids = boar ? [sow.id, boar.id] : [sow.id];
      await tx.$queryRaw`SELECT "id" FROM "Pig" WHERE "id" IN (${Prisma.join(ids)}) ORDER BY "id" FOR UPDATE`;
      const fresh = await tx.pig.findMany({
        where: { id: { in: ids }, farmId: ctx.farmId },
        select: { id: true, tagId: true, name: true, deletedAt: true, soldAt: true, diedAt: true, status: true },
      });
      for (const f of fresh) {
        const block = blockMessage(f, unavailableReason(f), f.id === sow.id ? "sow" : "boar");
        if (block) throw new ServiceError("INVALID_INPUT", block);
      }
      const created = await tx.breeding.create({
        data: {
          farmId: ctx.farmId,
          sowId: sow.id,
          boarId: boar?.id ?? null,
          crossingDate,
          relatednessOverrideReason,
          eligibilityOverrideReason,
        },
      });
      await tx.pig.update({ where: { id: sow.id }, data: { readyForCrossing: false } });
      await syncStatus(sow.id, settings, tx);
      return created;
    });
  } catch (e) {
    // Breeding_sowId_active_key: two requests at once, only one ACTIVE row can exist.
    if (isUniqueViolation(e)) throw alreadyActive();
    throw e;
  }

  const g = gestation(crossingDate, settings);
  await logAudit(ctx, {
    action: "BREEDING",
    entityType: "Pig",
    entityId: sow.id,
    summary:
      `Crossed ${displayTag(sow)}; due ${toDateInput(g.expectedFarrowingDate)}` +
      (eligibilityOverrideReason ? `; below the breeding age or weight, crossed anyway: ${eligibilityOverrideReason}` : "") +
      (relatednessOverrideReason ? `; too closely related, bred anyway: ${relatednessOverrideReason}` : ""),
    // A reason is recorded only when it was needed; one sent for an eligible or unrelated pair is dropped.
    after: {
      sowId: sow.id,
      boarId: boar?.id ?? null,
      crossingDate: toDateInput(crossingDate),
      overrideReason: relatednessOverrideReason ?? undefined,
      eligibilityOverrideReason: eligibilityOverrideReason ?? undefined,
    },
  });
  return breeding;
}

export async function recordFarrowing(
  ctx: Ctx,
  input: { breedingId: string; farrowedAt: Date; bornAlive: number; stillborn: number }
) {
  assertCan(ctx.role, "breeding:update");
  const settings = await getSettings(ctx.farmId);

  const farrowedAt = utcMidnight(input.farrowedAt);
  if (Number.isNaN(farrowedAt.getTime())) throw new ServiceError("INVALID_INPUT", "Enter a valid farrowing date");
  if (isFutureDay(farrowedAt)) throw new ServiceError("INVALID_INPUT", "Farrowing date cannot be in the future");
  const { bornAlive, stillborn } = input;
  for (const [n, label] of [[bornAlive, "Born alive"], [stillborn, "Stillborn"]] as const) {
    if (!Number.isInteger(n) || n < 0) throw new ServiceError("INVALID_INPUT", `${label} must be a whole number, 0 or more`);
    if (n > MAX_LITTER_COUNT) throw new ServiceError("INVALID_INPUT", `${label} can be at most ${MAX_LITTER_COUNT}`);
  }
  if (bornAlive + stillborn < 1)
    throw new ServiceError("INVALID_INPUT", "A litter needs at least one piglet, alive or stillborn");

  let result;
  try {
    result = await db.$transaction(async (tx) => {
      // Take the litter number FIRST. The increment locks the farm's counter row until this
      // transaction ends, so farrowings on one farm run one after another: the checks below
      // then see the committed state, numbers never repeat, and a failed attempt rolls the
      // counter back (no gaps).
      const { litterSeq } = await tx.farm.update({
        where: { id: ctx.farmId },
        data: { litterSeq: { increment: 1 } },
        select: { litterSeq: true },
      });

      const breeding = await tx.breeding.findFirst({
        where: { id: input.breedingId, farmId: ctx.farmId },
        include: { sow: true, litter: true },
      });
      if (!breeding) throw new ServiceError("NOT_FOUND", "Breeding record not found");
      if (breeding.status !== "ACTIVE") throw new ServiceError("INVALID_INPUT", "Breeding is not active");
      if (breeding.litter) throw new ServiceError("INVALID_INPUT", "Litter already recorded");
      if (breeding.sow.deletedAt)
        throw new ServiceError("INVALID_INPUT", `${displayTag(breeding.sow)} was removed; restore her first`);
      if (daysBetween(breeding.crossingDate, farrowedAt) <= 0)
        throw new ServiceError("INVALID_INPUT", "Farrowing date must be after the crossing date");

      const litter = await tx.litter.create({
        data: { farmId: ctx.farmId, number: litterSeq, breedingId: breeding.id, farrowedAt, bornAlive, stillborn },
      });
      const moved = await tx.breeding.updateMany({
        where: { id: breeding.id, status: "ACTIVE" },
        data: { status: "FARROWED" },
      });
      if (moved.count !== 1) throw new ServiceError("CONFLICT", "Breeding changed while saving, please reload");
      await syncStatus(breeding.sowId, settings, tx);
      await resolvePregnancyAlerts(tx, ctx.farmId, breeding.sowId);
      return { litter, sow: breeding.sow, boarId: breeding.boarId };
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new ServiceError("INVALID_INPUT", "Litter already recorded");
    throw e;
  }

  await logAudit(ctx, {
    action: "FARROW",
    entityType: "Pig",
    entityId: result.sow.id,
    summary: `${displayTag(result.sow)} farrowed ${formatLitterNumber(result.litter.number)}: ${bornAlive} alive, ${stillborn} stillborn`,
    after: { breedingId: input.breedingId, litterId: result.litter.id, number: result.litter.number, farrowedAt: toDateInput(farrowedAt), bornAlive, stillborn },
  });
  return {
    litter: {
      id: result.litter.id,
      number: result.litter.number,
      farrowedAt: result.litter.farrowedAt,
      bornAlive: result.litter.bornAlive,
      stillborn: result.litter.stillborn,
    },
    sow: result.sow,
    breeding: { boarId: result.boarId },
  };
}

export async function closeBreeding(ctx: Ctx, breedingId: string, status: "FAILED" | "ABORTED") {
  assertCan(ctx.role, "breeding:update");
  const settings = await getSettings(ctx.farmId);
  const breeding = await db.breeding.findFirst({
    where: { id: breedingId, farmId: ctx.farmId },
    include: { sow: true },
  });
  if (!breeding) throw new ServiceError("NOT_FOUND", "Breeding record not found");
  if (breeding.status !== "ACTIVE") throw new ServiceError("INVALID_INPUT", "Breeding is not active");

  await db.$transaction(async (tx) => {
    // Only an ACTIVE row is closed: two people pressing the button at once close it once.
    const moved = await tx.breeding.updateMany({ where: { id: breedingId, status: "ACTIVE" }, data: { status } });
    if (moved.count !== 1) throw new ServiceError("INVALID_INPUT", "Breeding is not active");
    await syncStatus(breeding.sowId, settings, tx);
    await resolvePregnancyAlerts(tx, ctx.farmId, breeding.sowId);
  });
  await logAudit(ctx, {
    action: "BREEDING",
    entityType: "Pig",
    entityId: breeding.sowId,
    summary: `Pregnancy for ${displayTag(breeding.sow)} marked ${status.toLowerCase()}`,
    before: { status: "ACTIVE" },
    after: { status },
  });
}

export async function listActivePregnancies(ctx: Ctx) {
  assertCan(ctx.role, "pig:view");
  const settings = await getSettings(ctx.farmId);
  const rows = await db.breeding.findMany({
    where: { farmId: ctx.farmId, status: "ACTIVE", sow: { deletedAt: null, soldAt: null, diedAt: null } },
    include: {
      sow: { select: { id: true, tagId: true, name: true, breed: true } },
      boar: { select: { tagId: true, name: true } },
    },
  });
  return rows
    .map((b) => {
      const g = gestation(b.crossingDate, settings);
      return {
        id: b.id,
        sowId: b.sow.id,
        sowTag: displayTag(b.sow),
        sowBreed: b.sow.breed,
        boarId: b.boarId,
        boarTag: b.boar ? displayTag(b.boar) : null,
        crossingDate: b.crossingDate.toISOString(),
        daysPregnant: g.daysPregnant,
        daysRemaining: g.daysRemaining,
        expectedFarrowingDate: g.expectedFarrowingDate.toISOString(),
        isOverdue: g.isOverdue,
        overdueDays: g.overdueDays,
        gestationDays: settings.gestationDays,
      };
    })
    // Most overdue first, then the ones due soonest.
    .sort((a, b) => b.overdueDays - a.overdueDays || a.daysRemaining - b.daysRemaining);
}

/** The CSV columns, in order (also the header of an empty export). */
export const BREEDING_EXPORT_COLUMNS = [
  "type", "litterNumber", "sowTag", "boarTag", "crossingDate", "status", "daysPregnant",
  "daysRemaining", "expectedFarrowingDate", "farrowedAt", "bornAlive", "stillborn",
] as const;

export async function exportBreedings(ctx: Ctx) {
  assertCan(ctx.role, "data:export");
  const pregnancies = await listActivePregnancies(ctx);
  const litters = await findLitters(ctx); // all of them, not just the recent ones
  const rows: Record<string, string | number>[] = [];
  for (const p of pregnancies) {
    rows.push({
      type: "PREGNANCY",
      litterNumber: "",
      sowTag: p.sowTag,
      boarTag: p.boarTag ?? "",
      crossingDate: toDateInput(p.crossingDate),
      status: p.isOverdue ? "OVERDUE" : "ACTIVE",
      daysPregnant: p.daysPregnant,
      daysRemaining: p.daysRemaining,
      expectedFarrowingDate: toDateInput(p.expectedFarrowingDate),
      farrowedAt: "",
      bornAlive: "",
      stillborn: "",
    });
  }
  for (const l of litters) {
    rows.push({
      type: "LITTER",
      litterNumber: l.numberLabel,
      sowTag: l.sowTag,
      boarTag: l.boarTag ?? "",
      crossingDate: toDateInput(l.crossingDate),
      status: "FARROWED",
      daysPregnant: "",
      daysRemaining: "",
      expectedFarrowingDate: "",
      farrowedAt: toDateInput(l.farrowedAt),
      bornAlive: l.bornAlive,
      stillborn: l.stillborn,
    });
  }
  return rows;
}

async function findLitters(ctx: Ctx, limit?: number) {
  const rows = await db.litter.findMany({
    where: { farmId: ctx.farmId },
    orderBy: [{ farrowedAt: "desc" }, { number: "desc" }],
    ...(limit ? { take: limit } : {}),
    include: {
      breeding: {
        include: {
          sow: { select: { id: true, tagId: true, name: true } },
          boar: { select: { id: true, tagId: true, name: true } },
        },
      },
    },
  });
  return rows.map((l) => ({
    id: l.id,
    number: l.number,
    numberLabel: formatLitterNumber(l.number),
    sowId: l.breeding.sow.id,
    sowTag: displayTag(l.breeding.sow),
    boarId: l.breeding.boarId,
    boarTag: l.breeding.boar ? displayTag(l.breeding.boar) : null,
    crossingDate: l.breeding.crossingDate.toISOString(),
    farrowedAt: l.farrowedAt.toISOString(),
    bornAlive: l.bornAlive,
    stillborn: l.stillborn,
  }));
}

export async function listRecentLitters(ctx: Ctx, limit = 10) {
  assertCan(ctx.role, "pig:view");
  return findLitters(ctx, limit);
}
