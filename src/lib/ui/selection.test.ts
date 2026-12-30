import { describe, expect, it } from "vitest";
import { effectiveSelection, emptySelection, viewKeyOf, visibleSelectedIds, withoutId } from "./selection";

const k1 = viewKeyOf({ page: 1, sort: "tagId:asc", search: "" });

describe("selection", () => {
  const sel = { viewKey: k1, ids: { a: true, b: true, gone: true } };
  it("clears when the page, filter, sort or search changes", () => {
    expect(visibleSelectedIds(sel, viewKeyOf({ page: 2, sort: "tagId:asc", search: "" }), ["a", "b"])).toEqual([]);
    expect(visibleSelectedIds(sel, viewKeyOf({ page: 1, sort: "age:asc", search: "" }), ["a", "b"])).toEqual([]);
    expect(visibleSelectedIds(sel, viewKeyOf({ page: 1, sort: "tagId:asc", search: "x" }), ["a", "b"])).toEqual([]);
  });
  it("only counts rows that are visible now", () => {
    expect(visibleSelectedIds(sel, k1, ["a", "b", "c"])).toEqual(["a", "b"]);
    expect(effectiveSelection(sel, k1, ["a"])).toEqual({ a: true });
  });
  it("ignores unchecked entries", () => {
    expect(visibleSelectedIds({ viewKey: k1, ids: { a: false, b: true } }, k1, ["a", "b"])).toEqual(["b"]);
  });
  it("removes a deleted row's id", () => {
    expect(withoutId(sel, "a").ids).toEqual({ b: true, gone: true });
  });
  it("the view key does not depend on property order", () => {
    expect(viewKeyOf({ a: 1, b: 2 })).toBe(viewKeyOf({ b: 2, a: 1 }));
  });
  it("empty selection selects nothing", () => {
    expect(visibleSelectedIds(emptySelection, "", ["a"])).toEqual([]);
  });
});
