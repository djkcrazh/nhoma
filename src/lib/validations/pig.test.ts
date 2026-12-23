import { describe, expect, it } from "vitest";
import { pigCreateSchema, pigUpdateSchema } from "./pig";

const base = { breed: "Duroc", sex: "MALE", dateOfBirth: "2024-01-01" };

describe("tag ID length", () => {
  it("accepts the 14-character composed tag, a future 16-character one, and up to 128", () => {
    for (const tagId of ["C100-A100-B100", "C1000-A1000-B1000", "A".repeat(128)])
      expect(pigCreateSchema.safeParse({ ...base, tagId }).success).toBe(true);
  });

  it("refuses more than 128 characters with a clear message", () => {
    const r = pigCreateSchema.safeParse({ ...base, tagId: "A".repeat(129) });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0].message).toBe("Tag ID can be at most 128 characters");
    expect(pigUpdateSchema.safeParse({ tagId: "A".repeat(129) }).success).toBe(false);
    expect(pigUpdateSchema.safeParse({ tagId: "A".repeat(128) }).success).toBe(true);
  });
});
