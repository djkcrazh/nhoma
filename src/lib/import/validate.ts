// =============================================================================
// validate.ts: checks every row of an import and says which rows are OK.
//
// WHERE IT FITS
//   file -> (decode) -> (parse) -> (mapping) -> applyMapping -> THIS FILE -> database write
//
// It is "pure": no database access, no network. The caller hands it the list of
// pigs that already exist (as a dict) so it can spot duplicates and check parents.
// That is what lets an evaluation run it thousands of times, cheaply.
//
// Output: for every row, ok / not ok plus human-readable error messages, and the
// list of rows that are valid. A dry run shows this to the user; a real import
// writes only the valid rows.
//
// THE FAMILY TREE (AGENTS.md): parents are found by an explicit reference in the row (their tag,
// or their name when they have no tag), never by reading a name or tag for hidden meaning. Every
// parent must be strictly older than its child, which keeps the tree free of loops.
// =============================================================================

// Zod schema for ONE pig (tag format, breed length, date not in the future, weight range, ...).
// It lives elsewhere in the app because the "Add pig" form uses it too.
import { pigCreateSchema } from "@/lib/validations/pig";
import { nameKey } from "@/lib/domain/names";
import { isFutureDay } from "@/lib/domain/dates";
import { isShortYearFormat, type DateFormat, type ImportLifecycle, type MappingIssue } from "./mapping";

// The standard row shape Nhoma expects. Everything is text at this point.
// `weightKg?: string` means the key is OPTIONAL (may be missing). Python: `NotRequired[str]` in a TypedDict.
export interface ImportRow {
  tagId: string;
  /** A pig may have a name and no tag. A pig needs a tag or a name. */
  name?: string;
  breed: string;
  sex: string;
  dateOfBirth: string;
  weightKg?: string;
  motherTagId?: string;
  fatherTagId?: string;
  castrated?: string;
  notes?: string;
  /** ACTIVE | SOLD | DEAD | INACTIVE (see lifecycleOf in mapping.ts), or blank. */
  status?: string;
  /** YYYY-MM-DD */
  soldAt?: string;
  /** YYYY-MM-DD */
  diedAt?: string;
  /** yes | no | blank */
  breedingStock?: string;
  /** yes | no | blank */
  readyForCrossing?: string;
}

/**
 * Where a row came from in the FILE, so a message can say "line 5" and mean line 5 of the file the
 * person sees. `line` is 1-based and counts blank lines and the lines inside a quoted multi-line cell.
 * `extraCells` is set when the row had more cells than the file has columns.
 */
export interface ImportRowMeta {
  line: number;
  extraCells?: number;
}

// The verdict for ONE row. `row` is the line number in the file (header = line 1 unless the file
// starts with blank lines), the same number a farmer sees in Excel or a text editor.
export interface RowResult {
  row: number;
  tagId: string;
  ok: boolean;
  errors: string[]; // human-readable, e.g. 'dateOfBirth: "31/02/2024" is not a valid dd/MM/yyyy date'
}

// The same row after cleanup: trimmed, sex expanded (M -> MALE), castrated turned into a real boolean.
export interface NormalizedRow {
  tagId: string;
  name?: string;
  breed: string;
  sex: string;
  dateOfBirth: string;
  weightKg?: string;
  motherTagId?: string;
  fatherTagId?: string;
  castrated: boolean;
  /** False when the cell was blank: the pig's castrated value is then "unknown" (null), not "no". */
  castratedStated: boolean;
  notes?: string;
  /** What the file says about the pig being sold, dead or inactive. Blank status = ACTIVE. */
  lifecycle: ImportLifecycle;
  soldAt?: string;
  diedAt?: string;
  breedingStock: boolean;
  readyForCrossing: boolean;
}

// What we need to know about a pig that is ALREADY in the database.
export interface ExistingPig {
  id: string;
  sex: string;
  /** Soft-deleted pigs keep their tag (unique per farm) but cannot be parents. */
  deleted: boolean;
  /** YYYY-MM-DD. Needed to check that a parent is older than its offspring. */
  dateOfBirth?: string;
  /** True when this pig has no tag and is known here by its name. */
  byName?: boolean;
}

const YES = new Set(["yes", "true", "1", "y"]);

// Tidy one row. Python version:
//     def normalize_import_row(r):
//         sex = (r.get("sex") or "").strip().upper()
//         return {"tagId": (r.get("tagId") or "").strip(), ...,
//                 "sex": "MALE" if sex == "M" else "FEMALE" if sex == "F" else sex,
//                 "weightKg": (r.get("weightKg") or "").strip() or None, ...}
// `(r.sex ?? "")` = "if sex is missing use empty string". `x?.trim() || undefined` = "trimmed text, or None if empty".
export function normalizeImportRow(r: ImportRow): NormalizedRow {
  const sexRaw = (r.sex ?? "").trim().toUpperCase();
  const castratedRaw = (r.castrated ?? "").trim().toLowerCase();
  const status = (r.status ?? "").trim().toUpperCase();
  return {
    tagId: (r.tagId ?? "").trim(),
    name: r.name?.trim() || undefined,
    breed: (r.breed ?? "").trim(),
    sex: sexRaw === "M" ? "MALE" : sexRaw === "F" ? "FEMALE" : sexRaw,
    dateOfBirth: (r.dateOfBirth ?? "").trim(),
    weightKg: r.weightKg?.trim() || undefined,
    motherTagId: r.motherTagId?.trim() || undefined,
    fatherTagId: r.fatherTagId?.trim() || undefined,
    // Built-in meanings of the castrated column: yes/true/1/y mean True, everything else False.
    castrated: YES.has(castratedRaw),
    castratedStated: castratedRaw !== "",
    notes: r.notes?.trim() || undefined,
    // An explicit status wins; with none, the dates say it (a sold date means sold).
    lifecycle:
      status === "SOLD" || status === "DEAD" || status === "INACTIVE" || status === "ACTIVE"
        ? status
        : r.diedAt?.trim()
          ? "DEAD"
          : r.soldAt?.trim()
            ? "SOLD"
            : "ACTIVE",
    soldAt: r.soldAt?.trim() || undefined,
    diedAt: r.diedAt?.trim() || undefined,
    breedingStock: YES.has((r.breedingStock ?? "").trim().toLowerCase()),
    readyForCrossing: YES.has((r.readyForCrossing ?? "").trim().toLowerCase()),
  };
}

/**
 * What makes two breed names "the same": case, surrounding spaces and repeated inner spaces
 * do not matter. "large  WHITE" is the farm's "Large White".
 * (The pig form normalises the same way, so a breed typed by hand and one imported agree.)
 */
export const breedKey = (breed: string): string => breed.trim().replace(/\s+/g, " ").toLowerCase();

/** The farm's breed list, for matching the breeds in a file. */
export interface BreedRules {
  /** breedKey -> the spelling the farm already uses (its picklist entry). */
  known: ReadonlyMap<string, string>;
  /** Only an admin may add to the picklist (Settings). Others get an error for an unknown breed. */
  canCreate: boolean;
}

export interface ValidateOptions {
  /** One entry per row, same order: its line in the file and any extra cells. Default: row i is line i + 2. */
  meta?: readonly ImportRowMeta[];
  /** nameKey of every pig name on the farm (removed pigs too: their names stay reserved). */
  existingNames?: ReadonlyMap<string, { deleted: boolean }>;
  /** Present: check every breed against the farm's list. Absent: any breed passes (pure/eval use). */
  breeds?: BreedRules;
  /** "Now" for the future-date checks. */
  now?: Date;
  /**
   * The date style the rows were read with. When it writes the year with two digits and a date lands in
   * the future (03/04/98 read as 2098), the row error also says so, because the likely cause is the year,
   * not the pig. Absent: no hint (pure/eval use).
   */
  dateFormat?: DateFormat;
}

// What validateImportRows returns.
export interface ValidatedImport {
  results: RowResult[]; // one verdict per row, in file order
  valid: { row: number; data: NormalizedRow }[]; // only the rows that passed, ready to write
  /** Breed names (in the farm's spelling to use) that must be added to the farm's list; admin only. */
  newBreeds: string[];
}

/**
 * Pure validation for a CSV import: no database, no clock beyond what the Zod
 * schema reads. `existingByTag` is keyed by lower-cased tag ID (or the name of a pig with no tag)
 * and must include soft-deleted pigs, because they still occupy the label's unique index.
 */
// ARGUMENTS
//   rows           : the standard rows from applyMapping
//   existingByTag  : {lowercased label: ExistingPig} for pigs already on the farm
//                    `Map<string, ExistingPig>` is Python's `dict[str, ExistingPig]`
//   mappingIssues  : the per-row problems applyMapping found (default: none). `= []` is a default value.
//   options        : file line numbers, names on the farm, the farm's breed list (all optional)
//
// WHAT IT CHECKS, per row
//   1. the pig-level rules in `pigCreateSchema` (required fields, formats, ranges)
//   2. the row has no extra cells (an unquoted comma shifted the row)
//   3. the pig's label (tag, or name when it has no tag) and its name are not already used on the farm
//      (including by a removed pig) or earlier in the same file
//   4. mother/father: exist (on the farm or in the file), are the right sex, are not the pig itself,
//      and were born BEFORE this pig (so a family loop is impossible)
//   5. status / sold / died dates agree with each other and with the birth date
//   6. the breed is on the farm's list (when the list is given)
//   7. "lineage": a pig whose in-file parent failed validation also fails
export function validateImportRows(
  rows: ImportRow[],
  existingByTag: Map<string, ExistingPig>,
  /** Cell-translation problems from applyMapping, index-aligned with `rows`. */
  mappingIssues: MappingIssue[][] = [],
  options: ValidateOptions = {},
): ValidatedImport {
  const now = options.now ?? new Date();
  const lineOf = (i: number) => options.meta?.[i]?.line ?? i + 2; // header is line 1
  const normalized = rows.map((raw, i) => ({ i, row: lineOf(i), data: normalizeImportRow(raw) }));
  const labelOf = (r: NormalizedRow) => r.tagId || r.name || "";

  // Where each label and name first appears in this file, so a duplicate points at the first one.
  const fileTags = new Map<string, { sex: string; row: number; dateOfBirth: string; byName: boolean }>();
  const fileNames = new Map<string, number>();
  for (const { row, data: r } of normalized) {
    const label = labelOf(r).toLowerCase();
    if (label && !fileTags.has(label)) fileTags.set(label, { sex: r.sex, row, dateOfBirth: r.dateOfBirth, byName: !r.tagId });
    if (r.name && !fileNames.has(nameKey(r.name))) fileNames.set(nameKey(r.name), row);
  }

  // New breeds seen so far (key -> the spelling to create), so two spellings in one file collapse to one.
  const newBreedByKey = new Map<string, string>();

  const results: RowResult[] = [];
  const resultByRow = new Map<number, RowResult>(); // quick lookup: line number -> its verdict

  for (const { i, row: rowNum, data: r } of normalized) {
    const errors: string[] = [];

    const issues = mappingIssues[i] ?? [];
    const explained = new Set<string>(issues.map((x) => x.field));
    errors.push(...issues.map((x) => `${x.field}: ${x.message}`));

    const extra = options.meta?.[i]?.extraCells;
    if (extra)
      errors.push(
        `this row has ${extra} extra cell${extra === 1 ? "" : "s"}: probably an unquoted comma. Put the cell in quotes, for example "big, healthy".`,
      );

    const originalSex = (rows[i]?.sex ?? "").trim(); // as written in the file, not upper-cased
    const parsed = pigCreateSchema.safeParse({
      tagId: r.tagId,
      name: r.name,
      breed: r.breed,
      sex: r.sex,
      dateOfBirth: r.dateOfBirth,
      weightKg: r.weightKg,
      castrated: r.sex === "MALE" ? r.castrated : undefined,
      notes: r.notes,
    });
    if (!parsed.success) {
      errors.push(
        ...parsed.error.issues
          .filter((iss) => !explained.has(String(iss.path[0])))
          .map((iss) =>
            iss.path[0] === "sex"
              ? originalSex
                ? `sex: "${originalSex}" is not male or female (use Edit column matching to say what it means)`
                : "sex: Sex is required"
              : `${iss.path.join(".")}: ${iss.message}`,
          ),
      );
    }
    if (!r.tagId && !r.name && !errors.some((e) => e.startsWith("tagId:"))) errors.push("tagId: Tag ID is required");

    // --- the pig's label: its tag, or its name when it has none ---
    const label = labelOf(r);
    const taken = label ? existingByTag.get(label.toLowerCase()) : undefined;
    if (taken) {
      if (r.tagId)
        errors.push(
          taken.deleted
            ? `Tag ID "${r.tagId}" belongs to a removed pig and cannot be reused`
            : taken.byName
              ? `Tag ID "${r.tagId}" is the name of a pig on the farm that has no tag`
              : `Tag ID "${r.tagId}" already exists on the farm`,
        );
      else if (!(r.name && options.existingNames?.has(nameKey(r.name))))
        // (when the NAME is what clashes, the name check below says so)
        errors.push(`Name "${r.name}" is already used as a tag ID or name on the farm`);
    }
    const firstOccurrence = label ? fileTags.get(label.toLowerCase()) : undefined;
    if (firstOccurrence && firstOccurrence.row !== rowNum)
      errors.push(
        r.tagId && !firstOccurrence.byName
          ? `Duplicate tag ID within file (also row ${firstOccurrence.row})`
          : `Duplicate ${r.tagId ? "tag ID" : "name"} within file (also row ${firstOccurrence.row})`,
      );

    // --- the name: unique per farm, ignoring case ---
    if (r.name) {
      const key = nameKey(r.name);
      const onFarm = options.existingNames?.get(key);
      if (onFarm)
        errors.push(
          onFarm.deleted
            ? `Name "${r.name}" belongs to a removed pig and cannot be reused`
            : `Name "${r.name}" already exists on the farm`,
        );
      const firstName = fileNames.get(key);
      if (firstName !== undefined && firstName !== rowNum) {
        const msg = `Duplicate name within file (also row ${firstName})`;
        if (!errors.includes(msg)) errors.push(msg);
      }
    }

    // --- parents ---
    for (const [ref, wantSex, label2] of [
      [r.motherTagId, "FEMALE", "Mother"],
      [r.fatherTagId, "MALE", "Father"],
    ] as const) {
      if (!ref) continue; // no parent listed: nothing to check
      if (label && ref.toLowerCase() === label.toLowerCase()) {
        errors.push(`${label2} cannot be the pig itself`);
        continue;
      }
      const onFarm = existingByTag.get(ref.toLowerCase()); // parent already in the database?
      const inFile = fileTags.get(ref.toLowerCase()); // or elsewhere in this file?
      if (onFarm?.deleted) errors.push(`${label2} "${ref}" was removed from the farm: restore it first, or clear the cell`);
      else if (!onFarm && !inFile) errors.push(`${label2} "${ref}" not found on farm or in file`);
      else if ((onFarm?.sex ?? inFile?.sex) !== wantSex)
        errors.push(`${label2} "${ref}" is not ${wantSex === "FEMALE" ? "female" : "male"}`);
      else {
        const parentDob = onFarm?.dateOfBirth ?? inFile?.dateOfBirth;
        const p = parentDob ? Date.parse(parentDob) : NaN;
        const c = Date.parse(r.dateOfBirth);
        if (!Number.isNaN(p) && !Number.isNaN(c) && p >= c)
          errors.push(
            `${label2} "${ref}" (born ${parentDob}) must be born before this pig (born ${r.dateOfBirth})`,
          );
      }
    }

    // --- sold / dead / inactive ---
    const sold = r.soldAt && !explained.has("soldAt") ? r.soldAt : undefined;
    const died = r.diedAt && !explained.has("diedAt") ? r.diedAt : undefined;
    const lifecycleProblem = (m: string) => errors.push(`status: ${m}`);
    const statusStated = (rows[i]?.status ?? "").trim() !== "";
    if (r.lifecycle === "SOLD" && !r.soldAt) lifecycleProblem("a sold pig needs the date it was sold (soldAt)");
    if (r.lifecycle === "DEAD" && !r.diedAt) lifecycleProblem("a dead pig needs the date it died (diedAt)");
    if (r.soldAt && r.diedAt) lifecycleProblem("a pig cannot be both sold and dead (soldAt and diedAt are both filled in)");
    else if (statusStated && r.diedAt && r.lifecycle !== "DEAD")
      lifecycleProblem(`the status says ${r.lifecycle.toLowerCase()} but diedAt is filled in`);
    else if (statusStated && r.soldAt && r.lifecycle !== "SOLD")
      lifecycleProblem(`the status says ${r.lifecycle.toLowerCase()} but soldAt is filled in`);
    const dobDay = /^\d{4}-\d{2}-\d{2}$/.test(r.dateOfBirth) ? r.dateOfBirth : undefined;
    // The form schema allows a day of slack for a farm east of UTC; a file is a record of the past, so
    // here "tomorrow" (by the UTC calendar) is refused.
    const futureMessage = "dateOfBirth: Date cannot be in the future";
    // A two-digit year is read as 20yy, so an old-looking year (98) lands in the future: say so, after
    // the base message (which stays as it is), because the year is the likely cause.
    const shortYearHint = (field: string, day: string) =>
      `${field}: read as ${day.slice(0, 4)}: two-digit years are read as 20yy; write the year in four digits if this pig is older`;
    const hintShortYear = options.dateFormat !== undefined && isShortYearFormat(options.dateFormat);
    if (dobDay && isFutureDay(new Date(`${dobDay}T00:00:00Z`), now, 0)) {
      if (!errors.includes(futureMessage)) errors.push(futureMessage);
      if (hintShortYear) errors.push(shortYearHint("dateOfBirth", dobDay));
    }
    for (const [day, field, what] of [
      [sold, "soldAt", "sold"],
      [died, "diedAt", "died"],
    ] as const) {
      if (!day) continue;
      if (dobDay && day < dobDay) errors.push(`${field}: the pig cannot have ${what} (${day}) before it was born (${dobDay})`);
      if (isFutureDay(new Date(`${day}T00:00:00Z`), now, 0)) {
        errors.push(`${field}: ${day} is in the future`);
        if (hintShortYear) errors.push(shortYearHint(field, day));
      }
    }

    // --- breed against the farm's list ---
    const breeds = options.breeds;
    if (breeds && r.breed) {
      const key = breedKey(r.breed);
      const known = breeds.known.get(key) ?? newBreedByKey.get(key);
      if (known) r.breed = known; // the farm's own spelling wins
      else if (breeds.canCreate) {
        const spelling = r.breed.replace(/\s+/g, " "); // the first spelling in the file becomes the farm's
        newBreedByKey.set(key, spelling);
        r.breed = spelling;
      } else errors.push(`breed: unknown breed "${r.breed}": ask an admin to add it in Settings`);
    }

    const result = { row: rowNum, tagId: label || "(blank)", ok: errors.length === 0, errors };
    results.push(result);
    resultByRow.set(rowNum, result);
  }

  // A pig whose parent (elsewhere in this file) failed cannot be written either: its parent link would
  // dangle. Repeat until nothing changes, because the failure can travel down several generations.
  let changed = true;
  while (changed) {
    changed = false;
    for (const { row: rowNum, data: r } of normalized) {
      const result = resultByRow.get(rowNum)!; // `!` tells TypeScript "this is definitely not None"
      if (!result.ok) continue; // already failed; nothing to propagate
      for (const [ref, label2] of [
        [r.motherTagId, "Mother"],
        [r.fatherTagId, "Father"],
      ] as const) {
        if (!ref || existingByTag.has(ref.toLowerCase())) continue; // a parent on the farm is already vouched for
        const parentRow = fileTags.get(ref.toLowerCase())?.row;
        const parentResult = parentRow ? resultByRow.get(parentRow) : undefined;
        if (parentResult && !parentResult.ok) {
          result.ok = false;
          result.errors.push(`${label2} "${ref}" (row ${parentRow}) failed validation`);
          changed = true;
        }
      }
    }
  }

  const valid = normalized.filter(({ row }) => resultByRow.get(row)!.ok).map(({ row, data }) => ({ row, data }));
  const usedBreeds = new Set(valid.map(({ data }) => data.breed));
  const newBreeds = [...newBreedByKey.values()].filter((b) => usedBreeds.has(b));
  return { results, valid, newBreeds };
}
