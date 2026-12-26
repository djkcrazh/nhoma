// How a pig is shown when it has no tag: Tag ID is optional, so its name stands in for it.
// See the family-tree section of AGENTS.md.

export interface Labelled {
  tagId: string | null;
  name?: string | null;
}

/** The tag if there is one, otherwise the name. Always a string. */
export function displayTag(pig: Labelled): string {
  return pig.tagId ?? pig.name ?? "(unnamed)";
}
