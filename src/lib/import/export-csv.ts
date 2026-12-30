// =============================================================================
// export-csv.ts: how the herd is written to a CSV file (the "Export CSV" button on the Pigs page).
//
// The reverse of the import: a file written here can be imported on a fresh farm and the same
// herd comes back (see "What the export keeps" below). Pure: no database, no clock.
//
// SAFETY: a spreadsheet runs a cell that starts with = + - @ (or a tab or carriage return) as a
// formula, so a pig named `=HYPERLINK("http://evil","click")` would run code on whoever opens the
// export. Every text cell like that is written with a leading apostrophe, which Excel and Sheets
// show as plain text; the importer takes that apostrophe off again. A cell that already begins with
// apostrophes before the formula character (a pig named `'=x`) gets one more (`''=x`), and the importer
// removes exactly one, only when a formula start follows, so every text comes back unchanged.
// Numbers are written as numbers (never as text), so a weight is never touched.
//
// WHAT THE EXPORT KEEPS (and does not)
//   Kept: tag, name, breed, sex, birth date, current weight, mother, father (by tag, or by name
//   when they have no tag), status, sold and died dates, castrated (blank = unknown), breeding
//   stock, ready for crossing.
//   Informational only (the import ignores them): age in days, last weighed date, market ready,
//   days pregnant, days remaining, expected farrowing.
//   NOT exported: weight history (only the current weight), notes, breedings and litters,
//   alerts, removed pigs. A parent that was removed is still written by its label; importing
//   that file elsewhere reports "not found" for it, so restore the pig or clear the cell first.
// =============================================================================

import Papa from "papaparse";

/** The columns of the export, in order. */
export const EXPORT_COLUMNS = [
  "tagId",
  "name",
  "breed",
  "sex",
  "dateOfBirth",
  "ageDays",
  "weightKg",
  "lastWeighedAt",
  "motherTagId",
  "fatherTagId",
  "status",
  "soldAt",
  "diedAt",
  "castrated",
  "breedingStock",
  "readyForCrossing",
  "marketReady",
  "daysPregnant",
  "daysRemaining",
  "expectedFarrowing",
] as const;

export type ExportColumn = (typeof EXPORT_COLUMNS)[number];
export type ExportRow = Record<ExportColumn, string | number>;

/** One line of help for the Export button: what the file does not contain. */
export const EXPORT_HELP =
  "Exports every pig on the farm (not removed ones) with its current weight. Weight history, notes, breedings and litters are not included.";

/**
 * A cell that begins with one of these, after any run of apostrophes, gets one more apostrophe in front.
 * A spreadsheet reads the bare character as a formula; the apostrophes-first case is escaped too so that
 * the importer's single-apostrophe removal (FORMULA_ESCAPE in mapping.ts) is exact.
 * (Not Papa's default: that one misses a cell with a line break in it.)
 */
export const FORMULA_START = /^'*[=+\-@\t\r]/;

/** UTF-8 byte-order mark: tells Excel the file is UTF-8, so French and Chinese names are not garbled. */
export const UTF8_BOM = "﻿";

/** The CSV text for these rows, with a header line even when there are no pigs. */
export function buildExportCsv(rows: readonly ExportRow[]): string {
  const csv = Papa.unparse(
    { fields: [...EXPORT_COLUMNS], data: rows.map((r) => EXPORT_COLUMNS.map((c) => r[c])) },
    { escapeFormulae: FORMULA_START },
  );
  return UTF8_BOM + csv;
}

/**
 * The HTTP status for a failed export: 401 only when nobody is signed in, 403 when the signed-in
 * user may not export, 500 for anything else (a database error is not "Unauthorized").
 */
export function exportFailure(e: unknown): { status: 401 | 403 | 500; message: string } {
  if (e instanceof Error && e.message === "UNAUTHENTICATED") return { status: 401, message: "Please sign in again" };
  if (e instanceof Error && e.name === "PermissionError") return { status: 403, message: "You don't have permission to export" };
  return { status: 500, message: "The export failed. Please try again." };
}
