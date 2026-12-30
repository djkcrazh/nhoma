// =============================================================================
// parse.test.ts: tests for cleanRecords (parse.ts): the tidy-up of parsed CSV rows.
//   Checks that the parser's "__parsed_extra" key (extra cells on a long row) is dropped and
//   that every value becomes a string.
//   Run just this file:  npx vitest run src/lib/import/parse.test.ts
//   HOW TO READ A VITEST FILE IF YOU KNOW PYTHON/PYTEST
//     describe("group", () => { ... })   a group of related tests   (like a test class)
//     it("does X", () => { ... })        one test; the sentence is the requirement  (like `def test_does_x():`)
//     expect(a).toBe(b) / .toEqual(b)    assert a == b
//     expect(a).toContainEqual(b)        assert b in a
//     expect(fn).toThrow()               with pytest.raises(...)
//   `const x = ...` just means "a variable that is not reassigned". See README.md (this folder)
//   for the full TypeScript <-> Python cheat sheet.
// =============================================================================

import { describe, expect, it } from "vitest";
import Papa from "papaparse";
import { cleanRecords } from "./parse";

describe("cleanRecords", () => {
  it("keeps string cells as they are", () => {
    expect(cleanRecords([{ a: "1", b: "" }])).toEqual([{ a: "1", b: "" }]);
  });

  it("drops Papa's __parsed_extra array from ragged rows", () => {
    const parsed = Papa.parse<Record<string, unknown>>("a,b\n1,2\n3,4,5,6\n", { header: true, skipEmptyLines: "greedy" });
    expect(parsed.data[1]).toHaveProperty("__parsed_extra"); // the trap
    expect(cleanRecords(parsed.data)).toEqual([
      { a: "1", b: "2" },
      { a: "3", b: "4" },
    ]);
  });

  it("turns non-string values into blanks so the server's strict schema accepts the row", () => {
    expect(cleanRecords([{ a: undefined, b: 5, c: null }])).toEqual([{ a: "", b: "", c: "" }]);
  });
});

// ---- parseCsvText: line numbers, extra cells, blank lines, parser errors ----
import { parseCsvText } from "./parse";

describe("parseCsvText line numbers", () => {
  it("reports the real file line after blank lines (header, A1, two blank lines, A2 -> line 5)", () => {
    const p = parseCsvText("tagId,breed\nA1,LW\n\n\nA2,bad\n");
    expect(p.records.map((r) => r.tagId)).toEqual(["A1", "A2"]);
    expect(p.meta.map((m) => m.line)).toEqual([2, 5]);
  });

  it("counts the lines inside a quoted multi-line cell", () => {
    const p = parseCsvText('tagId,notes\nA1,"x\ny\nz"\nA2,ok\n');
    expect(p.records[0].notes).toBe("x\ny\nz");
    expect(p.meta.map((m) => m.line)).toEqual([2, 5]);
  });

  it("handles Windows line endings and blank lines before the header", () => {
    expect(parseCsvText("tagId,notes\r\nA1,x\r\n\r\nA2,ok\r\n").meta.map((m) => m.line)).toEqual([2, 4]);
    const p = parseCsvText("\n\ntagId,notes\nA1,x\n");
    expect(p.headers).toEqual(["tagId", "notes"]);
    expect(p.meta[0].line).toBe(4);
  });

  it("ignores a byte-order mark and a lines of only delimiters", () => {
    const p = parseCsvText("﻿tagId,notes\nA1,x\n,,\nA2,y");
    expect(p.headers).toEqual(["tagId", "notes"]);
    expect(p.records).toHaveLength(2);
    expect(p.meta.map((m) => m.line)).toEqual([2, 4]);
  });
});

describe("parseCsvText extra cells", () => {
  it("marks a row with more cells than columns instead of dropping the extras silently", () => {
    const p = parseCsvText("tagId,breed,sex,dob,notes\nA1,LW,F,2024-01-01,big, healthy\nA2,LW,F,2024-01-01,fine\n");
    expect(p.records[0].notes).toBe("big");
    expect(p.meta[0]).toEqual({ line: 2, extraCells: 1 });
    expect(p.meta[1].extraCells).toBeUndefined();
    expect(p.blockingErrors).toEqual([]);
  });

  it("does not complain about empty trailing cells (a stray trailing comma)", () => {
    const p = parseCsvText("a,b\n1,2,,\n");
    expect(p.meta[0].extraCells).toBeUndefined();
  });

  it("a quoted comma is one cell, not an extra", () => {
    const p = parseCsvText('a,b\n1,"big, healthy"\n');
    expect(p.records[0].b).toBe("big, healthy");
    expect(p.meta[0].extraCells).toBeUndefined();
  });
});

describe("parseCsvText parser errors", () => {
  it("blocks an unclosed quote", () => {
    expect(parseCsvText('a,b\n1,"oops\n2,3\n').blockingErrors[0]).toMatch(/formatting problem.*unclosed quote/i);
  });

  it("lets short rows and one-column files through", () => {
    expect(parseCsvText("a,b,c\n1,2\n").blockingErrors).toEqual([]);
    const one = parseCsvText("tagId\nA1\nA2\n");
    expect(one.blockingErrors).toEqual([]);
    expect(one.records).toHaveLength(2);
  });

  it("returns no rows for a header-only or empty file", () => {
    expect(parseCsvText("a,b\n").records).toEqual([]);
    expect(parseCsvText("").headers).toEqual([]);
  });
});
