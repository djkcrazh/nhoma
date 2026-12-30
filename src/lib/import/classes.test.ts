// =============================================================================
// classes.test.ts: tests for classes.ts (the class words and the age class derived from a birth date).
//   The Python twin of these checks is evals/tests/test_classes.py; a test in evals/tests also asks THIS
//   code through the bridge and compares the answers, so the two cannot drift apart.
//   (pytest reading guide: see the top of suggest.test.ts.)
// =============================================================================

import { describe, expect, it } from "vitest";
import { AGE_CLASSES, ALL_CLASSES, DEFAULT_CUTOFFS, SEX_CLASSES, SEX_CLASS_IMPLIES, ageClassOf, builtinClass, isAgeClass, isSexClass, resolveClass, validCutoffs } from "./classes";
import { defaultMapping, importMappingSchema, type ImportMapping } from "./mapping";

// A mapping that carries the file's own words, e.g. withWords({Sucker: "piglet"}).
const withWords = (classValues: Record<string, (typeof ALL_CLASSES)[number]>): ImportMapping => {
  const m = defaultMapping();
  return { ...m, transforms: { ...m.transforms, classValues } };
};

describe("the eight classes", () => {
  it("are two disjoint families of four, young to old for the ages", () => {
    expect(AGE_CLASSES).toEqual(["piglet", "weaner", "grower", "finisher"]);
    expect([...SEX_CLASSES].sort()).toEqual(["barrow", "boar", "gilt", "sow"]);
    expect(ALL_CLASSES).toHaveLength(8);
    expect(ALL_CLASSES.filter(isAgeClass)).toEqual([...AGE_CLASSES]);
    expect(ALL_CLASSES.filter(isSexClass)).toEqual([...SEX_CLASSES]);
  });

  it("say what they imply: boar = uncastrated male, barrow = castrated male, sow and gilt = female", () => {
    expect(SEX_CLASS_IMPLIES.boar).toEqual({ sex: "MALE", castrated: false });
    expect(SEX_CLASS_IMPLIES.barrow).toEqual({ sex: "MALE", castrated: true });
    expect(SEX_CLASS_IMPLIES.sow).toEqual({ sex: "FEMALE", castrated: undefined });
    expect(SEX_CLASS_IMPLIES.gilt).toEqual({ sex: "FEMALE", castrated: undefined });
  });
});

describe("built-in class words", () => {
  it("know every class in singular and plural, ignoring case and outer spaces", () => {
    for (const c of ALL_CLASSES) {
      for (const word of [c, `${c}s`, c.toUpperCase(), `${c[0].toUpperCase()}${c.slice(1)}s`, `  ${c}  `]) {
        expect(builtinClass(word), word).toBe(c);
      }
    }
  });

  it("do not guess: farm words and near misses mean nothing", () => {
    for (const word of ["Sucker", "Porker", "Hog", "Sowz", "pig", "", "constructor", "__proto__", "toString"]) {
      expect(builtinClass(word), word).toBeUndefined();
    }
  });
});

describe("resolveClass: built-in words first, then the file's own table", () => {
  it("reads a farm word from classValues, ignoring case", () => {
    const m = withWords({ Sucker: "piglet", porker: "finisher" });
    expect(resolveClass("sucker", m)).toBe("piglet");
    expect(resolveClass(" PORKER ", m)).toBe("finisher");
    expect(resolveClass("Baconer", m)).toBeUndefined(); // nobody said what this means
  });

  it("works for a mapping with no table at all (every mapping written before classes existed)", () => {
    expect(resolveClass("Boars", defaultMapping())).toBe("boar");
    expect(resolveClass("Sucker", defaultMapping())).toBeUndefined();
  });

  it("lets a built-in word win over the file's table", () => {
    expect(resolveClass("Sow", withWords({ sow: "gilt" }))).toBe("sow");
  });

  it("is safe against words that exist on every JavaScript object", () => {
    expect(resolveClass("constructor", withWords({ Sucker: "piglet" }))).toBeUndefined();
  });
});

describe("the mapping schema and classValues", () => {
  it("accepts a mapping with a word table and rejects a word that maps to a non-class", () => {
    expect(importMappingSchema.safeParse(withWords({ Sucker: "piglet" })).success).toBe(true);
    const bad = withWords({ Sucker: "cow" as never });
    expect(importMappingSchema.safeParse(bad).success).toBe(false);
  });

  it("still accepts a mapping that has no class fields and no word table (backward compatible)", () => {
    const old = defaultMapping();
    expect(old.transforms.classValues).toBeUndefined();
    expect(Object.keys(old.fields)).not.toContain("classification");
    expect(importMappingSchema.safeParse(old).success).toBe(true);
  });
});

describe("ageClassOf: the age class derived from a birth date", () => {
  it("moves up exactly on the cutoff day (default 56 / 112 / 168 days, an ASSUMPTION)", () => {
    expect(DEFAULT_CUTOFFS).toEqual({ weanerFrom: 56, growerFrom: 112, finisherFrom: 168 });
    const born = "2026-01-01";
    const on = (days: number) => ageClassOf(born, new Date(Date.UTC(2026, 0, 1 + days)).toISOString().slice(0, 10));
    expect([0, 55, 56, 111, 112, 167, 168, 900].map(on)).toEqual(["piglet", "piglet", "weaner", "weaner", "grower", "grower", "finisher", "finisher"]);
  });

  it("uses the farm's own cutoffs, like AgeCutoffs(30, 60, 90) in classes.py", () => {
    const cut = { weanerFrom: 30, growerFrom: 60, finisherFrom: 90 };
    const classes = [0, 29, 30, 60, 90, 900].map((d) => ageClassOf("2026-01-01", new Date(Date.UTC(2026, 0, 1 + d)).toISOString().slice(0, 10), cut));
    expect(classes).toEqual(["piglet", "piglet", "weaner", "grower", "finisher", "finisher"]);
  });

  it("returns null (not a guess, not a crash) for a pig not yet born or a date that is not real", () => {
    expect(ageClassOf("2026-05-01", "2026-04-01")).toBeNull();
    expect(ageClassOf("2026-02-31", "2026-04-01")).toBeNull();
    expect(ageClassOf("01/05/2026", "2026-04-01")).toBeNull(); // only ISO dates; the importer converts first
  });

  it("refuses impossible cutoffs, as the Python AgeCutoffs does", () => {
    expect(validCutoffs({ weanerFrom: 60, growerFrom: 30, finisherFrom: 90 })).toBe(false);
    expect(() => ageClassOf("2026-01-01", "2026-02-01", { weanerFrom: 60, growerFrom: 30, finisherFrom: 90 })).toThrow();
  });
});
