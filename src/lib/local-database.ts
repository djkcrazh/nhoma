/**
 * The ONE rule for "is this DATABASE_URL a database on this machine?". The seed (public demo
 * passwords) and the database check scripts (they create farms, users and pigs) use it to refuse
 * to touch a real database by accident. Pure: no I/O, so it is unit-tested with attack strings.
 *
 * A URL is local only when ALL of these hold:
 *  - it parses, and the scheme is postgres:// or postgresql://;
 *  - the host is exactly localhost, 127.0.0.1, ::1 or [::1] (one host, no trailing dot, no
 *    comma-separated list, no more than one "@" in the authority, no backslash or whitespace);
 *  - the query string has NO host override. Prisma and pg let `?host=...` or `?hostaddr=...`
 *    replace the host in front of it ("postgresql://u@localhost/db?host=/cloudsql/p:r:i" is a
 *    real production form), and `options`, `service` and `socket` can redirect or reconfigure
 *    the connection too. Keys are compared after percent-decoding, case-insensitively, and every
 *    repeated key counts. Even `?host=127.0.0.1` is refused: the rule is "no override at all".
 */
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
const FORBIDDEN_PARAMS = new Set(["host", "hostaddr", "options", "service", "socket"]);

type Verdict = { local: true } | { local: false; reason: string };

function inspect(url: string | undefined | null): Verdict {
  if (!url || !url.trim()) return { local: false, reason: "(none)" };
  if (/[\s\\\u0000-\u001f]/.test(url)) return { local: false, reason: "(unreadable)" };
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { local: false, reason: "(unreadable)" };
  }
  if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") return { local: false, reason: "(unreadable)" };
  const host = parsed.hostname.toLowerCase();
  if (host.includes(",")) return { local: false, reason: host };
  // Look at the raw authority too: more than one "@" is the userinfo trick, and parsers differ.
  const authority = url.slice(url.indexOf("//") + 2).split(/[/?#]/, 1)[0];
  if ((authority.match(/@/g) ?? []).length > 1) return { local: false, reason: "(unreadable)" };
  if (!LOCAL_HOSTS.has(host)) return { local: false, reason: host || "(none)" };

  const q = url.indexOf("?");
  if (q !== -1) {
    const query = url.slice(q + 1).split("#", 1)[0];
    for (const pair of query.split(/[&;]/)) {
      if (!pair) continue;
      let key: string;
      try {
        key = decodeURIComponent(pair.split("=", 1)[0].replace(/\+/g, " "));
      } catch {
        return { local: false, reason: `${host} (unreadable query string)` };
      }
      if (FORBIDDEN_PARAMS.has(key.trim().toLowerCase())) {
        return { local: false, reason: `${host} (the query string overrides the host with "${key}")` };
      }
    }
  }
  return { local: true };
}

/** True only when DATABASE_URL points at this machine and nothing in the URL can redirect it. */
export function isLocalDatabaseUrl(url: string | undefined | null): boolean {
  return inspect(url).local;
}

/** What to show in a refusal message: the host, "(none)" or "(unreadable)", plus any host override. */
export function databaseHostForMessage(url: string | undefined | null): string {
  const v = inspect(url);
  if (!v.local) return v.reason;
  try {
    return new URL(url as string).hostname;
  } catch {
    return "(unreadable)";
  }
}
