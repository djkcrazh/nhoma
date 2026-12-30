// Pure helpers for the request gate (src/proxy.ts) so they can be unit-tested without Next.

/** Pages and endpoints reachable without a session, together with everything under them. */
export const PUBLIC_PATHS = ["/login", "/onboarding", "/api/auth"];

/**
 * Endpoints that are public at EXACTLY this path and nowhere under it. The scheduler (vercel.json)
 * calls the cron route with `Authorization: Bearer $CRON_SECRET`, never with a browser session; the
 * route checks the secret itself and answers 401 when none is configured.
 */
export const PUBLIC_EXACT_PATHS = ["/api/cron/reconcile"];

/**
 * True when `pathname` is public. Matching is on whole path segments: "/login" and "/login/x" are
 * public, "/login-admin" and "/api/authz" are not; "/api/cron/reconcile" is public but
 * "/api/cron/reconcile/x" is not.
 */
export function isPublicPath(
  pathname: string,
  publicPaths: readonly string[] = PUBLIC_PATHS,
  exactPaths: readonly string[] = PUBLIC_EXACT_PATHS,
): boolean {
  return exactPaths.includes(pathname) || publicPaths.some((p) => pathname === p || pathname.startsWith(p + "/"));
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
