import { describe, expect, it } from "vitest";
import { isPickerExpanded, pickerListState } from "./picker-state";

const s = (o: Partial<Parameters<typeof pickerListState>[0]>) =>
  pickerListState({ open: true, hasValue: false, loading: false, optionCount: 0, ...o });

describe("pickerListState", () => {
  it("is hidden while closed or while a pig is already picked", () => {
    expect(s({ open: false, optionCount: 3 })).toBe("hidden");
    expect(s({ hasValue: true, optionCount: 3 })).toBe("hidden");
  });
  it("shows the options when there are any, even while a newer search is loading", () => {
    expect(s({ optionCount: 2 })).toBe("options");
    expect(s({ optionCount: 2, loading: true })).toBe("options");
  });
  it("shows Searching… with no options yet, and No matches once the search has answered", () => {
    expect(s({ loading: true })).toBe("searching");
    expect(s({ loading: false })).toBe("empty");
  });
  it("is expanded whenever it shows anything: an open but empty picker keeps Escape for itself", () => {
    expect(isPickerExpanded(s({ optionCount: 0 }))).toBe(true);
    expect(isPickerExpanded(s({ loading: true }))).toBe(true);
    expect(isPickerExpanded(s({ optionCount: 1 }))).toBe(true);
    expect(isPickerExpanded(s({ open: false }))).toBe(false);
    expect(isPickerExpanded(s({ hasValue: true }))).toBe(false);
  });
});
