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

describe("litterLinkProblem: father and restore", () => {
  const withBoar = { ...litter, boarLabel: "B-9" };
  const base = { litter: withBoar, motherId: "sow1", dateOfBirth: dob, otherLinkedCount: 0 };
  it("a father that is the litter's boar, or none, is fine", () => {
    expect(litterLinkProblem({ ...base, fatherId: "boar1" })).toBeNull();
    expect(litterLinkProblem({ ...base, fatherId: null })).toBeNull();
    expect(litterLinkProblem({ ...base })).toBeNull();
  });
  it("a different father is refused and names the litter's boar", () => {
    expect(litterLinkProblem({ ...base, fatherId: "other" })).toMatch(/litter's father is B-9/);
  });
  it("a litter whose breeding has no boar accepts any father", () => {
    expect(litterLinkProblem({ ...base, litter: { ...withBoar, boarId: null }, fatherId: "other" })).toBeNull();
  });
  it("restoring into a full litter says how many piglets it would hold", () => {
    expect(litterLinkProblem({ litter: { ...litter, bornAlive: 1 }, motherId: "sow1", dateOfBirth: dob, otherLinkedCount: 1, restoring: "K1" })).toBe(
      "Restoring K1 would put 2 piglets in a litter of 1: remove one first, or unlink this piglet.",
    );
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
