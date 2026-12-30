import { describe, expect, it } from "vitest";
import {
  ancestorDistances,
  checkRelatedness,
  cleanOverrideReason,
  describeRelationship,
  type ParentLinks,
  type ParentLookup,
} from "./relatedness";

// A tiny pedigree: ped({ kid: [mother, father] }). Ids that are not listed have no recorded parents.
function ped(tree: Record<string, [string | null, string | null]>): ParentLookup & { calls: number } {
  const lookup = (async (ids: string[]) => {
    lookup.calls++;
    const out = new Map<string, ParentLinks>();
    for (const id of ids) if (tree[id]) out.set(id, { motherId: tree[id][0], fatherId: tree[id][1] });
    return out;
  }) as ParentLookup & { calls: number };
  lookup.calls = 0;
  return lookup;
}

//   F (mother) and M (father) are founders.
//   S1, S2   full siblings (F x M)            H   half-sibling of S1 (F x M9)
//   A = child of S1,   B = child of S2        (A and B are first cousins)
//   C = child of A,    D = child of B         (C and D are second cousins)
//   E = child of C                            (F is E's great-great-grandparent)
//   I = child of S1 x H                       (inbred: F is reached by two routes)
//   L0 <- L1 <- L2 <- L3 <- L4 <- L5          (a straight line)
const tree = ped({
  S1: ["F", "M"], S2: ["F", "M"], H: ["F", "M9"],
  A: ["S1", "X1"], B: ["S2", "X2"],
  C: ["A", "Y1"], D: ["B", "Y2"],
  E: ["C", "Z"],
  I: ["S1", "H"],
  L1: ["L0", "Q1"], L2: ["L1", "Q2"], L3: ["L2", "Q3"], L4: ["L3", "Q4"], L5: ["L4", "Q5"],
});

const check = (a: string, b: string) => checkRelatedness(a, b, tree);

describe("breeding relatedness: blocked when shared-ancestor distances add up to 4 or less", () => {
  const blocked: [string, string, number, number, string][] = [
    // a, b, distance of the closest shared ancestor from a and from b, relationship
    ["S1", "S1", 0, 0, "the same pig"],
    ["S1", "F", 1, 0, "parent and offspring"],
    ["S1", "M", 1, 0, "parent and offspring"],
    ["S1", "S2", 1, 1, "siblings or half-siblings (they share a parent)"],
    ["S1", "H", 1, 1, "siblings or half-siblings (they share a parent)"],
    ["A", "F", 2, 0, "grandparent and grandchild"],
    ["A", "S2", 2, 1, "aunt or uncle and niece or nephew"],
    ["A", "B", 2, 2, "first cousins (they share a grandparent)"],
    ["L3", "L0", 3, 0, "great-grandparent and great-grandchild"],
    ["S2", "C", 1, 3, "great-aunt or great-uncle and great-niece or great-nephew"],
    ["E", "F", 4, 0, "great-great-grandparent and descendant"],
    ["L4", "L0", 4, 0, "great-great-grandparent and descendant"],
  ];

  it.each(blocked)("blocks %s x %s (%i, %i): %s", async (a, b, da, db, description) => {
    const r = await check(a, b);
    expect(r.related).toBe(true);
    expect(r.distanceA).toBe(da);
    expect(r.distanceB).toBe(db);
    expect(r.description).toBe(description);
  });

  it("blocks the pairs a depth-2 rule would miss (great-grandparent, great-aunt)", async () => {
    expect((await check("L3", "L0")).related).toBe(true); // (0,3)
    expect((await check("S2", "C")).related).toBe(true); // (1,3)
  });

  const allowed: [string, string, string][] = [
    ["C", "D", "second cousins share an ancestor 3 and 3 generations back (sum 6)"],
    ["A", "D", "first cousin once removed (2 and 3, sum 5)"],
    ["E", "D", "(4 and 3, sum 7)"],
    ["L5", "L0", "five generations apart: never even looked at"],
    ["X1", "X2", "no recorded parents: nothing to compare"],
    ["nobody", "alsoNobody", "pigs that are not in the records"],
  ];
  it.each(allowed)("allows %s x %s: %s", async (a, b) => {
    expect((await check(a, b)).related).toBe(false);
  });

  it("uses the shortest route when an ancestor is reached more than one way", async () => {
    const d = await ancestorDistances("I", tree);
    expect(d.get("S1")).toBe(1);
    expect(d.get("H")).toBe(1);
    expect(d.get("F")).toBe(2); // via S1 and via H: both are 2
    expect(d.get("M")).toBe(2);
    expect(d.get("M9")).toBe(2);
  });

  it("looks up at most four generations per pig", async () => {
    const lookup = ped({ p1: ["p2", "p3"], p2: ["p4", "p5"], p4: ["p6", "p7"], p6: ["p8", "p9"], p8: ["p10", "p11"] });
    const d = await ancestorDistances("p1", lookup);
    expect(lookup.calls).toBe(4);
    expect(d.get("p8")).toBe(4);
    expect(d.has("p10")).toBe(false); // a fifth generation is never looked at
  });

  it("cannot loop on bad data (a pig that is its own ancestor)", async () => {
    const loop = ped({ a: ["b", null], b: ["a", null] });
    const d = await ancestorDistances("a", loop);
    expect([...d.keys()].sort()).toEqual(["a", "b"]);
    expect((await checkRelatedness("a", "z", loop)).related).toBe(false);
  });

  it("describes every distance pair that can be blocked", () => {
    for (let da = 0; da <= 4; da++)
      for (let db = 0; db <= 4 - da; db++) expect(describeRelationship(da, db)).not.toMatch(/^share an ancestor/);
  });
});

describe("cleanOverrideReason", () => {
  it("keeps a real reason, trimmed", () => {
    expect(cleanOverrideReason("  no other boar  ")).toEqual({ reason: "no other boar", tooLong: false });
    expect(cleanOverrideReason("繁殖需要")).toEqual({ reason: "繁殖需要", tooLong: false });
  });
  it("refuses blank, punctuation and too-short text", () => {
    for (const r of [undefined, null, "", "   ", ".", "??", "a.", "!!!!!!!"])
      expect(cleanOverrideReason(r)).toEqual({ reason: null, tooLong: false });
  });
  it("flags a reason over the limit", () => {
    expect(cleanOverrideReason("a".repeat(501))).toEqual({ reason: null, tooLong: true });
    expect(cleanOverrideReason("a".repeat(500)).reason).toHaveLength(500);
  });
});
