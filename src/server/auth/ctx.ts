import { db } from "@/server/db";
import type { Role } from "@/lib/domain/types";

export interface Ctx {
  userId: string;
  farmId: string;
  role: Role;
  userName: string;
}

/**
 * Build the service context for a user id from the DATABASE, never from the session token: the
 * token is only a proof of who signed in, and can be up to 30 days old. A deactivated or deleted
 * user is refused here at once, and a role or farm change takes effect on the next call.
 *
 * Throws Error("UNAUTHENTICATED") when the user is missing or inactive. It also refuses an empty
 * farmId, because Prisma silently drops `where: { farmId: undefined }`, which would turn a
 * farm-scoped query into a cross-farm one.
 */
export async function resolveCtxForUser(userId: string | null | undefined): Promise<Ctx> {
  if (!userId || typeof userId !== "string") throw new Error("UNAUTHENTICATED");
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { id: true, farmId: true, role: true, isActive: true, name: true },
  });
  if (!user || !user.isActive) throw new Error("UNAUTHENTICATED");
  if (!user.farmId) throw new Error("UNAUTHENTICATED");
  if (user.role !== "ADMIN" && user.role !== "FARM_USER") throw new Error("UNAUTHENTICATED");
  return { userId: user.id, farmId: user.farmId, role: user.role, userName: user.name };
}
