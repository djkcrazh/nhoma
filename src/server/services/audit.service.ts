import type { Prisma } from "@prisma/client";
import { db } from "@/server/db";
import { Ctx } from "@/server/auth/auth";

/** Anything that can write an audit row: the shared client or a transaction client. */
type AuditClient = Pick<Prisma.TransactionClient, "auditLog">;

interface AuditEntry {
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  before?: unknown;
  after?: unknown;
}

/**
 * Write one audit row. Pass a transaction client as `client` to make the row commit or roll back
 * together with the change it describes.
 */
export async function logAudit(ctx: Ctx, entry: AuditEntry, client: AuditClient = db) {
  await client.auditLog.create({
    data: {
      farmId: ctx.farmId,
      userId: ctx.userId,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId,
      summary: entry.summary,
      before: entry.before != null ? JSON.stringify(entry.before) : null,
      after: entry.after != null ? JSON.stringify(entry.after) : null,
    },
  });
}

export async function recentActivity(farmId: string, limit = 15) {
  return db.auditLog.findMany({
    where: { farmId, action: { not: "LOGIN" } },
    orderBy: { createdAt: "desc" },
    take: limit,
    include: { user: { select: { name: true } } },
  });
}
