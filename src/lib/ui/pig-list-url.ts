// The Pigs page address, built in one place. Pure.
//
// Rules (each one was a bug):
//  - pageSize stays in the address on every navigation (Next, filter, sort, search). It used to be
//    dropped, so choosing "100 / page" and then clicking Next went back to 25.
//  - Changing a filter, the sort, the search or the page size goes back to page 1 and keeps the rest.
//    Only an explicit `page` in the patch moves to another page.
//  - Blank values are left out, so the address stays short.

export interface PigsUrlState {
  search?: string;
  quick?: string;
  breed?: string;
  sort?: string;
  closed?: string; // "1" or ""
  removed?: string; // "1" or "" (admin: the removed-pigs view)
  pageSize?: string;
  page?: string;
}

const ORDER: (keyof PigsUrlState)[] = ["search", "quick", "breed", "sort", "closed", "removed", "pageSize", "page"];

export function buildPigsQuery(current: PigsUrlState, patch: Partial<Record<keyof PigsUrlState, string | undefined>>): string {
  const merged: PigsUrlState = { ...current };
  const touchesView = Object.keys(patch).some((k) => k !== "page");
  if (touchesView && !("page" in patch)) merged.page = undefined;
  for (const [k, v] of Object.entries(patch)) merged[k as keyof PigsUrlState] = v;
  const sp = new URLSearchParams();
  for (const k of ORDER) {
    const v = merged[k];
    if (v === undefined || v === "") continue;
    if (k === "page" && v === "1") continue;
    sp.set(k, v);
  }
  const s = sp.toString();
  return s ? `?${s}` : "";
}
