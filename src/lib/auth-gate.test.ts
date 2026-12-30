// Pins the front-door rules: exactly which paths are public, and that the proxy matcher cannot skip
// a page or an API route by accident. (The proxy is only a front door; authorization is requireCtx.)
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isPublicPath, PUBLIC_EXACT_PATHS, PUBLIC_PATHS } from "./auth-paths";

describe("public paths, pinned exactly", () => {
  it("the lists are exactly these (adding a public path must be a deliberate change to this test)", () => {
    expect([...PUBLIC_PATHS].sort()).toEqual(["/api/auth", "/login", "/onboarding"]);
    expect([...PUBLIC_EXACT_PATHS]).toEqual(["/api/cron/reconcile"]);
  });

  const table: Array<[string, boolean]> = [
    // public
    ["/login", true],
    ["/login/", true],
    ["/onboarding", true],
    ["/onboarding/", true],
    ["/api/auth", true],
    ["/api/auth/signin", true],
    ["/api/auth/session", true],
    ["/api/auth/callback/credentials", true],
    ["/api/cron/reconcile", true],
    // lookalikes and everything else
    ["/login-admin", false],
    ["/loginx", false],
    ["/Login", false],
    ["/LOGIN", false],
    ["//login", false],
    ["/./login", false],
    ["/x/login", false],
    ["/onboarding.evil", false],
    ["/onboarding2", false],
    ["/api/authz", false],
    ["/api/authentication", false],
    ["/api/Auth", false],
    ["/api/cron/reconcile/x", false],
    ["/api/cron/reconcile/", false],
    ["/api/cron/reconcile-all", false],
    ["/api/cron/Reconcile", false],
    ["/api/cron", false],
    ["/api/cron/other", false],
    ["/api", false],
    ["/", false],
    ["", false],
    ["/dashboard", false],
    ["/settings", false],
    ["/pigs", false],
    ["/pigs/login", false],
    ["/api/pigs/export", false],
    ["/api/analytics/export", false],
    ["/api/breeding/export", false],
    ["/login%2Fx", false],
    ["/api/auth%2Fx", false],
  ];
  it.each(table)("isPublicPath(%j) is %s", (path, expected) => {
    expect(isPublicPath(path)).toBe(expected);
  });

  it("a dotted path is normalized by the URL parser before the proxy sees it, so it cannot ride a public prefix", () => {
    for (const raw of ["/api/auth/../pigs/export", "/login/../settings", "/api/auth/%2e%2e/pigs/export", "/api/cron/reconcile/../../pigs"]) {
      const { pathname } = new URL(raw, "http://localhost");
      expect(isPublicPath(pathname), `${raw} -> ${pathname}`).toBe(false);
    }
  });
});

describe("src/proxy.ts matcher", () => {
  const src = readFileSync(join(__dirname, "../proxy.ts"), "utf8");
  const m = src.match(/matcher:\s*\[\s*"((?:[^"\\]|\\.)*)"\s*\]/);

  it("is a single matcher we can read", () => {
    expect(m).not.toBeNull();
  });

  // Next compiles a matcher with path-to-regexp; the source is a JS string literal.
  const pattern = JSON.parse(`"${m![1]}"`) as string;
  // "/((?!...).*)" is "/" followed by one unnamed group holding a plain regex.
  const inner = pattern.match(/^\/\(([\s\S]*)\)$/)![1];
  const re = new RegExp(`^/${inner}$`);

  it("sends every page and API path through the proxy, including ones that merely look like static files", () => {
    const mustMatch = [
      "/", "/login", "/onboarding", "/dashboard", "/pigs", "/pigs/A100", "/pigs/A.ico1", "/pigs/x.png.evil", "/pigs/my.svg-pig",
      "/pigs/a.icon", "/pigs/a.jpgx", "/settings", "/breeding", "/analytics", "/notifications",
      "/api/auth/session", "/api/cron/reconcile", "/api/pigs/export", "/api/analytics/export", "/api/breeding/export",
      "/api/x.png.json", "/api/favicon.ico.json", "/favicon.icox", "/_next/staticx", "/_nextx/static/a", "/foo/_next/static/a",
    ];
    for (const p of mustMatch) expect(re.test(p), p).toBe(true);
  });

  it("skips only Next's own assets and real static image files", () => {
    for (const p of ["/_next/static/chunks/a.js", "/_next/image", "/favicon.ico", "/logo.svg", "/img/pig.png", "/a/b.jpg", "/x.ico"])
      expect(re.test(p), p).toBe(false);
  });
});
