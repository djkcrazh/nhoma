import { createHash, timingSafeEqual } from "crypto";

/** Constant-time string compare: both sides are hashed first so the lengths always match. */
export function safeEqual(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

/** Does the Authorization header carry `Bearer <secret>`? An empty/missing secret never matches. */
export function bearerMatches(authorizationHeader: string | null | undefined, secret: string | undefined): boolean {
  if (!secret || !authorizationHeader) return false;
  return safeEqual(authorizationHeader, `Bearer ${secret}`);
}

/**
 * A real bcrypt hash (cost 12, the same cost as stored passwords) of a random string nobody knows.
 * Sign-in compares against it when the email is unknown or the account is inactive, so the response
 * time does not reveal which emails have an account.
 */
export const DUMMY_PASSWORD_HASH = "$2b$12$s0IMUkx1UCffkhvJ58v65eslc01E8yCl/RtuWo4ecbtzDCkPEQI86";
