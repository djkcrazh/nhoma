// =============================================================================
// validate.test.ts: tests for the row-by-row rules (validate.ts).
//   Checks: sex shorthand (M/F), blank handling, duplicate tags (on the farm, in the file,
//   held by a removed pig), parent rules (exists, right sex, not itself, not removed), and the
//   "lineage" rule (if a grandparent's row fails, so do the children's).
//   Run just this file:  npx vitest run src/lib/import/validate.test.ts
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
import { validateImportRows, normalizeImportRow, type ExistingPig, type ImportRow } from "./validate";

const row = (over: Partial<ImportRow> = {}): ImportRow => ({
  tagId: "PIG-1",
  breed: "Large White",
  sex: "FEMALE",
  dateOfBirth: "2020-01-15",
  ...over,
});

const farm = (entries: Record<string, Partial<ExistingPig>> = {}) =>
  new Map<string, ExistingPig>(
    Object.entries(entries).map(([tag, p]) => [tag.toLowerCase(), { id: `id-${tag}`, sex: "FEMALE", deleted: false, ...p }]),
  );

const errorsFor = (rows: ImportRow[], existing = farm()) => validateImportRows(rows, existing).results.map((r) => r.errors);

describe("normalizeImportRow", () => {
  it("expands M/F shorthand case-insensitively and trims", () => {
    expect(normalizeImportRow(row({ sex: " m " })).sex).toBe("MALE");
    expect(normalizeImportRow(row({ sex: "f" })).sex).toBe("FEMALE");
    expect(normalizeImportRow(row({ sex: "male" })).sex).toBe("MALE");
  });

  it("parses castrated tokens and treats anything else as false", () => {
    for (const t of ["yes", "TRUE", "1", "Y"]) expect(normalizeImportRow(row({ castrated: t })).castrated).toBe(true);
    for (const t of ["no", "", "oui", undefined]) expect(normalizeImportRow(row({ castrated: t })).castrated).toBe(false);
  });

  it("turns blank optionals into undefined", () => {
    const n = normalizeImportRow(row({ weightKg: "  ", motherTagId: "", notes: " " }));
    expect(n.weightKg).toBeUndefined();
    expect(n.motherTagId).toBeUndefined();
    expect(n.notes).toBeUndefined();
  });
});

describe("validateImportRows", () => {
  it("numbers rows from 2 because the header is row 1", () => {
    const { results } = validateImportRows([row({ tagId: "A" }), row({ tagId: "B" })], farm());
    expect(results.map((r) => r.row)).toEqual([2, 3]);
  });

  it("accepts a clean row", () => {
    const { results, valid } = validateImportRows([row({ weightKg: "12.5" })], farm());
    expect(results[0].ok).toBe(true);
    expect(valid).toHaveLength(1);
  });

  it("reports missing required fields", () => {
    const [errs] = errorsFor([row({ tagId: "", breed: "", dateOfBirth: "" })]);
    expect(errs.join(" | ")).toMatch(/tagId: Tag ID is required/);
    expect(errs.join(" | ")).toMatch(/breed: Breed is required/);
    expect(errs.some((e) => e.startsWith("dateOfBirth"))).toBe(true);
  });

  it("rejects a bad sex, future date and non-positive weight", () => {
    const future = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
    expect(errorsFor([row({ sex: "boar" })])[0].some((e) => e.startsWith("sex"))).toBe(true);
    expect(errorsFor([row({ dateOfBirth: future })])[0].join()).toMatch(/future/);
    expect(errorsFor([row({ weightKg: "-3" })])[0].join()).toMatch(/Weight must be positive/);
  });

  it("explains an unrecognised sex word instead of quoting the schema", () => {
    expect(errorsFor([row({ sex: "Verat" })])[0]).toEqual(['sex: "Verat" is not male or female (use Edit column matching to say what it means)']);
    expect(errorsFor([row({ sex: "" })])[0]).toEqual(["sex: Sex is required"]);
  });

  it("silently drops castrated on females instead of failing them", () => {
    const { results } = validateImportRows([row({ sex: "FEMALE", castrated: "yes" })], farm());
    expect(results[0].ok).toBe(true);
  });

  it("flags tags that already exist, case-insensitively", () => {
    const [errs] = errorsFor([row({ tagId: "pig-1" })], farm({ "PIG-1": {} }));
    expect(errs).toContain('Tag ID "pig-1" already exists on the farm');
  });

  it("explains when the tag belongs to a removed pig", () => {
    const [errs] = errorsFor([row({ tagId: "PIG-1" })], farm({ "PIG-1": { deleted: true } }));
    expect(errs[0]).toMatch(/belongs to a removed pig/);
  });

  it("flags duplicates inside the file on every occurrence after the first", () => {
    const results = validateImportRows([row({ tagId: "A" }), row({ tagId: "a" })], farm()).results;
    expect(results[0].ok).toBe(true);
    expect(results[1].errors).toContain("Duplicate tag ID within file (also row 2)");
  });

  describe("parents", () => {
    it("resolves a parent that appears AFTER its child in the file", () => {
      const { results } = validateImportRows(
        [row({ tagId: "KID", dateOfBirth: "2022-01-15", motherTagId: "MOM" }), row({ tagId: "MOM", sex: "FEMALE" })],
        farm(),
      );
      expect(results.map((r) => r.ok)).toEqual([true, true]);
    });

    it("resolves parents already on the farm", () => {
      const { results } = validateImportRows([row({ fatherTagId: "BOAR" })], farm({ BOAR: { sex: "MALE" } }));
      expect(results[0].ok).toBe(true);
    });

    it("rejects an unknown parent", () => {
      expect(errorsFor([row({ motherTagId: "NOPE" })])[0]).toContain('Mother "NOPE" not found on farm or in file');
    });

    it("rejects a parent of the wrong sex", () => {
      expect(errorsFor([row({ motherTagId: "BOAR" })], farm({ BOAR: { sex: "MALE" } }))[0]).toContain('Mother "BOAR" is not female');
      expect(errorsFor([row({ fatherTagId: "SOW" })], farm({ SOW: { sex: "FEMALE" } }))[0]).toContain('Father "SOW" is not male');
    });

    it("rejects a pig that is its own parent", () => {
      expect(errorsFor([row({ tagId: "A", motherTagId: "a" })])[0]).toContain("Mother cannot be the pig itself");
    });

    it("rejects a parent that was removed from the farm", () => {
      const [errs] = errorsFor([row({ motherTagId: "OLD" })], farm({ OLD: { deleted: true } }));
      expect(errs).toContain('Mother "OLD" was removed from the farm');
    });

    it("sinks a whole in-file lineage when the grandparent is invalid", () => {
      const rows = [
        row({ tagId: "GRAND", breed: "" }), // invalid
        row({ tagId: "PARENT", dateOfBirth: "2022-01-15", motherTagId: "GRAND" }),
        row({ tagId: "CHILD", dateOfBirth: "2024-01-15", motherTagId: "PARENT" }),
      ];
      const { results, valid } = validateImportRows(rows, farm());
      expect(results.map((r) => r.ok)).toEqual([false, false, false]);
      expect(results[1].errors).toContain('Mother "GRAND" (row 2) failed validation');
      expect(results[2].errors).toContain('Mother "PARENT" (row 3) failed validation');
      expect(valid).toHaveLength(0);
    });

    describe("a parent must be born before its offspring", () => {
      const fmt = (a: string, b: string) => `(born ${a}) must be born before this pig (born ${b})`;

      it("rejects an in-file parent born after, or on the same day as, the child", () => {
        const rows = [
          row({ tagId: "MOM", dateOfBirth: "2023-01-01" }),
          row({ tagId: "OLDER", dateOfBirth: "2022-01-01", motherTagId: "MOM" }),
          row({ tagId: "TWIN", dateOfBirth: "2023-01-01", motherTagId: "MOM" }),
          row({ tagId: "OK", dateOfBirth: "2023-01-02", motherTagId: "MOM" }),
        ];
        const { results } = validateImportRows(rows, farm());
        expect(results.map((r) => r.ok)).toEqual([true, false, false, true]);
        expect(results[1].errors).toContain(`Mother "MOM" ${fmt("2023-01-01", "2022-01-01")}`);
        expect(results[2].errors).toContain(`Mother "MOM" ${fmt("2023-01-01", "2023-01-01")}`);
      });

      it("rejects a parent already on the farm who is not older", () => {
        const f = farm({ BOAR: { sex: "MALE", dateOfBirth: "2021-06-01" } });
        expect(errorsFor([row({ dateOfBirth: "2020-01-01", fatherTagId: "BOAR" })], f)[0]).toContain(
          `Father "BOAR" ${fmt("2021-06-01", "2020-01-01")}`,
        );
        expect(errorsFor([row({ dateOfBirth: "2022-01-01", fatherTagId: "BOAR" })], f)[0]).toEqual([]);
      });

      it("makes a family loop impossible: two pigs cannot be each other's mother", () => {
        const rows = [
          row({ tagId: "A", dateOfBirth: "2021-01-01", motherTagId: "B" }),
          row({ tagId: "B", dateOfBirth: "2021-06-01", motherTagId: "A" }),
        ];
        const { results } = validateImportRows(rows, farm());
        expect(results.every((r) => r.ok)).toBe(false);
        // whichever is younger names the older one first; the other names a younger parent
        expect(results[0].ok).toBe(false);
      });

      it("says nothing extra when the pig's own date is unreadable (that row has its own error)", () => {
        const rows = [row({ tagId: "MOM" }), row({ tagId: "KID", dateOfBirth: "not a date", motherTagId: "MOM" })];
        const errs = validateImportRows(rows, farm()).results[1].errors;
        expect(errs.some((e) => e.includes("must be born before"))).toBe(false);
        expect(errs.some((e) => e.startsWith("dateOfBirth"))).toBe(true);
      });
    });

    it("does not sink a child whose parent is valid", () => {
      const { results } = validateImportRows(
        [row({ tagId: "MOM" }), row({ tagId: "KID", dateOfBirth: "2022-01-15", motherTagId: "MOM" })],
        farm(),
      );
      expect(results.every((r) => r.ok)).toBe(true);
    });
  });
});
