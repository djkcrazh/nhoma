import { z } from "zod";
import { INVISIBLE_CHARACTERS, MAX_NAME_LENGTH, MAX_TAG_LENGTH } from "@/lib/domain/names";
import { MAX_OVERRIDE_REASON_LENGTH } from "@/lib/domain/relatedness";
import { isFutureDay, utcMidnight } from "@/lib/domain/dates";
import { MAX_BREED_LENGTH } from "@/lib/domain/pig-rules";

/** The earliest date the farm app accepts for any calendar day (a typo guard: 1970 is never real). */
export const EARLIEST_DAY = new Date(Date.UTC(1990, 0, 1));
/** Lightest weight we accept. A newborn piglet is about 1 kg; 0.004 kg is a typo, not a pig. */
export const MIN_WEIGHT_KG = 0.1;
export const MAX_WEIGHT_KG = 2000;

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

// A calendar day a person picks (birth, weigh-in, sold, died, crossing, farrowing). null, "" and
// undefined are "missing" (z.coerce.date alone would turn null into 1970). Stored as midnight UTC
// of that day (src/lib/domain/dates.ts). Not before 1990, not more than a day after the server's
// "today" (the one day of slack covers farms west of the server's zone).
const calendarDay = z
  .preprocess(
    (v) => (v === null || (typeof v === "string" && v.trim() === "") ? undefined : v),
    z.coerce.date({ error: "Enter a valid date" }),
  )
  .refine((d) => !Number.isNaN(d.getTime()), { message: "Enter a valid date" })
  .refine((d) => Number.isNaN(d.getTime()) || d.getTime() >= EARLIEST_DAY.getTime(), {
    message: "Date cannot be before 1990",
  })
  .refine((d) => Number.isNaN(d.getTime()) || !isFutureDay(d), { message: "Date cannot be in the future" })
  .transform((d) => utcMidnight(d));
const dateNotFuture = calendarDay;

const weightKgField = z.coerce
  .number({ error: "Enter a weight in kg" })
  .refine((n) => Number.isFinite(n), "Enter a weight in kg")
  .refine((n) => n > 0, "Weight must be positive (more than 0 kg)")
  .refine((n) => n <= 0 || n >= MIN_WEIGHT_KG, `Weight must be at least ${MIN_WEIGHT_KG} kg`)
  .refine((n) => n <= MAX_WEIGHT_KG, `Weight must be at most ${MAX_WEIGHT_KG} kg`);

// A parent id: "" (an empty picker) means no parent, never an id.
const parentId = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? null : v),
  z.string().nullable().optional(),
);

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
    breed: z.string().trim().min(1, "Breed is required").max(MAX_BREED_LENGTH),
    sex: sexSchema,
    dateOfBirth: dateNotFuture,
    motherId: parentId,
    fatherId: parentId,
    // A litter this pig was born into (Litter.id). Mother, father and birth date default from it.
    litterId: z.preprocess(blankToUndefined, z.string().optional()),
    weightKg: z.preprocess(blankToUndefined, weightKgField.optional().nullable()),
    // The day the first weight was taken (the form's local day). Default: today.
    weightMeasuredAt: z.preprocess((v) => (v === null || v === "" ? undefined : v), dateNotFuture.optional()),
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
    breed: z.string().trim().min(1, "Breed is required").max(MAX_BREED_LENGTH).optional(),
    sex: sexSchema.optional(),
    // Absent = unchanged. null or "" is NOT "unchanged": it is rejected (calendarDay).
    dateOfBirth: dateNotFuture.optional(),
    motherId: parentId,
    fatherId: parentId,
    litterId: z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? null : v), z.string().nullable().optional()),
    castrated: z.boolean().nullable().optional(),
    readyForCrossing: z.boolean().optional(),
    breedingStock: z.boolean().optional(),
    status: z.enum(["INACTIVE", "HEALTHY"]).optional(), // only manual statuses settable directly
    // The updatedAt (ISO) the editor loaded. If the row has changed since, the save is refused (CONFLICT).
    expectedUpdatedAt: z.string().datetime({ offset: true }).optional(),
  })
  .strict();

export const markSoldSchema = z.object({
  pigId: z.string(),
  soldAt: dateNotFuture.default(() => utcMidnight(new Date())),
});

export const markDeadSchema = z.object({
  pigId: z.string(),
  diedAt: dateNotFuture.default(() => utcMidnight(new Date())),
});

export type PigCreateInput = z.infer<typeof pigCreateSchema>;
export type PigUpdateInput = z.infer<typeof pigUpdateSchema>;

export const weightCreateSchema = z.object({
  pigId: z.string(),
  weightKg: weightKgField,
  measuredAt: dateNotFuture.default(() => utcMidnight(new Date())),
});

// A crossing or farrowing date is a calendar day (see src/lib/domain/dates.ts). The "not in the
// future" check lives in the service (isFutureDay), which allows a day of slack for time zones.
const calendarDayInput = z.coerce.date({ error: "Enter a valid date" });

/** The most piglets a litter can plausibly have, alive or stillborn, each. */
export const MAX_LITTER_COUNT = 40;

export const breedingCreateSchema = z.object({
  sowId: z.string().min(1, "Sow is required"),
  boarId: z.string().optional().nullable(),
  crossingDate: calendarDayInput,
  // Needed only when the pair is too closely related and the person goes ahead anyway.
  overrideReason: z.string().trim().max(MAX_OVERRIDE_REASON_LENGTH).optional().nullable(),
  // Needed only when the sow is below the breeding age or weight and the person goes ahead anyway.
  eligibilityOverrideReason: z.string().trim().max(MAX_OVERRIDE_REASON_LENGTH).optional().nullable(),
});

export const farrowSchema = z
  .object({
    breedingId: z.string().min(1),
    farrowedAt: calendarDayInput,
    bornAlive: z.coerce.number().int("Born alive must be a whole number").min(0, "Born alive cannot be negative").max(MAX_LITTER_COUNT, `Born alive can be at most ${MAX_LITTER_COUNT}`),
    stillborn: z.coerce.number().int("Stillborn must be a whole number").min(0, "Stillborn cannot be negative").max(MAX_LITTER_COUNT, `Stillborn can be at most ${MAX_LITTER_COUNT}`).default(0),
  })
  .refine((v) => v.bornAlive + v.stillborn >= 1, { message: "A litter needs at least one piglet, alive or stillborn" });

export const breedingCloseSchema = z.object({
  breedingId: z.string(),
  status: z.enum(["FAILED", "ABORTED"]),
});

export const noteCreateSchema = z.object({
  pigId: z.string(),
  body: z.string().trim().min(1, "Note cannot be empty").max(2000),
});
