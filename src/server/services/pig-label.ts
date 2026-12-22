// How a pig is shown when it has no tag. Tag ID is optional; the pig's name
// (from NameIssuance) always exists after the naming migration, and is shown in
// its place. See Nhoma-pig-naming-system.md.

/** Add to any `select`/`include` of a pig whose label you display. */
export const withName = { nameIssuance: { select: { name: true } } } as const;

export interface Labelled {
  tagId: string | null;
  nameIssuance?: { name: string } | null;
}

/** The tag if there is one, otherwise the name. Always a string. */
export function displayTag(pig: Labelled): string {
  return pig.tagId ?? pig.nameIssuance?.name ?? "(unnamed)";
}
