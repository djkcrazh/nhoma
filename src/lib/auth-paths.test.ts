import { describe, it, expect } from "vitest";
import { isPublicPath, sessionCookieName, SESSION_COOKIE, SECURE_SESSION_COOKIE } from "./auth-paths";

describe("isPublicPath", () => {
  it("allows the exact public paths and their sub-paths", () => {
    for (const p of ["/login", "/login/", "/onboarding", "/onboarding/x", "/api/auth", "/api/auth/signin", "/api/auth/callback/credentials", "/api/cron/reconcile"])
      expect(isPublicPath(p), p).toBe(true);
  });
  it("rejects look-alikes that only share a prefix", () => {
    for (const p of ["/login-admin", "/loginx", "/api/authz", "/api/authentication", "/onboarding2", "/api/cron/reconcile-all", "/api/cron", "/api/cron/other", "/", "/dashboard", "/settings", "/api/pigs/export", "/x/login"])
      expect(isPublicPath(p), p).toBe(false);
  });
  it("does not treat percent-encoded or dotted paths as public", () => {
    for (const p of ["/login%2F..%2Fsettings", "/api/auth%2Fx", "/Login", "//login"]) expect(isPublicPath(p), p).toBe(false);
  });
});

describe("sessionCookieName", () => {
  it("follows the request protocol when no cookie is present", () => {
    expect(sessionCookieName([], false)).toBe(SESSION_COOKIE);
    expect(sessionCookieName([], true)).toBe(SECURE_SESSION_COOKIE);
  });
  it("uses the cookie that is actually there, whatever NODE_ENV or protocol say", () => {
    expect(sessionCookieName([SESSION_COOKIE], true)).toBe(SESSION_COOKIE);
    expect(sessionCookieName([SECURE_SESSION_COOKIE], false)).toBe(SECURE_SESSION_COOKIE);
  });
  it("recognises chunked cookies (name.0, name.1)", () => {
    expect(sessionCookieName([`${SECURE_SESSION_COOKIE}.0`, `${SECURE_SESSION_COOKIE}.1`], false)).toBe(SECURE_SESSION_COOKIE);
  });
  it("falls back to the protocol when both are present", () => {
    expect(sessionCookieName([SESSION_COOKIE, SECURE_SESSION_COOKIE], true)).toBe(SECURE_SESSION_COOKIE);
    expect(sessionCookieName([SESSION_COOKIE, SECURE_SESSION_COOKIE], false)).toBe(SESSION_COOKIE);
  });
});
