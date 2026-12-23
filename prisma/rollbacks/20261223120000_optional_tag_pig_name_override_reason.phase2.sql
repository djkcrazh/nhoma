-- ROLLBACK, PHASE 2 of 2 for migration 20261223120000_optional_tag_pig_name_override_reason
--
-- Run ONLY after phase 1 AND after the previous app version is live: the new code reads the
-- columns this drops. Afterwards the database matches the schema on main exactly, and Prisma
-- will apply the migration again on the next deploy of the new code.
--   psql "$DATABASE_URL" -1 -f <this file>
--
-- Names and override reasons stay in schema nhoma_rollback. To bring them back after the new
-- code is deployed again (and the migration re-applied):
--   UPDATE "Pig" p SET "name" = b."name", "nameKey" = b."nameKey"
--     FROM nhoma_rollback.pig_names_20261223 b WHERE b."id" = p."id";
--   UPDATE "Breeding" x SET "relatednessOverrideReason" = b."relatednessOverrideReason"
--     FROM nhoma_rollback.breeding_overrides_20261223 b WHERE b."id" = x."id";

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "Pig" WHERE "tagId" IS NULL) THEN
    RAISE EXCEPTION 'Run phase 1 first: some pigs have no tag';
  END IF;
  IF to_regclass('nhoma_rollback.pig_names_20261223') IS NULL THEN
    RAISE EXCEPTION 'Run phase 1 first: the name backup is missing';
  END IF;
END $$;

ALTER TABLE "Pig" ALTER COLUMN "tagId" SET NOT NULL;
DROP INDEX IF EXISTS "Pig_farmId_nameKey_key";
ALTER TABLE "Pig" DROP COLUMN IF EXISTS "nameKey";
ALTER TABLE "Pig" DROP COLUMN IF EXISTS "name";
ALTER TABLE "Breeding" DROP COLUMN IF EXISTS "relatednessOverrideReason";

DELETE FROM "_prisma_migrations"
WHERE migration_name = '20261223120000_optional_tag_pig_name_override_reason';
