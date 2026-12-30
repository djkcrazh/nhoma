// Pig rules that need no database: litter linking, breed spelling, the removed-pig messages.
// The family tree stays the only source of lineage (see AGENTS.md): a litter link is checked
// AGAINST the parent links, it never replaces them.

import { toDateInput } from "./dates";

export const MAX_BREED_LENGTH = 64;

/** Trim and collapse runs of spaces ("  Large   White " -> "Large White"). */
export function cleanBreed(raw: string): string {
  return raw.trim().replace(/\s+/g, " ");
}

/** The farm's own spelling if the same breed (ignoring case) is already known, else the cleaned text. */
export function canonicalBreed(raw: string, known: Iterable<string>): string {
  const clean = cleanBreed(raw);
  const key = clean.toLowerCase();
  for (const k of known) if (k.toLowerCase() === key) return k;
  return clean;
}

export interface LitterFacts {
  sowId: string;
  boarId: string | null;
  farrowedAt: Date;
  bornAlive: number;
}

/**
 * May a pig join this litter? Returns a plain-language reason when it may not, otherwise null.
 *   - its mother is the litter's sow
 *   - its date of birth is the litter's farrowing day
 *   - the litter's linked piglets (live ones, counting this one) do not exceed bornAlive
 * `otherLinkedCount` = live piglets ALREADY linked to the litter, not counting this pig.
 */
export function litterLinkProblem(args: {
  litter: LitterFacts;
  motherId: string | null | undefined;
  dateOfBirth: Date;
  otherLinkedCount: number;
}): string | null {
  const { litter, motherId, dateOfBirth, otherLinkedCount } = args;
  if (motherId !== litter.sowId) return "This litter was born to a different sow. The pig's mother must be the litter's sow.";
  if (toDateInput(dateOfBirth) !== toDateInput(litter.farrowedAt))
    return `This litter was born on ${toDateInput(litter.farrowedAt)}. The pig's birth date must be the same day.`;
  if (otherLinkedCount + 1 > litter.bornAlive)
    return `This litter had ${litter.bornAlive} born alive and ${otherLinkedCount} piglet${otherLinkedCount === 1 ? " is" : "s are"} already linked. No room for another.`;
  return null;
}

/** The exact wording for a name or tag held by a removed pig (build-plan decision 4). */
export function removedClashMessage(kind: "name" | "tag", value: string): string {
  return kind === "name"
    ? `The name "${value}" belongs to a removed pig. Please choose another name (or restore the deleted pig).`
    : `The tag "${value}" belongs to a removed pig. Please choose another tag (or restore the deleted pig).`;
}

/** "" and whitespace mean "no parent": never write an empty string into a foreign key. */
export function emptyToNull(v: string | null | undefined): string | null {
  if (v === null || v === undefined) return null;
  return v.trim() === "" ? null : v;
}
