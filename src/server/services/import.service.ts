// =============================================================================
// import.service.ts: the SERVER-SIDE import. This is the only place that writes
// imported pigs to the database.
//
// THE FLOW (read top to bottom in importPigs below)
//   1. check the caller may import and the file is not too big
//   2. REFUSE to write if a human has not confirmed the date order / number format
//   3. load the pigs and breeds already on the farm (to spot duplicates and check parents and breeds)
//   4. applyMapping  : farm's rows -> Nhoma's standard rows          (pure, see mapping.ts)
//   5. validateRows  : which standard rows are OK                    (pure, see validate.ts)
//   6. dry run?  -> return the report and STOP (nothing is written)
//   7. otherwise write everything in ONE database transaction (all-or-nothing): the pigs (with
//      their parents, status and first weight already worked out), notes, new breeds, and the
//      audit-log row. Nothing else is left to do after the commit.
//   8. anything the caller wants done after the commit is non-fatal: if it fails, the import
//      still reports success (the pigs ARE saved) and the failure comes back as a warning.
//
// FOR EVALUATIONS: steps 4-5 are pure functions you can call without this file or a database.
// This file is covered by the real-database checks (`npm run test:db`, scripts/import-smoke.ts and
// scripts/db-check-import.ts).
//
// HUMAN DECISIONS (see AGENTS.md, "Before any agent writes pig or breeding data", item 1):
// `dateFormatConfirmed` and `numberFormatConfirmed` in the mapping are plain booleans sent by the
// browser today. They are human decisions exactly like an override reason: when the agent layer can
// call the import, they must get the same treatment as `overrideReason` (an actor marker or a
// human-confirmation token that an agent cannot supply, and a refusal of an agent-supplied value).
// Until then the guard below only stops a proposer that forgot to ask a person.
//
// Python analogies: `async/await` here is like Python's asyncio; `db` is an ORM client
// (Prisma, similar in spirit to SQLAlchemy); a "transaction" is `with session.begin():`.
// =============================================================================

import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client"; // Prisma = the database library (ORM)
import { db } from "@/server/db"; // the shared database connection
import { Ctx } from "@/server/auth/auth"; // "context": who is making this request (user id, farm id, role)
import { assertCan, can } from "@/server/auth/permissions"; // raises an error if the role may not do this
import { getSettings } from "./settings.service";
import { enrichPig, pigInclude, ServiceError } from "./pig.service";
import { displayTag } from "./pig-label";
import { MAX_IMPORT_ROWS, importTxTimeoutMs } from "@/lib/import/columns";
import { applyMapping, needsDateOrderConfirmation, needsNumberFormatConfirmation, type ImportMapping } from "@/lib/import/mapping";
import {
  breedKey,
  validateImportRows,
  type ExistingPig,
  type ImportRow,
  type ImportRowMeta,
  type NormalizedRow,
  type RowResult,
} from "@/lib/import/validate";
import { resolveStatus } from "@/lib/domain/compute";
import { parseDateOnly, toDateInput, utcMidnight } from "@/lib/domain/dates";
import { nameKey } from "@/lib/domain/names";
import type { DomainPig, PigStatus, Sex } from "@/lib/domain/types";
import type { ExportRow } from "@/lib/import/export-csv";

// Re-export two types so other files can import them from here. (`export type { ... }` re-exports.)
export type { ImportRow, RowResult };

/** Pigs per INSERT statement. Keeps each statement far below Postgres's limit of 32,767 bind values. */
const INSERT_CHUNK = 500;

export interface ImportOptions {
  /** Where each record sat in the file (line number, extra cells). Index-aligned with `records`. */
  meta?: readonly ImportRowMeta[];
  /**
   * Work to do once the import is committed (refreshing a cache, sending a notice...). The pigs are
   * already saved, so a failure here must not fail the import: it is logged and returned in
   * `warnings`.
   */
  afterCommit?: () => Promise<void>;
  /** "Now", for tests. */
  now?: Date;
}

/**
 * Two-pass CSV import: pass 1 creates pigs, pass 2 links parents by tagId,
 * so file order never matters. dryRun validates everything without writing.
 *
 * `records` are the raw file rows keyed by the FARM'S headers; `mapping` says
 * how to read them. Translation (applyMapping) and validation
 * (validateImportRows) are pure and live in src/lib/import/.
 */
// ARGUMENTS
//   ctx     : who is calling and for which farm (comes from the login session, NOT from the browser)
//   records : the farm's rows, e.g. [{"Pig No": "GH-001", "Sex": "Sow", ...}, ...]
//   mapping : how to read them (see mapping.ts)
//   dryRun  : true  -> validate and report only (what the preview screen uses)
//             false -> actually write the valid rows
//   options : file line numbers; a post-commit step; the clock (all optional)
// RETURNS (a Promise, i.e. you `await` it, like an async Python function):
//   {total, valid, invalid, results (per-row verdicts), imported (0 for a dry run), warnings}
export async function importPigs(
  ctx: Ctx,
  records: Record<string, string | undefined>[],
  mapping: ImportMapping,
  dryRun: boolean,
  options: ImportOptions = {},
) {
  const now = options.now ?? new Date();
  // Step 1: permission + size checks. `throw` = Python's `raise`.
  assertCan(ctx.role, "data:import");
  if (records.length > MAX_IMPORT_ROWS)
    throw new ServiceError(
      "IMPORT_TOO_LARGE",
      `This file has ${records.length} rows. Import up to ${MAX_IMPORT_ROWS} rows at a time.`,
    );
  if (options.meta && options.meta.length !== records.length)
    throw new ServiceError("INVALID_INPUT", "The row positions do not match the rows.");
  // Step 2: HUMAN-IN-THE-LOOP GUARDS. A model or script may PROPOSE a day/month order, but writing
  // pigs needs a person's confirmation: a wrong order silently swaps day and month for every pig.
  // Dry runs stay free so the report can show what each reading would produce.
  // (`!dryRun` = `not dry_run`, so these only apply to REAL imports.)
  if (!dryRun && needsDateOrderConfirmation(mapping))
    throw new ServiceError(
      "DATE_ORDER_UNCONFIRMED",
      "Confirm whether your dates are day-first or month-first before importing.",
    );
  // Same rule for numbers: "1,200" is 1200 in English and 1.2 in French.
  if (!dryRun && needsNumberFormatConfirmation(mapping, records))
    throw new ServiceError(
      "NUMBER_FORMAT_UNCONFIRMED",
      "Confirm how your weights are written (1,200 can mean 1200 or 1.2) before importing.",
    );
  // Farm-level thresholds (e.g. when a pig counts as a piglet); needed later to compute each pig's status.
  const settings = await getSettings(ctx.farmId);

  // Step 3: load the pigs already on the farm. We only need a few columns of each.
  // Includes soft-deleted pigs: they still occupy the tag and name unique indexes.
  // ("Soft-deleted" = marked removed but the row still exists, so its tag is still taken.)
  const existing = await db.pig.findMany({
    where: { farmId: ctx.farmId }, // ALWAYS filter by the caller's farm: farms must never see each other's data
    select: { tagId: true, name: true, nameKey: true, sex: true, id: true, deletedAt: true, dateOfBirth: true },
  });
  // Turn that list into a dict keyed by lower-cased label (for case-insensitive lookups).
  // A pig with no tag is known by its name, so a file can name it as a parent, and a new tag
  // cannot reuse that name (it would make two pigs answer to one label).
  const existingByTag = new Map<string, ExistingPig>();
  const existingNames = new Map<string, { deleted: boolean }>();
  for (const p of existing) {
    if (p.nameKey) existingNames.set(p.nameKey, { deleted: p.deletedAt !== null });
    const key = (p.tagId ?? p.name)?.toLowerCase();
    if (!key) continue;
    existingByTag.set(key, {
      id: p.id,
      sex: p.sex,
      deleted: p.deletedAt !== null,
      dateOfBirth: toDateInput(p.dateOfBirth),
      byName: p.tagId === null,
    });
  }

  // The farm's breed list. Only an ADMIN may add to it (Settings > Breeds), so only an admin's import
  // may create breeds; anyone else gets a row error for a breed the list does not have. A breed in the
  // file is matched to the farm's own spelling ignoring case and spacing ("large  white" -> "Large White").
  const breedRows = await db.breed.findMany({ where: { farmId: ctx.farmId }, select: { name: true } });
  const known = new Map(breedRows.map((b) => [breedKey(b.name), b.name]));
  const canCreateBreeds = can(ctx.role, "settings:manage");

  // Steps 4 and 5: the two PURE steps.
  const mapped = applyMapping(records, mapping, { now });
  const { results, valid, newBreeds } = validateImportRows(mapped.rows, existingByTag, mapped.issues, {
    meta: options.meta,
    existingNames,
    breeds: { known, canCreate: canCreateBreeds },
    now,
  });

  // The report shown to the user.
  const summary = {
    total: records.length,
    valid: valid.length,
    invalid: records.length - valid.length,
    results,
    imported: 0,
    /** Problems that came up AFTER the pigs were saved. The import itself succeeded. */
    warnings: [] as string[],
  };
  // Step 6: a dry run, or nothing valid to write -> stop here.
  if (dryRun || valid.length === 0) return summary;

  // Step 7: the real write.
  // One transaction: a mid-import failure (bad connection, constraint violation on a row we didn't
  // anticipate) rolls back the whole batch rather than leaving a partially-imported, partially-linked
  // herd. Each table is written with a handful of multi-row INSERTs (not one query per pig), because
  // every id is made here first, so a parent's id is known before the parent is saved.
  const plan = planWrite(ctx, valid.map((v) => v.data), existingByTag, settings, now);
  const imported = valid.length;
  const audit = describeImport(mapping, imported, summary.invalid);
  try {
    await db.$transaction(
      // `async (tx) => { ... }` is the body of the transaction; `tx` is the transaction's connection.
      async (tx) => {
        if (newBreeds.length > 0)
          await tx.breed.createMany({ data: newBreeds.map((name) => ({ farmId: ctx.farmId, name })), skipDuplicates: true });

        // Oldest first: a parent is always strictly older than its child (validated above), so every
        // parent is inserted before, or in the same statement as, the pigs that point at it.
        for (let i = 0; i < plan.pigs.length; i += INSERT_CHUNK) await tx.pig.createMany({ data: plan.pigs.slice(i, i + INSERT_CHUNK) });
        for (let i = 0; i < plan.weights.length; i += INSERT_CHUNK) await tx.weightRecord.createMany({ data: plan.weights.slice(i, i + INSERT_CHUNK) });
        for (let i = 0; i < plan.notes.length; i += INSERT_CHUNK) await tx.note.createMany({ data: plan.notes.slice(i, i + INSERT_CHUNK) });

        // Who imported what, in the SAME transaction: either the pigs and this record exist, or neither.
        await tx.auditLog.create({
          data: { farmId: ctx.farmId, userId: ctx.userId, action: "IMPORT", entityType: "Pig", entityId: "bulk", summary: audit },
        });
      },
      // Give the transaction a time budget that grows with the file size (see columns.ts).
      { timeout: importTxTimeoutMs(valid.length), maxWait: 10_000 },
    );
  } catch (e) {
    // Turn two known database failures into messages a farmer can understand.
    // `e instanceof X` = `isinstance(e, X)`.
    if (e instanceof Prisma.PrismaClientKnownRequestError) {
      // Unique constraint: someone added one of these tags or names after the dry run.
      if (e.code === "P2002")
        throw new ServiceError(
          "IMPORT_CONFLICT",
          "A tag ID or name in this file was added to the farm while you were reviewing it. Nothing was imported — choose the file again to re-check it.",
        );
      // Interactive transaction expired or could not start in time.
      if (e.code === "P2028")
        throw new ServiceError(
          "IMPORT_TIMEOUT",
          "The import took too long and was rolled back. Nothing was imported — try a smaller file.",
        );
    }
    throw e; // anything else: re-raise unchanged
  }
  summary.imported = imported;

  // Step 8: the pigs are saved. Nothing below may turn that into an error: a failure here is logged
  // and handed back as a warning, so the person is not told "failed" about a herd that is saved (and
  // does not press Import again, which would report every row as "already exists").
  if (options.afterCommit) {
    try {
      await options.afterCommit();
    } catch (e) {
      console.error("Import: work after the commit failed (the pigs are saved):", e);
      summary.warnings.push("The pigs were imported, but a follow-up step failed. Reload the page; if something looks out of date, it will refresh on its own shortly.");
    }
  }
  return summary;
}

/** The audit line: includes which date order and number convention were read, so an auditor can tell how ambiguous values were interpreted. */
function describeImport(mapping: ImportMapping, imported: number, skipped: number): string {
  const datesMapped = ["dateOfBirth", "soldAt", "diedAt"].some((f) => mapping.fields[f as "dateOfBirth"]?.source);
  return (
    `Imported ${imported} pigs from CSV (${skipped} rows skipped)` +
    (datesMapped ? `; dates read as ${mapping.transforms.dateFormat}` : "") +
    (mapping.fields.weightKg?.source ? `; numbers read as ${mapping.transforms.numberFormat === "en" ? "1,234.5" : "1.234,5"}` : "")
  );
}

/**
 * Everything the transaction will insert, worked out in memory first: ids, parent links, the
 * first weight, notes, and each pig's status. Pure apart from making ids.
 */
function planWrite(
  ctx: Ctx,
  rows: NormalizedRow[],
  existingByTag: Map<string, ExistingPig>,
  settings: Awaited<ReturnType<typeof getSettings>>,
  now: Date,
) {
  // Oldest first (the dates are YYYY-MM-DD text, which sorts like the dates themselves; the sort is stable).
  const ordered = [...rows].sort((a, b) => (a.dateOfBirth < b.dateOfBirth ? -1 : a.dateOfBirth > b.dateOfBirth ? 1 : 0));
  const idByLabel = new Map<string, string>();
  for (const r of ordered) idByLabel.set((r.tagId || r.name!).toLowerCase(), randomUUID());

  // A parent is a pig made by this import, or one already on the farm; otherwise nothing.
  const resolve = (ref?: string) => (ref ? idByLabel.get(ref.toLowerCase()) ?? existingByTag.get(ref.toLowerCase())?.id ?? null : null);
  // A weight is a calendar day, like every other date a person enters: the day of the import.
  const weighedOn = utcMidnight(now);

  const pigs: Prisma.PigCreateManyInput[] = [];
  const weights: Prisma.WeightRecordCreateManyInput[] = [];
  const notes: Prisma.NoteCreateManyInput[] = [];
  for (const r of ordered) {
    const id = idByLabel.get((r.tagId || r.name!).toLowerCase())!;
    const motherId = resolve(r.motherTagId);
    const fatherId = resolve(r.fatherTagId);
    const dateOfBirth = parseDateOnly(r.dateOfBirth)!;
    const weightKg = r.weightKg ? Number(r.weightKg) : null;
    const weightId = weightKg ? randomUUID() : null;
    const soldAt = r.lifecycle === "SOLD" && r.soldAt ? parseDateOnly(r.soldAt) : null;
    const diedAt = r.lifecycle === "DEAD" && r.diedAt ? parseDateOnly(r.diedAt) : null;
    // Castrated only applies to males. A blank cell is "not stated" (null), not "no".
    const castrated = r.sex === "MALE" && r.castratedStated ? r.castrated : null;

    // The status the app would show for this pig, worked out now from the same function every
    // screen uses, so the pig is saved with the right status and nothing has to be fixed afterwards.
    const domain: DomainPig = {
      id,
      sex: r.sex as Sex,
      dateOfBirth,
      status: r.lifecycle === "INACTIVE" ? "INACTIVE" : "HEALTHY",
      readyForCrossing: r.readyForCrossing,
      breedingStock: r.breedingStock,
      castrated,
      soldAt,
      diedAt,
      currentWeightKg: weightKg,
      lastWeighedAt: weightKg ? weighedOn : null,
      motherId,
      fatherId,
      activeBreeding: null,
    };
    const status: PigStatus = resolveStatus(domain, settings, now);

    pigs.push({
      id,
      farmId: ctx.farmId,
      tagId: r.tagId || null,
      name: r.name ?? null,
      nameKey: r.name ? nameKey(r.name) : null,
      breed: r.breed,
      sex: r.sex,
      dateOfBirth,
      motherId,
      fatherId,
      status,
      readyForCrossing: r.readyForCrossing,
      breedingStock: r.breedingStock,
      castrated,
      soldAt,
      diedAt,
      currentWeightId: weightId,
    });
    if (weightId && weightKg)
      weights.push({ id: weightId, farmId: ctx.farmId, pigId: id, weightKg, measuredAt: weighedOn, recordedById: ctx.userId });
    if (r.notes) notes.push({ farmId: ctx.farmId, pigId: id, authorId: ctx.userId, body: r.notes });
  }
  return { pigs, weights, notes };
}

// The reverse direction: "Export CSV" on the Pigs page. Not part of the import evaluation.
// Builds one flat dict per pig, in the order a farmer expects, ready to be written as CSV (see
// src/lib/import/export-csv.ts for the file format, what it keeps and what it leaves out).
export async function exportPigs(ctx: Ctx): Promise<ExportRow[]> {
  assertCan(ctx.role, "data:export");
  const settings = await getSettings(ctx.farmId);
  const pigs = await db.pig.findMany({
    where: { farmId: ctx.farmId, deletedAt: null }, // removed pigs are not exported
    include: pigInclude,
    orderBy: [{ tagId: "asc" }, { name: "asc" }],
  });
  // A parent is written by its label (its tag, or its name when it has none): what the import reads back.
  // A parent that has since been REMOVED is still written (the link is real), and the import says
  // "was removed" when it meets one on the same farm.
  const parentRef = (x: { tagId: string | null; name: string | null; farmId: string } | null, farmId: string) =>
    x && x.farmId === farmId ? displayTag(x) : "";
  return pigs.map((p) => {
    const e = enrichPig(p, settings);
    return {
      tagId: p.tagId ?? "",
      name: p.name ?? "",
      breed: e.breed,
      sex: e.sex,
      dateOfBirth: toDateInput(p.dateOfBirth),
      ageDays: e.ageDays,
      weightKg: e.weightKg ?? "",
      lastWeighedAt: e.lastWeighedAt ? toDateInput(e.lastWeighedAt) : "",
      motherTagId: parentRef(p.mother, p.farmId),
      fatherTagId: parentRef(p.father, p.farmId),
      status: e.status,
      soldAt: p.soldAt ? toDateInput(p.soldAt) : "",
      diedAt: p.diedAt ? toDateInput(p.diedAt) : "",
      // Blank = not known. null must never come back as "no".
      castrated: e.castrated === null ? "" : e.castrated ? "yes" : "no",
      breedingStock: p.breedingStock ? "yes" : "no",
      readyForCrossing: p.readyForCrossing ? "yes" : "no",
      marketReady: e.marketReady ? "yes" : "no",
      daysPregnant: e.gestation?.daysPregnant ?? "",
      daysRemaining: e.gestation?.daysRemaining ?? "",
      expectedFarrowing: e.gestation ? toDateInput(e.gestation.expectedFarrowingDate) : "",
    };
  });
}
