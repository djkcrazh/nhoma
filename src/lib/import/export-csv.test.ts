// =============================================================================
// export-csv.test.ts: tests for the export file format (export-csv.ts).
//   Checks: formula injection guard, numbers left alone, byte-order mark, a header-only file for an
//   empty farm, and that a file we write is read back by the importer's own parser.
//   Run just this file:  npx vitest run src/lib/import/export-csv.test.ts
// =============================================================================

import { describe, expect, it } from "vitest";
import Papa from "papaparse";
import { EXPORT_COLUMNS, FORMULA_START, UTF8_BOM, buildExportCsv, exportFailure, type ExportRow } from "./export-csv";
import { decodeCsvBytes } from "./decode";
import { parseCsvText } from "./parse";
import { suggestMapping } from "./suggest";
import { applyMapping, readCell } from "./mapping";

const blank = Object.fromEntries(EXPORT_COLUMNS.map((c) => [c, ""])) as ExportRow;
const pig = (over: Partial<ExportRow>): ExportRow => ({ ...blank, tagId: "P-1", breed: "Duroc", sex: "FEMALE", dateOfBirth: "2024-01-01", ...over });
const body = (csv: string) => csv.slice(1); // without the byte-order mark

describe("buildExportCsv", () => {
  it("starts with a UTF-8 byte-order mark so Excel reads French and Chinese names", () => {
    const csv = buildExportCsv([pig({ name: "Zoë 猪" })]);
    expect(csv.startsWith(UTF8_BOM)).toBe(true);
    expect(csv).toContain("Zoë 猪");
  });

  it("an empty farm still has a header line (Papa.unparse([]) alone gives an empty file)", () => {
    expect(Papa.unparse([])).toBe("");
    expect(body(buildExportCsv([])).trim()).toBe(EXPORT_COLUMNS.join(","));
  });

  it("writes a cell that starts with = + - @ tab or CR as text, so a spreadsheet does not run it", () => {
    for (const evil of ['=HYPERLINK("http://x","y")', "+1", "-1", "@SUM(1)", "\t=1", "\r=1", "=1\n+2", "-2+3"]) {
      const csv = buildExportCsv([pig({ name: evil })]);
      const cells = Papa.parse<string[]>(body(csv), { header: false }).data[1];
      const written = cells[EXPORT_COLUMNS.indexOf("name")];
      expect(written, evil).toBe(`'${evil}`);
      expect(/^[=+\-@\t\r]/.test(written)).toBe(false); // a spreadsheet sees text, not a formula
      expect(FORMULA_START.test(written)).toBe(true); // (and it begins with the guard apostrophe, so it is never read as a bare formula)
    }
  });

  it("does not escape ordinary text, dates, or numbers (a weight is a number, never text)", () => {
    const csv = buildExportCsv([pig({ name: "Bella", weightKg: 150.5, ageDays: 400, notesLike: "x" } as never)]);
    const [, row] = Papa.parse<string[]>(body(csv), { header: false }).data;
    expect(row[EXPORT_COLUMNS.indexOf("name")]).toBe("Bella");
    expect(row[EXPORT_COLUMNS.indexOf("dateOfBirth")]).toBe("2024-01-01");
    expect(row[EXPORT_COLUMNS.indexOf("weightKg")]).toBe("150.5");
    // a negative NUMBER is not text, so it is left alone (no weight is negative, but the rule holds)
    expect(body(buildExportCsv([pig({ weightKg: -5 })]))).not.toContain("'-5");
  });

  it("round trip: what the export writes, the importer reads back (including the guard apostrophe)", () => {
    const rows = [pig({ tagId: "A-1", name: "=cmd|' /C calc'!A0", weightKg: 12.5, status: "SOLD", soldAt: "2025-01-02" }), pig({ tagId: "", name: "Bella", castrated: "" })];
    const decoded = decodeCsvBytes(new TextEncoder().encode(buildExportCsv(rows)));
    const parsed = parseCsvText(decoded.text);
    expect(parsed.blockingErrors).toEqual([]);
    expect(parsed.records).toHaveLength(2);
    const { mapping, unresolved } = suggestMapping(parsed.headers, parsed.records);
    expect(unresolved).toEqual([]);
    const { rows: back } = applyMapping(parsed.records, mapping);
    expect(back[0]).toMatchObject({ tagId: "A-1", name: "=cmd|' /C calc'!A0", weightKg: "12.5", status: "SOLD", soldAt: "2025-01-02" });
    expect(back[1]).toMatchObject({ tagId: "", name: "Bella", castrated: "" });
    expect(readCell({ a: "'=x" }, "a")).toBe("=x");
  });
});

describe("exportFailure", () => {
  it("is 401 only when nobody is signed in", () => {
    expect(exportFailure(new Error("UNAUTHENTICATED")).status).toBe(401);
  });
  it("is 403 for a permission problem", () => {
    const e = new Error("Not permitted: data:export");
    e.name = "PermissionError";
    expect(exportFailure(e).status).toBe(403);
  });
  it("is 500 for a database error or anything else (old code answered 401 to everything)", () => {
    expect(exportFailure(new Error("connect ECONNREFUSED")).status).toBe(500);
    expect(exportFailure("boom").status).toBe(500);
  });
});
