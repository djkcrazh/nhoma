-- ROLLBACK, PHASE 1 of 2 for migration 20261223120000_optional_tag_pig_name_override_reason
--
-- Safe to run while EITHER the new or the old app code is live. It changes no columns:
--   1. backs up every pig name and every breeding override reason (schema nhoma_rollback),
--   2. gives every pig that has no tag a tag again, so the old code (which assumes every pig
--      has a tag) works: the pig's name if no other pig on the farm already uses it as a tag,
--      otherwise UNTAGGED-<pig id>.
--
-- Full rollback:
--   a. run this file (psql "$DATABASE_URL" -1 -f <this file>)
--   b. redeploy the previous app version (e.g. Vercel Instant Rollback)
--   c. optional, to remove the new columns: run the .phase2.sql file
-- The old code ignores the extra columns, so after (b) the app is fully back on the old behaviour.

CREATE SCHEMA IF NOT EXISTS nhoma_rollback;

CREATE TABLE IF NOT EXISTS nhoma_rollback.pig_names_20261223 AS
  SELECT "id", "farmId", "tagId" AS "tagIdBefore", "name", "nameKey", now() AS "backedUpAt"
  FROM "Pig" WHERE "name" IS NOT NULL OR "tagId" IS NULL;

CREATE TABLE IF NOT EXISTS nhoma_rollback.breeding_overrides_20261223 AS
  SELECT "id", "relatednessOverrideReason", now() AS "backedUpAt"
  FROM "Breeding" WHERE "relatednessOverrideReason" IS NOT NULL;

UPDATE "Pig" p
SET "tagId" = CASE
  WHEN p."name" IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM "Pig" o WHERE o."farmId" = p."farmId" AND o."tagId" = p."name")
  THEN p."name"
  ELSE 'UNTAGGED-' || p."id"
END
WHERE p."tagId" IS NULL;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "Pig" WHERE "tagId" IS NULL) THEN
    RAISE EXCEPTION 'Rollback phase 1: some pigs still have no tag';
  END IF;
END $$;
