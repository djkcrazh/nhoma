import { describe, it, expect } from "vitest";
import bcrypt from "bcryptjs";
import { safeEqual, bearerMatches, DUMMY_PASSWORD_HASH } from "./secret";

describe("safeEqual", () => {
  it("compares equal and different strings, including different lengths", () => {
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
    expect(safeEqual("abc", "abcd")).toBe(false);
    expect(safeEqual("", "x")).toBe(false);
  });
});

describe("bearerMatches", () => {
  it("accepts only the exact Bearer header", () => {
    expect(bearerMatches("Bearer s3cret", "s3cret")).toBe(true);
    expect(bearerMatches("Bearer s3cret ", "s3cret")).toBe(false);
    expect(bearerMatches("bearer s3cret", "s3cret")).toBe(false);
    expect(bearerMatches("s3cret", "s3cret")).toBe(false);
    expect(bearerMatches("Bearer nope", "s3cret")).toBe(false);
  });
  it("never matches when no secret is configured or no header is sent", () => {
    expect(bearerMatches("Bearer ", "")).toBe(false);
    expect(bearerMatches("Bearer undefined", undefined)).toBe(false);
    expect(bearerMatches(null, "s3cret")).toBe(false);
    expect(bearerMatches(undefined, "s3cret")).toBe(false);
  });
});

describe("DUMMY_PASSWORD_HASH", () => {
  it("is a valid cost-12 bcrypt hash that no password matches in practice", async () => {
    expect(bcrypt.getRounds(DUMMY_PASSWORD_HASH)).toBe(12);
    expect(await bcrypt.compare("password123", DUMMY_PASSWORD_HASH)).toBe(false);
  }, 30_000); // bcrypt cost 12 is slow, more so on a busy machine
});
