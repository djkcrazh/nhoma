-- Integrity for breeding and litters:
--   * A sow can have at most ONE active pregnancy: a partial unique index, so two requests
--     racing to cross the same sow cannot both succeed.
--   * Litter.number: a per-farm litter number (L-0001, ...), unique per farm, allocated from
--     Farm.litterSeq. Existing litters are numbered 1..n per farm in farrowing order.
--   * Breeding.eligibilityOverrideReason: why a sow below the breeding age or weight was
--     crossed anyway (same idea as relatednessOverrideReason).
--   * Litter.farmId gets its missing foreign key; indexes for litterId and boarId lookups.
--
-- RUN AFTER A BACKUP, BEFORE the new code is deployed. The migration STOPS (and rolls back
-- completely) if any sow already has two active pregnancies. Check first with:
--   SELECT "sowId", count(*) FROM "Breeding" WHERE status = 'ACTIVE' GROUP BY "sowId" HAVING count(*) > 1;
-- and close the extra ones by hand (set status to 'FAILED' or 'ABORTED' on the older row).
-- The migration never closes a pregnancy by itself: that is a farm decision.

DO $$
DECLARE dup integer;
BEGIN
  SELECT count(*) INTO dup FROM (
    SELECT "sowId" FROM "Breeding" WHERE "status" = 'ACTIVE' GROUP BY "sowId" HAVING count(*) > 1
  ) d;
  IF dup > 0 THEN
    RAISE EXCEPTION '% sow(s) have more than one ACTIVE breeding. Close the extra ones first (see the comment at the top of this migration).', dup;
  END IF;
END $$;

CREATE UNIQUE INDEX "Breeding_sowId_active_key" ON "Breeding"("sowId") WHERE "status" = 'ACTIVE';
CREATE INDEX "Breeding_boarId_idx" ON "Breeding"("boarId");
ALTER TABLE "Breeding" ADD COLUMN "eligibilityOverrideReason" TEXT;

ALTER TABLE "Farm" ADD COLUMN "litterSeq" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "Litter" ADD COLUMN "number" INTEGER;
UPDATE "Litter" l SET "number" = r."rn"
FROM (
  SELECT "id", row_number() OVER (PARTITION BY "farmId" ORDER BY "farrowedAt", "createdAt", "id") AS "rn"
  FROM "Litter"
) r
WHERE r."id" = l."id";
ALTER TABLE "Litter" ALTER COLUMN "number" SET NOT NULL;
UPDATE "Farm" f SET "litterSeq" = COALESCE((SELECT max("number") FROM "Litter" WHERE "farmId" = f."id"), 0);

CREATE UNIQUE INDEX "Litter_farmId_number_key" ON "Litter"("farmId", "number");
CREATE INDEX "Litter_farmId_farrowedAt_idx" ON "Litter"("farmId", "farrowedAt");
ALTER TABLE "Litter" ADD CONSTRAINT "Litter_farmId_fkey" FOREIGN KEY ("farmId") REFERENCES "Farm"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "Pig_litterId_idx" ON "Pig"("litterId");
