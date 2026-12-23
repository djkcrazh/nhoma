-- Pig naming (see the family-tree section of AGENTS.md):
--   * Pig.tagId becomes optional (a free-text label, at most 128 characters in validation).
--   * Pig.name: an optional friendly name, no format enforced. Pig.nameKey = lower(trim(name))
--     is unique per farm, so two pigs can never share a name, ignoring case.
--   * Breeding.relatednessOverrideReason: why a too-closely-related pair was bred anyway.
-- Additive only: no existing row is rewritten and no tag is changed. Existing pigs keep their
-- tags and simply have no name until someone gives them one.

ALTER TABLE "Pig" ALTER COLUMN "tagId" DROP NOT NULL;

ALTER TABLE "Pig" ADD COLUMN "name" TEXT;
ALTER TABLE "Pig" ADD COLUMN "nameKey" TEXT;

CREATE UNIQUE INDEX "Pig_farmId_nameKey_key" ON "Pig"("farmId", "nameKey");

ALTER TABLE "Breeding" ADD COLUMN "relatednessOverrideReason" TEXT;
