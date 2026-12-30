import { db } from "@/server/db";
import { Ctx } from "@/server/auth/auth";
import { getSettings } from "./settings.service";
import { computeWarnings, resolveStatus } from "@/lib/domain/compute";
import { toDomainPig, pigInclude } from "./pig.service";
import { displayTag } from "./pig-label";
import { alertDedupeKey } from "@/lib/domain/alert-keys";

const SEVERITY_BY_TYPE: Record<string, string> = {
  OVERDUE_PREGNANCY: "critical",
  PREGNANCY_ENDING_SOON: "warning",
  STALE_WEIGHT: "warning",
  MARKET_READY: "success",
  BREEDING_READY: "info",
  MISSING_PARENTS: "info",
};

/** The alert types reconcileFarm owns: it raises them and resolves them when they stop holding.
 *  Any other type (DUPLICATE_ID, ...) is raised and resolved by other code and left alone here. */
const RECONCILED_TYPES = Object.keys(SEVERITY_BY_TYPE);

/** How many pigs are processed at once: enough to be quick, few enough for the connection pool. */
const RECONCILE_CONCURRENCY = 5;

/** Run `fn` over `items`, at most `limit` at a time. */
async function mapLimit<T>(items: T[], limit: number, fn: (item: T) => Promise<void>) {
  let next = 0;
  const worker = async () => {
    while (next < items.length) await fn(items[next++]);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

/**
 * Daily reconciliation: recompute every open pig's status, raise the alerts that hold, and
 * RESOLVE the open alerts that no longer hold (the pregnancy ended, the pig was sold, died or
 * removed, it was weighed, it is no longer market ready, ...). Runs from a cron route and
 * lazily (throttled) from dashboard loads so statuses stay correct without traffic.
 *
 * Alert keys: see src/lib/domain/alert-keys.ts. A dismissed alert stays dismissed for its
 * window and a read one is not raised again: an existing row only gets its message refreshed.
 */
export async function reconcileFarm(farmId: string) {
  const settings = await getSettings(farmId);
  const now = new Date();
  const pigs = await db.pig.findMany({
    where: { farmId, deletedAt: null, status: { notIn: ["SOLD", "DEAD", "INACTIVE"] } },
    include: pigInclude,
  });

  let statusChanges = 0;
  const warranted = new Set<string>();

  await mapLimit(pigs, RECONCILE_CONCURRENCY, async (pig) => {
    const d = toDomainPig(pig);
    const next = resolveStatus(d, settings, now);
    if (next !== pig.status) {
      await db.pig.update({ where: { id: pig.id }, data: { status: next } });
      statusChanges++;
    }

    const breedingId = pig.breedingsAsSow[0]?.id ?? null;
    for (const w of computeWarnings(d, settings, now)) {
      const severity = SEVERITY_BY_TYPE[w.type] ?? "info";
      const dedupeKey = alertDedupeKey({ type: w.type, severity, pigId: pig.id, breedingId, now });
      warranted.add(dedupeKey);
      const message = `${displayTag(pig)}: ${w.message}`;
      await db.notification.upsert({
        where: { farmId_dedupeKey: { farmId, dedupeKey } },
        create: { farmId, pigId: pig.id, type: w.type, severity, message, dedupeKey },
        update: { message },
      });
    }
  });

  // Resolve what no longer holds. Only rows that existed before this run started, so an alert
  // raised meanwhile by another run is never closed by mistake.
  const open = await db.notification.findMany({
    where: { farmId, resolvedAt: null, type: { in: RECONCILED_TYPES }, createdAt: { lt: now } },
    select: { id: true, dedupeKey: true },
  });
  const stale = open.filter((n) => !warranted.has(n.dedupeKey)).map((n) => n.id);
  if (stale.length > 0)
    await db.notification.updateMany({ where: { id: { in: stale }, resolvedAt: null }, data: { resolvedAt: new Date() } });

  await db.setting.upsert({
    where: { farmId_key: { farmId, key: "system.lastReconcileAt" } },
    create: { farmId, key: "system.lastReconcileAt", value: JSON.stringify(now.toISOString()) },
    update: { value: JSON.stringify(now.toISOString()) },
  });
  return { pigs: pigs.length, statusChanges, resolved: stale.length };
}

/** Run reconcile at most once per 6h from page loads. */
export async function maybeReconcile(farmId: string) {
  const row = await db.setting.findUnique({
    where: { farmId_key: { farmId, key: "system.lastReconcileAt" } },
  });
  let last: Date | null = null;
  try {
    if (row) last = new Date(JSON.parse(row.value));
  } catch {
    last = null; // unreadable timestamp: just reconcile now
  }
  if (!last || Number.isNaN(last.getTime()) || Date.now() - last.getTime() > 6 * 3600_000) {
    await reconcileFarm(farmId);
  }
}

export async function listNotifications(ctx: Ctx, opts?: { unreadOnly?: boolean; limit?: number }) {
  const rows = await db.notification.findMany({
    where: {
      farmId: ctx.farmId,
      resolvedAt: null,
      ...(opts?.unreadOnly ? { readAt: null } : {}),
    },
    orderBy: [{ createdAt: "desc" }],
    take: opts?.limit ?? 50,
    include: { pig: { select: { tagId: true, name: true } } },
  });
  return rows.map((n) => ({
    id: n.id,
    type: n.type,
    severity: n.severity,
    message: n.message,
    pigTag: n.pig ? displayTag(n.pig) : null,
    readAt: n.readAt?.toISOString() ?? null,
    createdAt: n.createdAt.toISOString(),
  }));
}

export async function unreadCount(ctx: Ctx) {
  return db.notification.count({
    where: { farmId: ctx.farmId, readAt: null, resolvedAt: null },
  });
}

export async function markRead(ctx: Ctx, id: string) {
  await db.notification.updateMany({
    where: { id, farmId: ctx.farmId },
    data: { readAt: new Date() },
  });
}

export async function markAllRead(ctx: Ctx) {
  await db.notification.updateMany({
    where: { farmId: ctx.farmId, readAt: null },
    data: { readAt: new Date() },
  });
}

export async function dismiss(ctx: Ctx, id: string) {
  await db.notification.updateMany({
    where: { id, farmId: ctx.farmId },
    data: { resolvedAt: new Date(), readAt: new Date() },
  });
}
