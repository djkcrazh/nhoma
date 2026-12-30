-- ROLLBACK for migration 20261229120000_litter_numbers_one_active_breeding.
-- Safe to run with the OLD app code live: it only removes the new constraints and columns,
-- which the old code never reads. Order: redeploy the previous app version, then run this.
-- Litter numbers and eligibility override reasons are lost; back them up first if wanted:
--   CREATE SCHEMA IF NOT EXISTS nhoma_rollback;
--   CREATE TABLE nhoma_rollback.litter_numbers_20261229 AS SELECT "id", "farmId", "number" FROM "Litter";
--   CREATE TABLE nhoma_rollback.eligibility_reasons_20261229 AS SELECT "id", "eligibilityOverrideReason" FROM "Breeding" WHERE "eligibilityOverrideReason" IS NOT NULL;

DROP INDEX IF EXISTS "Pig_litterId_idx";
ALTER TABLE "Litter" DROP CONSTRAINT IF EXISTS "Litter_farmId_fkey";
DROP INDEX IF EXISTS "Litter_farmId_farrowedAt_idx";
DROP INDEX IF EXISTS "Litter_farmId_number_key";
ALTER TABLE "Litter" DROP COLUMN IF EXISTS "number";
ALTER TABLE "Farm" DROP COLUMN IF EXISTS "litterSeq";
ALTER TABLE "Breeding" DROP COLUMN IF EXISTS "eligibilityOverrideReason";
DROP INDEX IF EXISTS "Breeding_boarId_idx";
DROP INDEX IF EXISTS "Breeding_sowId_active_key";
