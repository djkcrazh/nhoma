// Pig names: one letter + a three-digit number, such as "A100".
// See Nhoma-pig-naming-system.md. Pure functions only (no database).
//
// The alphabet skips I and O (they look like 1 and 0) and X (reserved to mean
// "unknown parent"), which leaves 23 letters. With numbers 100..999 that is
// 23 * 900 = 20,700 names per farm. Issue order runs through the letters first:
// A100, B100, ... Z100, A101, ... Z999. A name's position in that order is its
// "ordinal", 0..20699. Keep these constants in step with the CHECK constraints
// in prisma/migrations/20261222190000_name_issuance_grandparents_optional_tag.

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
 * A parent name that is not a valid name counts as unknown.
 */
export function composeTag(name: string, sireName?: string | null, damName?: string | null): string {
  const sire = sireName && isValidName(sireName) ? sireName : null;
  const dam = damName && isValidName(damName) ? damName : null;
  if (!sire && !dam) return name;
  return `${name}-${sire ?? UNKNOWN_PARENT}-${dam ?? UNKNOWN_PARENT}`;
}

/**
 * The part of a tag before its first dash, if (and only if) it is a valid name.
 * Used to VALIDATE a typed tag against the pig's own name. It must never be
 * used to learn anything about a pig's parents.
 */
export function leadingNameOfTag(tag: string | null | undefined): string | null {
  if (!tag) return null;
  const first = tag.split("-")[0];
  return isValidName(first) ? first : null;
}
