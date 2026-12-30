import { describe, expect, it } from "vitest";
import {
  addDays, daysBetween, formatDay, isFutureDay, localDateInputValue, parseDateOnly, toDateInput, utcMidnight,
} from "./dates";

describe("calendar dates", () => {
  it("parses a date-only string to midnight UTC and rejects impossible days", () => {
    expect(parseDateOnly("2026-12-29")?.toISOString()).toBe("2026-12-29T00:00:00.000Z");
    expect(parseDateOnly("2026-02-31")).toBeNull();
    expect(parseDateOnly("2026-13-01")).toBeNull();
    expect(parseDateOnly("29/12/2026")).toBeNull();
    expect(parseDateOnly("2026-12-29T10:00:00Z")).toBeNull();
  });

  it("utcMidnight and toDateInput use the UTC day, so a stored day never shifts", () => {
    const stored = new Date("2026-12-01T00:00:00.000Z");
    expect(toDateInput(stored)).toBe("2026-12-01");
    expect(utcMidnight(new Date("2026-12-01T23:59:59.999Z")).toISOString()).toBe("2026-12-01T00:00:00.000Z");
  });

  it("formatDay shows the entered day whatever the viewer's zone", () => {
    const stored = new Date("2026-12-01T00:00:00.000Z");
    const saved = process.env.TZ;
    for (const tz of ["America/Belize", "Pacific/Auckland", "UTC"]) {
      process.env.TZ = tz;
      expect(formatDay(stored, { day: "numeric", month: "numeric", year: "numeric" }, "en-US")).toBe("12/1/2026");
    }
    process.env.TZ = saved;
  });

  it("localDateInputValue reads the local clock, not UTC", () => {
    // 2026-12-29 02:00 UTC is still the 28th at UTC-6; build it from LOCAL parts so the test is zone-independent.
    const d = new Date(2026, 11, 28, 20, 30);
    expect(localDateInputValue(d)).toBe("2026-12-28");
  });

  it("daysBetween and addDays count whole calendar days", () => {
    const a = parseDateOnly("2026-01-01")!;
    expect(daysBetween(a, parseDateOnly("2026-01-02")!)).toBe(1);
    expect(daysBetween(a, new Date("2026-01-01T23:00:00Z"))).toBe(0);
    expect(daysBetween(parseDateOnly("2026-01-02")!, a)).toBe(-1);
    expect(toDateInput(addDays(a, 114))).toBe("2026-04-25");
  });

  it("isFutureDay allows one day of slack for the server being in another zone", () => {
    const now = new Date("2026-12-29T01:00:00Z");
    expect(isFutureDay(parseDateOnly("2026-12-29")!, now)).toBe(false);
    expect(isFutureDay(parseDateOnly("2026-12-30")!, now)).toBe(false);
    expect(isFutureDay(parseDateOnly("2026-12-31")!, now)).toBe(true);
    expect(isFutureDay(parseDateOnly("2026-12-30")!, now, 0)).toBe(true);
  });
});
