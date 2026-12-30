-- ROLLBACK for migration 20261229120000_litter_numbers_one_active_breeding.
--
-- ORDER (it matters):
--   a. Redeploy the PREVIOUS app version FIRST. The new code reads Farm.litterSeq on every farm
--      query and writes Litter.number, so it breaks as soon as these columns are gone. The old
--      code, in turn, cannot record a farrowing against the new schema (Litter.number is NOT NULL
--      and the old code does not set it).
--   b. THEN run this file, in one transaction, with the app stopped on errors:
--        psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -1 -f prisma/rollbacks/20261229120000_litter_numbers_one_active_breeding.sql
--
-- What is lost: every litter number (L-0001, ...) and every eligibility override reason. A later
-- re-apply of the migration numbers the litters again from scratch (1..n per farm in farrowing
-- order), which can differ from the numbers shown now if litters were added or edited since.
-- Back them up BEFORE running this file if they matter:
--   CREATE SCHEMA IF NOT EXISTS nhoma_rollback;
--   CREATE TABLE nhoma_rollback.litter_numbers_20261229 AS SELECT "id", "farmId", "number" FROM "Litter";
--   CREATE TABLE nhoma_rollback.eligibility_reasons_20261229 AS SELECT "id", "eligibilityOverrideReason" FROM "Breeding" WHERE "eligibilityOverrideReason" IS NOT NULL;
--
-- The last statement forgets the migration in Prisma's history, so `npx prisma migrate deploy`
-- applies it again later. Without it Prisma would think the removed columns still exist.

DROP INDEX IF EXISTS "Pig_litterId_idx";
ALTER TABLE "Litter" DROP CONSTRAINT IF EXISTS "Litter_farmId_fkey";
DROP INDEX IF EXISTS "Litter_farmId_farrowedAt_idx";
DROP INDEX IF EXISTS "Litter_farmId_number_key";
ALTER TABLE "Litter" DROP COLUMN IF EXISTS "number";
ALTER TABLE "Farm" DROP COLUMN IF EXISTS "litterSeq";
ALTER TABLE "Breeding" DROP COLUMN IF EXISTS "eligibilityOverrideReason";
DROP INDEX IF EXISTS "Breeding_boarId_idx";
DROP INDEX IF EXISTS "Breeding_sowId_active_key";

DELETE FROM "_prisma_migrations" WHERE migration_name = '20261229120000_litter_numbers_one_active_breeding';
