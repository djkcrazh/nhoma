import { describe, expect, it } from "vitest";
import { eligibilityMessage, findOverlap, unavailableReason, type EarlierBreeding } from "./crossing-rules";
import { DEFAULT_SETTINGS } from "./types";

const d = (s: string) => new Date(`${s}T00:00:00Z`);
const farrowed = (c: string, f: string): EarlierBreeding => ({ crossingDate: d(c), status: "FARROWED", farrowedAt: d(f) });

describe("findOverlap", () => {
  const history = [farrowed("2026-01-01", "2026-04-25")];
  it("blocks the farrowing day itself, allows the day after", () => {
    expect(findOverlap(d("2026-04-25"), history, 114)).not.toBeNull();
    expect(findOverlap(d("2026-04-26"), history, 114)).toBeNull();
  });
  it("blocks anywhere inside the earlier pregnancy, including its crossing day", () => {
    for (const day of ["2026-01-01", "2026-02-10", "2026-04-24"]) expect(findOverlap(d(day), history, 114), day).not.toBeNull();
  });
  it("uses the real farrowing day, not crossing + gestation", () => {
    const early = [farrowed("2026-01-01", "2026-04-20")]; // 5 days early
    expect(findOverlap(d("2026-04-21"), early, 114)).toBeNull();
    expect(findOverlap(d("2026-04-20"), early, 114)).not.toBeNull();
  });
  it("blocks a date before the most recent farrowing even when it precedes several", () => {
    const two = [farrowed("2026-01-01", "2026-04-25"), farrowed("2026-05-10", "2026-09-01")];
    expect(findOverlap(d("2026-06-01"), two, 114)?.end).toEqual(d("2026-09-01"));
    expect(findOverlap(d("2026-09-02"), two, 114)).toBeNull();
  });
  it("FAILED and ABORTED never block, ACTIVE is not this rule's business", () => {
    const rest: EarlierBreeding[] = [
      { crossingDate: d("2026-03-01"), status: "FAILED", farrowedAt: null },
      { crossingDate: d("2026-03-01"), status: "ABORTED", farrowedAt: null },
      { crossingDate: d("2026-03-01"), status: "ACTIVE", farrowedAt: null },
    ];
    for (const day of ["2026-03-01", "2026-03-02", "2026-02-01"]) expect(findOverlap(d(day), rest, 114)).toBeNull();
  });
  it("a farrowed breeding without a litter lasts gestationDays from its crossing", () => {
    const odd: EarlierBreeding[] = [{ crossingDate: d("2026-01-01"), status: "FARROWED", farrowedAt: null }];
    expect(findOverlap(d("2026-04-25"), odd, 114)).not.toBeNull(); // day 114
    expect(findOverlap(d("2026-04-26"), odd, 114)).toBeNull();
    expect(findOverlap(d("2026-04-26"), odd, 120)).not.toBeNull(); // a longer setting reaches further
  });
});

describe("eligibilityMessage", () => {
  const s = DEFAULT_SETTINGS;
  it("names the threshold that is missed", () => {
    expect(eligibilityMessage("S1", { tooYoung: true, tooLight: false, ageDays: 120, weightKg: 130 }, s)).toBe(
      "S1 is 120 days old; crossing normally starts at 240 days and 120 kg."
    );
    expect(eligibilityMessage("S1", { tooYoung: false, tooLight: true, ageDays: 300, weightKg: 90 }, s)).toBe(
      "S1 weighs 90 kg; crossing normally starts at 240 days and 120 kg."
    );
    expect(eligibilityMessage("S1", { tooYoung: true, tooLight: true, ageDays: 100, weightKg: null }, s)).toBe(
      "S1 is 100 days old and has no weight recorded; crossing normally starts at 240 days and 120 kg."
    );
  });
});

describe("unavailableReason", () => {
  const live = { deletedAt: null, soldAt: null, diedAt: null, status: "HEALTHY" };
  it("is null for a live pig of any working status", () => {
    for (const status of ["PIGLET", "HEALTHY", "READY_FOR_CROSSING", "PREGNANT", "READY_TO_FARROW", "READY_FOR_MARKET"])
      expect(unavailableReason({ ...live, status }), status).toBeNull();
  });
  it("INACTIVE is a hard block", () => {
    expect(unavailableReason({ ...live, status: "INACTIVE" })).toBe("inactive");
  });
  it("removed wins over inactive (removing sets INACTIVE), dead over sold", () => {
    expect(unavailableReason({ ...live, deletedAt: new Date(), status: "INACTIVE" })).toBe("removed");
    expect(unavailableReason({ ...live, soldAt: d("2026-01-01"), diedAt: d("2026-01-02") })).toBe("dead");
  });
  it("a SOLD or DEAD status counts even when the date column is empty", () => {
    expect(unavailableReason({ ...live, status: "SOLD" })).toBe("sold");
    expect(unavailableReason({ ...live, status: "DEAD" })).toBe("dead");
  });
});
