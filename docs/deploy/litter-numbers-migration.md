# Deploying migration 20261229120000_litter_numbers_one_active_breeding

For whoever runs the deploy. The migration changes the data model:

- a partial unique index, so a sow can have only one ACTIVE pregnancy;
- `Litter.number` (NOT NULL, unique per farm) and `Farm.litterSeq`;
- `Breeding.eligibilityOverrideReason`;
- a foreign key from `Litter.farmId` to `Farm`, plus three indexes.

The new app code needs this schema. The previous app code does not work properly on it (see
"Deploy order and the gap"). Plan for a quiet window of a few minutes.

## 1. Before

Use the production `DATABASE_URL` for every command below. Nothing here changes data except the
fixes in 1.2 and 1.3.

### 1.1 Back up

```bash
pg_dump "$DATABASE_URL" --format=custom --file=nhoma-before-20261229.dump
```

### 1.2 Sows with two active pregnancies (blocks the migration)

```sql
SELECT "sowId", count(*) AS active,
       array_agg(id ORDER BY "crossingDate", "createdAt") AS breeding_ids
FROM "Breeding" WHERE status = 'ACTIVE'
GROUP BY "sowId" HAVING count(*) > 1;
```

No rows: go on. For each sow listed, ask the farm which pregnancy is real. The usual answer is
that the newest is real, so close the older ones (list their ids from `breeding_ids`):

```sql
UPDATE "Breeding" SET status = 'FAILED', "updatedAt" = now() WHERE id IN ('<older breeding id>');
```

Use `'ABORTED'` instead of `'FAILED'` if that is what happened. The migration never closes a
pregnancy by itself. Run the query again until it returns no rows.

### 1.3 Orphan checks

```sql
-- (a) litters whose breeding is not FARROWED
SELECT l.id AS litter_id, l."farmId", l."breedingId", b.status
FROM "Litter" l JOIN "Breeding" b ON b.id = l."breedingId" WHERE b.status <> 'FARROWED';

-- (b) FARROWED breedings without a litter
SELECT b.id AS breeding_id, b."sowId", b."crossingDate"
FROM "Breeding" b LEFT JOIN "Litter" l ON l."breedingId" = b.id
WHERE b.status = 'FARROWED' AND l.id IS NULL;

-- (c) litters whose farmId has no Farm
SELECT l.id AS litter_id, l."farmId" AS missing_farm_id, b."farmId" AS breeding_farm_id
FROM "Litter" l JOIN "Breeding" b ON b.id = l."breedingId"
LEFT JOIN "Farm" f ON f.id = l."farmId" WHERE f.id IS NULL;
```

- **(c) blocks the migration**: adding the foreign key fails (`Litter_farmId_fkey`) and the whole
  migration rolls back. Point the litter at its breeding's farm:

  ```sql
  UPDATE "Litter" l SET "farmId" = b."farmId"
  FROM "Breeding" b
  WHERE b.id = l."breedingId" AND NOT EXISTS (SELECT 1 FROM "Farm" f WHERE f.id = l."farmId");
  ```

  Check the result with query (c) again before going on.
- **(a) does not block**, but the data is inconsistent: a litter exists, so the pregnancy
  farrowed. If the breeding is ACTIVE it also occupies the sow's one active slot. After the farm
  confirms, mark it farrowed:

  ```sql
  UPDATE "Breeding" b SET status = 'FARROWED', "updatedAt" = now()
  FROM "Litter" l WHERE l."breedingId" = b.id AND b.status <> 'FARROWED';
  ```

- **(b) does not block.** The breeding is marked farrowed but no litter was recorded, so it gets
  no litter number. Leave it, or ask the farm whether to record the litter by hand later.

## 2. Run

```bash
npx prisma migrate deploy
```

Expected runtime: about 3 seconds on 200,000 pigs and 50,000 litters in a rehearsal. It takes brief
write locks on `Breeding`, `Litter` and `Pig` while it adds the indexes and the foreign key. Existing
litters are numbered 1..n per farm in farrowing order, and `Farm.litterSeq` is set to the highest number.

## 3. Deploy order and the gap

Order: back up, run the migration (section 2), then deploy the new build right away.

Between the migration and the new build going live, the OLD app cannot record a farrowing:
`Litter.number` is NOT NULL and the old code does not set it, so the request fails with HTTP 500.
Trying to record a second active pregnancy for a sow also errors. Nothing is half-written: both
fail as a single statement. Reading pages, weighing, sales and the rest work as before.

So pause farrowing entry (tell the farm), or deploy in a quiet window. The gap is only the minutes
between the migration and the new build going live. Do not migrate and then leave the old build
running.

## 4. If the pre-check fails

The migration stops at its own check (more than one ACTIVE pregnancy for a sow) or at the foreign
key (orphan (c)) and rolls back completely: the schema is unchanged. But Prisma records the attempt
as failed and then refuses to continue (`P3009`). To recover:

1. Fix the data (sections 1.2 and 1.3).
2. Tell Prisma the failed attempt is rolled back:

   ```bash
   npx prisma migrate resolve --rolled-back 20261229120000_litter_numbers_one_active_breeding
   ```

3. Run `npx prisma migrate deploy` again.

## 5. Environment

These must be set on the host that serves the app:

- `DATABASE_URL`
- `AUTH_SECRET`: signs the session. Sign-in and every protected page fail without it.
- `AUTH_TRUST_HOST=true`: **required off Vercel** (a VM, Docker, any other host behind a proxy).
  Without it Auth.js refuses requests with an untrusted host error. Vercel sets it for you.
- `CRON_SECRET`: the daily reconcile route (`/api/cron/reconcile`) skips sign-in (a scheduler has no session), so the
  secret is its only gate. It answers 401 for a missing or wrong secret, and also when
  `CRON_SECRET` is unset or shorter than 16 characters (so it never reveals whether a secret is configured; the
  server log shows one warning). Set a secret of at least 16 characters.
  **Check this BEFORE deploying:** if production's current `CRON_SECRET` is shorter than 16 characters, the daily
  reconcile starts returning 401 after this release. Generate a longer one (`openssl rand -hex 24`) and set it in the
  host's environment first; Vercel Cron sends whatever `CRON_SECRET` is set to as the Bearer token, so nothing else changes.

## 6. Smoke test after the deploy

Use the real public URL, not localhost:

1. Sign in with a real account.
2. Open `/dashboard`: it loads with the farm's numbers.
3. On a test sow, record a crossing and then a farrowing. The litter shows as the next number
   (`L-0001` for a farm's first, or one above the highest existing number). Remove or mark the test
   data afterwards.
4. Call the cron route with and without the secret:

   ```bash
   curl -i https://YOUR-APP/api/cron/reconcile                                     # 401
   curl -i -H "Authorization: Bearer wrong" https://YOUR-APP/api/cron/reconcile    # 401
   curl -i -H "Authorization: Bearer $CRON_SECRET" https://YOUR-APP/api/cron/reconcile   # 200
   ```

## 7. Rollback

Order matters.

1. **Redeploy the previous app version first.** The new code reads `Farm.litterSeq` on every farm
   query, so it breaks once the column is gone.
2. **Then run the rollback script**, in one transaction:

   ```bash
   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -1 -f prisma/rollbacks/20261229120000_litter_numbers_one_active_breeding.sql
   ```

Litter numbers and eligibility override reasons are lost, and a later re-apply of the migration
numbers the litters again from scratch (1..n per farm in farrowing order), so the numbers can differ
from the ones shown before. Back them up first with the commented `nhoma_rollback` statements at the top
of the script. The script's last statement deletes the migration's row from `_prisma_migrations`, so
`npx prisma migrate deploy` can apply it again later.

## What was run to check this document

Every SQL statement and command above was run against throwaway local Postgres databases (never
production), on 2026-12-30:

- the duplicate-pregnancy query, its `UPDATE ... 'FAILED'` fix, and the migration stopping on two
  ACTIVE pregnancies for one sow (error `P0001`, schema unchanged, then `P3009` on the next deploy);
- orphan queries (a), (b) and (c) with matching rows planted, and the (c) fix and the (a) fix; the
  migration failing on the foreign key (`P3018`) with an orphan (c) in place;
- `prisma migrate resolve --rolled-back` followed by a clean `migrate deploy`; litters numbered 1..3
  and `Farm.litterSeq` = 3;
- the rollback script, then `migrate status` listing the migration as pending, then `migrate deploy`
  re-applying it cleanly;
- the `nhoma_rollback` backup statements, `pg_dump --format=custom` and `pg_restore --list`;
- the gap claims: an insert into `Litter` without `number` fails (not-null violation), and a second
  ACTIVE breeding for one sow fails (`Breeding_sowId_active_key`).

Not run here: the `curl` smoke test and the sign-in (they need a running deployment), and the
3-second timing (taken from a separate rehearsal on 200k pigs / 50k litters).
