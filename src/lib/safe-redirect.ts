/**
 * Only same-site paths may be used as a post-login destination (`?from=`). Anything else, such as
 * "https://evil.example", "//evil.example", "/\evil.example" or "javascript:alert(1)", gives the
 * fallback. Pure so it can be unit-tested; used by the login form.
 */
export const DEFAULT_REDIRECT = "/dashboard";

const CONTROL_OR_BACKSLASH = /[\u0000-\u001f\u007f\\]/;

function looksSafe(p: string): boolean {
  if (!p.startsWith("/")) return false; // no scheme, no relative path
  if (p.startsWith("//")) return false; // protocol-relative: host is whatever follows
  if (CONTROL_OR_BACKSLASH.test(p)) return false; // browsers treat "\" like "/", and strip tabs/newlines
  return true;
}

export function safeRedirectPath(raw: string | null | undefined, fallback: string = DEFAULT_REDIRECT): string {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 2048) return fallback;
  // Check what was given and what it decodes to (a couple of layers), so "/%2F/evil.example" and
  // "/%5Cevil.example" cannot slip through a later decode.
  let current = raw;
  for (let i = 0; i < 3; i++) {
    if (!looksSafe(current)) return fallback;
    let next: string;
    try {
      next = decodeURIComponent(current);
    } catch {
      return fallback; // malformed escape
    }
    if (next === current) break;
    current = next;
  }
  // Final guard: it must still resolve to the same origin.
  try {
    const base = "http://same-site.invalid";
    if (new URL(raw, base).origin !== base) return fallback;
  } catch {
    return fallback;
  }
  return raw;
}
