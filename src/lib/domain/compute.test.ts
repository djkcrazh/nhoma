import { describe, expect, it } from "vitest";
import {
  ageLabel,
  breedingShortfall,
  computeWarnings,
  gestation,
  isBreedingEligible,
  isMarketReady,
  isReadyForMarket,
  resolveStatus,
} from "./compute";
import { DEFAULT_SETTINGS, DomainPig, FarmSettings, PigStatus } from "./types";

const NOW = new Date("2026-12-29T12:00:00Z");
const day = (n: number) => new Date(NOW.getTime() - n * 86_400_000);

function pig(over: Partial<DomainPig> = {}): DomainPig {
  return {
    id: "p1",
    sex: "FEMALE",
    dateOfBirth: day(100),
    status: "HEALTHY",
    readyForCrossing: false,
    breedingStock: false,
    castrated: null,
    soldAt: null,
    diedAt: null,
    currentWeightKg: 50,
    lastWeighedAt: day(1),
    motherId: "m",
    fatherId: "f",
    activeBreeding: null,
    ...over,
  };
}

describe("ageLabel", () => {
  const label = (days: number) => ageLabel(day(days), NOW);
  it("reads exactly 365 days as 1y, not 0y 11mo", () => {
    expect(label(364)).toBe("11mo 4w");
    expect(label(365)).toBe("1y");
    expect(label(366)).toBe("1y");
    expect(label(730)).toBe("2y");
  });
  it("keeps the short forms", () => {
    expect(label(3)).toBe("3d");
    expect(label(14)).toBe("2w");
    expect(label(400)).toBe("1y 1mo");
  });
});

describe("breedingShortfall", () => {
  const s = DEFAULT_SETTINGS; // 240 days, 120 kg
  it("is null when old and heavy enough", () => {
    expect(breedingShortfall(pig({ dateOfBirth: day(300), currentWeightKg: 130 }), s, NOW)).toBeNull();
    // exactly on the thresholds counts as eligible
    expect(breedingShortfall(pig({ dateOfBirth: day(240), currentWeightKg: 120 }), s, NOW)).toBeNull();
  });
  it("reports too young, too light, or both, with the numbers", () => {
    expect(breedingShortfall(pig({ dateOfBirth: day(120), currentWeightKg: 130 }), s, NOW)).toEqual({
      tooYoung: true, tooLight: false, ageDays: 120, weightKg: 130,
    });
    expect(breedingShortfall(pig({ dateOfBirth: day(300), currentWeightKg: 90 }), s, NOW)).toMatchObject({
      tooYoung: false, tooLight: true, weightKg: 90,
    });
    expect(breedingShortfall(pig({ dateOfBirth: day(100), currentWeightKg: 50 }), s, NOW)).toMatchObject({
      tooYoung: true, tooLight: true,
    });
  });
  it("counts a sow that was never weighed as too light", () => {
    expect(breedingShortfall(pig({ dateOfBirth: day(300), currentWeightKg: null }), s, NOW)).toMatchObject({
      tooYoung: false, tooLight: true, weightKg: null,
    });
  });
  it("measures age AT the given date", () => {
    const p = pig({ dateOfBirth: day(250), currentWeightKg: 130 });
    expect(breedingShortfall(p, s, NOW)).toBeNull();
    expect(breedingShortfall(p, s, day(20))).toMatchObject({ tooYoung: true, ageDays: 230 });
  });
  it("is null for a male (the thresholds are for sows)", () => {
    expect(breedingShortfall(pig({ sex: "MALE", dateOfBirth: day(10), currentWeightKg: null }), s, NOW)).toBeNull();
  });
  it("isBreedingEligible keeps its behaviour", () => {
    const ok = pig({ dateOfBirth: day(300), currentWeightKg: 130 });
    expect(isBreedingEligible(ok, s, NOW)).toBe(true);
    expect(isBreedingEligible({ ...ok, sex: "MALE" }, s, NOW)).toBe(false);
    expect(isBreedingEligible({ ...ok, soldAt: day(1) }, s, NOW)).toBe(false);
    expect(isBreedingEligible({ ...ok, diedAt: day(1) }, s, NOW)).toBe(false);
    expect(isBreedingEligible({ ...ok, activeBreeding: { crossingDate: day(5) } }, s, NOW)).toBe(false);
    expect(isBreedingEligible({ ...ok, currentWeightKg: null }, s, NOW)).toBe(false);
    expect(isBreedingEligible({ ...ok, currentWeightKg: 119.9 }, s, NOW)).toBe(false);
    expect(isBreedingEligible({ ...ok, dateOfBirth: day(239) }, s, NOW)).toBe(false);
  });
});

describe("resolveStatus", () => {
  // Every status has some input that produces it: an unreachable status is a bug class.
  const reachable: Record<PigStatus, DomainPig> = {
    DEAD: pig({ diedAt: day(1) }),
    SOLD: pig({ soldAt: day(1) }),
    INACTIVE: pig({ status: "INACTIVE" }),
    PREGNANT: pig({ activeBreeding: { crossingDate: day(30) } }),
    READY_TO_FARROW: pig({ activeBreeding: { crossingDate: day(114) } }),
    READY_FOR_CROSSING: pig({ dateOfBirth: day(300), currentWeightKg: 130 }),
    READY_FOR_MARKET: pig({ sex: "MALE", dateOfBirth: day(200), currentWeightKg: 110 }),
    PIGLET: pig({ dateOfBirth: day(20), currentWeightKg: 6 }),
    HEALTHY: pig({ dateOfBirth: day(100), currentWeightKg: 50 }),
  };
  for (const [status, p] of Object.entries(reachable))
    it(`can produce ${status}`, () => expect(resolveStatus(p, DEFAULT_SETTINGS, NOW)).toBe(status));

  it("an eligible sow that also meets the market thresholds shows READY_FOR_CROSSING", () => {
    const sow = pig({ dateOfBirth: day(300), currentWeightKg: 130 });
    expect(resolveStatus(sow, DEFAULT_SETTINGS, NOW)).toBe("READY_FOR_CROSSING");
  });
  it("a flagged sow shows READY_FOR_CROSSING even below the breeding thresholds and above market", () => {
    const sow = pig({ dateOfBirth: day(200), currentWeightKg: 110, readyForCrossing: true });
    expect(resolveStatus(sow, DEFAULT_SETTINGS, NOW)).toBe("READY_FOR_CROSSING");
  });
  it("a market-ready sow that is NOT breeding-eligible still goes to market", () => {
    const sow = pig({ dateOfBirth: day(200), currentWeightKg: 110 });
    expect(resolveStatus(sow, DEFAULT_SETTINGS, NOW)).toBe("READY_FOR_MARKET");
  });
  it("breeding stock is never READY_FOR_MARKET", () => {
    const boar = pig({ sex: "MALE", dateOfBirth: day(200), currentWeightKg: 110, breedingStock: true });
    expect(resolveStatus(boar, DEFAULT_SETTINGS, NOW)).toBe("HEALTHY");
  });
  it("pregnancy beats everything but the terminal states", () => {
    const sow = pig({ dateOfBirth: day(300), currentWeightKg: 130, activeBreeding: { crossingDate: day(10) } });
    expect(resolveStatus(sow, DEFAULT_SETTINGS, NOW)).toBe("PREGNANT");
    expect(resolveStatus({ ...sow, soldAt: day(1) }, DEFAULT_SETTINGS, NOW)).toBe("SOLD");
  });
});

describe("computeWarnings consistency with resolveStatus", () => {
  const types = (p: DomainPig) => computeWarnings(p, DEFAULT_SETTINGS, NOW).map((w) => w.type);
  it("an eligible and market-ready sow gets BREEDING_READY only", () => {
    const t = types(pig({ dateOfBirth: day(300), currentWeightKg: 130 }));
    expect(t).toContain("BREEDING_READY");
    expect(t).not.toContain("MARKET_READY");
  });
  it("a market-ready pig that cannot breed gets MARKET_READY only", () => {
    const t = types(pig({ sex: "MALE", dateOfBirth: day(200), currentWeightKg: 110 }));
    expect(t).toContain("MARKET_READY");
    expect(t).not.toContain("BREEDING_READY");
  });
  it("a pregnant sow is not nagged to go to market", () => {
    const t = types(pig({ dateOfBirth: day(300), currentWeightKg: 130, activeBreeding: { crossingDate: day(30) } }));
    expect(t).not.toContain("MARKET_READY");
    expect(t).not.toContain("BREEDING_READY");
  });
  it("never both for any combination of age, weight and sex", () => {
    for (const sex of ["MALE", "FEMALE"] as const)
      for (const age of [50, 170, 250, 400])
        for (const kg of [null, 60, 105, 125])
          for (const flag of [false, true]) {
            const t = types(pig({ sex, dateOfBirth: day(age), currentWeightKg: kg, readyForCrossing: flag }));
            expect(t.includes("MARKET_READY") && t.includes("BREEDING_READY")).toBe(false);
          }
  });
});

describe("isReadyForMarket: the one predicate behind the table, profile, export, dashboard and alert", () => {
  // [name, pig, expected]. isMarketReady alone (weight and age) is true for every row but the piglet.
  const rows: [string, DomainPig, boolean][] = [
    ["a heavy sow that is NOT eligible (too young)", pig({ dateOfBirth: day(200), currentWeightKg: 110 }), true],
    ["a heavy boar", pig({ sex: "MALE", dateOfBirth: day(200), currentWeightKg: 110 }), true],
    ["an eligible, market-weight sow (she is READY_FOR_CROSSING)", pig({ dateOfBirth: day(300), currentWeightKg: 130 }), false],
    ["a market-weight sow flagged ready for crossing", pig({ dateOfBirth: day(200), currentWeightKg: 110, readyForCrossing: true }), false],
    ["breeding stock", pig({ sex: "MALE", dateOfBirth: day(200), currentWeightKg: 110, breedingStock: true }), false],
    ["a pregnant sow", pig({ dateOfBirth: day(200), currentWeightKg: 110, activeBreeding: { crossingDate: day(30) } }), false],
    ["a piglet", pig({ dateOfBirth: day(20), currentWeightKg: 6 }), false],
    ["an inactive pig at market weight", pig({ sex: "MALE", dateOfBirth: day(200), currentWeightKg: 110, status: "INACTIVE" }), false],
    ["a sold pig at market weight", pig({ sex: "MALE", dateOfBirth: day(200), currentWeightKg: 110, soldAt: day(1) }), false],
    ["a pig that was never weighed", pig({ sex: "MALE", dateOfBirth: day(200), currentWeightKg: null }), false],
  ];
  for (const [name, p, expected] of rows)
    it(`${name}: ${expected}`, () => {
      expect(isReadyForMarket(p, DEFAULT_SETTINGS, NOW)).toBe(expected);
      // the same answer as the status and as the alert
      expect(resolveStatus(p, DEFAULT_SETTINGS, NOW) === "READY_FOR_MARKET").toBe(expected);
      expect(computeWarnings(p, DEFAULT_SETTINGS, NOW).some((w) => w.type === "MARKET_READY")).toBe(expected);
    });
  it("the old test (weight and age only) is wrong for an eligible sow: that is the bug", () => {
    const sow = pig({ dateOfBirth: day(300), currentWeightKg: 130 });
    expect(isMarketReady(sow, DEFAULT_SETTINGS, NOW) && !sow.breedingStock).toBe(true);
    expect(isReadyForMarket(sow, DEFAULT_SETTINGS, NOW)).toBe(false);
  });
});

describe("gestation follows the setting", () => {
  const crossed = new Date("2026-09-01T00:00:00Z");
  const withDays = (gestationDays: number): FarmSettings => ({ ...DEFAULT_SETTINGS, gestationDays });
  it("moves the expected farrowing date", () => {
    expect(gestation(crossed, withDays(114), NOW).expectedFarrowingDate.toISOString().slice(0, 10)).toBe("2026-12-24");
    expect(gestation(crossed, withDays(120), NOW).expectedFarrowingDate.toISOString().slice(0, 10)).toBe("2026-12-30");
  });
  it("moves the overdue boundary (grace 3 days)", () => {
    // 119 days after the crossing
    const now = new Date(crossed.getTime() + 119 * 86_400_000);
    expect(gestation(crossed, withDays(114), now)).toMatchObject({ overdueDays: 5, isOverdue: true });
    expect(gestation(crossed, withDays(118), now)).toMatchObject({ overdueDays: 1, isOverdue: false });
    expect(gestation(crossed, withDays(120), now)).toMatchObject({ overdueDays: 0, daysRemaining: 1 });
  });
  it("moves READY_TO_FARROW", () => {
    const sow = pig({ activeBreeding: { crossingDate: day(114) } });
    expect(resolveStatus(sow, withDays(114), NOW)).toBe("READY_TO_FARROW");
    expect(resolveStatus(sow, withDays(120), NOW)).toBe("PREGNANT");
  });
  it("the overdue warning follows the setting", () => {
    const sow = pig({ activeBreeding: { crossingDate: day(119) } });
    const w = (g: number) => computeWarnings(sow, withDays(g), NOW).map((x) => x.type);
    expect(w(114)).toContain("OVERDUE_PREGNANCY");
    expect(w(130)).not.toContain("OVERDUE_PREGNANCY");
  });
});
