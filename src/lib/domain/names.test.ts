import { describe, expect, it } from "vitest";
import {
  NAME_COUNT,
  NAME_LETTERS,
  INVISIBLE_CHARACTERS,
  composeTag,
  nameKey,
  isValidName,
  nameToOrdinal,
  ordinalToName,
  suggestNextName,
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

  it("orders names letter first, then number", () => {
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
    // a free-form name works when it is made of tag-safe characters...
    expect(composeTag("Bella", "A100", "B100")).toBe("BELLA-A100-B100");
    // ...and gives no recommendation when it is not (spaces, apostrophes, dashes)
    expect(composeTag("Big Red", "A100", "B100")).toBe("");
    expect(composeTag("Ama's", "A100", "B100")).toBe("");
    expect(composeTag("Red-2", "A100", "B100")).toBe("");
    expect(composeTag("", "A100", "B100")).toBe("");
    // 12 letters and digits plus two dashes
    expect(composeTag("C100", "A100", "B100")).toHaveLength(14);
  });

  it("compares names ignoring case, spaces and Unicode look-alike forms", () => {
    expect(nameKey("  Rosie ")).toBe("rosie");
    expect(nameKey("ＲＯＳＩＥ")).toBe("rosie"); // full-width letters
    expect(nameKey("ﬁfi")).toBe("fifi"); // the "fi" ligature
  });

  it("spots invisible characters that would make two names look the same", () => {
    expect(INVISIBLE_CHARACTERS.test("Ros\u200Bie")).toBe(true); // zero-width space
    expect(INVISIBLE_CHARACTERS.test("Ros\u200Die")).toBe(true); // zero-width joiner
    expect(INVISIBLE_CHARACTERS.test("Ros\u0007ie")).toBe(true); // control character
    expect(INVISIBLE_CHARACTERS.test("Ama's sow 2")).toBe(false);
    expect(INVISIBLE_CHARACTERS.test("Rosé")).toBe(false);
  });

  it("suggests the lowest free name, ignoring case and names outside the scheme", () => {
    expect(suggestNextName([])).toBe("A100");
    expect(suggestNextName(["A100", "B100"])).toBe("C100");
    expect(suggestNextName(["a100", " b100 "])).toBe("C100");
    expect(suggestNextName(["Bella", "PIG-014", "I100", "A99"])).toBe("A100");
    // a gap is filled before anything higher
    expect(suggestNextName(["A100", "C100"])).toBe("B100");
    // taking a high name does not move the suggestion
    expect(suggestNextName(["A100", "Z999"])).toBe("B100");
  });

  it("goes back to the lowest free name once the highest is taken", () => {
    const all = Array.from({ length: NAME_COUNT }, (_, i) => ordinalToName(i));
    expect(suggestNextName(all.slice(1))).toBe("A100");
    expect(suggestNextName(all.filter((n) => n !== "K250"))).toBe("K250");
    expect(suggestNextName(all)).toBeNull();
  });
});
