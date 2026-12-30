import { describe, expect, it } from "vitest";
import { breedingCreateSchema, farrowSchema } from "./pig";
import { settingsUpdateSchema } from "./user";

const farrow = { breedingId: "b", farrowedAt: "2026-12-20", bornAlive: 8, stillborn: 1 };

describe("farrowSchema", () => {
  it("accepts a normal litter, and all stillborn", () => {
    expect(farrowSchema.safeParse(farrow).success).toBe(true);
    expect(farrowSchema.safeParse({ ...farrow, bornAlive: 0, stillborn: 3 }).success).toBe(true);
    expect(farrowSchema.safeParse({ ...farrow, stillborn: undefined }).success).toBe(true);
  });
  it("refuses an empty litter, negatives, fractions and absurd counts", () => {
    for (const bad of [
      { bornAlive: 0, stillborn: 0 },
      { bornAlive: -1 },
      { stillborn: -1 },
      { bornAlive: 2.5 },
      { bornAlive: 41 },
      { stillborn: 41 },
      { bornAlive: "x" },
    ])
      expect(farrowSchema.safeParse({ ...farrow, ...bad }).success, JSON.stringify(bad)).toBe(false);
  });
  it("does not refuse a date for being 'future' (the service allows a day of time-zone slack)", () => {
    expect(farrowSchema.safeParse({ ...farrow, farrowedAt: "2026-12-30" }).success).toBe(true);
  });
});

describe("breedingCreateSchema", () => {
  it("takes both override reasons, trimmed", () => {
    const r = breedingCreateSchema.parse({ sowId: "s", crossingDate: "2026-12-01", overrideReason: " a ", eligibilityOverrideReason: " young but needed " });
    expect(r.overrideReason).toBe("a");
    expect(r.eligibilityOverrideReason).toBe("young but needed");
  });
  it("caps the eligibility reason", () => {
    expect(breedingCreateSchema.safeParse({ sowId: "s", crossingDate: "2026-12-01", eligibilityOverrideReason: "a".repeat(501) }).success).toBe(false);
  });
});

describe("settingsUpdateSchema gestationDays", () => {
  const base = {
    marketMinWeightKg: 100, marketMinAgeDays: 165, breedingMinAgeDaysFemale: 240, breedingMinWeightKgFemale: 120,
    pigletMaxAgeDays: 56, staleWeightDays: 30, overdueGraceDays: 3,
  };
  it("accepts 100 to 130 whole days", () => {
    for (const g of [100, 114, "120", 130]) expect(settingsUpdateSchema.safeParse({ ...base, gestationDays: g }).success).toBe(true);
  });
  it("refuses everything else", () => {
    for (const g of [99, 131, 114.5, 0, -1, "abc", null, undefined]) expect(settingsUpdateSchema.safeParse({ ...base, gestationDays: g }).success, String(g)).toBe(false);
  });
});
