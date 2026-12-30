// =============================================================================
// mapping.ts: the heart of the CSV import. Read this file first.
//
// THE PROBLEM IT SOLVES
//   Every farm's spreadsheet has different column names, date styles, number
//   styles and words for "male/female". A "mapping" is a small piece of DATA
//   that says how to read ONE particular farm's file:
//
//       {"fields": {"tagId": {"source": "Pig No"}, "sex": {"source": "Sex"}, ...},
//        "transforms": {"dateFormat": "dd/MM/yyyy", "dateFormatConfirmed": true,
//                       "numberFormat": "en", "sexValues": {"Sow": "FEMALE"}, ...}}
//
//   `applyMapping(records, mapping)` then turns the farm's raw rows into Nhoma's
//   standard rows. The mapping can be written by a person (the mapping screen),
//   by the deterministic guesser (suggest.ts), or, in Phase 3, by an AI model.
//   An AI never gets to run code: it can only produce this JSON, and the JSON is
//   checked by the strict schema below. That is the safety idea of the whole design.
//
// CLASS COLUMNS (added later; see classes.ts)
//   A file may also carry a column of what the farm CALLS a pig: boar/sow/gilt/barrow or
//   piglet/weaner/grower/finisher. Three optional fields (`ageClassification`, `genderClassification`,
//   `classification`) and an optional word table (`transforms.classValues`) describe them. They are not
//   stored on a pig; `applyMapping` uses a sex class to fill in sex/castrated and `readClasses` below
//   reports contradictions.
//
// WHAT AN EVALUATION CARES ABOUT
//   * `importMappingSchema`  : the exact shape a proposed mapping must have.
//   * `applyMapping`         : given records + mapping -> standard rows + issues.
//   * the two "needs...Confirmation" functions: the human-in-the-loop guards.
//
// TYPESCRIPT-FOR-PYTHON-READERS cheat sheet: see README.md in this folder.
// =============================================================================

// `import { a, b } from "x"` = Python's `from x import a, b`.
// "zod" is a validation library. Python equivalent: `pydantic`.
import { z } from "zod";
import { CLASSIFICATION_COLUMNS, IMPORT_COLUMNS, type ClassificationColumn, type ImportColumn } from "./columns";
// The eight class names, and how a class word is read (see classes.ts). classes.ts must not import this
// file back at runtime (it only uses `import type`), otherwise the two would load each other in a circle.
import { ALL_CLASSES, SEX_CLASS_IMPLIES, isAgeClass, isSexClass, resolveClass, type AgeClass, type CanonicalClass, type SexClass } from "./classes";
// `import type { ... }` means "I only need this for type checking; don't load it at runtime".
// (Python: `if TYPE_CHECKING: from .validate import ImportRow`.)
import type { ImportRow } from "./validate";

/**
 * A farm's import template: which column in THEIR file feeds each Nhoma field,
 * and how to translate their values. It is plain data (no code), validated
 * strictly, so it is safe to store, diff, and later have a model propose.
 * Transforms come from a closed set implemented below.
 */

// ---------------------------------------------------------------------------
// 1. THE ALLOWED CHOICES
// ---------------------------------------------------------------------------

// Every date style we know how to read. The strings are the names a farmer would recognise:
//   dd = day, MM = month, yyyy = year.   "iso" means 2026-01-15 (year-month-day).
// Python: `DATE_FORMATS = ("iso", "dd/MM/yyyy", ...)`
export const DATE_FORMATS = [
  "iso",
  "dd/MM/yyyy",
  "MM/dd/yyyy",
  "dd.MM.yyyy",
  "MM.dd.yyyy",
  "dd-MM-yyyy",
  "MM-dd-yyyy",
  "dd/MM/yy", // two-digit year: 03/04/24 (the Ningo-Prampram weekly report uses this)
  "MM/dd/yy",
  "dd-MMM-yy", // month spelled out: 03-Apr-24
  "d MMM yyyy", // month spelled out: 3 Apr 2024
  "yyyy/MM/dd",
  "yyyy年M月d日",
] as const;
// The type "any one of those strings". Python: `DateFormat = Literal["iso", "dd/MM/yyyy", ...]`
export type DateFormat = (typeof DATE_FORMATS)[number];

// How a file writes numbers:
//   "en" = 1,234.5  (comma groups thousands, period is the decimal point)  <- Ghana, UK, US
//   "eu" = 1.234,5  (period groups thousands, comma is the decimal point)  <- France, Spain, ...
export const NUMBER_FORMATS = ["en", "eu"] as const;
export type NumberFormat = (typeof NUMBER_FORMATS)[number];

/** Formats that differ only in whether the day or the month comes first. */
// Pairs of date styles that look identical but swap day and month.
// `readonly (readonly [DateFormat, DateFormat])[]` = a read-only list of read-only 2-tuples.
// Python: `DATE_ORDER_PAIRS: Sequence[tuple[DateFormat, DateFormat]] = (("dd/MM/yyyy", "MM/dd/yyyy"), ...)`
const DATE_ORDER_PAIRS: readonly (readonly [DateFormat, DateFormat])[] = [
  ["dd/MM/yyyy", "MM/dd/yyyy"],
  ["dd.MM.yyyy", "MM.dd.yyyy"],
  ["dd-MM-yyyy", "MM-dd-yyyy"],
  ["dd/MM/yy", "MM/dd/yy"],
];

/** The same format with day and month swapped, or null when the order is not in doubt (ISO, year-first, CJK). */
// Example: dateOrderAlternative("dd/MM/yyyy") -> "MM/dd/yyyy";  dateOrderAlternative("iso") -> null.
// `DateFormat | null` means the function returns either a DateFormat or `null` (Python: `None`).
// Python version:
//     for a, b in DATE_ORDER_PAIRS:
//         if fmt == a: return b
//         if fmt == b: return a
//     return None
export function dateOrderAlternative(format: DateFormat): DateFormat | null {
  for (const [a, b] of DATE_ORDER_PAIRS) {
    if (format === a) return b;
    if (format === b) return a;
  }
  return null;
}

// "Is this date style one where day/month order is in doubt?"  (True for dd/MM/yyyy etc., False for ISO.)
// `(x) => expr` is a one-line function (Python: `lambda x: expr`). `!==` is Python's `!=`.
export const isDateOrderSensitive = (format: DateFormat): boolean => dateOrderAlternative(format) !== null;

// ---------------------------------------------------------------------------
// 2. THE SCHEMA: the exact shape a mapping must have
// ---------------------------------------------------------------------------
// Think of `z.strictObject({...})` as a pydantic model with `extra="forbid"`: unknown keys are errors.
// `z.string().max(200).nullable()` = `Optional[constr(max_length=200)]`.
// `.optional()` = the key may be missing entirely.

// How ONE Nhoma field is filled from the farm's file.
const fieldSchema = z.strictObject({
  /** Header of the column in the uploaded file, or null when the file has none. */
  source: z.string().max(200).nullable(),
  /** Used when the column is absent or the cell is blank (e.g. breed "Mixed Breed"). */
  default: z.string().max(200).optional(),
  /** How sure whoever proposed this match is (0-1). Informational; set by a suggester or agent. */
  confidence: z.number().min(0).max(1).optional(),
  /** One line on why the match was proposed, shown to the human reviewer. */
  reason: z.string().max(300).optional(),
});

// A helper that builds "a dict with at most 100 string keys whose values satisfy `value`".
// `<T extends z.ZodType>` is a GENERIC (a type parameter). Python: `def bounded_record(value: Type[T]) -> ...`.
// You can ignore the generics syntax: just read it as "a function that makes a bounded dict-validator".
const boundedRecord = <T extends z.ZodType>(value: T) =>
  z.record(z.string().max(100), value).refine((r) => Object.keys(r).length <= 100, "Too many entries");

// THE MAPPING SCHEMA. A proposal from the suggester, a person or an AI must pass this.
export const importMappingSchema = z.strictObject({
  version: z.literal(1), // always the number 1 for now (Python: Literal[1])
  // One entry per Nhoma field. Each is optional because a farm's file may not have every column.
  fields: z.strictObject({
    tagId: fieldSchema.optional(),
    breed: fieldSchema.optional(),
    sex: fieldSchema.optional(),
    dateOfBirth: fieldSchema.optional(),
    weightKg: fieldSchema.optional(),
    motherTagId: fieldSchema.optional(),
    fatherTagId: fieldSchema.optional(),
    castrated: fieldSchema.optional(),
    notes: fieldSchema.optional(),
    // CLASSIFICATION COLUMNS (optional; see classes.ts). They are NOT stored on a pig: a sex class can
    // fill in sex/castrated when the file has no such column, and an age class is only checked against
    // the birth date. An old mapping without them stays valid.
    ageClassification: fieldSchema.optional(), // a column of piglet / weaner / grower / finisher
    genderClassification: fieldSchema.optional(), // a column of boar / sow / gilt / barrow
    classification: fieldSchema.optional(), // one column holding either kind, one class per row
  }),
  // How to translate the VALUES in those columns.
  transforms: z.strictObject({
    /** Farm vocabulary for sex, keys compared case-insensitively ("truie" -> FEMALE). */
    // e.g. {"Sow": "FEMALE", "Boar": "MALE"}: what this farm's words mean.
    sexValues: boundedRecord(z.enum(["MALE", "FEMALE"])),
    dateFormat: z.enum(DATE_FORMATS), // which of the date styles above this file uses
    /**
     * A person confirmed the day/month order. Required before anything is
     * written when the format is order-sensitive (see needsDateOrderConfirmation),
     * so a suggester or agent can propose a format but never import on its own say-so.
     */
    // HUMAN-IN-THE-LOOP FLAG #1. An evaluation must set this itself, acting as the "simulated
    // human"; an AI must never be allowed to set it.
    dateFormatConfirmed: z.boolean(),
    weightUnit: z.enum(["kg", "lb"]),
    /**
     * How the file writes numbers. "en" = 1,234.5: a comma groups thousands and a
     * period is the decimal point (Ghana, UK, US). "eu" = 1.234,5: the reverse
     * (French, Spanish, much of Europe).
     */
    numberFormat: z.enum(NUMBER_FORMATS),
    /** A person confirmed the convention. Required when some value reads differently under each one ("1,200"). */
    // HUMAN-IN-THE-LOOP FLAG #2 (same idea as above, for numbers).
    numberFormatConfirmed: z.boolean(),
    /** Farm vocabulary for castrated beyond yes/no/true/false/1/0/y/n ("oui" -> true, "non" -> false). */
    castratedValues: boundedRecord(z.boolean()),
    /**
     * This farm's own words for the classes, keys compared ignoring case ("Sucker" -> "piglet",
     * "Porker" -> "finisher"). The built-in words (Boar, Sows, Piglets ...) need no entry. Optional, so a
     * mapping written before classes existed is still valid; absent means "no extra words".
     */
    classValues: boundedRecord(z.enum(ALL_CLASSES)).optional(),
  }),
});

// `z.infer<typeof schema>` derives a TypeScript type FROM the schema, so the schema and the type
// can never disagree. Python/pydantic analogue: the model class IS the type.
export type ImportMapping = z.infer<typeof importMappingSchema>;

/** Maps each canonical column to itself: what the default template implies. */
// The mapping that means "the file already uses Nhoma's own column names".
// For a file with Nhoma's template headers the suggester returns essentially this.
// Python: {"version": 1, "fields": {c: {"source": c} for c in IMPORT_COLUMNS}, "transforms": {...}}
export function defaultMapping(): ImportMapping {
  return {
    version: 1,
    // Object.fromEntries(list of [key, value]) = Python's dict(list_of_pairs).
    // `IMPORT_COLUMNS.map((c) => [c, {source: c}])` = `[(c, {"source": c}) for c in IMPORT_COLUMNS]`.
    fields: Object.fromEntries(IMPORT_COLUMNS.map((c) => [c, { source: c }])),
    transforms: {
      sexValues: {},
      dateFormat: "iso",
      dateFormatConfirmed: false, // nobody has confirmed anything yet
      weightUnit: "kg",
      numberFormat: "en", // English convention is the default (Ghana)
      numberFormatConfirmed: false,
      castratedValues: {},
    },
  };
}

// ---------------------------------------------------------------------------
// 3. THE HUMAN-IN-THE-LOOP GUARDS
// ---------------------------------------------------------------------------

/**
 * True when dates are mapped in a day/month-ambiguous format that no person has
 * confirmed. The import UI blocks on this, and the server refuses to write.
 */
// Python version:
//     def needs_date_order_confirmation(m):
//         src = (m["fields"].get("dateOfBirth") or {}).get("source")
//         return bool(src) and is_date_order_sensitive(m["transforms"]["dateFormat"]) \
//                and not m["transforms"]["dateFormatConfirmed"]
// Syntax notes: `!!x` converts to a boolean (Python `bool(x)`); `?.` is "safe access": `a?.b` is
// `None` if `a` is missing instead of raising an error (Python: `(a or {}).get("b")`).
export function needsDateOrderConfirmation(mapping: ImportMapping): boolean {
  // applyMapping reads a date from the column OR, when the cell is missing or blank, from the field's
  // default, so a default-only date is read in the same ambiguous format and needs the same confirmation.
  return hasValueSource(mapping.fields.dateOfBirth) && isDateOrderSensitive(mapping.transforms.dateFormat) && !mapping.transforms.dateFormatConfirmed;
}

/**
 * True when weights are mapped, at least one value reads differently under the
 * two conventions ("1,200" is 1200 or 1.2), and nobody has confirmed which. Unlike
 * the date check this needs the file's values, so the server calls it with the rows.
 */
// Python: `return any(is_ambiguous_number(read_cell(r, source)) for r in records)`
// (`records.some(fn)` = `any(fn(r) for r in records)`.)
// `Record<string, unknown>[]` = `list[dict[str, Any]]`.
export function needsNumberFormatConfirmation(mapping: ImportMapping, records: Record<string, unknown>[]): boolean {
  const field = mapping.fields.weightKg;
  if (!hasValueSource(field) || mapping.transforms.numberFormatConfirmed) return false;
  // effectiveCell is exactly what applyMapping reads, so a default like "1,200" is checked too.
  return records.some((r) => isAmbiguousNumber(effectiveCell(r, field)));
}

// ---------------------------------------------------------------------------
// 4. VALUE PARSERS: turning text like "03/04/2024" or "1,200" into real values
// ---------------------------------------------------------------------------

// For each date style: a REGULAR EXPRESSION that matches its shape, and the ORDER of the three
// captured parts (d = day, m = month, y = year).
// `/.../` is a regex literal (Python: r"..." with `re`). `(\d{1,2})` captures 1-2 digits.
// Note the pairs such as "dd/MM/yyyy" and "MM/dd/yyyy" have the SAME regex but a different order:
// that is the entire day-vs-month ambiguity in code form.
// Two optional flags:
//   monthName: the month part is an English word ("Apr", "April", "Sept") instead of a number.
//   shortYear: the year has two digits ("24"). We read it as 20yy: every pig on a farm today was
//              born this century, and a wrong guess (say "98" -> 2098) lands in the future, which
//              the importer rejects, so a person is told instead of getting a wrong date.
// `Record<DateFormat, {...}>` = `dict[DateFormat, {...}]`.
type DatePart = "y" | "d" | "m";
const DATE_SHAPES: Record<
  DateFormat,
  { re: RegExp; order: readonly [DatePart, DatePart, DatePart]; monthName?: boolean; shortYear?: boolean }
> = {
  iso: { re: /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/, order: ["y", "m", "d"] },
  "dd/MM/yyyy": { re: /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/, order: ["d", "m", "y"] },
  "MM/dd/yyyy": { re: /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/, order: ["m", "d", "y"] },
  "dd.MM.yyyy": { re: /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/, order: ["d", "m", "y"] },
  "MM.dd.yyyy": { re: /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/, order: ["m", "d", "y"] },
  "dd-MM-yyyy": { re: /^(\d{1,2})-(\d{1,2})-(\d{4})$/, order: ["d", "m", "y"] },
  "MM-dd-yyyy": { re: /^(\d{1,2})-(\d{1,2})-(\d{4})$/, order: ["m", "d", "y"] },
  "dd/MM/yy": { re: /^(\d{1,2})\/(\d{1,2})\/(\d{2})$/, order: ["d", "m", "y"], shortYear: true },
  "MM/dd/yy": { re: /^(\d{1,2})\/(\d{1,2})\/(\d{2})$/, order: ["m", "d", "y"], shortYear: true },
  "dd-MMM-yy": { re: /^(\d{1,2})-([A-Za-z]{3,9})\.?-(\d{2})$/, order: ["d", "m", "y"], monthName: true, shortYear: true },
  "d MMM yyyy": { re: /^(\d{1,2})\s+([A-Za-z]{3,9})\.?\s+(\d{4})$/, order: ["d", "m", "y"], monthName: true },
  "yyyy/MM/dd": { re: /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/, order: ["y", "m", "d"] },
  "yyyy年M月d日": { re: /^(\d{4})年(\d{1,2})月(\d{1,2})日?$/, order: ["y", "m", "d"] },
};

// English month names -> 1..12. Three-letter forms and full names, plus "sept". Compared in lower case.
// A Map, not a plain object: `.get()` only sees its own keys, so a word like "constructor" can never
// pick up a built-in property from Object.prototype.
// Python: MONTHS = {name: i for i, names in enumerate([("jan", "january"), ...], 1) for name in names}
const MONTH_NUMBER: ReadonlyMap<string, number> = new Map(
  [
    ["jan", "january"],
    ["feb", "february"],
    ["mar", "march"],
    ["apr", "april"],
    ["may"],
    ["jun", "june"],
    ["jul", "july"],
    ["aug", "august"],
    ["sep", "sept", "september"],
    ["oct", "october"],
    ["nov", "november"],
    ["dec", "december"],
  ].flatMap((names, i) => names.map((n) => [n, i + 1] as const)),
);

/** Returns "yyyy-MM-dd" for a real calendar date in the given format, else null. */
// parseDate("03/04/2024", "dd/MM/yyyy") -> "2024-04-03"
// parseDate("03/04/2024", "MM/dd/yyyy") -> "2024-03-04"      (same text, different answer!)
// parseDate("03/04/24",   "dd/MM/yy")   -> "2024-04-03"      (two-digit year read as 20yy)
// parseDate("3 Apr 2024", "d MMM yyyy") -> "2024-04-03"
// parseDate("31/02/2024", "dd/MM/yyyy") -> null              (not a real date)
//
// Python version:
//     m = re.fullmatch(shape.re, raw.strip())
//     if not m: return None
//     parts = dict(zip(shape.order, m.groups()))                 # {"d": "3", "m": "4", "y": "2024"}
//     month = MONTHS.get(parts["m"].lower()) if shape.month_name else int(parts["m"])
//     year = 2000 + int(parts["y"]) if shape.short_year else int(parts["y"])
//     try: datetime.date(year, month, int(parts["d"]))           # raises if e.g. Feb 31
//     except (ValueError, TypeError): return None
//     return f"{year:04d}-{month:02d}-{int(parts['d']):02d}"
export function parseDate(raw: string, format: DateFormat): string | null {
  const shape = DATE_SHAPES[format];
  const m = raw.trim().match(shape.re); // `.match(regex)` = `re.fullmatch(...)` here; returns null if no match
  if (!m) return null;
  const parts = { y: 0, m: 0, d: 0 };
  // Put each captured piece under its letter. m[1], m[2], m[3] are the 3 regex groups.
  // `for (const [i, k] of xs.entries())` = `for i, k in enumerate(shape.order)`.
  for (const [i, k] of shape.order.entries()) {
    const text = m[i + 1];
    // A spelled-out month is looked up by name; everything else is just a number.
    const value = k === "m" && shape.monthName ? MONTH_NUMBER.get(text.toLowerCase()) : Number(text);
    if (value === undefined) return null; // an unknown month word such as "Foo"
    parts[k] = k === "y" && shape.shortYear ? 2000 + value : value;
  }
  // JavaScript's Date silently "rolls over" impossible dates (Feb 31 becomes Mar 2), so we build the
  // date and check that year/month/day came back unchanged. That detects impossible dates.
  // (Python's datetime.date raises ValueError instead, so you would use try/except.)
  const probe = new Date(Date.UTC(parts.y, parts.m - 1, parts.d)); // JS months are 0-11, hence `- 1`
  if (probe.getUTCFullYear() !== parts.y || probe.getUTCMonth() !== parts.m - 1 || probe.getUTCDate() !== parts.d) return null; // e.g. 31/02
  // `p2` zero-pads to 2 digits (Python: f"{n:02d}"). The final line is an f-string (backticks).
  const p2 = (n: number) => String(n).padStart(2, "0");
  return `${String(parts.y).padStart(4, "0")}-${p2(parts.m)}-${p2(parts.d)}`;
}

// 1 pound = 0.45359237 kilograms.
const LB_TO_KG = 0.45359237;

// Thousands groups must be exactly three digits, so "12,5" is NOT a valid English number
// (and "12.5" is not a valid European one): a wrong convention fails loudly instead of
// quietly reading 12.5 as 125 or 1,200 as 1.2.
// PLAIN-ENGLISH REGEX READING, for "en":   ^ (  1-3 digits then one-or-more ",ddd" groups   OR   just digits  )
//                                            then optionally ".digits"  $
// Examples that match "en": 85  12.5  1,200  1,234.5      Examples that do NOT: 12,5  1,20  1.2.3
// ("eu" is the mirror image with "." and "," swapped.)  `(?:...)` is a non-capturing group, as in Python.
const NUMBER_SHAPES: Record<NumberFormat, RegExp> = {
  en: /^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/,
  eu: /^(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d+)?$/,
};

/** Parses a plain number in the given convention, or null when the text is not valid in it. */
// parseNumber("1,200", "en") -> 1200      parseNumber("1,200", "eu") -> 1.2
// parseNumber("12,5", "en")  -> null      parseNumber("12,5", "eu")  -> 12.5
// Python version:
//     s = raw.strip()
//     if not re.fullmatch(NUMBER_SHAPES[fmt], s): return None
//     return float(s.replace(",", "")) if fmt == "en" else float(s.replace(".", "").replace(",", "."))
// `/,/g` is "every comma" (the g flag); Python's str.replace replaces all occurrences by default.
export function parseNumber(raw: string, format: NumberFormat): number | null {
  const s = raw.trim();
  if (!NUMBER_SHAPES[format].test(s)) return null; // `.test(s)` = `re.fullmatch(...) is not None`
  return Number(format === "en" ? s.replace(/,/g, "") : s.replace(/\./g, "").replace(",", "."));
}

// A weight cell looks like: digits/commas/periods, then an optional unit (kg, kgs, lb, lbs). `i` = ignore case.
const WEIGHT_SHAPE = /^([\d.,]+)\s*(kgs?|lbs?)?$/i;
// Things farms type when a pig simply was not weighed. (`new Set([...])` = Python `{...}`.)
const PLACEHOLDERS = new Set(["n/a", "na", "-", "--", "?", "unknown", "none", "null", "nil"]);

/** Weight cells farms fill in when a pig simply was not weighed. Treated as blank, not as an error. */
// Python: `return raw.strip().lower() in PLACEHOLDERS`
export const isBlankPlaceholder = (raw: string): boolean => PLACEHOLDERS.has(raw.trim().toLowerCase());

/**
 * The numeric part of a weight cell ("27.6 lbs" -> "27.6"), or null if it is not
 * number-shaped at all.
 */
// `?.[1]` = "if the match succeeded, take capture group 1". `?? null` = "if that is missing, use null"
// (the `??` operator is Python's `x if x is not None else y`, NOT `x or y`).
export const weightDigits = (raw: string): string | null => raw.trim().match(WEIGHT_SHAPE)?.[1] ?? null;

/** True when the text is a valid number in BOTH conventions but means different things ("1,200": 1200 or 1.2). */
// "1,200"  -> True  (en: 1200, eu: 1.2)       "12.5" -> False (only valid as en)
// "12,5"   -> False (only valid as eu)         "85"   -> False (same in both)
export function isAmbiguousNumber(raw: string): boolean {
  const digits = weightDigits(raw);
  if (!digits) return false;
  const en = parseNumber(digits, "en");
  const eu = parseNumber(digits, "eu");
  return en !== null && eu !== null && en !== eu;
}

/**
 * Accepts "12.5", "1,250.5", "12.5 kg", "27.6 lbs" (English) or "12,5", "1.250,5" (European).
 * A unit in the cell beats the mapping's unit. Returns kilograms as text, or null.
 */
// Returns a STRING like "45.36" (kilograms, 2 decimals) or null if the text is not a valid weight.
// `numberFormat: NumberFormat = "en"` is a parameter with a default value (like `number_format="en"`).
export function parseWeight(raw: string, defaultUnit: "kg" | "lb", numberFormat: NumberFormat = "en"): string | null {
  const m = raw.trim().match(WEIGHT_SHAPE);
  if (!m) return null;
  const value = parseNumber(m[1], numberFormat);
  if (value === null) return null;
  // m[2] is the unit written in the cell (if any); otherwise use the mapping's default unit.
  const unit = m[2] ? (m[2].toLowerCase().startsWith("lb") ? "lb" : "kg") : defaultUnit;
  // Convert to kg and round to 2 decimals: Python `round(value * factor, 2)`.
  // (JavaScript has no round-to-N-decimals, so it multiplies by 100, rounds, divides by 100.)
  return String(Math.round(value * (unit === "lb" ? LB_TO_KG : 1) * 100) / 100);
}

/**
 * Reads one cell by header name. Own properties only, so a header or mapping
 * source like "constructor" or "__proto__" can never reach Object.prototype,
 * and anything that is not a string reads as blank.
 */
// Python: `v = rec.get(source); return v.strip() if isinstance(v, str) else ""`
// The extra care in the TypeScript version exists because JavaScript objects secretly inherit
// properties like "constructor"; a Python dict has no such trap, so `rec.get(...)` is already safe.
// `string | null | undefined` = "a string, or None, or missing".
export function readCell(rec: Record<string, unknown>, source: string | null | undefined): string {
  if (!source || !Object.hasOwn(rec, source)) return "";
  const v = rec[source];
  return typeof v === "string" ? v.trim() : "";
}

/**
 * The value applyMapping uses for one field of one record: the mapped column's cell,
 * or the field's default when that cell is missing or blank. Keep every check that
 * asks "what will be imported?" on this function so it cannot drift from applyMapping.
 */
// Python: `return read_cell(rec, fm.source) or (fm.default or "").strip()`
export function effectiveCell(rec: Record<string, unknown>, fm: z.infer<typeof fieldSchema> | undefined): string {
  return readCell(rec, fm?.source) || fm?.default?.trim() || "";
}

/** True when a field can produce a value at all: it names a column or carries a non-blank default. */
export function hasValueSource(fm: z.infer<typeof fieldSchema> | undefined): boolean {
  return !!fm?.source || !!fm?.default?.trim();
}

// ---------------------------------------------------------------------------
// 5. VOCABULARY RESOLVERS: translating a farm's words
// ---------------------------------------------------------------------------

// Build a lookup table from a dict, with the keys lower-cased and trimmed so matching ignores case.
// `<V>` is a generic: "whatever type the values are". Python: `{k.strip().lower(): v for k, v in table.items()}`
const lowerKeyed = <V>(table: Record<string, V>): Map<string, V> =>
  new Map(Object.entries(table).map(([k, v]) => [k.trim().toLowerCase(), v]));

/** Translates a farm's sex word using the mapping; anything unknown passes through unchanged. */
// "Resolver" = a function-making function. sexResolver(mapping) RETURNS a function.
// Python:
//     def sex_resolver(mapping):
//         table = lower_keyed(mapping["transforms"]["sexValues"])
//         return lambda raw: table.get(raw.strip().lower(), raw)
// `(raw: string) => string` in the signature = `Callable[[str], str]`.
export function sexResolver(mapping: ImportMapping): (raw: string) => string {
  const table = lowerKeyed(mapping.transforms.sexValues);
  return (raw) => table.get(raw.trim().toLowerCase()) ?? raw;
}

// Is this (already translated) sex word "female"? Sows are marked F or FEMALE.
// `[...].includes(x)` = `x in [...]`.
export const isFemale = (sex: string): boolean => ["FEMALE", "F"].includes(sex.trim().toUpperCase());

// Built-in meanings of the castrated column.
const CASTRATED_YES = new Set(["yes", "true", "1", "y"]);
const CASTRATED_NO = new Set(["no", "false", "0", "n"]);

/** true / false for a castrated cell, or undefined when nothing (mapping or built-in) says what it means. */
// Returns True / False / None (Python) depending on the word. `undefined` is TypeScript's "no answer"
// (Python's `None`; TypeScript has both `null` and `undefined`, used here to mean "unknown").
// The nested `a ? x : b ? y : z` is Python's `x if a else (y if b else z)`.
export function castratedResolver(mapping: ImportMapping): (raw: string) => boolean | undefined {
  const table = lowerKeyed(mapping.transforms.castratedValues);
  return (raw) => {
    const key = raw.trim().toLowerCase();
    return table.get(key) ?? (CASTRATED_YES.has(key) ? true : CASTRATED_NO.has(key) ? false : undefined);
  };
}

// ---------------------------------------------------------------------------
// 5b. CLASSIFICATION COLUMNS: reading what a row's class cells say
// ---------------------------------------------------------------------------
// The three class columns (ageClassification, genderClassification, classification) hold words such as
// "Boar", "Sows", "Weaner" or a farm's own "Sucker". This section turns one row's class cells into facts
// (which classes, what they imply for sex/castrated, which words nobody understands, which cells
// contradict the sex or castrated columns). applyMapping AND the checks in suggest.ts both call
// readClasses, so what is checked is exactly what is imported (the same rule as effectiveCell above).

/** What one row's class cells say. Python: a dataclass with these fields. */
export interface ClassReading {
  /** How many class cells were filled in (blank cells are ignored). */
  cells: number;
  ageClasses: AgeClass[];
  /** The words the file used for `ageClasses`, same order ("Sucker" for a piglet). For messages. */
  ageWords: string[];
  sexClasses: SexClass[];
  /** Filled cells that mean nothing HERE: not a known word, or a word of the wrong family for its column. */
  unknownWords: string[];
  /** The sex the sex classes imply, when they all agree. */
  impliedSex?: "MALE" | "FEMALE";
  /** The castrated value the sex classes imply: boar = false, barrow = true; sow/gilt say nothing. */
  impliedCastrated?: boolean;
  /** Places where the class cells contradict the sex or castrated cell, or each other. A person must settle these. */
  conflicts: MappingIssue[];
}

// Which family of class each column may hold. "classification" accepts both.
// `Record<ClassificationColumn, fn>` = `dict[str, Callable[[str], bool]]`.
const FAMILY_OK: Record<ClassificationColumn, (c: CanonicalClass) => boolean> = {
  ageClassification: isAgeClass,
  genderClassification: isSexClass,
  classification: () => true,
};

/**
 * Reads the class cells of one record.
 *   sexRaw / sex      the sex cell as written, and after translation through `sexValues` ("" when blank)
 *   castratedMeaning  what the castrated cell means (true/false), or undefined when blank or not understood
 *
 * Python sketch:
 *     for field in ("ageClassification", "genderClassification", "classification"):
 *         word = cell(rec, field)
 *         if not word: continue
 *         cls = resolve_class(word, mapping)                 # built-in words first, then the file's table
 *         if cls is None or not FAMILY_OK[field](cls): unknown.append(word)
 *         else: (age_classes if is_age(cls) else sex_classes).append(cls)
 *     implied = {SEX_CLASS_IMPLIES[c]["sex"] for c in sex_classes}      # {"MALE"} / {"FEMALE"} / both = conflict
 */
export function readClasses(
  rec: Record<string, unknown>,
  mapping: ImportMapping,
  sexRaw: string,
  sex: string,
  castratedMeaning: boolean | undefined,
): ClassReading {
  const reading: ClassReading = { cells: 0, ageClasses: [], ageWords: [], sexClasses: [], unknownWords: [], conflicts: [] };
  const wordOf = new Map<CanonicalClass, string>(); // the file's own spelling of each class, for messages
  for (const field of CLASSIFICATION_COLUMNS) {
    const word = effectiveCell(rec, mapping.fields[field]);
    if (!word) continue;
    reading.cells++;
    const cls = resolveClass(word, mapping);
    if (cls === undefined || !FAMILY_OK[field](cls)) {
      reading.unknownWords.push(word);
      continue;
    }
    if (!wordOf.has(cls)) wordOf.set(cls, word);
    if (isAgeClass(cls)) {
      reading.ageClasses.push(cls);
      reading.ageWords.push(word);
    } else reading.sexClasses.push(cls as SexClass);
  }

  // What the sex classes imply. Two classes that imply different things contradict EACH OTHER.
  const implied = reading.sexClasses.map((c) => SEX_CLASS_IMPLIES[c]);
  const sexes = new Set(implied.map((i) => i.sex));
  const castrations = new Set(implied.flatMap((i) => (i.castrated === undefined ? [] : [i.castrated])));
  const wordsText = [...new Set(reading.sexClasses)].map((c) => `"${wordOf.get(c)}"`).join(" and ");
  if (sexes.size > 1) {
    reading.conflicts.push({ field: "sex", message: `the class columns disagree: ${wordsText} cannot describe the same pig` });
  } else if (sexes.size === 1) {
    reading.impliedSex = [...sexes][0];
    if (castrations.size > 1) {
      reading.conflicts.push({ field: "castrated", message: `the class columns disagree: ${wordsText} cannot describe the same pig` });
    } else if (castrations.size === 1) {
      reading.impliedCastrated = [...castrations][0];
    }
  }

  // ... and a class that contradicts the sex or castrated cell of the SAME row.
  const fileSex = sex.trim().toUpperCase();
  const fileSexIs = fileSex === "MALE" || fileSex === "M" ? "MALE" : fileSex === "FEMALE" || fileSex === "F" ? "FEMALE" : undefined;
  if (reading.impliedSex && fileSexIs && fileSexIs !== reading.impliedSex) {
    reading.conflicts.push({ field: "sex", message: `the sex "${sexRaw}" contradicts the class ${wordsText} in the same row` });
  }
  if (reading.impliedCastrated !== undefined && castratedMeaning !== undefined && castratedMeaning !== reading.impliedCastrated) {
    reading.conflicts.push({
      field: "castrated",
      message: `the castrated column says ${castratedMeaning ? "castrated" : "not castrated"}, but the class ${wordsText} means ${reading.impliedCastrated ? "castrated" : "not castrated"}`,
    });
  }
  return reading;
}

/**
 * readClasses for a record, reading the sex and castrated cells exactly the way applyMapping does, so a
 * check outside applyMapping (suggest.ts) sees the same facts. Python: a thin wrapper that fetches the cells.
 */
export function classesOfRecord(
  rec: Record<string, unknown>,
  mapping: ImportMapping,
  toSex: (raw: string) => string,
  toCastrated: (raw: string) => boolean | undefined,
): ClassReading {
  const sexRaw = effectiveCell(rec, mapping.fields.sex);
  const castratedRaw = effectiveCell(rec, mapping.fields.castrated);
  const meaning = castratedRaw && !isFemale(effectiveSex(rec, mapping, toSex)) ? toCastrated(castratedRaw) : undefined;
  return readClasses(rec, mapping, sexRaw, toSex(sexRaw), meaning);
}

/**
 * The sex of a record as the importer will read it: the sex cell translated through `sexValues`, or, when that
 * cell is blank (or there is no sex column), the sex a sex class implies ("Sow" = FEMALE). "" when nothing says.
 * Everything that asks "is this pig female?" (the castrated column is ignored for females) must use this, so
 * a file with only a sex-class column treats its sows like a file with a Sex column does.
 * Python: `file_sex or implied_sex_from_classes or ""`
 */
export function effectiveSex(rec: Record<string, unknown>, mapping: ImportMapping, toSex: (raw: string) => string): string {
  const fromFile = toSex(effectiveCell(rec, mapping.fields.sex));
  if (fromFile) return fromFile;
  if (!CLASSIFICATION_COLUMNS.some((f) => hasValueSource(mapping.fields[f]))) return "";
  return readClasses(rec, mapping, "", "", undefined).impliedSex ?? "";
}

// ---------------------------------------------------------------------------
// 6. applyMapping: the main translation function
// ---------------------------------------------------------------------------

/** A problem found while translating a cell, tied to the field it came from. */
// Python: `class MappingIssue(TypedDict): field: ImportColumn; message: str`
export interface MappingIssue {
  field: ImportColumn;
  message: string;
}

// What applyMapping returns: the translated rows, and, for each row, a list of problems.
// `ImportRow[]` = `list[ImportRow]`; `MappingIssue[][]` = `list[list[MappingIssue]]`.
export interface MappedRows {
  rows: ImportRow[];
  /** Same length as `rows`; issues[i] belongs to rows[i]. */
  issues: MappingIssue[][];
}

/**
 * Translates raw file records (keyed by THEIR headers) into canonical import
 * rows. Pure and total: it never throws on bad cells, it reports them as
 * issues so the dry run can show every problem at once.
 */
// INPUT : the farm's rows, e.g. [{"Pig No": "GH-001", "Sex": "Sow", "Date of Birth": "12/03/2024", ...}, ...]
// OUTPUT: Nhoma's standard rows, e.g. [{"tagId": "GH-001", "sex": "FEMALE", "dateOfBirth": "2024-03-12", ...}]
//         plus a list of problems for each row.
//
// "Pure" = no database, no network, no randomness, no side effects: the same inputs always give the
// same outputs. That is exactly what makes it easy to evaluate: call it with a mapping and the
// records, compare the output with the answer you know is correct.
export function applyMapping(records: Record<string, unknown>[], mapping: ImportMapping): MappedRows {
  const toSex = sexResolver(mapping); // functions that translate sex / castrated words
  const toCastrated = castratedResolver(mapping);

  const rows: ImportRow[] = [];
  const issues: MappingIssue[][] = [];
  for (const rec of records) {
    const rowIssues: MappingIssue[] = [];
    // A helper defined inside the loop (a "closure": it can see `rec` and `mapping`).
    // cell("tagId") = "the value in the farm's column that feeds tagId, or the field's default, or empty".
    // `a || b || c` returns the first non-empty value (Python: `a or b or c`).
    const cell = (field: ImportColumn): string => {
      return effectiveCell(rec, mapping.fields[field]);
    };

    // ---- date of birth: read it in the chosen style and rewrite it as ISO (yyyy-MM-dd)
    let dateOfBirth = cell("dateOfBirth");
    if (dateOfBirth) {
      const iso = parseDate(dateOfBirth, mapping.transforms.dateFormat);
      if (iso) dateOfBirth = iso;
      else {
        // Not readable in that style: record a problem and blank the value so the validator
        // reports ONE clear message instead of a vague one.
        rowIssues.push({ field: "dateOfBirth", message: `"${dateOfBirth}" is not a valid ${mapping.transforms.dateFormat} date` });
        dateOfBirth = "";
      }
    }

    // ---- weight: placeholders ("n/a", "-") mean "not weighed"; otherwise read it and convert to kg
    let weightKg = cell("weightKg");
    if (isBlankPlaceholder(weightKg)) weightKg = ""; // "n/a" means "not weighed", not "bad data"
    if (weightKg) {
      const kg = parseWeight(weightKg, mapping.transforms.weightUnit, mapping.transforms.numberFormat);
      if (kg) weightKg = kg;
      else {
        rowIssues.push({ field: "weightKg", message: `"${weightKg}" is not a weight` });
        weightKg = "";
      }
    }

    // ---- sex: translate the farm's word ("Sow" -> "FEMALE"); unknown words pass through
    const sexRaw = cell("sex");
    let sex = toSex(sexRaw);

    // ---- castrated: only meaningful for males
    // Castrated only matters for males; sows are routinely marked "n/a" or "-" and must not fail for it.
    // "Female" here includes a sow/gilt known only from a class column (effectiveSex).
    let castrated = "";
    const castratedRaw = cell("castrated");
    let castratedMeaning: boolean | undefined;
    if (castratedRaw && !isFemale(effectiveSex(rec, mapping, toSex))) {
      castratedMeaning = toCastrated(castratedRaw);
      // `=== undefined` = "the resolver had no answer" (Python: `is None`)
      if (castratedMeaning === undefined) rowIssues.push({ field: "castrated", message: `"${castratedRaw}" is not yes or no` });
      else castrated = castratedMeaning ? "yes" : "no";
    }

    // ---- class columns: a sex class ("Boar", "Sows") can fill in what the file does not say, but it can
    // never overrule what the file DOES say. A contradiction becomes a problem on this row (so the pig is
    // not imported until a person fixes the file); it is never settled by quietly picking one side.
    // Age classes are not stored on a pig; they are only compared with the birth date (see suggest.ts).
    const classes = readClasses(rec, mapping, sexRaw, sex, castratedMeaning);
    rowIssues.push(...classes.conflicts);
    if (!sex && classes.impliedSex) sex = classes.impliedSex; // no sex cell (or no sex column): derive it
    if (!castratedRaw && classes.impliedCastrated !== undefined && ["MALE", "M"].includes(sex.trim().toUpperCase())) {
      castrated = classes.impliedCastrated ? "yes" : "no"; // boar = not castrated, barrow = castrated
    }

    // Assemble Nhoma's standard row. A bare `sex,` here is shorthand for `sex: sex,`
    // (Python: `{"sex": sex, ...}`; JavaScript lets you omit the key when it matches the variable name).
    rows.push({
      tagId: cell("tagId"),
      breed: cell("breed"),
      sex,
      dateOfBirth,
      weightKg,
      motherTagId: cell("motherTagId"),
      fatherTagId: cell("fatherTagId"),
      castrated,
      notes: cell("notes"),
    });
    issues.push(rowIssues);
  }
  return { rows, issues };
}
