import { db } from "@/server/db";
import { Ctx } from "@/server/auth/auth";
import { assertCan } from "@/server/auth/permissions";
import { logAudit } from "./audit.service";
import { getSettings } from "./settings.service";
import { LATEST_WEIGHT_ORDER, ServiceError, syncCurrentWeight, syncStatus } from "./pig.service";
import { displayTag } from "./pig-label";
import { isFutureDay, toDateInput, utcMidnight } from "@/lib/domain/dates";
import { MAX_WEIGHT_KG, MIN_WEIGHT_KG } from "@/lib/validations/pig";

/** A drop of more than this share of the previous weight is flagged. */
const BIG_DROP_PCT = 10;

/**
 * Record a weigh-in. The day is a CALENDAR day (midnight UTC). Refused when it is
 *   - before the pig's birth day,
 *   - after today (one day of slack for the server's clock),
 *   - after the day the pig was sold or died.
 * The weight-drop warning compares with the latest weight BEFORE this one (chronologically), so
 * a back-dated entry is compared with what came before it; with nothing earlier there is no warning.
 * "Latest weight" everywhere = measuredAt desc, then createdAt desc.
 */
export async function recordWeight(
  ctx: Ctx,
  input: { pigId: string; weightKg: number; measuredAt: Date }
) {
  assertCan(ctx.role, "weight:create");
  const settings = await getSettings(ctx.farmId);
  if (!Number.isFinite(input.weightKg) || input.weightKg <= 0)
    throw new ServiceError("INVALID_INPUT", "Weight must be positive (more than 0 kg)");
  if (input.weightKg < MIN_WEIGHT_KG)
    throw new ServiceError("INVALID_INPUT", `Weight must be at least ${MIN_WEIGHT_KG} kg`);
  if (input.weightKg > MAX_WEIGHT_KG)
    throw new ServiceError("INVALID_INPUT", `Weight must be at most ${MAX_WEIGHT_KG} kg`);
  if (!(input.measuredAt instanceof Date) || Number.isNaN(input.measuredAt.getTime()))
    throw new ServiceError("INVALID_INPUT", "The weigh date is not a valid date");
  const day = utcMidnight(input.measuredAt);

  const pig = await db.pig.findFirst({
    where: { id: input.pigId, farmId: ctx.farmId, deletedAt: null },
  });
  if (!pig) throw new ServiceError("NOT_FOUND", "Pig not found");
  if (pig.diedAt) throw new ServiceError("INVALID_INPUT", "Cannot weigh a dead pig");

  if (day.getTime() < utcMidnight(pig.dateOfBirth).getTime())
    throw new ServiceError("INVALID_INPUT", `The weigh date cannot be before the birth date (${toDateInput(pig.dateOfBirth)})`);
  if (isFutureDay(day)) throw new ServiceError("INVALID_INPUT", "The weigh date cannot be in the future");
  const closedAt = pig.soldAt ?? pig.diedAt;
  if (closedAt && day.getTime() > utcMidnight(closedAt).getTime())
    throw new ServiceError("INVALID_INPUT", `The weigh date cannot be after the pig was ${pig.soldAt ? "sold" : "recorded dead"} (${toDateInput(closedAt)})`);

  // The latest weight strictly before this day (same-day entries are not "before").
  const previous = await db.weightRecord.findFirst({
    where: { pigId: pig.id, measuredAt: { lt: day } },
    orderBy: LATEST_WEIGHT_ORDER,
  });

  const record = await db.$transaction(async (tx) => {
    const created = await tx.weightRecord.create({
      data: {
        farmId: ctx.farmId,
        pigId: pig.id,
        weightKg: input.weightKg,
        measuredAt: day,
        recordedById: ctx.userId,
      },
    });
    // Keep the denormalized latest-weight pointer accurate (by the same ordering as everywhere)
    await syncCurrentWeight(pig.id, tx);
    await syncStatus(pig.id, settings, tx);
    return created;
  });

  const dropPct =
    previous && previous.weightKg > 0
      ? ((previous.weightKg - input.weightKg) / previous.weightKg) * 100
      : 0;
  await logAudit(ctx, {
    action: "WEIGHT",
    entityType: "Pig",
    entityId: pig.id,
    summary: `Weighed ${displayTag(pig)} at ${input.weightKg} kg${dropPct > BIG_DROP_PCT ? ` (▼${dropPct.toFixed(0)}% drop)` : ""}`,
    before: previous ? { weightKg: previous.weightKg } : undefined,
    after: { weightKg: input.weightKg },
  });

  return { record, weightDropPct: dropPct > BIG_DROP_PCT ? dropPct : null };
}

/**
 * The latest weigh-ins ENTERED (newest entry first, so a back-dated one shows up), for live pigs
 * only. `measuredAt` is the day the pig was weighed; `enteredAt` is when it was typed in.
 */
export async function recentWeightUpdates(farmId: string, limit = 8) {
  const rows = await db.weightRecord.findMany({
    where: { farmId, pig: { deletedAt: null } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit,
    include: {
      pig: { select: { tagId: true, name: true } },
      recordedBy: { select: { name: true } },
    },
  });
  return rows.map((r) => ({
    id: r.id,
    pigTag: displayTag(r.pig),
    weightKg: r.weightKg,
    measuredAt: r.measuredAt.toISOString(),
    enteredAt: r.createdAt.toISOString(),
    by: r.recordedBy?.name ?? "—",
  }));
}
