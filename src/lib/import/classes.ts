// =============================================================================
// classes.ts: the words a Ghanaian pig farm uses to CALL a pig, and what they mean.
//
// TWO FAMILIES (from the owner; the Python twin of this file is evals/nhoma_evals/classes.py)
//   AGE classes   piglet -> weaner -> grower -> finisher   (young to old). Each farm decides the
//                 cutoffs (the age in days at which a pig moves up a class).
//   SEX classes   boar   = an uncastrated (entire) male
//                 sow    = a female that has farrowed
//                 gilt   = a young female not yet bred
//                 barrow = a castrated male
//
// TWO RULES THAT MATTER
//   1. Age class is DERIVED from the birth date and the farm's cutoffs. It is NEVER stored on a pig.
//      A class written in a spreadsheet is only a CLAIM, which can be checked against the birth date.
//   2. A sex class implies a sex (and, for boar/barrow, whether the pig is castrated), so a file with
//      a "Sow / Boar / Gilt / Barrow" column can supply the sex of every pig.
//
// WHAT IS IN HERE
//   * the eight canonical classes and which family each belongs to
//   * BUILT-IN WORDS (Boar, Boars, Sow, Sows ...) matched ignoring case and outer spaces
//   * resolveClass(word, mapping): built-in words first, then the file's own word table
//     (`transforms.classValues`, e.g. {"Sucker": "piglet"}, written by a person or proposed by a model)
//   * ageClassOf(dob, asOf, cutoffs): the derived age class
//
// This file is "pure" like the rest of the importer: no database, no clock (the caller passes `asOf`).
// It must not import mapping.ts at runtime (mapping.ts imports THIS file for the list of classes), so it
// only uses `import type` from there.
//
// TYPESCRIPT-FOR-PYTHON-READERS cheat sheet: see README.md in this folder.
// =============================================================================

// `import type` = only for type checking, erased at runtime (Python: `if TYPE_CHECKING: from .mapping import ...`).
import type { ImportMapping } from "./mapping";

// `as const` freezes the lists and keeps the exact strings (Python: tuples of Literal strings).
export const AGE_CLASSES = ["piglet", "weaner", "grower", "finisher"] as const; // young to old
export const SEX_CLASSES = ["boar", "sow", "gilt", "barrow"] as const;
export const ALL_CLASSES = [...AGE_CLASSES, ...SEX_CLASSES] as const;

// Types: "any one of those strings". Python: `AgeClass = Literal["piglet", ...]`.
export type AgeClass = (typeof AGE_CLASSES)[number];
export type SexClass = (typeof SEX_CLASSES)[number];
export type CanonicalClass = (typeof ALL_CLASSES)[number];

/** Which family a canonical class belongs to. Python: `family_of(cls) -> "age" | "sex"`. */
export const isAgeClass = (c: CanonicalClass): c is AgeClass => (AGE_CLASSES as readonly string[]).includes(c);
export const isSexClass = (c: CanonicalClass): c is SexClass => (SEX_CLASSES as readonly string[]).includes(c);

/**
 * What a sex class says about the pig. `castrated: undefined` = the class says nothing about it
 * (a sow or gilt is female, and castration only matters for males).
 * Python: SEX_CLASS_IMPLIES = {"boar": {"sex": "MALE", "castrated": False}, ...}
 */
export const SEX_CLASS_IMPLIES: Record<SexClass, { sex: "MALE" | "FEMALE"; castrated: boolean | undefined }> = {
  boar: { sex: "MALE", castrated: false },
  barrow: { sex: "MALE", castrated: true },
  sow: { sex: "FEMALE", castrated: undefined },
  gilt: { sex: "FEMALE", castrated: undefined },
};

// ---------------------------------------------------------------------------
// 1. WORDS
// ---------------------------------------------------------------------------

/** Lower-case, trim, and squeeze inner spaces: " Boars " -> "boars". Python: " ".join(s.lower().split()) */
export const normalizeClassWord = (raw: string): string => raw.trim().toLowerCase().replace(/\s+/g, " ");

// The built-in words: each class, singular and plural. A Map (not a plain object) so a cell reading
// "constructor" can never match something inherited from Object.prototype.
// Python: BUILTIN_WORDS = {word: cls for cls in ALL_CLASSES for word in (cls, cls + "s")}
const BUILTIN_CLASS_WORDS: ReadonlyMap<string, CanonicalClass> = new Map(
  ALL_CLASSES.flatMap((c) => [
    [c, c],
    [`${c}s`, c],
  ] as [string, CanonicalClass][]),
);

/** The class a built-in word means ("Boars" -> "boar"), or undefined when it is not one of the eight. */
export const builtinClass = (raw: string): CanonicalClass | undefined => BUILTIN_CLASS_WORDS.get(normalizeClassWord(raw));

/**
 * The file's own word table (`transforms.classValues`), keys compared ignoring case. Old mappings have
 * no such table (it is optional), which reads as an empty one.
 */
// `ReadonlyMap` = a dict you do not modify. `?? {}` = "or an empty dict when the key is missing".
export function classTable(mapping: Pick<ImportMapping, "transforms">): ReadonlyMap<string, CanonicalClass> {
  const table = mapping.transforms.classValues ?? {};
  return new Map(Object.entries(table).map(([k, v]) => [normalizeClassWord(k), v]));
}

/**
 * What a word in a classification column means: the built-in words first, then the file's own table.
 * undefined = nobody knows (a person must say, through `classValues`).
 *
 * Python version:
 *     def resolve_class(raw, mapping):
 *         key = " ".join(raw.lower().split())
 *         return BUILTIN_WORDS.get(key) or class_table(mapping).get(key)
 *
 * Because built-ins win, a file's table cannot redefine "Sow" or "Piglet"; it only adds farm words.
 */
export function resolveClass(raw: string, mapping: Pick<ImportMapping, "transforms">): CanonicalClass | undefined {
  return builtinClass(raw) ?? classTable(mapping).get(normalizeClassWord(raw));
}

// ---------------------------------------------------------------------------
// 2. AGE CLASS FROM THE BIRTH DATE
// ---------------------------------------------------------------------------

/**
 * Days of age at which a pig MOVES UP a class. Each farm chooses its own.
 *   piglet: 0 .. weanerFrom-1 days;  weaner: weanerFrom .. growerFrom-1;  grower: growerFrom .. finisherFrom-1;
 *   finisher: finisherFrom onwards.
 * Python: `@dataclass(frozen=True) class AgeCutoffs: weaner_from: int; grower_from: int; finisher_from: int`
 */
export interface AgeCutoffs {
  weanerFrom: number;
  growerFrom: number;
  finisherFrom: number;
}

/**
 * ASSUMPTION, NOT A MEASUREMENT: 8 / 16 / 24 weeks. A placeholder until a real Ghanaian farm gives its numbers
 * (the same placeholder as DEFAULT_CUTOFFS in evals/nhoma_evals/classes.py).
 */
export const DEFAULT_CUTOFFS: AgeCutoffs = { weanerFrom: 56, growerFrom: 112, finisherFrom: 168 };

/** True when the cutoffs are whole, positive and strictly increasing (what the Python AgeCutoffs insists on). */
export const validCutoffs = (c: AgeCutoffs): boolean =>
  Number.isInteger(c.weanerFrom) && Number.isInteger(c.growerFrom) && Number.isInteger(c.finisherFrom) && 0 < c.weanerFrom && c.weanerFrom < c.growerFrom && c.growerFrom < c.finisherFrom;

const MS_PER_DAY = 86_400_000;

// "2026-05-01" -> a UTC timestamp; null when it is not a real calendar date. (Python: date.fromisoformat.)
function isoToUtcMs(iso: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = Date.UTC(y, mo - 1, d);
  const back = new Date(t);
  // JavaScript rolls impossible dates over (Feb 31 -> Mar 3), so check the date came back unchanged.
  return back.getUTCFullYear() === y && back.getUTCMonth() === mo - 1 && back.getUTCDate() === d ? t : null;
}

/**
 * The age class of a pig on `asOf` (both "yyyy-MM-dd"): the same answer as `age_class()` in classes.py.
 * Returns null when either date is not a real date, or the pig was not yet born on `asOf` (Python raises
 * an error there; this importer never throws on a bad cell, it reports it). Throws only for impossible
 * cutoffs, which is a programming mistake, not a data problem.
 *
 *     age_class(date(2026,1,1), date(2026,3,1))   # 59 days with the default cutoffs -> "weaner"
 */
export function ageClassOf(dateOfBirth: string, asOf: string, cutoffs: AgeCutoffs = DEFAULT_CUTOFFS): AgeClass | null {
  if (!validCutoffs(cutoffs)) throw new Error("cutoffs must be increasing positive whole numbers of days");
  const born = isoToUtcMs(dateOfBirth);
  const today = isoToUtcMs(asOf);
  if (born === null || today === null) return null;
  const days = Math.round((today - born) / MS_PER_DAY);
  if (days < 0) return null;
  if (days < cutoffs.weanerFrom) return "piglet";
  if (days < cutoffs.growerFrom) return "weaner";
  if (days < cutoffs.finisherFrom) return "grower";
  return "finisher";
}
