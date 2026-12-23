-- Pig naming (see Nhoma-pig-naming-system.md):
--   * Pig.tagId becomes optional (a free-text label, at most 128 characters in validation).
--   * Pig.name: an optional friendly name, unique per farm when set. No format is enforced.
--   * Breeding.relatednessOverrideReason: why a too-closely-related pair was bred anyway.
-- Additive only: no existing row is rewritten and no tag is changed. Existing pigs keep their
-- tags and simply have no name until someone gives them one.

ALTER TABLE "Pig" ALTER COLUMN "tagId" DROP NOT NULL;

ALTER TABLE "Pig" ADD COLUMN "name" TEXT;

CREATE UNIQUE INDEX "Pig_farmId_name_key" ON "Pig"("farmId", "name");

ALTER TABLE "Breeding" ADD COLUMN "relatednessOverrideReason" TEXT;
