import { describe, it, expect } from "vitest";
import { safeRedirectPath } from "./safe-redirect";

describe("safeRedirectPath", () => {
  it("keeps ordinary same-site paths (with query and hash)", () => {
    for (const p of ["/dashboard", "/pigs", "/pigs/PIG-001", "/pigs?status=HEALTHY", "/pigs/a%20b", "/analytics#top"])
      expect(safeRedirectPath(p), p).toBe(p);
  });
  it("falls back for attack strings", () => {
    const attacks = [
      "https://evil.example",
      "http://evil.example/dashboard",
      "//evil.example",
      "///evil.example",
      "/\\evil.example",
      "\\\\evil.example",
      "\\/evil.example",
      "javascript:alert(1)",
      "JaVaScRiPt:alert(1)",
      "data:text/html,x",
      "/%2F/evil.example",
      "/%2f/evil.example",
      "/%5Cevil.example",
      "/%252F/evil.example",
      "/\t/evil.example",
      "/\n/evil.example",
      "/%09/evil.example",
      "/%0a/evil.example",
      "/%00",
      "/%E0%A4%A",
      "evil.example",
      "dashboard",
      " /dashboard",
      "",
    ];
    for (const a of attacks) expect(safeRedirectPath(a), JSON.stringify(a)).toBe("/dashboard");
  });
  it("falls back for missing values and honours a custom fallback", () => {
    expect(safeRedirectPath(null)).toBe("/dashboard");
    expect(safeRedirectPath(undefined)).toBe("/dashboard");
    expect(safeRedirectPath("//x", "/pigs")).toBe("/pigs");
    expect(safeRedirectPath("/" + "a".repeat(3000))).toBe("/dashboard");
  });
});
