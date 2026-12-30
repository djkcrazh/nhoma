import bcrypt from "bcryptjs";
import { Prisma } from "@prisma/client";
import { db } from "@/server/db";
import { Ctx } from "@/server/auth/auth";
import { assertCan } from "@/server/auth/permissions";
import { emailSchema } from "@/lib/validations/user";
import { newPasswordSchema } from "@/lib/password";
import { logAudit } from "./audit.service";
import { ServiceError } from "./pig.service";

export const EMAIL_TAKEN_MESSAGE = "That email is already used";

type Role = "ADMIN" | "FARM_USER";
type Tx = Prisma.TransactionClient;

/** Trimmed, lowercase email, or a friendly INVALID_INPUT error. */
function cleanEmail(raw: string): string {
  const parsed = emailSchema.safeParse(raw);
  if (!parsed.success) throw new ServiceError("INVALID_INPUT", "Enter a valid email");
  return parsed.data;
}

/** A hash of a password that passed the same rule as the forms (8 to 72 bytes), or INVALID_INPUT. */
async function hashNewPassword(raw: string): Promise<string> {
  const parsed = newPasswordSchema.safeParse(raw);
  if (!parsed.success) throw new ServiceError("INVALID_INPUT", parsed.error.issues[0]?.message ?? "Invalid password");
  return bcrypt.hash(parsed.data, 12);
}

/** True when `e` is Prisma's unique-constraint error on the User email. */
function isEmailTaken(e: unknown): boolean {
  if (!(e instanceof Prisma.PrismaClientKnownRequestError) || e.code !== "P2002") return false;
  const target = e.meta?.target;
  return Array.isArray(target) ? target.includes("email") : String(target ?? "").includes("email");
}

/**
 * Lock this farm's admin rows until the transaction ends. Two admins demoting each other at the
 * same moment would otherwise both see "the other admin is still there" and both succeed, leaving
 * the farm with no admin. Rows are locked in id order so two such transactions cannot deadlock.
 */
async function lockFarmAdmins(tx: Tx, farmId: string) {
  await tx.$queryRaw`SELECT id FROM "User" WHERE "farmId" = ${farmId} AND role = 'ADMIN' ORDER BY id FOR UPDATE`;
}

async function hasOtherActiveAdmin(tx: Tx, farmId: string, exceptUserId: string) {
  const n = await tx.user.count({
    where: { farmId, role: "ADMIN", isActive: true, id: { not: exceptUserId } },
  });
  return n > 0;
}

/** What an audit row records about a user. Never the password hash. */
const snapshot = (u: { name: string; email: string; role: string; isActive: boolean }, passwordChanged: boolean) => ({
  name: u.name,
  email: u.email,
  role: u.role,
  isActive: u.isActive,
  passwordChanged,
});

export async function listUsers(ctx: Ctx) {
  assertCan(ctx.role, "user:manage");
  return db.user.findMany({
    where: { farmId: ctx.farmId },
    select: { id: true, name: true, email: true, role: true, isActive: true, createdAt: true },
    orderBy: { createdAt: "asc" },
  });
}

export async function createUser(
  ctx: Ctx,
  input: { name: string; email: string; password: string; role: Role }
) {
  assertCan(ctx.role, "user:manage");
  const email = cleanEmail(input.email);
  const passwordHash = await hashNewPassword(input.password);
  try {
    return await db.$transaction(async (tx) => {
      if (await tx.user.findUnique({ where: { email }, select: { id: true } }))
        throw new ServiceError("DUPLICATE_EMAIL", EMAIL_TAKEN_MESSAGE);
      const user = await tx.user.create({
        data: { farmId: ctx.farmId, name: input.name, email, passwordHash, role: input.role },
      });
      await logAudit(
        ctx,
        {
          action: "CREATE",
          entityType: "User",
          entityId: user.id,
          summary: `Created user ${user.name} (${input.role})`,
          after: snapshot(user, false),
        },
        tx,
      );
      return { id: user.id };
    });
  } catch (e) {
    // Two requests with the same email at once: the unique index catches the loser.
    if (isEmailTaken(e)) throw new ServiceError("DUPLICATE_EMAIL", EMAIL_TAKEN_MESSAGE);
    throw e;
  }
}

export async function updateUser(
  ctx: Ctx,
  input: { userId: string; name?: string; email?: string; password?: string; role?: Role; isActive?: boolean }
) {
  assertCan(ctx.role, "user:manage");
  const email = input.email !== undefined ? cleanEmail(input.email) : undefined;
  const passwordHash = input.password ? await hashNewPassword(input.password) : undefined;
  try {
    await db.$transaction(async (tx) => {
      await lockFarmAdmins(tx, ctx.farmId);
      const user = await tx.user.findFirst({ where: { id: input.userId, farmId: ctx.farmId } });
      if (!user) throw new ServiceError("NOT_FOUND", "User not found");

      // Never allow removing the last active admin (demoting or deactivating them).
      const losesAdmin = user.role === "ADMIN" && user.isActive && (input.role === "FARM_USER" || input.isActive === false);
      if (losesAdmin && !(await hasOtherActiveAdmin(tx, ctx.farmId, user.id)))
        throw new ServiceError("INVALID_INPUT", "Cannot demote or deactivate the last admin");

      if (email !== undefined && email !== user.email) {
        const taken = await tx.user.findUnique({ where: { email }, select: { id: true } });
        if (taken && taken.id !== user.id) throw new ServiceError("DUPLICATE_EMAIL", EMAIL_TAKEN_MESSAGE);
      }

      const data = {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(email !== undefined ? { email } : {}),
        ...(passwordHash ? { passwordHash } : {}),
        ...(input.role !== undefined ? { role: input.role } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      };
      const after = await tx.user.update({ where: { id: user.id }, data });

      const changes: string[] = [];
      if (after.name !== user.name) changes.push("name");
      if (after.email !== user.email) changes.push(`email ${user.email} -> ${after.email}`);
      if (after.role !== user.role) changes.push(`role ${user.role} -> ${after.role}`);
      if (after.isActive !== user.isActive) changes.push(after.isActive ? "reactivated" : "deactivated");
      if (passwordHash) changes.push("password reset");
      if (changes.length === 0) return;
      await logAudit(
        ctx,
        {
          action: "UPDATE",
          entityType: "User",
          entityId: user.id,
          summary: `Updated user ${user.name}: ${changes.join(", ")}`,
          before: snapshot(user, false),
          after: snapshot(after, !!passwordHash),
        },
        tx,
      );
    });
  } catch (e) {
    if (isEmailTaken(e)) throw new ServiceError("DUPLICATE_EMAIL", EMAIL_TAKEN_MESSAGE);
    throw e;
  }
}

export async function deleteUser(ctx: Ctx, userId: string) {
  assertCan(ctx.role, "user:manage");
  if (userId === ctx.userId)
    throw new ServiceError("INVALID_INPUT", "You cannot delete your own account");
  await db.$transaction(async (tx) => {
    await lockFarmAdmins(tx, ctx.farmId);
    const user = await tx.user.findFirst({ where: { id: userId, farmId: ctx.farmId } });
    if (!user) throw new ServiceError("NOT_FOUND", "User not found");
    if (user.role === "ADMIN" && user.isActive && !(await hasOtherActiveAdmin(tx, ctx.farmId, userId)))
      throw new ServiceError("INVALID_INPUT", "Cannot delete the last admin");
    // Deactivate rather than hard-delete: audit history references the user
    const after = await tx.user.update({ where: { id: userId }, data: { isActive: false } });
    await logAudit(
      ctx,
      {
        action: "DELETE",
        entityType: "User",
        entityId: userId,
        summary: `Deactivated user ${user.name}`,
        before: snapshot(user, false),
        after: snapshot(after, false),
      },
      tx,
    );
  });
}
