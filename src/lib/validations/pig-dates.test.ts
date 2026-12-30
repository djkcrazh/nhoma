import { describe, expect, it } from "vitest";
import { pigCreateSchema, pigUpdateSchema, weightCreateSchema } from "./pig";

const base = { tagId: "A-1", breed: "Duroc", sex: "MALE" };
const err = (r: { success: boolean; error?: { issues: { message: string }[] } }) => r.error?.issues.map((i) => i.message).join("; ");

describe("pig dates", () => {
  it("null, empty and 1970 dates are refused (z.coerce.date alone turned null into 1970)", () => {
    for (const dateOfBirth of [null, "", undefined, "nope"]) expect(pigCreateSchema.safeParse({ ...base, dateOfBirth }).success).toBe(false);
    expect(err(pigCreateSchema.safeParse({ ...base, dateOfBirth: "1970-01-01" }))).toMatch(/1990/);
    expect(pigUpdateSchema.safeParse({ dateOfBirth: null }).success).toBe(false);
    expect(pigUpdateSchema.safeParse({ dateOfBirth: "" }).success).toBe(false);
  });
  it("the future is refused, a day of slack is allowed", () => {
    expect(err(pigCreateSchema.safeParse({ ...base, dateOfBirth: new Date(Date.now() + 5 * 86_400_000) }))).toMatch(/future/);
    expect(pigCreateSchema.safeParse({ ...base, dateOfBirth: new Date(Date.now() + 20 * 3_600_000) }).success).toBe(true);
  });
  it("a date becomes a calendar day (midnight UTC)", () => {
    const r = pigCreateSchema.parse({ ...base, dateOfBirth: "2026-12-01T15:30:00Z" });
    expect(r.dateOfBirth.toISOString()).toBe("2026-12-01T00:00:00.000Z");
  });
  it("update: absent date is fine, empty parents become null", () => {
    expect(pigUpdateSchema.parse({ motherId: "", fatherId: "x" })).toEqual({ motherId: null, fatherId: "x" });
    expect(pigUpdateSchema.parse({})).toEqual({});
  });
});

describe("weights", () => {
  it("rejects <= 0, 0.004, text; accepts normal weights", () => {
    for (const weightKg of [0, -1, 0.004, "abc", null]) expect(weightCreateSchema.safeParse({ pigId: "x", weightKg }).success).toBe(false);
    expect(weightCreateSchema.parse({ pigId: "x", weightKg: "32.5" }).weightKg).toBe(32.5);
  });
  it("the first weight of a new pig is optional and validated the same way", () => {
    expect(pigCreateSchema.safeParse({ ...base, dateOfBirth: "2026-01-01", weightKg: "" }).success).toBe(true);
    expect(pigCreateSchema.safeParse({ ...base, dateOfBirth: "2026-01-01", weightKg: 0.004 }).success).toBe(false);
  });
});
