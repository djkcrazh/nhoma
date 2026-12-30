import { describe, expect, it } from "vitest";
import { createLatestGuard } from "./latest";

describe("createLatestGuard", () => {
  it("only the newest request is applied", () => {
    const g = createLatestGuard();
    const a = g.next();
    const b = g.next();
    expect(g.isLatest(a)).toBe(false);
    expect(g.isLatest(b)).toBe(true);
  });
  it("invalidate makes in-flight requests stale (clearing the box)", () => {
    const g = createLatestGuard();
    const a = g.next();
    g.invalidate();
    expect(g.isLatest(a)).toBe(false);
    expect(g.isLatest(g.next())).toBe(true);
  });
});
