// Pig list parameters: coercion, sorting and paging. Pure functions, no database.
//
// Everything here takes UNTRUSTED input (a URL query string: ?page=abc&sort=constructor:asc)
// and returns something safe. Garbage falls back to the default; nothing throws.

export const DEFAULT_PAGE_SIZE = 25;
export const MAX_PAGE_SIZE = 100;

/** A positive whole number, or the fallback for NaN, decimals, zero, negatives, text, objects. */
function toPositiveInt(v: unknown, fallback: number): number {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isInteger(n) && n >= 1 ? n : fallback;
}

export function coercePage(v: unknown): number {
  return Math.min(toPositiveInt(v, 1), 1_000_000);
}

/** 1..100, whole numbers; garbage means the default (25). */
export function coercePageSize(v: unknown): number {
  return Math.min(toPositiveInt(v, DEFAULT_PAGE_SIZE), MAX_PAGE_SIZE);
}

/** The last page that exists (at least 1), so a page past the end is clamped to it. */
export function clampPage(page: number, total: number, pageSize: number): number {
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  return Math.min(Math.max(1, page), pageCount);
}

// A sortable column -> how it orders rows. `tagId` is the "Pig ID" column: the DISPLAYED label
// (the tag, or the name of a pig with no tag), which is the generated column labelKey.
// Plain object, looked up with Object.hasOwn so "constructor" or "__proto__" is just unknown.
type Dir = "asc" | "desc";
const SORTABLE = {
  tagId: (d: Dir) => ({ labelKey: d }),
  label: (d: Dir) => ({ labelKey: d }),
  breed: (d: Dir) => ({ breed: d }),
  sex: (d: Dir) => ({ sex: d }),
  // older = greater age, so ascending age is descending date of birth
  age: (d: Dir) => ({ dateOfBirth: d === "desc" ? ("asc" as const) : ("desc" as const) }),
  status: (d: Dir) => ({ status: d }),
  createdAt: (d: Dir) => ({ createdAt: d }),
} as const;

export type SortField = keyof typeof SORTABLE;

export function parseSort(raw: unknown): { field: SortField; dir: Dir } {
  const [f, d] = (typeof raw === "string" ? raw : "").split(":");
  const field: SortField = Object.hasOwn(SORTABLE, f) ? (f as SortField) : "tagId";
  return { field, dir: d === "desc" ? "desc" : "asc" };
}

/** The Prisma orderBy for a sort string: the chosen column, then the label, then `id` as the
 *  final tiebreaker so two rows never swap places between pages. */
export function buildOrderBy(raw: unknown) {
  const { field, dir } = parseSort(raw);
  const first = SORTABLE[field](dir);
  const orderBy: Array<Record<string, "asc" | "desc">> = [first];
  if (!("labelKey" in first)) orderBy.push({ labelKey: "asc" });
  orderBy.push({ id: "asc" });
  return orderBy;
}
