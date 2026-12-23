-- Pig naming system (see Nhoma-pig-naming-system.md):
--   1. Pig.tagId becomes optional (a free-text label; the permanent identity is the name).
--   2. NameIssuance: one row per name ever issued on a farm, never deleted.
--   3. Pig.grandparentIds: lookup cache of up to four grandparent ids.
--   4. Backfill: give every existing pig a name, and fill every grandparent list.
-- Nothing here rewrites an existing tagId.

-- ---------------------------------------------------------------------------
-- 1 + 3. Pig columns and index
-- ---------------------------------------------------------------------------
ALTER TABLE "Pig" ALTER COLUMN "tagId" DROP NOT NULL;

ALTER TABLE "Pig" ADD COLUMN "grandparentIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

CREATE INDEX "Pig_grandparentIds_idx" ON "Pig" USING GIN ("grandparentIds");

-- ---------------------------------------------------------------------------
-- 2. NameIssuance
-- ---------------------------------------------------------------------------
CREATE TABLE "NameIssuance" (
    "id" TEXT NOT NULL,
    "farmId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "ordinal" INTEGER NOT NULL,
    "pigId" TEXT,
    "source" TEXT NOT NULL,
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "NameIssuance_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "NameIssuance_pigId_key" ON "NameIssuance"("pigId");
CREATE UNIQUE INDEX "NameIssuance_farmId_name_key" ON "NameIssuance"("farmId", "name");
CREATE UNIQUE INDEX "NameIssuance_farmId_ordinal_key" ON "NameIssuance"("farmId", "ordinal");

ALTER TABLE "NameIssuance" ADD CONSTRAINT "NameIssuance_farmId_fkey"
  FOREIGN KEY ("farmId") REFERENCES "Farm"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "NameIssuance" ADD CONSTRAINT "NameIssuance_pigId_fkey"
  FOREIGN KEY ("pigId") REFERENCES "Pig"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Prisma cannot express CHECK constraints. These keep a bad row out even if a
-- caller bypasses the application code:
--   * the name matches the format (one letter from A-Z without I, O, X + 100..999)
--   * the ordinal is in range and agrees with the name
--     (ordinal = (number - 100) * 23 + index of the letter in the 23-letter alphabet)
ALTER TABLE "NameIssuance" ADD CONSTRAINT "NameIssuance_name_format_check"
  CHECK ("name" ~ '^[A-HJ-NP-WYZ][1-9][0-9]{2}$');
ALTER TABLE "NameIssuance" ADD CONSTRAINT "NameIssuance_ordinal_matches_name_check"
  CHECK (
    "ordinal" BETWEEN 0 AND 20699
    AND "name" = substr('ABCDEFGHJKLMNPQRSTUVWYZ', ("ordinal" % 23) + 1, 1) || ((100 + "ordinal" / 23)::text)
  );
ALTER TABLE "NameIssuance" ADD CONSTRAINT "NameIssuance_source_check"
  CHECK ("source" IN ('RECOMMENDED', 'IMPORT', 'CUSTOM', 'BACKFILL'));

-- ---------------------------------------------------------------------------
-- 4a. Backfill grandparents (also the repair query; see the naming doc)
-- ---------------------------------------------------------------------------
UPDATE "Pig" p
SET "grandparentIds" = ARRAY(
  SELECT DISTINCT g
  FROM "Pig" parent
  CROSS JOIN LATERAL unnest(ARRAY[parent."motherId", parent."fatherId"]) AS g
  WHERE parent."id" IN (p."motherId", p."fatherId")
    AND g IS NOT NULL
);

-- ---------------------------------------------------------------------------
-- 4b. Backfill names
-- ---------------------------------------------------------------------------
-- Step 1: a pig whose existing tag already starts with a valid name (the part
-- before the first dash) claims that name, source CUSTOM. If several pigs on a
-- farm start with the same name, the oldest one (by creation time, then id)
-- wins and the rest are named in step 2. Tags are never changed.
INSERT INTO "NameIssuance" ("id", "farmId", "name", "ordinal", "pigId", "source")
SELECT
  gen_random_uuid()::text,
  c."farmId",
  c."candidate",
  (substr(c."candidate", 2)::int - 100) * 23
    + (position(substr(c."candidate", 1, 1) in 'ABCDEFGHJKLMNPQRSTUVWYZ') - 1),
  c."id",
  'CUSTOM'
FROM (
  SELECT DISTINCT ON (p."farmId", split_part(p."tagId", '-', 1))
    p."id", p."farmId", split_part(p."tagId", '-', 1) AS "candidate"
  FROM "Pig" p
  WHERE p."tagId" IS NOT NULL
    AND split_part(p."tagId", '-', 1) ~ '^[A-HJ-NP-WYZ][1-9][0-9]{2}$'
  ORDER BY p."farmId", split_part(p."tagId", '-', 1), p."createdAt", p."id"
) c;

-- Step 2: every remaining pig (including sold, dead and soft-deleted pigs) gets
-- the lowest free ordinals on its farm, in date-of-birth order, then creation
-- time, then id. Ordinals already used in step 1 are skipped.
-- The tables above are brand new and have no statistics, so Postgres guesses badly and
-- merge-joins the unnamed pigs to the free names on farm alone, then filters on the row
-- number. That is quadratic: 31 seconds, and the Pig table locked, for one 20,000-pig farm.
-- Turning merge joins off for this transaction makes it hash-join on (farm, row number):
-- 0.4 seconds for the same farm.
SET LOCAL enable_mergejoin = off;

WITH unnamed AS (
  SELECT
    p."id", p."farmId",
    row_number() OVER (PARTITION BY p."farmId" ORDER BY p."dateOfBirth", p."createdAt", p."id") AS rn
  FROM "Pig" p
  WHERE NOT EXISTS (SELECT 1 FROM "NameIssuance" n WHERE n."pigId" = p."id")
),
free AS (
  SELECT
    f."farmId", g AS ordinal,
    row_number() OVER (PARTITION BY f."farmId" ORDER BY g) AS rn
  FROM (SELECT DISTINCT "farmId" FROM unnamed) f
  CROSS JOIN generate_series(0, 20699) AS g
  WHERE NOT EXISTS (
    SELECT 1 FROM "NameIssuance" n WHERE n."farmId" = f."farmId" AND n."ordinal" = g
  )
)
INSERT INTO "NameIssuance" ("id", "farmId", "name", "ordinal", "pigId", "source")
SELECT
  gen_random_uuid()::text,
  u."farmId",
  substr('ABCDEFGHJKLMNPQRSTUVWYZ', (fr.ordinal % 23) + 1, 1) || ((100 + fr.ordinal / 23)::text),
  fr.ordinal,
  u."id",
  'BACKFILL'
FROM unnamed u
JOIN free fr ON fr."farmId" = u."farmId" AND fr.rn = u.rn;

-- Fail the whole migration, rolling everything back, if any pig is still
-- without a name. That only happens if a farm has more than 20,700 pigs.
DO $$
DECLARE missing integer;
BEGIN
  SELECT count(*) INTO missing
  FROM "Pig" p
  WHERE NOT EXISTS (SELECT 1 FROM "NameIssuance" n WHERE n."pigId" = p."id");
  IF missing > 0 THEN
    RAISE EXCEPTION 'Name backfill left % pig(s) without a name (a farm has more than 20700 pigs)', missing;
  END IF;
END $$;
