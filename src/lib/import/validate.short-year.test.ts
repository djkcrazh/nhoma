// =============================================================================
// validate.short-year.test.ts: two-digit-year dates (dd/MM/yy, MM/dd/yy, dd-MMM-yy) end to end.
//
// parseDate reads "yy" as 20yy. That is only safe because a wrong guess lands in the future
// ("99" -> 2099) and the per-pig schema (src/lib/validations/pig.ts, `dateNotFuture`) refuses
// future dates. These tests pin that guarantee through the real import path:
//   applyMapping (mapping.ts) -> validateImportRows (validate.ts) -> pigCreateSchema
// and the in-file "parent is older than its offspring" rule on short-year dates.
//
// "Today" is Date.now() (no clock injection), so the tests freeze it with fake timers.
// The parsed date is "yyyy-MM-dd", which JavaScript reads as UTC midnight whatever the server
// timezone is, so "today" means today in UTC (the same as Ghana, UTC+0).
//   Run just this file:  npx vitest run src/lib/import/validate.short-year.test.ts
// =============================================================================

import { afterEach, describe, expect, it, vi } from "vitest";
import { applyMapping, defaultMapping, type DateFormat, type ImportMapping } from "./mapping";
import { validateImportRows, type ExistingPig } from "./validate";

const FUTURE = "dateOfBirth: Date cannot be in the future";

const mappingFor = (dateFormat: DateFormat): ImportMapping => ({
  ...defaultMapping(),
  transforms: { ...defaultMapping().transforms, dateFormat, dateFormatConfirmed: true },
});

type Rec = Record<string, string>;
const pig = (over: Rec = {}): Rec => ({ tagId: "PIG-1", breed: "Large White", sex: "FEMALE", dateOfBirth: "", ...over });

/** Run records through the real import path: translate cells, then validate. */
const importRecords = (records: Rec[], dateFormat: DateFormat, existing = new Map<string, ExistingPig>()) => {
  const mapped = applyMapping(records, mappingFor(dateFormat));
  return { mapped, ...validateImportRows(mapped.rows, existing, mapped.issues) };
};

const errorsOf = (dob: string, dateFormat: DateFormat) => importRecords([pig({ dateOfBirth: dob })], dateFormat).results[0].errors;

const freezeAt = (iso: string) => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(iso));
};

afterEach(() => {
  vi.useRealTimers();
});

describe("two-digit years that land in the future are rejected", () => {
  it("dd/MM/yy 01/01/99 is read as 2099 and refused", () => {
    freezeAt("2026-12-26T12:00:00Z");
    const { mapped, results } = importRecords([pig({ dateOfBirth: "01/01/99" })], "dd/MM/yy");
    expect(mapped.rows[0].dateOfBirth).toBe("2099-01-01");
    expect(results[0].ok).toBe(false);
    expect(results[0].errors).toContain(FUTURE);
  });

  it("MM/dd/yy 12/31/99 is refused", () => {
    freezeAt("2026-12-26T12:00:00Z");
    expect(errorsOf("12/31/99", "MM/dd/yy")).toContain(FUTURE);
  });

  it("dd-MMM-yy 01-Jan-99 is read as 2099 and refused", () => {
    freezeAt("2026-12-26T12:00:00Z");
    const { mapped, results } = importRecords([pig({ dateOfBirth: "01-Jan-99" })], "dd-MMM-yy");
    expect(mapped.rows[0].dateOfBirth).toBe("2099-01-01");
    expect(results[0].errors).toContain(FUTURE);
  });

  it("next year's two-digit year (27 in 2026) is refused", () => {
    freezeAt("2026-12-26T12:00:00Z");
    expect(errorsOf("01/01/27", "dd/MM/yy")).toContain(FUTURE);
    expect(errorsOf("01-Jan-27", "dd-MMM-yy")).toContain(FUTURE);
  });

  it("a refused parent sinks its in-file offspring", () => {
    freezeAt("2026-12-26T12:00:00Z");
    const { results, valid } = importRecords(
      [
        pig({ tagId: "SOW", dateOfBirth: "01/01/99" }),
        pig({ tagId: "PIGLET", dateOfBirth: "01/06/26", motherTagId: "SOW" }),
      ],
      "dd/MM/yy",
    );
    expect(results[0].errors).toContain(FUTURE);
    // The piglet fails in pass A already: a mother "born" in 2099 is not older than it.
    expect(results[1].errors).toContain('Mother "SOW" (born 2099-01-01) must be born before this pig (born 2026-06-01)');
    expect(valid).toEqual([]);
  });
});

describe("two-digit years in the past are accepted", () => {
  it("a date earlier this year is accepted in each short-year format", () => {
    freezeAt("2026-12-26T12:00:00Z");
    for (const [dob, fmt, iso] of [
      ["15/03/26", "dd/MM/yy", "2026-03-15"],
      ["03/15/26", "MM/dd/yy", "2026-03-15"],
      ["15-Mar-26", "dd-MMM-yy", "2026-03-15"],
    ] as const) {
      const { mapped, results } = importRecords([pig({ dateOfBirth: dob })], fmt);
      expect(mapped.rows[0].dateOfBirth).toBe(iso);
      expect(results[0]).toMatchObject({ ok: true, errors: [] });
    }
  });
});

describe("the today / tomorrow boundary", () => {
  it("today is accepted and tomorrow refused, just after UTC midnight", () => {
    freezeAt("2026-12-26T00:00:30Z");
    expect(errorsOf("26/12/26", "dd/MM/yy")).toEqual([]);
    expect(errorsOf("26-Dec-26", "dd-MMM-yy")).toEqual([]);
    expect(errorsOf("27/12/26", "dd/MM/yy")).toContain(FUTURE);
    expect(errorsOf("27-Dec-26", "dd-MMM-yy")).toContain(FUTURE);
  });

  // dateNotFuture allows 60 s of clock skew, so from 23:59:00Z "tomorrow" is accepted; 23:58 is the last safe minute.
  it("today is accepted and tomorrow refused, late in the UTC day", () => {
    freezeAt("2026-12-26T23:58:00Z");
    expect(errorsOf("26/12/26", "dd/MM/yy")).toEqual([]);
    expect(errorsOf("27/12/26", "dd/MM/yy")).toContain(FUTURE);
  });

  it("the server timezone does not move the boundary (dates are read as UTC)", () => {
    const savedTz = process.env.TZ;
    try {
      for (const [tz, offsetMin] of [["Africa/Accra", 0], ["Pacific/Kiritimati", -840], ["Pacific/Pago_Pago", 660]] as const) {
        process.env.TZ = tz; // UTC+0, UTC+14, UTC-11
        // Prove the zone really changed (it does in vitest's default "forks" pool, not in worker threads).
        expect(new Date(Date.UTC(2026, 11, 26)).getTimezoneOffset(), tz).toBe(offsetMin);
        freezeAt("2026-12-26T00:00:30Z");
        expect(errorsOf("26/12/26", "dd/MM/yy")).toEqual([]);
        expect(errorsOf("27/12/26", "dd/MM/yy")).toContain(FUTURE);
        vi.useRealTimers();
      }
    } finally {
      if (savedTz === undefined) delete process.env.TZ;
      else process.env.TZ = savedTz;
    }
  });
});

describe("parent older than offspring, with two-digit years", () => {
  it("a mother born 01/01/25 cannot have a piglet born 01/01/24 (same file)", () => {
    freezeAt("2026-12-26T12:00:00Z");
    const { results, valid } = importRecords(
      [
        pig({ tagId: "SOW", dateOfBirth: "01/01/25" }),
        pig({ tagId: "PIGLET", dateOfBirth: "01/01/24", motherTagId: "SOW" }),
      ],
      "dd/MM/yy",
    );
    expect(results[0].ok).toBe(true);
    expect(results[1].errors).toContain('Mother "SOW" (born 2025-01-01) must be born before this pig (born 2024-01-01)');
    expect(valid.map((v) => v.data.tagId)).toEqual(["SOW"]);
  });

  it("the same rule holds for a father in dd-MMM-yy, whatever the row order", () => {
    freezeAt("2026-12-26T12:00:00Z");
    const { results } = importRecords(
      [
        pig({ tagId: "PIGLET", dateOfBirth: "01-Jan-24", fatherTagId: "BOAR" }),
        pig({ tagId: "BOAR", sex: "MALE", dateOfBirth: "01-Jan-25" }),
      ],
      "dd-MMM-yy",
    );
    expect(results[0].errors).toContain('Father "BOAR" (born 2025-01-01) must be born before this pig (born 2024-01-01)');
  });

  it("a parent born on the same day as the piglet is refused", () => {
    freezeAt("2026-12-26T12:00:00Z");
    const { results } = importRecords(
      [
        pig({ tagId: "SOW", dateOfBirth: "01/01/24" }),
        pig({ tagId: "PIGLET", dateOfBirth: "01/01/24", motherTagId: "SOW" }),
      ],
      "dd/MM/yy",
    );
    expect(results[1].ok).toBe(false);
  });

  it("an older parent is accepted", () => {
    freezeAt("2026-12-26T12:00:00Z");
    const { results, valid } = importRecords(
      [
        pig({ tagId: "SOW", dateOfBirth: "01/01/23" }),
        pig({ tagId: "PIGLET", dateOfBirth: "01/06/24", motherTagId: "SOW" }),
      ],
      "dd/MM/yy",
    );
    expect(results.every((r) => r.ok)).toBe(true);
    expect(valid).toHaveLength(2);
  });

  it("a parent already on the farm is compared with the short-year child too", () => {
    freezeAt("2026-12-26T12:00:00Z");
    const existing = new Map<string, ExistingPig>([
      ["sow", { id: "id-sow", sex: "FEMALE", deleted: false, dateOfBirth: "2025-01-01" }],
    ]);
    const { results } = importRecords([pig({ tagId: "PIGLET", dateOfBirth: "01/01/24", motherTagId: "SOW" })], "dd/MM/yy", existing);
    expect(results[0].errors).toContain('Mother "SOW" (born 2025-01-01) must be born before this pig (born 2024-01-01)');
  });
});
