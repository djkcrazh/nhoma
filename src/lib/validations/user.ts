import { z } from "zod";
import { newPasswordSchema, loginPasswordSchema } from "@/lib/password";
import { GESTATION_DAYS_MIN, GESTATION_DAYS_MAX } from "@/lib/domain/types";

// Emails are compared lowercase and trimmed everywhere.
export const emailSchema = z.string().trim().toLowerCase().pipe(z.email("Enter a valid email"));

export const loginSchema = z.object({
  email: emailSchema,
  password: loginPasswordSchema,
});

export const userCreateSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(80),
  email: emailSchema,
  password: newPasswordSchema,
  role: z.enum(["ADMIN", "FARM_USER"]),
});

export const userUpdateSchema = z.object({
  userId: z.string(),
  name: z.string().trim().min(1).max(80).optional(),
  email: emailSchema.optional(),
  password: newPasswordSchema.optional(),
  role: z.enum(["ADMIN", "FARM_USER"]).optional(),
  isActive: z.boolean().optional(),
});

export const createFarmSchema = z.object({
  farmName: z.string().trim().min(1, "Farm name is required").max(120),
  adminName: z.string().trim().min(1, "Your name is required").max(80),
  email: emailSchema,
  password: newPasswordSchema,
});

export const joinFarmSchema = z.object({
  joinCode: z.string().trim().min(1, "Farm code is required"),
  name: z.string().trim().min(1, "Your name is required").max(80),
  email: emailSchema,
  password: newPasswordSchema,
});

export const settingsUpdateSchema = z.object({
  marketMinWeightKg: z.coerce.number().positive().max(2000),
  marketMinAgeDays: z.coerce.number().int().positive().max(3650),
  breedingMinAgeDaysFemale: z.coerce.number().int().positive().max(3650),
  breedingMinWeightKgFemale: z.coerce.number().positive().max(2000),
  gestationDays: z.coerce.number().int("Gestation must be a whole number of days").min(GESTATION_DAYS_MIN, `Gestation must be at least ${GESTATION_DAYS_MIN} days`).max(GESTATION_DAYS_MAX, `Gestation can be at most ${GESTATION_DAYS_MAX} days`),
  pigletMaxAgeDays: z.coerce.number().int().positive().max(365),
  staleWeightDays: z.coerce.number().int().positive().max(365),
  overdueGraceDays: z.coerce.number().int().min(0).max(30),
});
