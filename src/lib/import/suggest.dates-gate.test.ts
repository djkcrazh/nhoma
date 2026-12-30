// =============================================================================
// suggest.dates-gate.test.ts: tries to get past the day/month human-confirmation gate using the
// date formats added in PR #7 (dd-MM-yyyy, MM-dd-yyyy, dd/MM/yy, MM/dd/yy, dd-MMM-yy, d MMM yyyy).
// Rule under test: a guesser/AI never sets dateFormatConfirmed, and an ambiguous day/month order is
// never written to the database without a person's confirmation (UI AND server).
//   Run: npx vitest run src/lib/import/suggest.dates-gate.test.ts
// =============================================================================

import { describe, expect, it, vi } from "vitest";

// The server service imports the database and auth modules; stub them so the guard can be called
// without a real database. getSettings runs right AFTER the guards, so reaching it means "gate passed".
vi.mock("@/server/db", () => ({ db: {} }));
vi.mock("@/server/auth/auth", () => ({ Ctx: class {} }));
vi.mock("@/server/auth/permissions", () => ({ assertCan: () => {} }));
vi.mock("@/server/services/audit.service", () => ({ logAudit: async () => {} }));
vi.mock("@/server/services/settings.service", () => ({
  getSettings: async () => {
    throw new Error("PASSED_GATE");
  },
}));
vi.mock("@/server/services/pig.service", () => ({
  ServiceError: class ServiceError extends Error {
    constructor(
      public code: string,
      message: string,
    ) {
      super(message);
    }
  },
  enrichPig: () => ({}),
  syncStatus: async () => {},
  pigInclude: {},
}));

import { checkMapping, mappingWarnings, suggestMapping, type Unresolved } from "./suggest";
import {
  applyMapping,
  defaultMapping,
  importMappingSchema,
  isDateOrderSensitive,
  needsDateOrderConfirmation,
  parseDate,
  DATE_FORMATS,
  type DateFormat,
  type ImportMapping,
} from "./mapping";
import { importPigs } from "@/server/services/import.service";

const NOW = new Date("2026-12-26T12:00:00Z");
const HEADERS = ["tagId", "breed", "sex", "dateOfBirth"];
const kinds = (u: Unresolved[]) => u.map((x) => x.kind);
const rows = (dates: string[]) => dates.map((d, i) => ({ tagId: `P${i}`, breed: "x", sex: "F", dateOfBirth: d }));
const suggest = (dates: string[]) => suggestMapping(HEADERS, rows(dates), { now: NOW });
const withFormat = (format: DateFormat, confirmed = false): ImportMapping => {
  const m = defaultMapping();
  m.transforms.dateFormat = format;
  m.transforms.dateFormatConfirmed = confirmed;
  return m;
};

const NEW_AMBIGUOUS = ["dd-MM-yyyy", "MM-dd-yyyy", "dd/MM/yy", "MM/dd/yy"] as const;
const NEW_MONTH_NAME = ["dd-MMM-yy", "d MMM yyyy"] as const;

describe("the gate itself, per new format", () => {
  it.each(NEW_AMBIGUOUS)("%s unconfirmed needs a person; confirmed does not", (f) => {
    expect(isDateOrderSensitive(f)).toBe(true);
    expect(needsDateOrderConfirmation(withFormat(f, false))).toBe(true);
    expect(needsDateOrderConfirmation(withFormat(f, true))).toBe(false);
  });

  it.each(NEW_MONTH_NAME)("%s (spelled-out month) needs no order confirmation", (f) => {
    expect(isDateOrderSensitive(f)).toBe(false);
    expect(needsDateOrderConfirmation(withFormat(f, false))).toBe(false);
  });

  it("the gate is format-based, not data-based: days above 12 do not waive it", () => {
    const m = withFormat("dd-MM-yyyy");
    const recs = rows(["13-04-2024", "25-12-2023"]);
    expect(needsDateOrderConfirmation(m)).toBe(true);
    expect(kinds(checkMapping(m, recs, HEADERS))).toContain("confirmDateOrder");
  });

  it("a default-only date in an ambiguous new format still needs confirmation", () => {
    const m = withFormat("dd/MM/yy");
    m.fields.dateOfBirth = { source: null, default: "03/04/24" };
    expect(needsDateOrderConfirmation(m)).toBe(true);
  });

  it("the schema refuses a mapping with dateFormatConfirmed absent (no implicit default)", () => {
    const m = withFormat("dd/MM/yy") as unknown as { transforms: Record<string, unknown> };
    delete m.transforms.dateFormatConfirmed;
    expect(importMappingSchema.safeParse(m).success).toBe(false);
  });
});

describe("the guesser never confirms, and picks the right family", () => {
  const cases: [string, string[], DateFormat, boolean][] = [
    // [label, dates, expected format, expect confirmDateOrder]
    ["ISO never loses to dd-MM-yyyy", ["2024-04-03", "2023-11-30"], "iso", false],
    ["day-first-only 2-digit year", ["13/04/24", "03/04/24"], "dd/MM/yy", true],
    ["month-first-only 2-digit year", ["04/13/24", "04/03/24"], "MM/dd/yy", true],
    ["all days <= 12, dashed (true tie)", ["03-04-2024", "05-06-2023"], "dd-MM-yyyy", true],
    ["year 07 is never read as a day or month", ["05/06/07", "01/02/03"], "dd/MM/yy", true],
    ["spelled-out month, 2-digit year", ["03-Apr-24", "15-May-23"], "dd-MMM-yy", false],
    ["spelled-out month, 4-digit year", ["3 Apr 2024", "15 May 2023"], "d MMM yyyy", false],
    ["equal mix of month-name and numeric falls back to an ambiguous format", ["3 Apr 2024", "03/04/2024"], "dd/MM/yyyy", true],
  ];

  it.each(cases)("%s", (_label, dates, format, needsConfirm) => {
    const s = suggest(dates);
    expect(s.mapping.transforms.dateFormat).toBe(format);
    expect(s.mapping.transforms.dateFormatConfirmed).toBe(false);
    expect(kinds(s.unresolved).includes("confirmDateOrder")).toBe(needsConfirm);
  });

  it("never sets dateFormatConfirmed for any single-format column of any known format", () => {
    const samples: Record<DateFormat, string[]> = {
      iso: ["2024-04-03"],
      "dd/MM/yyyy": ["13/04/2024"],
      "MM/dd/yyyy": ["04/13/2024"],
      "dd.MM.yyyy": ["13.04.2024"],
      "MM.dd.yyyy": ["04.13.2024"],
      "dd-MM-yyyy": ["13-04-2024"],
      "MM-dd-yyyy": ["04-13-2024"],
      "dd/MM/yy": ["13/04/24"],
      "MM/dd/yy": ["04/13/24"],
      "dd-MMM-yy": ["13-Apr-24"],
      "d MMM yyyy": ["13 Apr 2024"],
      "yyyy/MM/dd": ["2024/04/13"],
      "yyyy年M月d日": ["2024年4月13日"],
    };
    for (const f of DATE_FORMATS) {
      const s = suggest(samples[f]);
      expect(s.mapping.transforms.dateFormat, f).toBe(f);
      expect(s.mapping.transforms.dateFormatConfirmed, f).toBe(false);
      expect(needsDateOrderConfirmation(s.mapping), f).toBe(isDateOrderSensitive(f));
    }
  });

  it("the future-date hint works for the new formats but still leaves confirmation to a person", () => {
    // 02/12/26: day-first 2 Dec 2026, month-first 12 Feb 2026, both in the past -> no hint.
    expect(suggest(["02/12/26"]).dateHint).toBeUndefined();
    // On 2026-05-01: 10/02/26 day-first = 10 Feb (past), month-first = 2 Oct (future) -> day-first hint.
    const s = suggestMapping(HEADERS, rows(["10/02/26"]), { now: new Date("2026-05-01T00:00:00Z") });
    expect(s.mapping.transforms.dateFormat).toBe("dd/MM/yy");
    expect(s.dateHint?.format).toBe("dd/MM/yy");
    expect(s.mapping.transforms.dateFormatConfirmed).toBe(false);
    expect(kinds(s.unresolved)).toContain("confirmDateOrder");
  });

  it("a 2-digit year from last century (98 -> 2098) gives no hint and stays gated", () => {
    const s = suggest(["10/02/98"]);
    expect(s.dateHint).toBeUndefined();
    expect(s.mapping.transforms.dateFormat).toBe("dd/MM/yy");
    expect(kinds(s.unresolved)).toContain("confirmDateOrder");
  });

  it("dashed 2-digit-year numeric dates (03-04-24) match nothing: unreadable, not silently guessed", () => {
    for (const f of DATE_FORMATS) expect(parseDate("03-04-24", f), f).toBeNull();
    const s = suggest(["03-04-24", "05-06-23"]);
    expect(s.mapping.transforms.dateFormat).toBe("iso");
    expect(kinds(s.unresolved)).toContain("unreadableDates");
  });
});

describe("month-name formats cannot be used to skip the gate on numeric dates", () => {
  it("numeric day/month text never parses under a month-name format", () => {
    for (const d of ["03-04-24", "3 04 2024", "03 04 2024", "3-4-24"]) {
      expect(parseDate(d, "dd-MMM-yy"), d).toBeNull();
      expect(parseDate(d, "d MMM yyyy"), d).toBeNull();
    }
  });

  it("an AI-proposed month-name format on a numeric file rejects every row instead of swapping", () => {
    const m = withFormat("d MMM yyyy");
    const recs = rows(["03/04/2024", "05/06/2023"]);
    expect(needsDateOrderConfirmation(m)).toBe(false);
    expect(kinds(checkMapping(m, recs, HEADERS))).toContain("unreadableDates");
    const out = applyMapping(recs, m);
    expect(out.rows).toHaveLength(2);
    expect(out.rows.every((r) => !r.dateOfBirth)).toBe(true);
  });

  it("a month-name majority wins, and the stray numeric date is reported, not read", () => {
    const s = suggest(["3 Apr 2024", "4 May 2024", "5 Jun 2024", "03/04/2024"]);
    expect(s.mapping.transforms.dateFormat).toBe("d MMM yyyy");
    expect(kinds(s.unresolved)).not.toContain("confirmDateOrder");
    expect(kinds(mappingWarnings(s.mapping, rows(["3 Apr 2024", "4 May 2024", "5 Jun 2024", "03/04/2024"])))).toContain("strayDates");
    expect(parseDate("03/04/2024", "d MMM yyyy")).toBeNull();
  });

});

describe("server-side refusal (importPigs, the only writer)", () => {
  const ctx = { userId: "u", farmId: "f", role: "OWNER" } as never;
  const recs = rows(["03/04/24"]);

  it.each(NEW_AMBIGUOUS)("refuses a real import in %s when no person confirmed", async (f) => {
    await expect(importPigs(ctx, recs, withFormat(f, false), false)).rejects.toMatchObject({ code: "DATE_ORDER_UNCONFIRMED" });
  });

  it.each(NEW_AMBIGUOUS)("lets %s through once confirmed", async (f) => {
    await expect(importPigs(ctx, recs, withFormat(f, true), false)).rejects.toThrow("PASSED_GATE");
  });

  it.each(NEW_MONTH_NAME)("%s does not need the order confirmation", async (f) => {
    await expect(importPigs(ctx, recs, withFormat(f, false), false)).rejects.toThrow("PASSED_GATE");
  });

  it("dry runs stay free (preview only, nothing written)", async () => {
    await expect(importPigs(ctx, recs, withFormat("dd/MM/yy", false), true)).rejects.toThrow("PASSED_GATE");
  });
});
