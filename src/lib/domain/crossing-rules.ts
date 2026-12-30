// Pure rules for recording a crossing. No database. See src/lib/domain/breeding-rules.md.

import { addDays, daysBetween } from "./dates";
import type { BreedingShortfall } from "./compute";
import type { FarmSettings } from "./types";

export interface EarlierBreeding {
  crossingDate: Date;
  status: string; // ACTIVE | FARROWED | FAILED | ABORTED
  /** The litter's farrowing day, when the breeding farrowed. */
  farrowedAt: Date | null;
}

/**
 * Does a new crossing on `crossingDate` fall inside an earlier pregnancy of the same sow?
 *
 * A pregnancy that ended in a litter occupies the sow from its crossing day THROUGH its
 * farrowing day, both ends included. So a new crossing is refused on the farrowing day itself
 * and allowed from the day after. Crossings are entered in date order: a date on or before the
 * most recent farrowing is refused, which also covers any date inside an earlier pregnancy.
 * (A farrowed breeding with no litter on file, which should not happen, is taken to last
 * `gestationDays` from its crossing.)
 *
 * FAILED and ABORTED breedings end on their own crossing day (nothing records when the sow
 * lost them) and never block. ACTIVE ones are not handled here: a sow can have only one.
 *
 * Returns the breeding that is in the way, or null.
 */
export function findOverlap(
  crossingDate: Date,
  earlier: EarlierBreeding[],
  gestationDays: number
): { breeding: EarlierBreeding; end: Date } | null {
  let worst: { breeding: EarlierBreeding; end: Date } | null = null;
  for (const b of earlier) {
    if (b.status !== "FARROWED") continue;
    const end = b.farrowedAt ?? addDays(b.crossingDate, gestationDays);
    if (daysBetween(crossingDate, end) >= 0 && (!worst || end > worst.end)) worst = { breeding: b, end };
  }
  return worst;
}

/** "S1 is 120 days old; crossing normally starts at 240 days and 120 kg" */
export function eligibilityMessage(tag: string, s: BreedingShortfall, settings: FarmSettings): string {
  const is: string[] = [];
  if (s.tooYoung) is.push(`is ${s.ageDays} days old`);
  if (s.tooLight) is.push(s.weightKg === null ? "has no weight recorded" : `weighs ${s.weightKg} kg`);
  return `${tag} ${is.join(" and ")}; crossing normally starts at ${settings.breedingMinAgeDaysFemale} days and ${settings.breedingMinWeightKgFemale} kg.`;
}
