// =============================================================================
// import-fixes.test.ts: regression tests for the PR #8 review findings in the import area.
//   1. a four-digit year before 1990 does not get the two-digit-year hint
//   2. a two-digit year that lands in the future says it was read as 20yy
//   3. the formula-guard apostrophe is exactly reversible (export -> import)
//   Run just this file:  npx vitest run src/lib/import/import-fixes.test.ts
// =============================================================================

import { describe, expect, it } from "vitest";
import Papa from "papaparse";
import { applyMapping, defaultMapping, readCell, FORMULA_ESCAPE, type DateFormat, type ImportMapping } from "./mapping";
import { validateImportRows } from "./validate";
import { EXPORT_COLUMNS, FORMULA_START, UTF8_BOM, buildExportCsv, type ExportRow } from "./export-csv";

const mappingFor = (dateFormat: DateFormat): ImportMapping => ({
  ...defaultMapping(),
  transforms: { ...defaultMapping().transforms, dateFormat, dateFormatConfirmed: true },
});
const rec = (dateOfBirth: string) => ({ tagId: "P-1", breed: "Large White", sex: "FEMALE", dateOfBirth });
const NOW = new Date("2026-12-30T12:00:00Z");

describe("the 'before 1990' refusal", () => {
  it("does not blame a two-digit year when the year was written with four digits", () => {
    const { issues } = applyMapping([rec("01/02/1985")], mappingFor("dd/MM/yyyy"));
    expect(issues[0]).toEqual([{ field: "dateOfBirth", message: '"01/02/1985" is before 1990' }]);
  });

  it("is the same for every four-digit style (a two-digit year reads as 20yy, so it can never be before 1990: only these can)", () => {
    for (const [raw, f] of [["01.02.1985", "dd.MM.yyyy"], ["1985-02-01", "iso"], ["1 Feb 1985", "d MMM yyyy"], ["1985/02/01", "yyyy/MM/dd"]] as const) {
      const { issues } = applyMapping([rec(raw)], mappingFor(f));
      expect(issues[0][0].message, f).toBe(`"${raw}" is before 1990`);
    }
  });
});

describe("a two-digit year that lands in the future", () => {
  const run = (raw: string, f: DateFormat, extra: Partial<Record<string, string>> = {}) => {
    const base = mappingFor(f);
    const m = applyMapping([{ ...rec(raw), ...extra }], { ...base, fields: { ...base.fields, soldAt: { source: "soldAt" }, status: { source: "status" } } });
    return validateImportRows(m.rows, new Map(), m.issues, { now: NOW, dateFormat: f }).results[0].errors;
  };

  it("keeps the base message and adds what was read and why", () => {
    const errors = run("03/04/98", "dd/MM/yy");
    expect(errors).toContain("dateOfBirth: Date cannot be in the future");
    expect(errors).toContain("dateOfBirth: read as 2098: two-digit years are read as 20yy; write the year in four digits if this pig is older");
    // base message first, hint after it
    expect(errors.indexOf("dateOfBirth: Date cannot be in the future")).toBeLessThan(errors.findIndex((e) => e.includes("read as 2098")));
  });

  it("applies to MM/dd/yy and dd-MMM-yy, and to a sold date", () => {
    expect(run("12/31/98", "MM/dd/yy").join()).toMatch(/read as 2098/);
    expect(run("31-Dec-98", "dd-MMM-yy").join()).toMatch(/read as 2098/);
    expect(run("01/01/20", "dd/MM/yy", { soldAt: "01/02/98", status: "SOLD" }).join()).toMatch(/soldAt: read as 2098/);
  });

  it("is silent for a four-digit future year, a past short year, or when no format is given", () => {
    expect(run("03/04/2098", "dd/MM/yyyy").join()).not.toMatch(/read as/);
    expect(run("03/04/24", "dd/MM/yy")).toEqual([]);
    const m = applyMapping([rec("03/04/98")], mappingFor("dd/MM/yy"));
    expect(validateImportRows(m.rows, new Map(), m.issues, { now: NOW }).results[0].errors.join()).not.toMatch(/read as/);
  });
});

describe("the formula-guard apostrophe is reversible", () => {
  const col = (name: string) => EXPORT_COLUMNS.indexOf(name as never);
  const blank = Object.fromEntries(EXPORT_COLUMNS.map((c) => [c, ""])) as ExportRow;

  // text -> what the export writes -> what the importer reads back
  const roundTrip = (name: string): string => {
    const csv = buildExportCsv([{ ...blank, tagId: "P-1", name, breed: "Duroc", sex: "FEMALE", dateOfBirth: "2024-01-01" }]);
    const written = Papa.parse<string[]>(csv.slice(UTF8_BOM.length), { header: false }).data[1][col("name")];
    return readCell({ a: written }, "a");
  };

  it("brings back every name unchanged", () => {
    for (const name of ["=x", "'=x", "''=x", "+1", "'+1", "-5", "@home", "'plain", "O'Brien", "Bella", "'", "''", "'\t=1"])
      expect(roundTrip(name), name).toBe(name);
  });

  it("a leading space is trimmed on the way in (as every cell is), so ` =lead-space` comes back as `=lead-space`, which the export then escapes", () => {
    expect(roundTrip(" =lead-space")).toBe("=lead-space");
    expect(roundTrip("=lead-space")).toBe("=lead-space");
  });

  it("writes `'=x` as `''=x` and strips exactly one apostrophe", () => {
    const csv = buildExportCsv([{ ...blank, name: "'=x" }]);
    expect(csv).toContain("''=x");
    expect(readCell({ a: "''=x" }, "a")).toBe("'=x");
    expect(readCell({ a: "'=x" }, "a")).toBe("=x");
    expect(readCell({ a: "'normal" }, "a")).toBe("'normal");
  });

  it("leaves numbers alone: a negative weight stays a number, not text", () => {
    const csv = buildExportCsv([{ ...blank, tagId: "P-1", weightKg: -5 }]);
    const cell = Papa.parse<string[]>(csv.slice(UTF8_BOM.length), { header: false }).data[1][col("weightKg")];
    expect(cell).toBe("-5");
    expect(csv).not.toContain("'-5");
  });

  it("the export's escape rule and the importer's strip rule describe the same cells", () => {
    for (const t of ["=x", "'=x", "''+1", "'-", "-5", "'a", "a", "", "'", "x'=", "\t", "'\r"])
      expect(FORMULA_ESCAPE.test(`'${t}`), t).toBe(FORMULA_START.test(t));
  });
});
