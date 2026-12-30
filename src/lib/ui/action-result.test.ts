import { describe, expect, it } from "vitest";
import { describeBulk, isRemovedClash, removedPigIdOf } from "./action-result";

describe("action result helpers", () => {
  it("reads removedPigId only when it is a non-empty string", () => {
    expect(removedPigIdOf({ ok: false, data: { removedPigId: "p1" } })).toBe("p1");
    expect(removedPigIdOf({ ok: false, data: { removedPigId: 5 } })).toBeNull();
    expect(removedPigIdOf({ ok: false })).toBeNull();
    expect(removedPigIdOf(null)).toBeNull();
  });
  it("recognises the removed-pig clash code", () => {
    expect(isRemovedClash({ ok: false, code: "CLASH_WITH_REMOVED" })).toBe(true);
    expect(isRemovedClash({ ok: false, code: "DUPLICATE_NAME" })).toBe(false);
  });
  it("describes bulk results", () => {
    expect(describeBulk({ done: 3, skipped: [] })).toBe("3 updated");
    expect(describeBulk({ done: 1, skipped: [{ id: "a", reason: "sold" }, { id: "b", reason: "sold" }] })).toBe("1 updated, 2 skipped (sold)");
    expect(describeBulk({ done: 2, skipped: [], failures: [{ id: "a", reason: "boom" }] })).toBe("2 updated, 1 failed");
    expect(describeBulk({ done: 0, skipped: [{ id: "a", reason: "x" }, { id: "b", reason: "y" }, { id: "c", reason: "z" }] })).toBe("0 updated, 3 skipped (x; y; …)");
  });
});
