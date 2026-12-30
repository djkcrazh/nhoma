import { describe, it, expect } from "vitest";
import { newPasswordSchema, loginPasswordSchema, passwordByteLength, PASSWORD_MAX_BYTES } from "./password";

describe("password byte length", () => {
  it("counts bytes, not characters", () => {
    expect(passwordByteLength("abc")).toBe(3);
    expect(passwordByteLength("é")).toBe(2);
    expect(passwordByteLength("日本")).toBe(6);
  });
  it("accepts 8 to 72 bytes", () => {
    expect(newPasswordSchema.safeParse("a".repeat(8)).success).toBe(true);
    expect(newPasswordSchema.safeParse("a".repeat(72)).success).toBe(true);
  });
  it("rejects under 8 characters", () => {
    expect(newPasswordSchema.safeParse("a".repeat(7)).success).toBe(false);
  });
  it("rejects over 72 bytes, also when the characters are fewer than 72", () => {
    expect(newPasswordSchema.safeParse("a".repeat(73)).success).toBe(false);
    const multi = "é".repeat(37); // 37 characters, 74 bytes
    expect(multi.length).toBeLessThan(PASSWORD_MAX_BYTES);
    expect(newPasswordSchema.safeParse(multi).success).toBe(false);
    expect(newPasswordSchema.safeParse("é".repeat(36)).success).toBe(true); // 72 bytes exactly
  });
  it("login refuses what bcrypt could not have stored", () => {
    expect(loginPasswordSchema.safeParse("a".repeat(73)).success).toBe(false);
    expect(loginPasswordSchema.safeParse("x").success).toBe(true);
    expect(loginPasswordSchema.safeParse("").success).toBe(false);
  });
});
