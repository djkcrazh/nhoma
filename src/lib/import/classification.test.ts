// =============================================================================
// classification.test.ts: the CLASS columns (ageClassification, genderClassification, classification).
//   A farm file may say what a pig IS CALLED: boar / sow / gilt / barrow (sex classes) and
//   piglet / weaner / grower / finisher (age classes). What the importer does with them:
//     * a sex class fills in sex (and castrated for boar / barrow) when the file does not say
//     * a sex class that CONTRADICTS the file's sex / castrated cell is a problem a person must settle
//     * an age class is only a CLAIM: checked against the birth date, a mismatch is a WARNING
//     * a class word nobody understands is flagged, like an unknown sex word, to be mapped by a person
//     * an age class is never written onto a pig
//   Sections: schema/backward compatibility -> derived sex -> contradictions -> unknown words
//   -> age check -> guessing the columns (suggestMapping).
//   (pytest reading guide: see the top of suggest.test.ts.)
// =============================================================================

import { describe, expect, it } from "vitest";
import { applyMapping, defaultMapping, importMappingSchema, type ImportMapping } from "./mapping";
import { checkMapping, mappingWarnings, suggestMapping } from "./suggest";
import { validateImportRows } from "./validate";
import { IMPORT_COLUMNS } from "./columns";

const NOW = new Date("2026-06-30T00:00:00Z"); // "today" for every age check below

// A mapping that reads columns named "Tag", "Breed", "DOB" (ISO dates) plus whatever fields the test adds.
function mappingWith(fields: Record<string, string>, transforms: Partial<ImportMapping["transforms"]> = {}): ImportMapping {
  const base = defaultMapping();
  return {
    ...base,
    fields: { tagId: { source: "Tag" }, breed: { source: "Breed" }, dateOfBirth: { source: "DOB" }, ...Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, { source: v }])) },
    transforms: { ...base.transforms, ...transforms },
  };
}
// One file row. Age columns are 2026-01-01 (180 days old on NOW, a finisher under the default cutoffs).
const rec = (over: Record<string, string> = {}) => ({ Tag: "P1", Breed: "Duroc", DOB: "2026-01-01", ...over });
const kinds = (xs: { kind: string }[]) => xs.map((x) => x.kind);

describe("backward compatibility", () => {
  it("an old mapping (no class fields, no word table) still validates and imports exactly as before", () => {
    const old = { ...defaultMapping(), fields: { ...defaultMapping().fields, sex: { source: "Sex" } } };
    expect(importMappingSchema.safeParse(old).success).toBe(true);
    const { rows, issues } = applyMapping([{ tagId: "A", breed: "x", Sex: "F", dateOfBirth: "2026-01-01" }], old);
    expect(rows[0]).toMatchObject({ tagId: "A", sex: "F", castrated: "" });
    expect(issues).toEqual([[]]);
  });

  it("accepts the three class fields and nothing else new (the schema is still strict)", () => {
    const m = mappingWith({ ageClassification: "A", genderClassification: "G", classification: "C" }, { classValues: { Sucker: "piglet" } });
    expect(importMappingSchema.safeParse(m).success).toBe(true);
    expect(importMappingSchema.safeParse({ ...m, fields: { ...m.fields, madeUp: { source: "x" } } }).success).toBe(false);
  });

  it("does not add the class fields to IMPORT_COLUMNS: they are not stored on a pig", () => {
    expect([...IMPORT_COLUMNS]).not.toContain("classification");
    expect(Object.keys(defaultMapping().fields)).toEqual([...IMPORT_COLUMNS]);
  });
});

describe("a sex class fills in what the file does not say", () => {
  const m = mappingWith({ genderClassification: "Class" });

  it("derives sex from the class when there is no sex column (Sow/Gilt = FEMALE, Boar/Barrow = MALE)", () => {
    const { rows, issues } = applyMapping([rec({ Class: "Sow" }), rec({ Class: "Gilt" }), rec({ Class: "Boar" }), rec({ Class: "Barrow" })], m);
    expect(rows.map((r) => r.sex)).toEqual(["FEMALE", "FEMALE", "MALE", "MALE"]);
    expect(issues.flat()).toEqual([]);
  });

  it("derives castrated too: boar = no, barrow = yes, and nothing for a female", () => {
    const { rows } = applyMapping([rec({ Class: "Boar" }), rec({ Class: "Barrow" }), rec({ Class: "Sow" })], m);
    expect(rows.map((r) => r.castrated)).toEqual(["no", "yes", ""]);
  });

  it("reads plural words and any capitalisation", () => {
    const { rows } = applyMapping([rec({ Class: "BOARS" }), rec({ Class: " sows " })], m);
    expect(rows.map((r) => r.sex)).toEqual(["MALE", "FEMALE"]);
  });

  it("produces rows the validator accepts, with no class anywhere on the pig", () => {
    const mapped = applyMapping([rec({ Class: "Barrow" }), rec({ Tag: "P2", Class: "Sow" })], m);
    const { results, valid } = validateImportRows(mapped.rows, new Map(), mapped.issues);
    expect(results.every((r) => r.ok)).toBe(true);
    expect(valid[0].data).toMatchObject({ sex: "MALE", castrated: true });
    expect(Object.keys(mapped.rows[0]).sort()).toEqual(["breed", "castrated", "dateOfBirth", "fatherTagId", "motherTagId", "notes", "sex", "tagId", "weightKg"]);
  });

  it("uses a sex column as the sex when there is one, and the class only for a blank cell", () => {
    const both = mappingWith({ sex: "Sex", genderClassification: "Class" });
    const { rows } = applyMapping([rec({ Sex: "Female", Class: "Sow" }), rec({ Sex: "", Class: "Boar" })], both);
    expect(rows.map((r) => r.sex)).toEqual(["Female", "MALE"]);
  });

  it("does not overwrite a castrated cell the file does give", () => {
    const both = mappingWith({ castrated: "Cast", genderClassification: "Class" }, { castratedValues: {} });
    const { rows } = applyMapping([rec({ Class: "Boar", Cast: "" }), rec({ Class: "Barrow", Cast: "yes" })], both);
    expect(rows.map((r) => r.castrated)).toEqual(["no", "yes"]);
  });

  it("treats a sow known only from the class column like any sow: her castrated cell may say n/a", () => {
    const c = mappingWith({ castrated: "Cast", genderClassification: "Class" });
    const rows = [rec({ Class: "Sow", Cast: "n/a" }), rec({ Class: "Boar", Cast: "No" }), rec({ Class: "Barrow", Cast: "Yes" })];
    const mapped = applyMapping(rows, c);
    expect(mapped.issues.flat()).toEqual([]);
    expect(mapped.rows.map((r) => r.castrated)).toEqual(["", "no", "yes"]);
    expect(checkMapping(c, rows, ["Tag", "Breed", "DOB", "Cast", "Class"])).toEqual([]);
  });

  it("takes sex from a mixed `classification` column only on the rows that name a sex class", () => {
    const mixed = mappingWith({ sex: "Sex", classification: "Cls" });
    const { rows } = applyMapping([rec({ Sex: "M", Cls: "Grower" }), rec({ Sex: "", Cls: "Gilt" }), rec({ Sex: "", Cls: "Grower" })], mixed);
    expect(rows.map((r) => r.sex)).toEqual(["M", "FEMALE", ""]); // the last pig has no sex anywhere, so validation will say so
  });

  it("reads a farm word through classValues", () => {
    const farm = mappingWith({ genderClassification: "Class" }, { classValues: { Hog: "barrow" } });
    expect(applyMapping([rec({ Class: "Hog" })], farm).rows[0]).toMatchObject({ sex: "MALE", castrated: "yes" });
  });

  it("no longer reports the sex column as missing when a sex class column is mapped, and still does otherwise", () => {
    const withClass = checkMapping(m, [rec({ Class: "Sow" })], ["Tag", "Breed", "DOB", "Class"]);
    expect(withClass).toEqual([]);
    const without = checkMapping(mappingWith({}), [rec()], ["Tag", "Breed", "DOB"]);
    expect(without).toContainEqual({ kind: "missingField", field: "sex" });
  });
});

describe("a class that contradicts the row must be settled by a person", () => {
  const m = mappingWith({ sex: "Sex", genderClassification: "Class" });

  it("flags a sow whose sex says male: the row is rejected, never silently resolved", () => {
    const mapped = applyMapping([rec({ Sex: "Male", Class: "Sow" })], mappingWith({ sex: "Sex", genderClassification: "Class" }, { sexValues: { Male: "MALE" } }));
    expect(mapped.issues[0]).toHaveLength(1);
    expect(mapped.issues[0][0]).toMatchObject({ field: "sex" });
    expect(mapped.issues[0][0].message).toContain("contradicts");
    const { results } = validateImportRows(mapped.rows, new Map(), mapped.issues);
    expect(results[0].ok).toBe(false);
    expect(results[0].errors[0]).toContain("sex:");
  });

  it("flags a boar whose castrated column says yes, and a barrow whose says no", () => {
    const c = mappingWith({ sex: "Sex", castrated: "Cast", genderClassification: "Class" });
    const mapped = applyMapping([rec({ Sex: "M", Cast: "yes", Class: "Boar" }), rec({ Sex: "M", Cast: "no", Class: "Barrow" })], c);
    expect(mapped.issues.map((i) => i.map((x) => x.field))).toEqual([["castrated"], ["castrated"]]);
  });

  it("flags two class columns that disagree about the same pig", () => {
    const c = mappingWith({ sex: "Sex", genderClassification: "Class", classification: "Cls" });
    const mapped = applyMapping([rec({ Sex: "M", Class: "Boar", Cls: "Sow" })], c);
    expect(mapped.issues[0].map((x) => x.field)).toContain("sex");
    expect(mapped.issues[0][0].message).toContain("disagree");
  });

  it("is a blocking problem when most rows contradict (probably the wrong column), a warning when a few do", () => {
    const wrong = [rec({ Sex: "F", Class: "Boar" }), rec({ Sex: "F", Class: "Boar" }), rec({ Sex: "M", Class: "Boar" })];
    expect(kinds(checkMapping(m, wrong, ["Tag", "Breed", "DOB", "Sex", "Class"]))).toContain("classConflict");
    const few = [rec({ Sex: "M", Class: "Boar" }), rec({ Sex: "M", Class: "Boar" }), rec({ Sex: "M", Class: "Boar" }), rec({ Sex: "F", Class: "Boar" })];
    expect(kinds(checkMapping(m, few, ["Tag", "Breed", "DOB", "Sex", "Class"]))).not.toContain("classConflict");
    expect(mappingWarnings(m, few, { now: NOW })).toContainEqual(expect.objectContaining({ kind: "strayClassConflicts", count: 1 }));
  });

  it("is happy when everything agrees", () => {
    const ok = [rec({ Sex: "M", Class: "Boar" }), rec({ Sex: "F", Class: "Gilt" })];
    expect(applyMapping(ok, m).issues.flat()).toEqual([]);
    expect(mappingWarnings(m, ok, { now: NOW })).toEqual([]);
  });
});

describe("class words nobody understands are flagged, like unknown sex words", () => {
  it("blocks when most words are unknown, and lists them", () => {
    const m = mappingWith({ sex: "Sex", classification: "Cls" });
    const rows = [rec({ Sex: "M", Cls: "Sucker" }), rec({ Sex: "M", Cls: "Sucker" }), rec({ Sex: "F", Cls: "Weaner" })];
    const problems = checkMapping(m, rows, ["Tag", "Breed", "DOB", "Sex", "Cls"]);
    expect(problems).toContainEqual({ kind: "unknownClassValues", values: ["Sucker"], rows: 2 });
  });

  it("only warns when a few words are unknown", () => {
    const m = mappingWith({ sex: "Sex", classification: "Cls" });
    const rows = [rec({ Cls: "Weaner" }), rec({ Cls: "Weaner" }), rec({ Cls: "Sow" }), rec({ Cls: "Sucker" })];
    expect(kinds(checkMapping(m, rows, ["Tag", "Breed", "DOB", "Sex", "Cls"]))).not.toContain("unknownClassValues");
    expect(mappingWarnings(m, rows, { now: NOW })).toContainEqual({ kind: "strayClassValues", values: ["Sucker"], rows: 1 });
  });

  it("is settled by classValues: nothing left to flag", () => {
    const m = mappingWith({ sex: "Sex", classification: "Cls" }, { classValues: { sucker: "piglet" } });
    const rows = [rec({ Cls: "Sucker", DOB: "2026-06-10" }), rec({ Cls: "Sucker", DOB: "2026-06-12" })];
    expect(checkMapping(m, rows, ["Tag", "Breed", "DOB", "Sex", "Cls"])).toEqual([]);
    expect(mappingWarnings(m, rows, { now: NOW })).toEqual([]);
  });

  it("treats a word of the wrong family for its column as unknown (a sex word in an age column)", () => {
    const m = mappingWith({ sex: "Sex", ageClassification: "Age" });
    const rows = [rec({ Age: "Sow" }), rec({ Age: "Boar" })];
    expect(checkMapping(m, rows, ["Tag", "Breed", "DOB", "Sex", "Age"])).toContainEqual(expect.objectContaining({ kind: "unknownClassValues" }));
  });

  it("does not reject a pig just because its class word is unknown, when the sex is known another way", () => {
    const m = mappingWith({ sex: "Sex", classification: "Cls" });
    const mapped = applyMapping([rec({ Sex: "F", Cls: "Sucker" })], m);
    expect(mapped.issues).toEqual([[]]);
    expect(validateImportRows(mapped.rows, new Map(), mapped.issues).results[0].ok).toBe(true);
  });

  it("flags a class column that is not in the file (like any other mapped column)", () => {
    const m = mappingWith({ sex: "Sex", classification: "Missing" });
    expect(checkMapping(m, [rec({ Sex: "F" })], ["Tag", "Breed", "DOB", "Sex"])).toContainEqual({ kind: "unknownColumn", field: "classification", source: "Missing" });
  });
});

describe("an age class is a claim, checked against the birth date", () => {
  const m = mappingWith({ sex: "Sex", ageClassification: "Age" });
  const headers = ["Tag", "Breed", "DOB", "Sex", "Age"];

  it("agrees: no warning (29 days = piglet, 90 days = weaner, 180 days = finisher)", () => {
    const rows = [rec({ Age: "Piglet", DOB: "2026-06-01" }), rec({ Age: "Weaners", DOB: "2026-04-01" }), rec({ Age: "FINISHER", DOB: "2026-01-01" })];
    expect(mappingWarnings(m, rows, { now: NOW })).toEqual([]);
  });

  it("disagrees: a non-blocking warning that names the claim and the date, even if every row disagrees", () => {
    const rows = [rec({ Age: "Piglet", DOB: "2026-01-01" }), rec({ Age: "Piglet", DOB: "2025-12-01" })];
    const w = mappingWarnings(m, rows, { now: NOW });
    expect(w).toEqual([expect.objectContaining({ kind: "ageClassMismatch", count: 2 })]);
    expect((w[0] as { example: string }).example).toContain("Piglet");
    expect(checkMapping(m, rows, headers)).toEqual([]); // never blocks
  });

  it("uses the farm's cutoffs, which are farm settings and not part of the mapping", () => {
    const rows = [rec({ Age: "Grower", DOB: "2026-05-01" })]; // 60 days old
    expect(mappingWarnings(m, rows, { now: NOW })).toHaveLength(1); // default cutoffs: 60 days is a weaner
    expect(mappingWarnings(m, rows, { now: NOW, cutoffs: { weanerFrom: 28, growerFrom: 56, finisherFrom: 120 } })).toEqual([]);
  });

  it("skips rows whose birth date cannot be read and rows with no age class", () => {
    const rows = [rec({ Age: "Piglet", DOB: "not a date" }), rec({ Age: "", DOB: "2025-01-01" })];
    expect(mappingWarnings(m, rows, { now: NOW })).toEqual([]);
  });

  it("checks the age rows of a mixed `classification` column and ignores its sex rows", () => {
    const mixed = mappingWith({ sex: "Sex", classification: "Cls" });
    const rows = [rec({ Sex: "F", Cls: "Sow" }), rec({ Sex: "F", Cls: "Piglet", DOB: "2025-01-01" })];
    expect(mappingWarnings(mixed, rows, { now: NOW })).toEqual([expect.objectContaining({ kind: "ageClassMismatch", count: 1 })]);
  });

  it("never writes the class onto the imported pig", () => {
    const { rows } = applyMapping([rec({ Sex: "F", Age: "Weaner" })], m);
    expect(JSON.stringify(rows)).not.toContain("Weaner");
    expect(Object.keys(rows[0])).not.toContain("ageClassification");
  });
});

describe("suggestMapping finds class columns", () => {
  const fieldsOf = (headers: string[], rows: Record<string, string>[]) => suggestMapping(headers, rows, { now: NOW }).mapping.fields;
  const sexAndDob = (extra: Record<string, string>) => ({ Tag: "P1", Sex: "Sow", DOB: "2026-01-01", ...extra });

  it("recognises the header names farms use", () => {
    const cases: [string, string][] = [
      ["Age Class", "ageClassification"], ["Age Group", "ageClassification"], ["Growth Stage", "ageClassification"], ["Stage", "ageClassification"],
      ["Sex Class", "genderClassification"], ["Gender Classification", "genderClassification"],
      ["Class", "classification"], ["Classification", "classification"], ["Category", "classification"], ["Pig Type", "classification"],
    ];
    for (const [header, field] of cases) {
      const f = fieldsOf(["Tag", "Sex", "DOB", header], [sexAndDob({ [header]: "x" })]);
      expect(f[field as keyof typeof f]?.source, header).toBe(header);
    }
  });

  it("lets the values decide when every value is a built-in class word", () => {
    const rows = [sexAndDob({ Class: "Piglet" }), sexAndDob({ Class: "Weaners" })];
    expect(fieldsOf(["Tag", "Sex", "DOB", "Class"], rows).ageClassification?.source).toBe("Class");
    const mixed = [sexAndDob({ Class: "Piglet" }), sexAndDob({ Class: "Boar" })];
    expect(fieldsOf(["Tag", "Sex", "DOB", "Class"], mixed).classification?.source).toBe("Class");
    const sexes = [sexAndDob({ Class: "Sow" }), sexAndDob({ Class: "Boar" })];
    expect(fieldsOf(["Tag", "Sex", "DOB", "Class"], sexes).genderClassification?.source).toBe("Class");
  });

  it("keeps the header's reading when the column holds farm words, and says the words are unknown", () => {
    const rows = [sexAndDob({ Class: "Sucker" }), sexAndDob({ Class: "Sucker" }), sexAndDob({ Class: "Porker" })];
    const s = suggestMapping(["Tag", "Sex", "DOB", "Class"], rows, { now: NOW });
    expect(s.mapping.fields.classification?.source).toBe("Class");
    expect(s.unresolved).toContainEqual({ kind: "unknownClassValues", values: ["Sucker", "Porker"], rows: 3 });
  });

  it("finds a class column under an unfamiliar header by its values", () => {
    const ages = [sexAndDob({ "Pig Bracket": "Piglet" }), sexAndDob({ "Pig Bracket": "Grower" })];
    expect(fieldsOf(["Tag", "Sex", "DOB", "Pig Bracket"], ages).ageClassification?.source).toBe("Pig Bracket");
    const mixed = [sexAndDob({ "Pig Bracket": "Piglet" }), sexAndDob({ "Pig Bracket": "Gilt" })];
    expect(fieldsOf(["Tag", "Sex", "DOB", "Pig Bracket"], mixed).classification?.source).toBe("Pig Bracket");
  });

  it("AMBIGUOUS CASE: sex words under an unfamiliar header are a second column only when a sex column exists", () => {
    const rows = [{ Tag: "P1", "Pig Bracket": "Sow", DOB: "2026-01-01" }, { Tag: "P2", "Pig Bracket": "Boar", DOB: "2026-01-01" }];
    const alone = suggestMapping(["Tag", "Pig Bracket", "DOB"], rows, { now: NOW });
    expect(alone.mapping.fields.genderClassification).toBeUndefined(); // left for the person, exactly as before
    expect(alone.mapping.fields.sex?.source).toBeNull();
    const second = fieldsOf(["Tag", "Sex", "Pig Bracket", "DOB"], rows.map((r) => ({ ...r, Sex: "Female" })));
    expect(second.sex?.source).toBe("Sex");
    expect(second.genderClassification?.source).toBe("Pig Bracket");
  });

  it("still maps a Sex column of Sow/Boar words to sex, and adds no class field", () => {
    const rows = [{ Tag: "P1", Sex: "Sow" }, { Tag: "P2", Sex: "Boar" }, { Tag: "P3", Sex: "Gilt" }];
    const f = fieldsOf(["Tag", "Sex"], rows);
    expect(f.sex?.source).toBe("Sex");
    expect(Object.keys(f)).toEqual([...IMPORT_COLUMNS]); // exactly the keys it always returned
  });

  it("does not take a half-empty or one-off column for a class column", () => {
    const rows = [sexAndDob({ Extra: "Sow" }), sexAndDob({ Extra: "" }), sexAndDob({ Extra: "" }), sexAndDob({ Extra: "" })];
    expect(fieldsOf(["Tag", "Sex", "DOB", "Extra"], rows).classification?.source).toBeUndefined();
  });

  it("never claims a human confirmation", () => {
    const m = suggestMapping(["Tag", "Sex", "DOB", "Class"], [sexAndDob({ Class: "Sow" })], { now: NOW }).mapping;
    expect(m.transforms.dateFormatConfirmed).toBe(false);
    expect(m.transforms.numberFormatConfirmed).toBe(false);
  });
});
