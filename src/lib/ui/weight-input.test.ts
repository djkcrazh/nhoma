import { describe, expect, it } from "vitest";
import { parseOptionalWeight, parseWeightInput } from "./weight-input";

describe("parseWeightInput", () => {
  it("accepts a decimal comma and a decimal dot", () => {
    expect(parseWeightInput("12,5")).toEqual({ ok: true, value: 12.5 });
    expect(parseWeightInput("12.5")).toEqual({ ok: true, value: 12.5 });
    expect(parseWeightInput(" 7 ")).toEqual({ ok: true, value: 7 });
    expect(parseWeightInput(",5")).toEqual({ ok: true, value: 0.5 });
  });
  it("refuses ambiguous or invalid text with a message", () => {
    for (const bad of ["", "abc", "1,234.5", "1.2.3", "12,5,1", "-3", "0", "0,0", "1e3"]) {
      const r = parseWeightInput(bad);
      expect(r.ok, bad).toBe(false);
      if (!r.ok) expect(r.message.length).toBeGreaterThan(5);
    }
  });
  it("refuses more than the server's limit", () => {
    expect(parseWeightInput("2001").ok).toBe(false);
    expect(parseWeightInput("2000").ok).toBe(true);
  });
  it("optional: blank means no weight", () => {
    expect(parseOptionalWeight("  ")).toEqual({ ok: true, value: null });
    expect(parseOptionalWeight("9,5")).toEqual({ ok: true, value: 9.5 });
    expect(parseOptionalWeight("x").ok).toBe(false);
  });
});
