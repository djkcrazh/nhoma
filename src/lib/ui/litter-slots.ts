// Quick Add inside a litter: how many piglets can still be added. Pure.
// bornAlive is the litter's live-born count; `alreadyAdded` piglets were linked before this
// dialog opened (optional); `addedThisSession` is what this dialog saved. The server enforces
// the same cap, this only decides when "Save & add another" stops offering another.

export interface LitterSlots {
  remaining: number | null; // null = unknown cap (the opener gave no bornAlive)
  full: boolean;
}

export function litterSlots(bornAlive: number | undefined, alreadyAdded: number | undefined, addedThisSession: number): LitterSlots {
  if (bornAlive == null) return { remaining: null, full: false };
  const remaining = Math.max(0, bornAlive - (alreadyAdded ?? 0) - addedThisSession);
  return { remaining, full: remaining === 0 };
}
