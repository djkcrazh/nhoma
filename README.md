# Pig Farm Management Dashboard

Pig farm management app serving as a ledger for
recording pigs, tracking breeding and 114-day gestation, weight history, market
readiness, alerts, and farm analytics. Built per [PLAN.md](./PLAN.md).

## Stack

Next.js (App Router) · TypeScript · Python (evals) · Prisma + PostgreSQL ·
Auth.js credentials (bcrypt, JWT) · Zod · Tailwind v4 + Radix · TanStack
Table/Query · Zustand · Recharts · PapaParse.

## Quick start

```bash
npm install
export DATABASE_URL=postgresql://USER@localhost:5432/nhoma   # a local PostgreSQL database
npx prisma migrate deploy   # applies prisma/migrations (use `migrate dev` while changing the schema)
npx prisma db seed       # demo farm, users, herd
npm run dev              # http://localhost:3000
npm test                 # unit tests (Vitest), see "Testing" below
```

The seed creates demo accounts with public passwords, so it only runs against a local database
(`DATABASE_URL` host `localhost`, `127.0.0.1` or `::1`). To seed anything else, such as a throwaway
staging database, set `ALLOW_SEED=1` on purpose. It refuses before it connects.
A URL that carries a `host` or `hostaddr` query parameter (`...@localhost/db?host=...`) is not
treated as local, because that parameter replaces the host in front of it.

Environment: set `AUTH_SECRET` and `CRON_SECRET`. Off Vercel (a VM, Docker, any host behind a
proxy) also set `AUTH_TRUST_HOST=true`, or Auth.js rejects every request with an untrusted host
error; Vercel sets it for you. The daily cron route answers 401 without the right secret.
Deploying a migration that changes data (such as the litter numbers one): see
[docs/deploy/litter-numbers-migration.md](docs/deploy/litter-numbers-migration.md).

Seeded accounts:

| Role | Email | Password |
|---|---|---|
| Admin | `admin@farm.local` | `admin1234` |
| Farm user | `worker@farm.local` | `worker1234` |

## Testing

Three layers, from fastest to most realistic:

| Layer | Command | Needs | Where it lives |
|---|---|---|---|
| **Unit tests** (Vitest) | `npm test` (or `npm run test:watch`) | nothing | `src/**/*.test.ts` (import, domain rules, validations, auth helpers, UI helpers) |
| **Database checks** against real services | `npm run test:db` | a throwaway local Postgres (it refuses a non-local `DATABASE_URL`) | `scripts/import-smoke.ts`, then every `scripts/db-check-*.ts` (breeding, pigs, auth, import/export), including concurrency races |
| **Manual UI check** with sample files | `npm run dev`, then Pigs, then Import CSV | the same Postgres | `tests/csv-samples/` (see its README for what to expect) |

Run one file with `npx vitest run src/lib/import/suggest.test.ts`, or one test by name with `-t "date order"`.

The unit tests cover everything pure: file encodings (`decode.test.ts`), the import
template and its transforms (`mapping.test.ts`), header/value matching and the
"does a person need to look at this" rules (`suggest.test.ts`), row validation
(`validate.test.ts`), and the limits (`columns.test.ts`, `parse.test.ts`).

For the database check and the manual UI check, start a throwaway Postgres (this
works in Docker or OrbStack) and point the app at it:

```bash
docker run -d --name nhoma-test-pg -e POSTGRES_PASSWORD=pw -e POSTGRES_DB=nhoma -p 55433:5432 postgres:16-alpine
export DATABASE_URL=postgresql://postgres:pw@localhost:55433/nhoma
npx prisma migrate deploy
npm run test:db                  # prints one "ok" line per check
npx prisma db seed && npm run dev   # then log in as admin@farm.local / admin1234
docker rm -f nhoma-test-pg       # when you are done
```

The database check creates its own farm on every run, so it never touches the seeded demo data.

## New farms and joining a farm

Signup is open: anyone can create a farm at `/onboarding` and becomes its first `ADMIN`
(`createFarmWithAdmin` in `src/server/services/farm.service.ts`). Workers join an existing
farm at `/onboarding` with the farm's join code (an admin sees and regenerates it in Settings).
Every table is scoped by `farmId`, so farms are fully isolated from each other.

There is no rate limiting on sign-in, signup or joining yet (it needs infrastructure; see the
TODOs in `auth.ts` and `farm.service.ts`). The older one-time invite flow (`FarmInvite`,
`npm run invite:create`) is no longer part of signup and is unused.

## Architecture

```
UI (app router pages/components)
  → Server Actions / API routes      src/server/actions.ts (thin)
    → Services (ALL business rules)  src/server/services/
      → Prisma                       src/server/db.ts
```

- **Derived fields are never stored.** Age, gestation, market readiness are
  pure functions in `src/lib/domain/compute.ts`. Only `Pig.status` is
  materialized, resolved exclusively by `resolveStatus()`. Recomputed on every
  write, plus a reconciliation job.
- **Reconciliation**: `GET /api/cron/reconcile` (protect with `CRON_SECRET`)
  and lazily every ≤6 h from page loads. Flips time-dependent statuses
  (piglet→adult, pregnant→ready-to-farrow, market readiness) and materializes
  deduplicated notifications.
- **Every mutation** goes through a service that validates (Zod + DB-aware
  rules incl. lineage cycle detection), checks permissions
  (`src/server/auth/permissions.ts`), writes an audit-log entry, and re-syncs
  status.
- `farmId` is on every table.

## Key flows

- **Quick Add (N)**: auto-suggested tag ID, live duplicate check, DOB
  shortcuts, parent autocomplete, *Save & add another* keeps breed/DOB/parents
  for litter entry.
- **Farrowing**: breeding board → record farrowing → Quick Add opens
  pre-filled with the sow as mother.
- **CSV**: import with dry-run validation report and two-pass parent linking;
  filtered export at `/api/pigs/export`.
- **Keyboard**: `⌘K` global search, `N` new pig, `Enter`/`⌘Enter` in modals.
