import { describe, expect, it } from "vitest";
import { buildPigsQuery } from "./pig-list-url";

const cur = { search: "a", quick: "male", breed: "", sort: "tagId:asc", closed: "", pageSize: "50", page: "3" };

describe("buildPigsQuery", () => {
  it("Next keeps pageSize and every filter", () => {
    const q = new URLSearchParams(buildPigsQuery(cur, { page: "4" }));
    expect(q.get("pageSize")).toBe("50");
    expect(q.get("page")).toBe("4");
    expect(q.get("search")).toBe("a");
    expect(q.get("quick")).toBe("male");
  });
  it("changing a filter resets page to 1 but keeps pageSize", () => {
    const q = new URLSearchParams(buildPigsQuery(cur, { breed: "Duroc" }));
    expect(q.get("page")).toBeNull();
    expect(q.get("pageSize")).toBe("50");
    expect(q.get("breed")).toBe("Duroc");
  });
  it("changing the sort or the search resets the page too", () => {
    expect(new URLSearchParams(buildPigsQuery(cur, { sort: "age:desc" })).get("page")).toBeNull();
    expect(new URLSearchParams(buildPigsQuery(cur, { search: "zz" })).get("page")).toBeNull();
  });
  it("changing pageSize resets the page", () => {
    const q = new URLSearchParams(buildPigsQuery(cur, { pageSize: "100" }));
    expect(q.get("pageSize")).toBe("100");
    expect(q.get("page")).toBeNull();
  });
  it("blank values are dropped and an empty address has no question mark", () => {
    expect(buildPigsQuery({}, {})).toBe("");
    expect(buildPigsQuery({ quick: "male" }, { quick: undefined })).toBe("");
  });
  it("page 1 is not written", () => {
    expect(buildPigsQuery({}, { page: "1" })).toBe("");
  });
  it("switching the removed view resets the page", () => {
    const q = new URLSearchParams(buildPigsQuery(cur, { removed: "1" }));
    expect(q.get("removed")).toBe("1");
    expect(q.get("page")).toBeNull();
  });
});
