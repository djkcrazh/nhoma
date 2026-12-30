// Source contract: the Mother and Father pickers of the add and edit forms must search with
// `forParent` (a dead or sold pig is still a valid parent); the crossing form must not (a dead pig
// cannot be crossed). Without this, the prop can silently vanish in a refactor and dead parents
// stop appearing again.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const read = (rel: string) => readFileSync(join(__dirname, rel), "utf8");
/** Every <PigPicker ... /> element's text. */
const pickers = (src: string) => src.match(/<PigPicker\b[\s\S]*?\/>/g) ?? [];
const withLabel = (src: string, label: RegExp) => pickers(src).filter((p) => label.test(p));

describe("PigPicker forParent wiring", () => {
  for (const file of ["QuickAddModal.tsx", "EditPigModal.tsx"]) {
    it(`${file}: Mother and Father pickers pass forParent`, () => {
      const src = read(file);
      const mother = withLabel(src, /label="Mother/);
      const father = withLabel(src, /label="Father/);
      expect(mother).toHaveLength(1);
      expect(father).toHaveLength(1);
      for (const p of [...mother, ...father]) expect(p).toMatch(/\bforParent\b/);
    });
  }

  it("RecordCrossingModal does not pass forParent to any picker", () => {
    const src = read("../breeding/RecordCrossingModal.tsx");
    expect(pickers(src).length).toBeGreaterThanOrEqual(2);
    for (const p of pickers(src)) expect(p).not.toMatch(/forParent/);
  });

  it("PigPicker hands forParent to the search action", () => {
    expect(read("PigPicker.tsx")).toMatch(/searchPigOptionsAction\(q\.trim\(\), sex, \{ forParent \}\)/);
  });

  it("the picker's aria-expanded and its listbox use the same rule (so Escape in an empty list does not close the dialog)", () => {
    const src = read("PigPicker.tsx");
    expect(src).toContain("aria-expanded={expanded}");
    expect(src).toMatch(/\{expanded && \(/);
    expect(src).toContain("No matches");
  });
});
