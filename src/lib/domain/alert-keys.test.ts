import { describe, expect, it } from "vitest";
import { alertDedupeKey, isoWeekKey } from "./alert-keys";

const at = (s: string) => new Date(`${s}T10:00:00Z`);

describe("isoWeekKey", () => {
  it("numbers weeks the ISO way, across year ends", () => {
    expect(isoWeekKey(at("2026-12-29"))).toBe("2026-W53"); // 2026 has 53 weeks
    expect(isoWeekKey(at("2027-01-01"))).toBe("2026-W53"); // Friday, still last year's week
    expect(isoWeekKey(at("2027-01-04"))).toBe("2027-W01"); // Monday
    expect(isoWeekKey(at("2021-01-03"))).toBe("2020-W53"); // Sunday
    expect(isoWeekKey(at("2024-12-30"))).toBe("2025-W01"); // Monday of 2025's week 1
    expect(isoWeekKey(at("2026-01-05"))).toBe("2026-W02");
  });
  it("is the same for every day of a week, Monday to Sunday", () => {
    const keys = ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20"].map((d) => isoWeekKey(at(d)));
    expect(new Set(keys).size).toBe(1);
    expect(isoWeekKey(at("2026-12-21"))).not.toBe(keys[0]);
  });
});

describe("alertDedupeKey", () => {
  const base = { pigId: "p", breedingId: "b1" };
  it("keeps one overdue alert per breeding, whatever the day", () => {
    const k = (d: string) => alertDedupeKey({ ...base, type: "OVERDUE_PREGNANCY", severity: "critical", now: at(d) });
    expect(k("2026-12-29")).toBe(k("2026-12-30"));
    expect(k("2026-12-29")).toBe("OVERDUE_PREGNANCY:b1");
    expect(alertDedupeKey({ ...base, breedingId: "b2", type: "OVERDUE_PREGNANCY", severity: "critical", now: at("2026-12-29") })).not.toBe(k("2026-12-29"));
  });
  it("keeps one 'ending soon' alert per breeding across the week boundary", () => {
    const k = (d: string) => alertDedupeKey({ ...base, type: "PREGNANCY_ENDING_SOON", severity: "warning", now: at(d) });
    expect(k("2026-12-27")).toBe(k("2026-12-28"));
  });
  it("other warnings: one per ISO week", () => {
    const k = (d: string) => alertDedupeKey({ ...base, type: "STALE_WEIGHT", severity: "warning", now: at(d) });
    expect(k("2026-12-28")).toBe(k("2026-12-29")); // same week (Mon, Tue)
    expect(k("2026-12-27")).not.toBe(k("2026-12-28")); // Sunday then Monday
    expect(k("2026-12-29")).toBe("STALE_WEIGHT:p:2026-W53");
  });
  it("another critical type would be daily", () => {
    const k = (d: string) => alertDedupeKey({ ...base, breedingId: null, type: "X", severity: "critical", now: at(d) });
    expect(k("2026-12-29")).not.toBe(k("2026-12-30"));
  });
});
