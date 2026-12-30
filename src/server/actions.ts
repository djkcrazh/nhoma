"use server";

import { revalidatePath } from "next/cache";
import { requireCtx } from "@/server/auth/auth";
import { assertCan } from "@/server/auth/permissions";
import * as pigs from "@/server/services/pig.service";
import * as weights from "@/server/services/weight.service";
import * as breeding from "@/server/services/breeding.service";
import * as users from "@/server/services/user.service";
import * as settings from "@/server/services/settings.service";
import * as notifications from "@/server/services/notification.service";
import * as breeds from "@/server/services/breed.service";
import { db } from "@/server/db";
import { displayTag } from "@/server/services/pig-label";
import * as relatedness from "@/server/services/relatedness.service";
import { logAudit } from "@/server/services/audit.service";
import {
  pigCreateSchema, pigUpdateSchema, weightCreateSchema, breedingCreateSchema,
  farrowSchema, breedingCloseSchema, noteCreateSchema,
} from "@/lib/validations/pig";
import { userCreateSchema, userUpdateSchema, settingsUpdateSchema, createFarmSchema, joinFarmSchema } from "@/lib/validations/user";
import { breedCreateSchema, breedRenameSchema } from "@/lib/validations/breed";
import { importMappingSchema } from "@/lib/import/mapping";
import { z } from "zod";
import { Sex } from "@/lib/domain/types";
import { parseDateOnly } from "@/lib/domain/dates";

export type ActionResult<T = unknown> =
  | { ok: true; data: T }
  | { ok: false; error: string; code?: string; data?: Record<string, unknown> };

async function run<T>(fn: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (e) {
    if (e instanceof pigs.ServiceError)
      return { ok: false, error: e.message, code: e.code, ...(e.data ? { data: e.data } : {}) };
    if (e instanceof z.ZodError)
      return { ok: false, error: e.issues.map((i) => i.message).join("; "), code: "VALIDATION" };
    if (e instanceof Error && e.name === "PermissionError")
      return { ok: false, error: "You don't have permission for that action", code: "FORBIDDEN" };
    if (e instanceof Error && e.message === "UNAUTHENTICATED")
      return { ok: false, error: "Session expired — please sign in again", code: "UNAUTHENTICATED" };
    console.error("Action failed:", e);
    return { ok: false, error: "Something went wrong. Please try again.", code: "INTERNAL" };
  }
}

function revalidateAll() {
  for (const p of ["/dashboard", "/pigs", "/breeding", "/analytics", "/notifications"])
    revalidatePath(p);
}

// ---------- pigs ----------

export async function createPigAction(input: unknown) {
  return run(async () => {
    const ctx = await requireCtx();
    const data = pigCreateSchema.parse(input);
    const pig = await pigs.createPig(ctx, data);
    revalidateAll();
    return { id: pig.id, tagId: displayTag(pig) };
  });
}

export async function updatePigAction(pigId: string, input: unknown) {
  return run(async () => {
    const ctx = await requireCtx();
    const data = pigUpdateSchema.parse(input);
    await pigs.updatePig(ctx, pigId, data);
    revalidateAll();
  });
}

/** An optional "YYYY-MM-DD" day from the caller; left out, the service picks the default day. */
function optionalDay(value: string | undefined, what: string): Date | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  const day = typeof value === "string" ? parseDateOnly(value) : null;
  if (!day) throw new pigs.ServiceError("INVALID_INPUT", `${what} must be a date like 2026-12-29`);
  return day;
}

/** `soldAt` (optional, "YYYY-MM-DD"): the day of the sale. Left out: today, or the pig's latest event if later. */
export async function markSoldAction(pigId: string, soldAt?: string) {
  return run(async () => {
    const ctx = await requireCtx();
    await pigs.markSold(ctx, pigId, optionalDay(soldAt, "The sold date"));
    revalidateAll();
  });
}

/** `diedAt` (optional, "YYYY-MM-DD"): the day of death. Left out: same default as markSoldAction. */
export async function markDeadAction(pigId: string, diedAt?: string) {
  return run(async () => {
    const ctx = await requireCtx();
    await pigs.markDead(ctx, pigId, optionalDay(diedAt, "The date of death"));
    revalidateAll();
  });
}

export async function deletePigAction(pigId: string) {
  return run(async () => {
    const ctx = await requireCtx();
    await pigs.deletePig(ctx, pigId);
    revalidateAll();
  });
}

/** Bring a removed pig back (admin only). */
export async function restorePigAction(pigId: string) {
  return run(async () => {
    const ctx = await requireCtx();
    const restored = await pigs.restorePig(ctx, pigId);
    revalidateAll();
    return restored; // { id, status, message }: message says "Restored as an active pig"
  });
}

// Result: { done, ok (same as done), failed, skipped: {id, reason}[], failures: {id, reason}[] }, see bulkUpdateStatus.
export async function bulkStatusAction(pigIds: string[], action: "SOLD" | "INACTIVE" | "DELETE") {
  return run(async () => {
    const ctx = await requireCtx();
    const res = await pigs.bulkUpdateStatus(ctx, pigIds, action);
    revalidateAll();
    return res;
  });
}

export async function listPigsAction(params: pigs.PigListParams) {
  return run(async () => {
    const ctx = await requireCtx();
    return pigs.listPigs(ctx, params);
  });
}

/** `opts.forParent`: the Mother/Father picker. It also offers sold and dead pigs (historical litters). */
export async function searchPigOptionsAction(query: string, sex?: Sex, opts?: { forParent?: boolean }) {
  return run(async () => {
    const ctx = await requireCtx();
    return pigs.searchPigOptions(ctx, query, sex, { forParent: opts?.forParent === true });
  });
}

export async function getPigLineageAction(tagId: string) {
  return run(async () => {
    const ctx = await requireCtx();
    return pigs.getPigLineage(ctx, tagId);
  });
}

/** The lowest free A100-style name: pre-fills the Name field of the Add pig form. Reserves nothing. */
export async function suggestNameAction() {
  return run(async () => {
    const ctx = await requireCtx();
    return pigs.suggestNextName(ctx);
  });
}

/**
 * Is a typed name still free on this farm? `excludePigId` is the pig being edited.
 * Returns { available, removed?, removedPigId?, message? }: when the name belongs to a REMOVED pig,
 * `removed` is true, `removedPigId` is set and `message` is the exact text to show.
 */
export async function checkNameAction(name: string, excludePigId?: string) {
  return run(async () => {
    const ctx = await requireCtx();
    return pigs.checkName(ctx, name, excludePigId);
  });
}

/** Are a sow and a boar too closely related to breed? Shown as a warning before saving. */
export async function checkRelatednessAction(sowId: string, boarId: string) {
  return run(async () => {
    const ctx = await requireCtx();
    return relatedness.getPairRelatedness(ctx, sowId, boarId);
  });
}

/** Names of a few pigs by id, e.g. the parents pre-filled when adding a litter. */
export async function getPigNamesAction(ids: string[]) {
  return run(async () => {
    const ctx = await requireCtx();
    return pigs.getPigNames(ctx, ids.slice(0, 10));
  });
}

export async function checkTagAction(tagId: string, excludePigId?: string) {
  return run(async () => {
    const ctx = await requireCtx();
    // The same rule the save uses: any case, the names of pigs without a tag, removed pigs too.
    // Returns { available, removed?, removedPigId?, message? } like checkNameAction.
    return pigs.checkTag(ctx, tagId, excludePigId);
  });
}

/** The farm's breed picklist — drives every Breed dropdown in the app. */
export async function listBreedsAction() {
  return run(async () => {
    const ctx = await requireCtx();
    const rows = await breeds.listBreeds(ctx);
    return rows.map((b) => b.name);
  });
}

// ---------- breeds (settings: edit picklist) ----------

export async function listBreedsFullAction() {
  return run(async () => {
    const ctx = await requireCtx();
    const rows = await breeds.listBreeds(ctx);
    return rows.map((b) => ({ id: b.id, name: b.name }));
  });
}

export async function createBreedAction(input: unknown) {
  return run(async () => {
    const ctx = await requireCtx();
    const data = breedCreateSchema.parse(input);
    const breed = await breeds.createBreed(ctx, data.name);
    revalidatePath("/settings");
    return { id: breed.id, name: breed.name };
  });
}

export async function renameBreedAction(input: unknown) {
  return run(async () => {
    const ctx = await requireCtx();
    const data = breedRenameSchema.parse(input);
    await breeds.renameBreed(ctx, data.id, data.name);
    revalidateAll();
    revalidatePath("/settings");
  });
}

export async function deleteBreedAction(id: string) {
  return run(async () => {
    const ctx = await requireCtx();
    await breeds.deleteBreed(ctx, id);
    revalidatePath("/settings");
  });
}

// ---------- weights ----------

export async function recordWeightAction(input: unknown) {
  return run(async () => {
    const ctx = await requireCtx();
    const data = weightCreateSchema.parse(input);
    const res = await weights.recordWeight(ctx, data);
    revalidateAll();
    return { weightDropPct: res.weightDropPct };
  });
}

// ---------- breeding ----------

export async function recordCrossingAction(input: unknown) {
  return run(async () => {
    const ctx = await requireCtx();
    const data = breedingCreateSchema.parse(input);
    await breeding.recordCrossing(ctx, data);
    revalidateAll();
  });
}

export async function recordFarrowingAction(input: unknown) {
  return run(async () => {
    const ctx = await requireCtx();
    const data = farrowSchema.parse(input);
    const res = await breeding.recordFarrowing(ctx, data);
    revalidateAll();
    return {
      sowId: res.sow.id,
      sowTag: displayTag(res.sow),
      boarId: res.breeding.boarId,
      litterId: res.litter.id,
      litterNumber: res.litter.number,
      farrowedAt: res.litter.farrowedAt.toISOString(),
      bornAlive: res.litter.bornAlive,
      stillborn: res.litter.stillborn,
    };
  });
}

export async function closeBreedingAction(input: unknown) {
  return run(async () => {
    const ctx = await requireCtx();
    const data = breedingCloseSchema.parse(input);
    await breeding.closeBreeding(ctx, data.breedingId, data.status);
    revalidateAll();
  });
}

// ---------- notes ----------

export async function addNoteAction(input: unknown) {
  return run(async () => {
    const ctx = await requireCtx();
    assertCan(ctx.role, "note:create");
    const data = noteCreateSchema.parse(input);
    const pig = await db.pig.findFirst({ where: { id: data.pigId, farmId: ctx.farmId } });
    if (!pig) throw new pigs.ServiceError("NOT_FOUND", "Pig not found");
    await db.note.create({
      data: { farmId: ctx.farmId, pigId: data.pigId, authorId: ctx.userId, body: data.body },
    });
    await logAudit(ctx, {
      action: "NOTE",
      entityType: "Pig",
      entityId: data.pigId,
      summary: `Added note on ${displayTag(pig)}`,
    });
    revalidatePath(`/pigs/${encodeURIComponent(displayTag(pig))}`);
  });
}

// ---------- users ----------

export async function createUserAction(input: unknown) {
  return run(async () => {
    const ctx = await requireCtx();
    const data = userCreateSchema.parse(input);
    await users.createUser(ctx, data);
    revalidatePath("/settings/users");
  });
}

export async function updateUserAction(input: unknown) {
  return run(async () => {
    const ctx = await requireCtx();
    const data = userUpdateSchema.parse(input);
    await users.updateUser(ctx, data);
    revalidatePath("/settings/users");
  });
}

export async function deleteUserAction(userId: string) {
  return run(async () => {
    const ctx = await requireCtx();
    await users.deleteUser(ctx, userId);
    revalidatePath("/settings/users");
  });
}

export async function regenerateJoinCodeAction() {
  return run(async () => {
    const ctx = await requireCtx();
    const { regenerateJoinCode } = await import("@/server/services/farm.service");
    const joinCode = await regenerateJoinCode(ctx);
    revalidatePath("/settings");
    return joinCode;
  });
}

export async function renameFarmAction(name: string) {
  return run(async () => {
    const ctx = await requireCtx();
    const { renameFarm } = await import("@/server/services/farm.service");
    const farmName = await renameFarm(ctx, name);
    revalidatePath("/settings");
    revalidatePath("/dashboard");
    return farmName;
  });
}

// ---------- settings ----------

export async function updateSettingsAction(input: unknown) {
  return run(async () => {
    const ctx = await requireCtx();
    const data = settingsUpdateSchema.parse(input);
    await settings.updateSettings(ctx, data);
    await notifications.reconcileFarm(ctx.farmId); // thresholds changed → statuses may flip
    revalidateAll();
  });
}

// ---------- notifications ----------

export async function markNotificationReadAction(id: string) {
  return run(async () => {
    const ctx = await requireCtx();
    await notifications.markRead(ctx, id);
    revalidatePath("/notifications");
  });
}

export async function markAllNotificationsReadAction() {
  return run(async () => {
    const ctx = await requireCtx();
    await notifications.markAllRead(ctx);
    revalidatePath("/notifications");
  });
}

export async function dismissNotificationAction(id: string) {
  return run(async () => {
    const ctx = await requireCtx();
    await notifications.dismiss(ctx, id);
    revalidatePath("/notifications");
  });
}

// ---------- import ----------

// Both arguments cross the network from the browser, so neither is trusted:
// the mapping is a strict Zod schema (plain data, no code) and every cell must
// be a string. Row count and size limits are enforced by the service.
//
// PYTHON READERS: this is the "controller" between the browser and the import service.
// Think of it as a FastAPI endpoint: it authenticates the caller, validates the request body,
// calls the real function, and returns {"ok": ..., "data"/"error": ...} (the `run(...)` wrapper
// turns any exception into that shape). The browser calls it like a normal function; Next.js
// turns the call into an HTTP request behind the scenes.
// A list of dicts whose values are strings (or missing). Python/pydantic: list[dict[str, Optional[str]]].
const importRecordsSchema = z.array(z.record(z.string(), z.string().optional()));

// Where each record sat in the file (line number; how many extra cells it had). Optional: a caller
// that has no file (a script) can leave it out and rows are numbered from 2.
const importMetaSchema = z.array(z.object({ line: z.number().int().min(1), extraCells: z.number().int().min(1).optional() }));

// records : the farm's rows from the browser (untrusted)
// mapping : the proposed mapping (untrusted; may come from a person, the guesser, or later an AI)
// dryRun  : true = preview only, false = really write
// meta    : each record's line in the file, so a message can say "line 5" (optional)
export async function importPigsAction(records: unknown, mapping: unknown, dryRun: boolean, meta?: unknown) {
  return run(async () => {
    const ctx = await requireCtx(); // who is logged in and for which farm (from the session, never from the browser)
    // `.parse(x)` validates and RAISES on bad input (pydantic: `Model.model_validate(x)`).
    // A mapping that fails the strict schema never reaches the database.
    const parsedMapping = importMappingSchema.parse(mapping);
    const parsedRecords = importRecordsSchema.parse(records);
    const parsedMeta = meta === undefined ? undefined : importMetaSchema.parse(meta);
    // Load the service lazily; it pulls in the database code, which must only run on the server.
    const { importPigs } = await import("@/server/services/import.service");
    // Refreshing the cached pages happens after the commit and must never turn a saved import into an
    // error: if it fails, the import still succeeds and the failure comes back as a warning.
    const res = await importPigs(ctx, parsedRecords, parsedMapping, dryRun, {
      meta: parsedMeta,
      afterCommit: async () => revalidateAll(), // tell the Pigs/Dashboard pages their cached data is stale
    });
    return res;
  });
}

// ---------- onboarding (no auth required — public self-serve signup) ----------

export async function createFarmAction(input: unknown) {
  return run(async () => {
    const data = createFarmSchema.parse(input);
    const { createFarmWithAdmin } = await import("@/server/services/farm.service");
    return createFarmWithAdmin(data);
  });
}

export async function joinFarmAction(input: unknown) {
  return run(async () => {
    const data = joinFarmSchema.parse(input);
    const { joinFarmAsWorker } = await import("@/server/services/farm.service");
    return joinFarmAsWorker(data);
  });
}
