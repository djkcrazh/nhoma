import { describe, expect, it } from "vitest";
import { pigCreateSchema, pigUpdateSchema } from "./pig";

const base = { breed: "Duroc", sex: "MALE", dateOfBirth: "2024-01-01" };

describe("tag ID", () => {
  it("accepts the 14-character composed tag, a future 16-character one, and up to 128", () => {
    for (const tagId of ["C100-A100-B100", "C1000-A1000-B1000", "A".repeat(128)])
      expect(pigCreateSchema.safeParse({ ...base, tagId }).success).toBe(true);
  });

  it("refuses more than 128 characters with a clear message", () => {
    const r = pigCreateSchema.safeParse({ ...base, tagId: "A".repeat(129) });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0].message).toBe("Tag ID can be at most 128 characters");
    expect(pigUpdateSchema.safeParse({ tagId: "A".repeat(129) }).success).toBe(false);
    expect(pigUpdateSchema.safeParse({ tagId: "A".repeat(128) }).success).toBe(true);
  });
});

describe("pig name", () => {
  it("is free text: a scheme name or anything else", () => {
    for (const name of ["A100", "Bella", "Big Red 2", "Ama's sow"])
      expect(pigCreateSchema.safeParse({ ...base, tagId: "T-1", name }).success).toBe(true);
  });

  it("keeps the case it was typed in", () => {
    const r = pigCreateSchema.safeParse({ ...base, tagId: "T-1", name: "  Bella " });
    expect(r.success && r.data.name).toBe("Bella");
  });

  it("refuses invisible or control characters", () => {
    const r = pigCreateSchema.safeParse({ ...base, tagId: "T-1", name: "Ros\u200Bie" });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0].message).toBe("A name cannot contain invisible or control characters");
    expect(pigCreateSchema.safeParse({ ...base, tagId: "T-1", name: "Rosé" }).success).toBe(true);
  });

  it("is capped at 64 characters", () => {
    expect(pigCreateSchema.safeParse({ ...base, tagId: "T-1", name: "x".repeat(64) }).success).toBe(true);
    expect(pigCreateSchema.safeParse({ ...base, tagId: "T-1", name: "x".repeat(65) }).success).toBe(false);
  });

  it("a blank name or tag counts as not given", () => {
    const r = pigCreateSchema.safeParse({ ...base, tagId: "T-1", name: "   " });
    expect(r.success && r.data.name).toBeUndefined();
  });
});

describe("a pig needs a tag or a name", () => {
  it("refuses neither, with the existing message", () => {
    const r = pigCreateSchema.safeParse({ ...base });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`)).toContain("tagId: Tag ID is required");
    expect(pigCreateSchema.safeParse({ ...base, tagId: "  ", name: "" }).success).toBe(false);
  });

  it("accepts a name alone, or a tag alone", () => {
    expect(pigCreateSchema.safeParse({ ...base, name: "Bella" }).success).toBe(true);
    expect(pigCreateSchema.safeParse({ ...base, tagId: "T-1" }).success).toBe(true);
  });

  it("an update can clear one with null (the service keeps at least one)", () => {
    const r = pigUpdateSchema.safeParse({ tagId: "", name: "Bella" });
    expect(r.success && r.data.tagId).toBeNull();
    expect(pigUpdateSchema.safeParse({ name: null }).success).toBe(true);
  });
});
