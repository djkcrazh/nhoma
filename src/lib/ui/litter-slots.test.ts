import { describe, expect, it } from "vitest";
import { litterSlots } from "./litter-slots";

describe("litterSlots", () => {
  it("counts down to full", () => {
    expect(litterSlots(3, 0, 0)).toEqual({ remaining: 3, full: false });
    expect(litterSlots(3, 0, 2)).toEqual({ remaining: 1, full: false });
    expect(litterSlots(3, 0, 3)).toEqual({ remaining: 0, full: true });
  });
  it("counts piglets linked earlier and never goes negative", () => {
    expect(litterSlots(3, 2, 0).remaining).toBe(1);
    expect(litterSlots(3, 5, 1)).toEqual({ remaining: 0, full: true });
  });
  it("unknown cap is never full", () => {
    expect(litterSlots(undefined, undefined, 9)).toEqual({ remaining: null, full: false });
  });
});
