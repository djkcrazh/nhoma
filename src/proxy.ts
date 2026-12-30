import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { getToken } from "next-auth/jwt";
import { isPublicPath, sessionCookieName } from "@/lib/auth-paths";

// Next 16 renamed the `middleware` file convention to `proxy` (it runs on the Node.js runtime).
//
// This is only the front door: a convenience that sends visitors without a valid session cookie to
// /login. It is NOT where authorization happens. The cookie says who signed in (it can be 30 days
// old); role, farm and active status are read from the database by requireCtx() in every page,
// server action and route handler. Do not add role checks here from the token: they would be stale.

export async function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (isPublicPath(pathname)) return NextResponse.next();

  // Auth.js names the cookie "__Secure-authjs.session-token" only when it served an https request;
  // the name is also the token's encryption salt, so it must match what was actually set.
  const isHttps = (req.headers.get("x-forwarded-proto") ?? req.nextUrl.protocol.replace(":", "")).split(",")[0].trim() === "https";
  const cookieName = sessionCookieName(
    req.cookies.getAll().map((c) => c.name),
    isHttps,
  );
  const token = await getToken({ req, secret: process.env.AUTH_SECRET, cookieName });

  if (!token) {
    const url = new URL("/login", req.url);
    url.searchParams.set("from", pathname);
    return NextResponse.redirect(url);
  }

  if (pathname === "/") {
    return NextResponse.redirect(new URL("/dashboard", req.url));
  }
  return NextResponse.next();
}

export const config = {
  // Skip only Next's own assets and static image files. The extension must END the path: without the
  // `$`, a path that merely CONTAINS ".ico" or ".png" (a pig tag such as /pigs/A.ico1) would skip the
  // gate. src/lib/auth-gate.test.ts pins this.
  matcher: ["/((?!_next/static/|_next/image|favicon\\.ico$|.*\\.(?:svg|png|jpg|ico)$).*)"],
};
