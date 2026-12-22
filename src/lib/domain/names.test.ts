import { describe, expect, it } from "vitest";
import {
  NAME_COUNT,
  composeTag,
  NAME_LETTERS,
  isValidName,
  leadingNameOfTag,
  nameToOrdinal,
  ordinalToName,
} from "./names";

describe("pig names", () => {
  it("has 23 letters (no I, O or X) and 20,700 names", () => {
    expect(NAME_LETTERS).toHaveLength(23);
    expect(NAME_LETTERS).not.toMatch(/[IOX]/);
    expect(NAME_COUNT).toBe(20_700);
  });

  it("issues letters first, then the number", () => {
    expect(ordinalToName(0)).toBe("A100");
    expect(ordinalToName(1)).toBe("B100");
    expect(ordinalToName(7)).toBe("H100");
    expect(ordinalToName(8)).toBe("J100"); // I is skipped
    expect(ordinalToName(22)).toBe("Z100");
    expect(ordinalToName(23)).toBe("A101");
    expect(ordinalToName(NAME_COUNT - 1)).toBe("Z999");
  });

  it("round-trips every ordinal", () => {
    for (let i = 0; i < NAME_COUNT; i++) {
      const name = ordinalToName(i);
      expect(isValidName(name)).toBe(true);
      expect(nameToOrdinal(name)).toBe(i);
    }
  });

  it("matches the migration's backfill examples", () => {
    expect(nameToOrdinal("B200")).toBe(2301);
    expect(nameToOrdinal("C100")).toBe(2);
  });

  it("rejects out-of-range ordinals", () => {
    expect(() => ordinalToName(-1)).toThrow(RangeError);
    expect(() => ordinalToName(NAME_COUNT)).toThrow(RangeError);
    expect(() => ordinalToName(1.5)).toThrow(RangeError);
  });

  it("validates the format", () => {
    for (const ok of ["A100", "Z999", "H500", "Y123"]) expect(isValidName(ok)).toBe(true);
    for (const bad of ["I100", "O100", "X100", "a100", "A99", "A099", "A1000", "AA100", "A10", "", " A100", "A100 "])
      expect(isValidName(bad)).toBe(false);
    expect(() => nameToOrdinal("X100")).toThrow(RangeError);
  });

  it("composes the recommended tag from the name and the parents' names", () => {
    expect(composeTag("A100")).toBe("A100");
    expect(composeTag("A100", null, null)).toBe("A100");
    expect(composeTag("C100", "A100", "B100")).toBe("C100-A100-B100");
    expect(composeTag("E100", "A100", null)).toBe("E100-A100-XXXX");
    expect(composeTag("E100", undefined, "B100")).toBe("E100-XXXX-B100");
    // a parent whose name is not valid counts as unknown
    expect(composeTag("E100", "PIG-014", "B100")).toBe("E100-XXXX-B100");
    expect(composeTag("E100", "PIG-014", "")).toBe("E100");
    // 12 letters and digits plus two dashes
    expect(composeTag("C100", "A100", "B100")).toHaveLength(14);
  });

  it("reads the leading name of a tag, only when valid", () => {
    expect(leadingNameOfTag("C100-A100-B100")).toBe("C100");
    expect(leadingNameOfTag("A100")).toBe("A100");
    expect(leadingNameOfTag("E100-A100-XXXX")).toBe("E100");
    expect(leadingNameOfTag("PIG-014")).toBeNull();
    expect(leadingNameOfTag("X100-A100-B100")).toBeNull();
    expect(leadingNameOfTag("")).toBeNull();
    expect(leadingNameOfTag(null)).toBeNull();
  });
});
