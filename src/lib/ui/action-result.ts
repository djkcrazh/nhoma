// Reading the extra fields of a failed server action. The actions layer returns
// { ok:false, error, code?, data? }; `data` carries structured details such as the id of the
// removed pig that a name or tag clashes with (code CLASH_WITH_REMOVED).

export function removedPigIdOf(res: unknown): string | null {
  const id = (res as { data?: { removedPigId?: unknown } } | null)?.data?.removedPigId;
  return typeof id === "string" && id ? id : null;
}

export function isRemovedClash(res: { ok: boolean; code?: string }): boolean {
  return !res.ok && res.code === "CLASH_WITH_REMOVED";
}

/** What a bulk action reports: "3 updated, 2 skipped (sold pigs cannot be inactive)". */
export interface BulkOutcome {
  done: number;
  skipped: { id: string; reason: string }[];
  /** Pigs the action tried and could not change (an error, not a rule). */
  failures?: { id: string; reason: string }[];
}

export function describeBulk(r: BulkOutcome): string {
  const skipped = r.skipped.length;
  const failed = r.failures?.length ?? 0;
  let text = `${r.done} updated`;
  if (skipped) {
    const reasons = [...new Set(r.skipped.map((s) => s.reason))];
    const shown = reasons.slice(0, 2).join("; ") + (reasons.length > 2 ? "; …" : "");
    text += `, ${skipped} skipped (${shown})`;
  }
  if (failed) text += `, ${failed} failed`;
  return text;
}
