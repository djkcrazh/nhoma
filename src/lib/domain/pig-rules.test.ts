import { describe, expect, it } from "vitest";
import { canonicalBreed, cleanBreed, emptyToNull, litterLinkProblem, removedClashMessage } from "./pig-rules";

const litter = { sowId: "sow1", boarId: "boar1", farrowedAt: new Date("2026-12-01T00:00:00Z"), bornAlive: 3 };
const dob = new Date("2026-12-01T00:00:00Z");

describe("litterLinkProblem", () => {
  it("accepts the sow's piglet born on the farrowing day", () => {
    expect(litterLinkProblem({ litter, motherId: "sow1", dateOfBirth: dob, otherLinkedCount: 2 })).toBeNull();
  });
  it("matches by calendar day, ignoring the time", () => {
    expect(litterLinkProblem({ litter, motherId: "sow1", dateOfBirth: new Date("2026-12-01T15:30:00Z"), otherLinkedCount: 0 })).toBeNull();
  });
  it("refuses another mother, another day, or one piglet too many", () => {
    expect(litterLinkProblem({ litter, motherId: "other", dateOfBirth: dob, otherLinkedCount: 0 })).toMatch(/different sow/);
    expect(litterLinkProblem({ litter, motherId: null, dateOfBirth: dob, otherLinkedCount: 0 })).toMatch(/different sow/);
    expect(litterLinkProblem({ litter, motherId: "sow1", dateOfBirth: new Date("2026-12-02T00:00:00Z"), otherLinkedCount: 0 })).toMatch(/2026-12-01/);
    expect(litterLinkProblem({ litter, motherId: "sow1", dateOfBirth: dob, otherLinkedCount: 3 })).toMatch(/No room/);
  });
});

describe("breed spelling", () => {
  it("cleans spaces", () => expect(cleanBreed("  Large   White ")).toBe("Large White"));
  it("uses the farm's canonical spelling, ignoring case", () => {
    expect(canonicalBreed("duroc", ["Landrace", "Duroc"])).toBe("Duroc");
    expect(canonicalBreed("  LANDRACE ", ["Landrace"])).toBe("Landrace");
    expect(canonicalBreed("Pietrain", ["Landrace"])).toBe("Pietrain");
  });
});

describe("removedClashMessage", () => {
  it("has the exact wording", () => {
    expect(removedClashMessage("name", "Bella")).toBe(
      'The name "Bella" belongs to a removed pig. Please choose another name (or restore the deleted pig).',
    );
    expect(removedClashMessage("tag", "T-1")).toBe(
      'The tag "T-1" belongs to a removed pig. Please choose another tag (or restore the deleted pig).',
    );
  });
});

describe("emptyToNull", () => {
  it("turns blanks into null", () => {
    expect(emptyToNull("")).toBeNull();
    expect(emptyToNull("  ")).toBeNull();
    expect(emptyToNull(undefined)).toBeNull();
    expect(emptyToNull("abc")).toBe("abc");
  });
});
