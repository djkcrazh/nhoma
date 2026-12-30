import bcrypt from "bcryptjs";
import { randomBytes } from "crypto";
import { Prisma } from "@prisma/client";
import { db } from "@/server/db";
import { Ctx } from "@/server/auth/auth";
import { assertCan } from "@/server/auth/permissions";
import { DEFAULT_BREEDS } from "@/lib/domain/types";
import { emailSchema } from "@/lib/validations/user";
import { newPasswordSchema } from "@/lib/password";
import { logAudit } from "./audit.service";
import { ServiceError } from "./pig.service";
import { EMAIL_TAKEN_MESSAGE } from "./user.service";

// TODO(rate limiting): the join code (8 hex chars, 2^32 values) and the signup/sign-in endpoints
// can be guessed at without limit. Rate limiting needs shared infrastructure (a store that all
// instances see), which the owner has deferred. Until then the code's size is the only defence.

/** 8 uppercase hex characters from the operating system's CSPRNG (crypto.randomBytes). */
function generateJoinCode() {
  return randomBytes(4).toString("hex").toUpperCase();
}

async function uniqueJoinCode() {
  // Collision odds at 2^32 codes are negligible, but a farm's join code is
  // permanent, so it's cheap insurance to actually check.
  for (let i = 0; i < 5; i++) {
    const code = generateJoinCode();
    if (!(await db.farm.findUnique({ where: { joinCode: code }, select: { id: true } }))) return code;
  }
  throw new ServiceError("INTERNAL", "Could not generate a unique join code, try again");
}

function isUniqueViolation(e: unknown, field: string): boolean {
  if (!(e instanceof Prisma.PrismaClientKnownRequestError) || e.code !== "P2002") return false;
  const target = e.meta?.target;
  return Array.isArray(target) ? target.includes(field) : String(target ?? "").includes(field);
}

function cleanEmail(raw: string): string {
  const parsed = emailSchema.safeParse(raw);
  if (!parsed.success) throw new ServiceError("INVALID_INPUT", "Enter a valid email");
  return parsed.data;
}

async function hashNewPassword(raw: string): Promise<string> {
  const parsed = newPasswordSchema.safeParse(raw);
  if (!parsed.success) throw new ServiceError("INVALID_INPUT", parsed.error.issues[0]?.message ?? "Invalid password");
  return bcrypt.hash(parsed.data, 12);
}

/** Shown for every failed join attempt that is not about the email, so a code cannot be probed. */
export const JOIN_FAILED_MESSAGE = "That farm code didn't work. Check it with your farm admin.";

/** Public self-serve signup: creates a new Farm with its first ADMIN user, no invite needed. */
export async function createFarmWithAdmin(input: {
  farmName: string;
  adminName: string;
  email: string;
  password: string;
}) {
  const email = cleanEmail(input.email);
  const passwordHash = await hashNewPassword(input.password);
  if (await db.user.findUnique({ where: { email }, select: { id: true } }))
    throw new ServiceError("DUPLICATE_EMAIL", EMAIL_TAKEN_MESSAGE);

  const joinCode = await uniqueJoinCode();
  let farm;
  try {
    farm = await db.$transaction(async (tx) => {
      const farm = await tx.farm.create({ data: { name: input.farmName, joinCode } });
      const admin = await tx.user.create({
        data: { farmId: farm.id, name: input.adminName, email, passwordHash, role: "ADMIN" },
      });
      for (const name of DEFAULT_BREEDS) {
        await tx.breed.create({ data: { farmId: farm.id, name } });
      }
      await tx.auditLog.create({
        data: {
          farmId: farm.id,
          userId: admin.id,
          action: "CREATE",
          entityType: "Farm",
          entityId: farm.id,
          summary: `Farm "${input.farmName}" created`,
        },
      });
      return farm;
    });
  } catch (e) {
    // Same email submitted twice at once: the unique index catches the loser.
    if (isUniqueViolation(e, "email")) throw new ServiceError("DUPLICATE_EMAIL", EMAIL_TAKEN_MESSAGE);
    throw e;
  }

  return { farmId: farm.id, email };
}

/** Public self-serve signup: joins an existing farm as a FARM_USER via its join code. */
export async function joinFarmAsWorker(input: {
  joinCode: string;
  name: string;
  email: string;
  password: string;
}) {
  const email = cleanEmail(input.email);
  // Hash first, whatever the code turns out to be, so a wrong code costs the same time as a right one.
  const passwordHash = await hashNewPassword(input.password);
  // Codes are generated and stored uppercase, so the user's input is compared uppercased
  // (case-insensitive for them) with an exact, indexed lookup: no pattern matching on input.
  const code = input.joinCode.trim().toUpperCase();
  const farm = code ? await db.farm.findUnique({ where: { joinCode: code } }) : null;
  if (!farm) throw new ServiceError("INVALID_INPUT", JOIN_FAILED_MESSAGE);

  let user;
  try {
    user = await db.$transaction(async (tx) => {
      if (await tx.user.findUnique({ where: { email }, select: { id: true } }))
        throw new ServiceError("DUPLICATE_EMAIL", EMAIL_TAKEN_MESSAGE);
      const user = await tx.user.create({
        data: { farmId: farm.id, name: input.name, email, passwordHash, role: "FARM_USER" },
      });
      await tx.auditLog.create({
        data: {
          farmId: farm.id,
          userId: user.id,
          action: "CREATE",
          entityType: "User",
          entityId: user.id,
          summary: `${input.name} joined the farm`,
        },
      });
      return user;
    });
  } catch (e) {
    if (isUniqueViolation(e, "email")) throw new ServiceError("DUPLICATE_EMAIL", EMAIL_TAKEN_MESSAGE);
    throw e;
  }

  return { farmId: farm.id, email: user.email };
}

export async function getFarmName(ctx: Ctx) {
  const farm = await db.farm.findUniqueOrThrow({ where: { id: ctx.farmId }, select: { name: true } });
  return farm.name;
}

/** Admin-only: reveal the farm's current join code so it can be shared with workers. */
export async function getJoinCode(ctx: Ctx) {
  assertCan(ctx.role, "user:manage");
  const farm = await db.farm.findUniqueOrThrow({ where: { id: ctx.farmId }, select: { joinCode: true } });
  return farm.joinCode;
}

/**
 * Admin-only: invalidate the old join code (e.g. it leaked) and issue a new one. The audit row
 * does not store either code: they are the secret being rotated.
 */
export async function regenerateJoinCode(ctx: Ctx) {
  assertCan(ctx.role, "user:manage");
  const joinCode = await uniqueJoinCode();
  try {
    await db.$transaction(async (tx) => {
      await tx.farm.update({ where: { id: ctx.farmId }, data: { joinCode } });
      await logAudit(
        ctx,
        { action: "UPDATE", entityType: "Farm", entityId: ctx.farmId, summary: "Regenerated the farm join code" },
        tx,
      );
    });
  } catch (e) {
    if (isUniqueViolation(e, "joinCode")) throw new ServiceError("INTERNAL", "Could not generate a unique join code, try again");
    throw e;
  }
  return joinCode;
}

/** Admin-only: rename the farm — shown in the sidebar and shared with everyone on it. */
export async function renameFarm(ctx: Ctx, name: string) {
  assertCan(ctx.role, "settings:manage");
  const trimmed = name.trim();
  if (!trimmed) throw new ServiceError("INVALID_INPUT", "Farm name is required");
  await db.$transaction(async (tx) => {
    const before = await tx.farm.findUniqueOrThrow({ where: { id: ctx.farmId }, select: { name: true } });
    if (before.name === trimmed) return;
    await tx.farm.update({ where: { id: ctx.farmId }, data: { name: trimmed } });
    await logAudit(
      ctx,
      {
        action: "UPDATE",
        entityType: "Farm",
        entityId: ctx.farmId,
        summary: `Renamed the farm to "${trimmed}"`,
        before: { name: before.name },
        after: { name: trimmed },
      },
      tx,
    );
  });
  return trimmed;
}
