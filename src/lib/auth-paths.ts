// Pure helpers for the request gate (src/proxy.ts) so they can be unit-tested without Next.

/** Pages and endpoints reachable without a session. */
export const PUBLIC_PATHS = [
  "/login",
  "/onboarding",
  "/api/auth",
  // Called by the scheduler (vercel.json) with `Authorization: Bearer $CRON_SECRET`, never with
  // a browser session. The route checks the secret itself and refuses when none is configured.
  "/api/cron/reconcile",
];

/**
 * True when `pathname` is one of the public paths or sits under one of them. Matching is on
 * whole path segments: "/login" and "/login/x" are public, "/login-admin" and "/api/authz" are not.
 */
export function isPublicPath(pathname: string, publicPaths: readonly string[] = PUBLIC_PATHS): boolean {
  return publicPaths.some((p) => pathname === p || pathname.startsWith(p + "/"));
}

// Auth.js v5 session cookie names (node_modules/@auth/core/lib/utils/cookie.js: defaultCookies).
// The name is also the JWT's encryption salt, so reading with the wrong name fails to decode.
export const SESSION_COOKIE = "authjs.session-token";
export const SECURE_SESSION_COOKIE = `__Secure-${SESSION_COOKIE}`;

const hasCookie = (names: readonly string[], base: string) =>
  names.some((n) => n === base || n.startsWith(base + "."));

/**
 * Which session cookie name to read. Auth.js sets the "__Secure-" form only when the request it
 * served was https, so this follows the request, not NODE_ENV (a production build served over
 * http, such as `next start` on localhost, uses the plain name). If exactly one of the two
 * cookies is present, that one wins; otherwise the request protocol decides.
 */
export function sessionCookieName(cookieNames: readonly string[], isHttps: boolean): string {
  const secure = hasCookie(cookieNames, SECURE_SESSION_COOKIE);
  const plain = hasCookie(cookieNames, SESSION_COOKIE);
  if (secure && !plain) return SECURE_SESSION_COOKIE;
  if (plain && !secure) return SESSION_COOKIE;
  return isHttps ? SECURE_SESSION_COOKIE : SESSION_COOKIE;
}
