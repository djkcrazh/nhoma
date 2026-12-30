import { z } from "zod";

/** bcrypt only reads the first 72 bytes of a password and silently ignores the rest. */
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_BYTES = 72;

export const passwordByteLength = (s: string) => new TextEncoder().encode(s).length;

export const PASSWORD_TOO_LONG_MESSAGE =
  `Password is too long: at most ${PASSWORD_MAX_BYTES} bytes (about ${PASSWORD_MAX_BYTES} letters; accented or non-Latin characters count as 2 to 4 each)`;

/** For new passwords (signup, admin-created users, resets). */
export const newPasswordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, "At least 8 characters")
  .refine((s) => passwordByteLength(s) <= PASSWORD_MAX_BYTES, PASSWORD_TOO_LONG_MESSAGE);

/** Sign-in: anything longer than bcrypt can read cannot be a stored password. */
export const loginPasswordSchema = z
  .string()
  .min(1, "Password is required")
  .refine((s) => passwordByteLength(s) <= PASSWORD_MAX_BYTES, "Invalid email or password");
