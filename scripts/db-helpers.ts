// Shared setup for the database checks (scripts/db-check-*.ts). Each check file is a plain
// script: it creates its own throwaway farm, runs real service calls against the real database,
// prints "ok <name>" per passing check and exits non-zero on the first failure.
//
//   DATABASE_URL=postgresql://... npx tsx scripts/db-check-<area>.ts
//   npm run test:db        # import-smoke.ts, then every scripts/db-check-*.ts
import { db } from "@/server/db";
import type { Ctx } from "@/server/auth/auth";
import { isLocalDatabaseUrl, databaseHostForMessage } from "@/lib/local-database";

/**
 * Refuse anything but a local database: these scripts create farms, users and pigs. The rule is
 * the shared one in src/lib/local-database.ts (it also refuses a `?host=` override).
 * ALLOW_NONLOCAL_TEST_DB=1 (exactly "1") is the explicit override for a throwaway remote database.
 */
export function assertLocalDatabase() {
  if (!isLocalDatabaseUrl(process.env.DATABASE_URL) && process.env.ALLOW_NONLOCAL_TEST_DB !== "1") {
    console.error(`Refusing to run: DATABASE_URL points at "${databaseHostForMessage(process.env.DATABASE_URL)}", not a local database.`);
    process.exit(2);
  }
}

let passed = 0;
export const ok = (name: string) => {
  passed++;
  console.log(`  ok  ${name}`);
};
export const summary = () => console.log(`\n${passed} checks passed`);

/** Run one named check; on failure print it and exit 1 (so `npm run test:db` fails loudly). */
export async function check(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    ok(name);
  } catch (e) {
    console.error(`\nFAIL  ${name}\n`, e);
    await db.$disconnect();
    process.exit(1);
  }
}

/** A brand-new farm with an admin and a worker, unique per run. */
export async function makeFarm(label = "check") {
  assertLocalDatabase();
  const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const farm = await db.farm.create({ data: { name: `${label} farm`, joinCode: `DB${stamp}` } });
  const mk = (role: "ADMIN" | "FARM_USER", name: string) =>
    db.user.create({
      data: { farmId: farm.id, email: `${label}-${role.toLowerCase()}-${stamp}@example.com`, passwordHash: "x", name, role },
    });
  const [adminUser, workerUser] = await Promise.all([mk("ADMIN", "Admin"), mk("FARM_USER", "Worker")]);
  const ctxFor = (u: { id: string; name: string; role: string }) =>
    ({ userId: u.id, farmId: farm.id, role: u.role, userName: u.name }) as unknown as Ctx;
  return { farm, admin: ctxFor(adminUser), worker: ctxFor(workerUser), adminUser, workerUser };
}

/** Whole days ago, as a calendar day (midnight UTC). */
export const daysAgoDay = (n: number) => {
  const d = new Date(Date.now() - n * 86_400_000);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
};
