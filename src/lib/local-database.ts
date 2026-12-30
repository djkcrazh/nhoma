/**
 * True only when DATABASE_URL points at this machine (localhost, 127.0.0.1 or ::1). Used by the
 * seed, which creates demo accounts with well-known passwords, so it must never reach a real
 * database by accident. Compares the parsed host exactly: "localhost.evil.com" and
 * "user@evil.com/localhost" are not local. Unreadable or missing URLs are not local.
 */
export function isLocalDatabaseUrl(url: string | undefined | null): boolean {
  if (!url) return false;
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
}

/** The host to show in a refusal message ("(unreadable)" when the URL does not parse). */
export function databaseHostForMessage(url: string | undefined | null): string {
  try {
    return new URL(url ?? "").hostname || "(none)";
  } catch {
    return "(unreadable)";
  }
}
