import { create } from "zustand";

// QUICK ADD STORE: the final shape (other code, e.g. the farrowing dialog, reads this).
//
//   useQuickAddStore.getState().open(defaults?)   open the Add pig dialog
//   useQuickAddStore.getState().close()           close it AND forget the defaults
//
//   open()  with no argument starts from NOTHING. It never reuses the previous call's defaults.
//   open({...}) opens with exactly those defaults. close() resets defaults to {}.
//
// QuickAddDefaults (all optional):
//   breed           "Landrace"            pre-selected breed (still editable)
//   dateOfBirth     "2026-12-29"          a calendar day, YYYY-MM-DD (the farrowing day)
//   motherId/Tag    sow id and the label to show before the names load
//   fatherId/Tag    boar id and its label
//   litterId        the Litter row id. When set, the pigs are created with litterId, and
//                   mother, father and date of birth are LOCKED (shown read-only "from the
//                   litter"); the dialog shows a "Litter L-0012" chip.
//   litterNumber    Litter.number as a NUMBER (12 shows as "L-0012", formatLitterNumber)
//   litterBornAlive the litter's live-born count: "Save & add another" cycles until this many
//                   piglets are in the litter, then closes.
//   litterAdded     how many piglets are already linked to the litter when the dialog opens
//                   (default 0). The server enforces the same cap whatever is passed here.
export interface QuickAddDefaults {
  breed?: string;
  dateOfBirth?: string;
  motherId?: string;
  motherTag?: string;
  fatherId?: string;
  fatherTag?: string;
  litterId?: string;
  litterNumber?: number;
  litterBornAlive?: number;
  litterAdded?: number;
}

interface QuickAddState {
  /** UI hint only (the server enforces permissions): set by the Topbar from the signed-in user's
   *  role, because the session no longer carries it. Decides whether "Restore that pig" shows. */
  viewerIsAdmin: boolean;
  setViewerIsAdmin: (v: boolean) => void;
  isOpen: boolean;
  defaults: QuickAddDefaults;
  open: (defaults?: QuickAddDefaults) => void;
  close: () => void;
  setDefaults: (d: QuickAddDefaults) => void;
}

export const useQuickAddStore = create<QuickAddState>((set) => ({
  viewerIsAdmin: false,
  setViewerIsAdmin: (viewerIsAdmin) => set({ viewerIsAdmin }),
  isOpen: false,
  defaults: {},
  open: (defaults) => set({ isOpen: true, defaults: defaults ? { ...defaults } : {} }),
  close: () => set({ isOpen: false, defaults: {} }),
  setDefaults: (defaults) => set({ defaults }),
}));
