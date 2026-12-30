// What a PigPicker's dropdown is showing. One rule, used for the list AND for aria-expanded, so the
// dialog around it (components/ui/Modal.tsx: Escape closes only an `aria-expanded="true"` combobox)
// and the picker always agree on whether the list is open.

export type PickerListState = "hidden" | "searching" | "options" | "empty";

export function pickerListState(p: { open: boolean; hasValue: boolean; loading: boolean; optionCount: number }): PickerListState {
  if (!p.open || p.hasValue) return "hidden";
  if (p.optionCount > 0) return "options";
  return p.loading ? "searching" : "empty";
}

/** The picker counts as expanded exactly when it shows something (options, "Searching…" or "No matches"). */
export const isPickerExpanded = (s: PickerListState): boolean => s !== "hidden";
