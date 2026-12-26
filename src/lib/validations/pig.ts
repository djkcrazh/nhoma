import { z } from "zod";
import { INVISIBLE_CHARACTERS, MAX_NAME_LENGTH, MAX_TAG_LENGTH } from "@/lib/domain/names";
import { MAX_OVERRIDE_REASON_LENGTH } from "@/lib/domain/relatedness";

export const sexSchema = z.enum(["MALE", "FEMALE"]);

export const pigStatusSchema = z.enum([
  "PIGLET",
  "HEALTHY",
  "READY_FOR_CROSSING",
  "PREGNANT",
  "READY_TO_FARROW",
  "READY_FOR_MARKET",
  "SOLD",
  "INACTIVE",
  "DEAD",
]);

const dateNotFuture = z.coerce.date().refine((d) => d.getTime() <= Date.now() + 60_000, {
  message: "Date cannot be in the future",
});

// A blank text box means "not given".
const blankToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);
const blankToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);

// A generous cap, not the tag format's length (14 today, maybe 16 one day). It keeps a pasted
// blob from reaching the database, where a tag over about 2.7 KB is refused by the unique
// index with an unhelpful error.
const tagField = z
  .string()
  .trim()
  .max(MAX_TAG_LENGTH, `Tag ID can be at most ${MAX_TAG_LENGTH} characters`)
  .regex(/^[A-Za-z0-9-_]+$/, "Letters, numbers, dashes only");

// A name is free text: "A100", "Bella", anything. It only has to fit and be unique on the farm.
const nameField = z
  .string()
  .trim()
  .max(MAX_NAME_LENGTH, `A name can be at most ${MAX_NAME_LENGTH} characters`)
  .refine((n) => !INVISIBLE_CHARACTERS.test(n), "A name cannot contain invisible or control characters");

export const pigCreateSchema = z
  .object({
    // Optional, but a pig needs a tag or a name (checked below).
    tagId: z.preprocess(blankToUndefined, tagField.optional()),
    name: z.preprocess(blankToUndefined, nameField.optional()),
    breed: z.string().trim().min(1, "Breed is required").max(64),
    sex: sexSchema,
    dateOfBirth: dateNotFuture,
    motherId: z.string().optional().nullable(),
    fatherId: z.string().optional().nullable(),
    weightKg: z.coerce.number().positive("Weight must be positive").max(2000).optional().nullable(),
    castrated: z.boolean().optional().nullable(),
    breedingStock: z.boolean().optional(),
    notes: z.string().max(2000).optional(),
  })
  .superRefine((v, ctx) => {
    if (v.sex === "FEMALE" && v.castrated) {
      ctx.addIssue({ code: "custom", path: ["castrated"], message: "Female pigs cannot be castrated" });
    }
    if (!v.tagId && !v.name) {
      ctx.addIssue({ code: "custom", path: ["tagId"], message: "Tag ID is required" });
    }
  });

export const pigUpdateSchema = z
  .object({
    // null clears it. A pig must keep a tag or a name (checked in the service).
    tagId: z.preprocess(blankToNull, tagField.nullable().optional()),
    name: z.preprocess(blankToNull, nameField.nullable().optional()),
    breed: z.string().trim().min(1).max(64).optional(),
    sex: sexSchema.optional(),
    dateOfBirth: dateNotFuture.optional(),
    motherId: z.string().nullable().optional(),
    fatherId: z.string().nullable().optional(),
    castrated: z.boolean().nullable().optional(),
    readyForCrossing: z.boolean().optional(),
    breedingStock: z.boolean().optional(),
    status: z.enum(["INACTIVE", "HEALTHY"]).optional(), // only manual statuses settable directly
  })
  .strict();

export const markSoldSchema = z.object({
  pigId: z.string(),
  soldAt: dateNotFuture.default(() => new Date()),
});

export const markDeadSchema = z.object({
  pigId: z.string(),
  diedAt: dateNotFuture.default(() => new Date()),
});

export type PigCreateInput = z.infer<typeof pigCreateSchema>;
export type PigUpdateInput = z.infer<typeof pigUpdateSchema>;

export const weightCreateSchema = z.object({
  pigId: z.string(),
  weightKg: z.coerce.number().positive("Weight must be positive").max(2000),
  measuredAt: dateNotFuture.default(() => new Date()),
});

export const breedingCreateSchema = z.object({
  sowId: z.string().min(1, "Sow is required"),
  boarId: z.string().optional().nullable(),
  crossingDate: dateNotFuture,
  // Needed only when the pair is too closely related and the person goes ahead anyway.
  overrideReason: z.string().trim().max(MAX_OVERRIDE_REASON_LENGTH).optional().nullable(),
});

export const farrowSchema = z.object({
  breedingId: z.string(),
  farrowedAt: dateNotFuture,
  bornAlive: z.coerce.number().int().min(0).max(30),
  stillborn: z.coerce.number().int().min(0).max(30).default(0),
});

export const breedingCloseSchema = z.object({
  breedingId: z.string(),
  status: z.enum(["FAILED", "ABORTED"]),
});

export const noteCreateSchema = z.object({
  pigId: z.string(),
  body: z.string().trim().min(1, "Note cannot be empty").max(2000),
});
