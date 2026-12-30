// Row selection in the Pigs table. Pure.
//
// A selection belongs to ONE view (search + filters + sort + page + page size). When the view
// changes the selection is dropped, and a bulk action only ever acts on selected rows that are
// on screen now (the old code kept ids from pages the person could no longer see, and "Delete 3
// pigs" could delete rows that were not visible).

export type SelectionState = { viewKey: string; ids: Record<string, boolean> };

export const emptySelection: SelectionState = { viewKey: "", ids: {} };

/** A stable key for "the same list": any change to it clears the selection. */
export function viewKeyOf(view: Record<string, string | number | boolean | undefined>): string {
  return Object.keys(view)
    .sort()
    .map((k) => `${k}=${view[k] ?? ""}`)
    .join("&");
}

/** The selected ids that are real, visible rows of the current view. */
export function visibleSelectedIds(state: SelectionState, viewKey: string, visibleIds: string[]): string[] {
  if (state.viewKey !== viewKey) return [];
  const visible = new Set(visibleIds);
  return Object.keys(state.ids).filter((id) => state.ids[id] && visible.has(id));
}

/** The table's row-selection map for the current view (what the checkboxes show). */
export function effectiveSelection(state: SelectionState, viewKey: string, visibleIds: string[]): Record<string, boolean> {
  return Object.fromEntries(visibleSelectedIds(state, viewKey, visibleIds).map((id) => [id, true]));
}

export function withoutId(state: SelectionState, id: string): SelectionState {
  const ids = { ...state.ids };
  delete ids[id];
  return { ...state, ids };
}
