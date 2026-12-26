// Pig names. See the family-tree section of AGENTS.md. Pure functions only (no database).
//
// A pig's name is an OPTIONAL, free-text label (Pig.name, up to 64 characters, unique per
// farm when set). Nothing about lineage depends on it: parents are linked by id.
//
// Some farms want a scheme, so the Add pig form SUGGESTS names in this one:
// one letter + a three-digit number, such as "A100". The alphabet skips I and O (they look
// like 1 and 0) and X (reserved to mean "unknown parent" inside a tag), leaving 23 letters.
// With numbers 100..999 that is 23 * 900 = 20,700 names. Suggestions run through the letters
// first: A100, B100, ... Z100, A101, ... Z999. A person can always type something else.

export const MAX_NAME_LENGTH = 64;

/**
 * What makes two names the same: case, surrounding spaces and Unicode look-alike forms (NFKC:
 * full-width letters, ligatures) do not matter. Stored as Pig.nameKey.
 */
export const nameKey = (name: string) => name.normalize("NFKC").trim().toLowerCase();

/**
 * Characters a name may not contain: control and invisible format characters (zero-width
 * space, joiners, direction marks...), which would let "Rosie" and "Ros\u200Bie" look identical.
 */
export const INVISIBLE_CHARACTERS = /[\p{Cc}\p{Cf}]/u;
export const MAX_TAG_LENGTH = 128;

export const NAME_LETTERS = "ABCDEFGHJKLMNPQRSTUVWYZ";
export const NAME_FIRST_NUMBER = 100;
export const NAME_LAST_NUMBER = 999;
export const NAME_COUNT = NAME_LETTERS.length * (NAME_LAST_NUMBER - NAME_FIRST_NUMBER + 1); // 20,700
export const NAME_PATTERN = /^[A-HJ-NP-WYZ][1-9][0-9]{2}$/;

export function isValidName(value: string): boolean {
  return NAME_PATTERN.test(value);
}

/** The position of a name in issue order (A100 = 0). Throws on an invalid name. */
export function nameToOrdinal(name: string): number {
  if (!isValidName(name)) throw new RangeError(`Not a valid pig name: "${name}"`);
  const letterIndex = NAME_LETTERS.indexOf(name[0]);
  const number = parseInt(name.slice(1), 10);
  return (number - NAME_FIRST_NUMBER) * NAME_LETTERS.length + letterIndex;
}

/** The name at a position in issue order (0 = A100). Throws outside 0..20699. */
export function ordinalToName(ordinal: number): string {
  if (!Number.isInteger(ordinal) || ordinal < 0 || ordinal >= NAME_COUNT)
    throw new RangeError(`Name ordinal out of range: ${ordinal}`);
  const letter = NAME_LETTERS[ordinal % NAME_LETTERS.length];
  const number = NAME_FIRST_NUMBER + Math.floor(ordinal / NAME_LETTERS.length);
  return `${letter}${number}`;
}

/** Written in a tag where a parent is not recorded (or has no name). */
export const UNKNOWN_PARENT = "XXXX";

/**
 * The recommended tag for a pig: its name, then its sire's and dam's names.
 *   no parents known      ->  A100
 *   both known            ->  C100-A100-B100
 *   one known             ->  E100-A100-XXXX   or   E100-XXXX-B100
 * A parent name that is not an A100-style name counts as unknown, so free-form names never
 * leak into someone else's tag. If the pig's own name has characters a tag cannot hold
 * (a space, an apostrophe) there is no recommendation and the tag is left to the person.
 */
export function composeTag(name: string, sireName?: string | null, damName?: string | null): string {
  if (!/^[A-Za-z0-9_]+$/.test(name)) return "";
  // Tags are upper case everywhere (the form upper-cases typed tags), so "Bella" -> "BELLA-...".
  const own = name.toUpperCase();
  const asParent = (n?: string | null) => (n && isValidName(n.trim().toUpperCase()) ? n.trim().toUpperCase() : null);
  const sire = asParent(sireName);
  const dam = asParent(damName);
  if (!sire && !dam) return own;
  return `${own}-${sire ?? UNKNOWN_PARENT}-${dam ?? UNKNOWN_PARENT}`;
}

/**
 * The name to pre-fill for the next pig: the lowest name in the scheme that nobody has.
 * It always takes the lowest free one, so if Z999 is taken the suggestion goes back to the
 * lowest gap. Names that do not follow the scheme ("Bella") never block a suggestion, and
 * comparison ignores case. Returns null when all 20,700 are taken.
 */
export function suggestNextName(taken: Iterable<string>): string | null {
  const used = new Set<number>();
  for (const name of taken) {
    const upper = name.trim().toUpperCase();
    if (isValidName(upper)) used.add(nameToOrdinal(upper));
  }
  for (let i = 0; i < NAME_COUNT; i++) if (!used.has(i)) return ordinalToName(i);
  return null;
}
