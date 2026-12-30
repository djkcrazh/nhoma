// Dedupe keys for alerts (notifications). One alert row per key: the notification table has a
// unique index on (farmId, dedupeKey), so the key decides when a condition raises a NEW alert
// and when it only refreshes the one that is already there. Pure functions.
//
//   Pregnancy alerts (overdue, ending soon): ONE per breeding, whatever the day. The row's
//     message is refreshed with the day count; it is not repeated each day or each week.
//   Other critical alerts: one per day.
//   Everything else (stale weight, market ready, ...): one per ISO week.
//
// A person who dismissed an alert keeps it dismissed for the key's whole window (the row stays
// resolved); one who only read it is not shown it again (the row stays read).

import { utcMidnight } from "./dates";

const DAY_MS = 86_400_000;

/** ISO 8601 week of a day, "2026-W53". Weeks start on Monday; week 1 holds the year's first Thursday. */
export function isoWeekKey(d: Date): string {
  const day = utcMidnight(d);
  const mondayBased = (day.getUTCDay() + 6) % 7; // Mon=0 .. Sun=6
  const thursday = new Date(day.getTime() + (3 - mondayBased) * DAY_MS); // the week's Thursday decides the year
  const jan1 = Date.UTC(thursday.getUTCFullYear(), 0, 1);
  const week = Math.floor((thursday.getTime() - jan1) / DAY_MS / 7) + 1;
  return `${thursday.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

export const BREEDING_ALERT_TYPES = ["OVERDUE_PREGNANCY", "PREGNANCY_ENDING_SOON"] as const;

export function alertDedupeKey(args: {
  type: string;
  severity: string;
  pigId: string;
  /** The pig's active breeding, if any. */
  breedingId: string | null;
  now: Date;
}): string {
  const { type, severity, pigId, breedingId, now } = args;
  if ((BREEDING_ALERT_TYPES as readonly string[]).includes(type) && breedingId) return `${type}:${breedingId}`;
  const window = severity === "critical" ? now.toISOString().slice(0, 10) : isoWeekKey(now);
  return `${type}:${pigId}:${window}`;
}
