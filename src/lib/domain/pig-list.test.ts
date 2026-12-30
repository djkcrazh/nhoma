import { describe, expect, it } from "vitest";
import { buildOrderBy, clampPage, coercePage, coercePageSize, parseSort } from "./pig-list";

describe("coercePage / coercePageSize", () => {
  it("falls back for garbage", () => {
    for (const v of ["abc", NaN, undefined, null, "", "1.5", -3, 0, {}, [], "Infinity"]) {
      expect(coercePage(v)).toBe(1);
      expect(coercePageSize(v)).toBe(25);
    }
  });
  it("accepts numbers and numeric strings", () => {
    expect(coercePage("3")).toBe(3);
    expect(coercePage(7)).toBe(7);
    expect(coercePageSize("10")).toBe(10);
    expect(coercePageSize(1)).toBe(1);
  });
  it("caps page size at 100", () => {
    expect(coercePageSize(5000)).toBe(100);
  });
});

describe("clampPage", () => {
  it("clamps to the last page", () => {
    expect(clampPage(99, 30, 25)).toBe(2);
    expect(clampPage(2, 30, 25)).toBe(2);
    expect(clampPage(5, 0, 25)).toBe(1);
    expect(clampPage(0, 30, 25)).toBe(1);
  });
});

describe("parseSort / buildOrderBy", () => {
  it("does not crash on prototype names", () => {
    for (const s of ["constructor:asc", "__proto__:desc", "toString", "hasOwnProperty:asc"]) {
      expect(parseSort(s).field).toBe("tagId");
      expect(() => buildOrderBy(s)).not.toThrow();
    }
  });
  it("only asc or desc", () => {
    expect(parseSort("breed:sideways").dir).toBe("asc");
    expect(parseSort("breed:desc")).toEqual({ field: "breed", dir: "desc" });
    expect(parseSort(undefined)).toEqual({ field: "tagId", dir: "asc" });
    expect(parseSort(42)).toEqual({ field: "tagId", dir: "asc" });
  });
  it("sorts the Pig ID column by the displayed label, with id as the last tiebreaker", () => {
    expect(buildOrderBy("tagId:desc")).toEqual([{ labelKey: "desc" }, { id: "asc" }]);
  });
  it("every order ends with id, and adds the label before it", () => {
    for (const f of ["breed", "sex", "age", "status", "createdAt"]) {
      const o = buildOrderBy(`${f}:asc`);
      expect(o[o.length - 1]).toEqual({ id: "asc" });
      expect(o).toContainEqual({ labelKey: "asc" });
    }
  });
  it("age ascending means youngest first (latest birth date first)", () => {
    expect(buildOrderBy("age:asc")[0]).toEqual({ dateOfBirth: "desc" });
  });
});
