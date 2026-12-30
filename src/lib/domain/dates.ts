// Calendar dates. Pure functions, no database, safe on the server and in the browser.
//
// THE RULE: a date a person picks (birth date, crossing date, farrowing date, weigh-in day,
// sold or died day) is a CALENDAR DAY, not a moment. It is stored as midnight UTC of that day,
// shown by reading the UTC parts, and compared as whole days. Never format one of these with
// the viewer's local zone: a farm at UTC-6 would see 2026-12-01 as "Nov 30".
//
// "Today" is the one place the viewer's zone matters: what day is it ON THE FARM right now?
// The browser knows (`localDateInputValue`); a server running in UTC does not, so a server
// check that a date is "not in the future" must allow a day of slack (`isFutureDay`).

const DAY_MS = 86_400_000;

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** "2026-12-29" -> midnight UTC of that day. Returns null for anything else, or an impossible day. */
export function parseDateOnly(value: string): Date | null {
  const m = DATE_ONLY.exec(value.trim());
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  // new Date(Date.UTC(2026, 1, 31)) rolls over to March 3: reject it.
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return null;
  return date;
}

/** The calendar day of an instant or date, as midnight UTC of that day (UTC parts). */
export function utcMidnight(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

/** "2026-12-29": the stored calendar day, for an <input type="date"> value or an export cell. */
export function toDateInput(d: Date | string): string {
  const date = typeof d === "string" ? new Date(d) : d;
  return date.toISOString().slice(0, 10);
}

/**
 * Today on the viewer's own clock as "YYYY-MM-DD", for the default and `max` of a date input.
 * Browser use. (`new Date().toISOString().slice(0, 10)` is the UTC day, which is tomorrow for
 * a farmer in the Americas after the evening.)
 */
export function localDateInputValue(now: Date = new Date()): string {
  const y = String(now.getFullYear()).padStart(4, "0");
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** Today on the viewer's own clock, as a stored calendar day (midnight UTC). Browser use. */
export function localToday(now: Date = new Date()): Date {
  return parseDateOnly(localDateInputValue(now)) as Date;
}

/** Whole days from `a` to `b` by calendar day (negative when b is earlier). */
export function daysBetween(a: Date, b: Date): number {
  return Math.round((utcMidnight(b).getTime() - utcMidnight(a).getTime()) / DAY_MS);
}

/** `d` plus `days` whole days, still a calendar day (midnight UTC). */
export function addDays(d: Date, days: number): Date {
  return new Date(utcMidnight(d).getTime() + days * DAY_MS);
}

/**
 * Is this calendar day after "today"? Allows `slackDays` (default 1) because the server's UTC
 * "today" can be a day behind a farm in the Americas, or a day ahead of one in Asia: an entry
 * made at 8pm on the 28th in Belize is dated the 28th while the server already says the 29th.
 */
export function isFutureDay(d: Date, now: Date = new Date(), slackDays = 1): boolean {
  return daysBetween(now, d) > slackDays;
}

/**
 * Format a stored calendar day for people. Always reads the UTC parts, so the day on screen is
 * the day that was entered. `locale` undefined = the viewer's locale (fine in the browser;
 * in a server component pass an explicit locale so server and browser render the same text).
 */
export function formatDay(
  d: Date | string,
  opts: Intl.DateTimeFormatOptions = { year: "numeric", month: "short", day: "numeric" },
  locale?: string,
): string {
  const date = typeof d === "string" ? new Date(d) : d;
  return date.toLocaleDateString(locale, { ...opts, timeZone: "UTC" });
}
