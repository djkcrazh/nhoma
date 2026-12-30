// Database checks for sessions, user management and farm signup (Agent 4: auth).
//   DATABASE_URL=postgresql://... npx tsx --tsconfig tsconfig.json scripts/db-check-auth.ts
import { db } from "@/server/db";
import { resolveCtxForUser } from "@/server/auth/ctx";
import { createUser, updateUser, deleteUser, listUsers, EMAIL_TAKEN_MESSAGE } from "@/server/services/user.service";
import {
  createFarmWithAdmin,
  joinFarmAsWorker,
  regenerateJoinCode,
  renameFarm,
  JOIN_FAILED_MESSAGE,
} from "@/server/services/farm.service";
import { check, summary, makeFarm } from "./db-helpers";

const stamp = () => `${Date.now()}${Math.floor(Math.random() * 100000)}`;
const PW = "correct-horse-1";

type Matcher = (e: unknown) => boolean;
async function rejects(p: Promise<unknown>, match: Matcher, what: string) {
  try {
    await p;
  } catch (e) {
    if (!match(e)) throw new Error(`${what}: wrong error: ${e instanceof Error ? `${e.name}: ${e.message}` : String(e)}`);
    return;
  }
  throw new Error(`${what}: expected a rejection, but it succeeded`);
}
const isUnauth: Matcher = (e) => e instanceof Error && e.message === "UNAUTHENTICATED";
const isPerm: Matcher = (e) => (e as Error | null)?.name === "PermissionError";
const isService = (code: string, msg?: string): Matcher => (e) => {
  const x = e as { name?: string; code?: string; message?: string } | null;
  return x?.name === "ServiceError" && x.code === code && (msg === undefined || x.message === msg);
};

/** A farm with admin A (ctx) plus a second admin B and a worker created through the service. */
async function farmWithTwoAdmins(label: string) {
  const f = await makeFarm(label);
  const s = stamp();
  const b = await createUser(f.admin, { name: "Admin B", email: `${label}-b-${s}@example.com`, password: PW, role: "ADMIN" });
  const ctxB = await resolveCtxForUser(b.id);
  return { ...f, adminB: ctxB };
}

async function main() {
  // ---------- sessions: the context comes from the database ----------
  await check("resolveCtxForUser returns the database's role, farm and name", async () => {
    const f = await makeFarm("auth-resolve");
    const ctx = await resolveCtxForUser(f.admin.userId);
    if (ctx.farmId !== f.farm.id || ctx.role !== "ADMIN" || ctx.userName !== "Admin" || ctx.userId !== f.admin.userId)
      throw new Error(JSON.stringify(ctx));
  });

  await check("unknown, empty and missing user ids are UNAUTHENTICATED", async () => {
    await rejects(resolveCtxForUser("no-such-user"), isUnauth, "unknown id");
    await rejects(resolveCtxForUser(""), isUnauth, "empty id");
    await rejects(resolveCtxForUser(undefined), isUnauth, "undefined id");
    await rejects(resolveCtxForUser(null), isUnauth, "null id");
  });

  await check("a deactivated user is refused on the very next call", async () => {
    const f = await makeFarm("auth-deactivate");
    await resolveCtxForUser(f.worker.userId); // fine while active
    await updateUser(f.admin, { userId: f.worker.userId, isActive: false });
    await rejects(resolveCtxForUser(f.worker.userId), isUnauth, "deactivated worker");
    await updateUser(f.admin, { userId: f.worker.userId, isActive: true });
    await resolveCtxForUser(f.worker.userId); // reactivated: works again
  });

  await check("a user removed through deleteUser is refused at once", async () => {
    const f = await makeFarm("auth-delete");
    await deleteUser(f.admin, f.worker.userId);
    await rejects(resolveCtxForUser(f.worker.userId), isUnauth, "deleted worker");
  });

  await check("a demoted admin has the new role at once: admin-only services refuse them", async () => {
    const f = await farmWithTwoAdmins("auth-demote");
    const before = await resolveCtxForUser(f.adminB.userId);
    await listUsers(before); // admin: allowed
    await updateUser(f.admin, { userId: f.adminB.userId, role: "FARM_USER" });
    const after = await resolveCtxForUser(f.adminB.userId);
    if (after.role !== "FARM_USER") throw new Error(`role is still ${after.role}`);
    await rejects(listUsers(after), isPerm, "listUsers as demoted admin");
    // The backdoor: a demoted admin creating a new admin or promoting themselves.
    await rejects(
      createUser(after, { name: "Backdoor", email: `backdoor-${stamp()}@example.com`, password: PW, role: "ADMIN" }),
      isPerm,
      "demoted admin creates admin",
    );
    await rejects(updateUser(after, { userId: after.userId, role: "ADMIN" }), isPerm, "demoted admin promotes self");
  });

  await check("a promoted worker has admin rights at once", async () => {
    const f = await makeFarm("auth-promote");
    await updateUser(f.admin, { userId: f.worker.userId, role: "ADMIN" });
    const ctx = await resolveCtxForUser(f.worker.userId);
    if (ctx.role !== "ADMIN") throw new Error(ctx.role);
    await listUsers(ctx);
  });

  await check("a user moved to another farm gets that farm's id, and never another farm's data", async () => {
    const f1 = await makeFarm("auth-move1");
    const f2 = await makeFarm("auth-move2");
    await db.user.update({ where: { id: f1.worker.userId }, data: { farmId: f2.farm.id } });
    const ctx = await resolveCtxForUser(f1.worker.userId);
    if (ctx.farmId !== f2.farm.id) throw new Error(ctx.farmId);
  });

  // ---------- last admin ----------
  await check("the last active admin cannot be demoted, deactivated or deleted", async () => {
    const f = await makeFarm("auth-last");
    const guard = isService("INVALID_INPUT");
    await rejects(updateUser(f.admin, { userId: f.admin.userId, role: "FARM_USER" }), guard, "demote last");
    await rejects(updateUser(f.admin, { userId: f.admin.userId, isActive: false }), guard, "deactivate last");
    // A second admin who is inactive does not count.
    const b = await createUser(f.admin, { name: "B", email: `last-b-${stamp()}@example.com`, password: PW, role: "ADMIN" });
    await db.user.update({ where: { id: b.id }, data: { isActive: false } });
    await rejects(updateUser(f.admin, { userId: f.admin.userId, role: "FARM_USER" }), guard, "demote last (other inactive)");
    const still = await db.user.findUniqueOrThrow({ where: { id: f.admin.userId } });
    if (still.role !== "ADMIN" || !still.isActive) throw new Error("admin was changed");
  });

  await check("a worker cannot be used to bypass the guard: deleting the other admin when only two exist", async () => {
    const f = await farmWithTwoAdmins("auth-del2");
    await deleteUser(f.admin, f.adminB.userId); // fine: A stays
    await rejects(deleteUser(f.admin, f.admin.userId), isService("INVALID_INPUT"), "delete self");
  });

  await check("RACE: two admins demote each other at once: exactly one succeeds, one admin remains", async () => {
    for (let round = 0; round < 8; round++) {
      const f = await farmWithTwoAdmins(`auth-race${round}`);
      const results = await Promise.allSettled([
        updateUser(f.admin, { userId: f.adminB.userId, role: "FARM_USER" }),
        updateUser(f.adminB, { userId: f.admin.userId, role: "FARM_USER" }),
      ]);
      const won = results.filter((r) => r.status === "fulfilled").length;
      const remaining = await db.user.count({ where: { farmId: f.farm.id, role: "ADMIN", isActive: true } });
      if (won !== 1 || remaining !== 1) throw new Error(`round ${round}: ${won} succeeded, ${remaining} admins remain`);
      const lost = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
      if (!isService("INVALID_INPUT")(lost.reason)) throw new Error(`loser failed with ${lost.reason}`);
    }
  });

  await check("RACE: concurrent deactivate + delete of the two admins: exactly one succeeds", async () => {
    for (let round = 0; round < 8; round++) {
      const f = await farmWithTwoAdmins(`auth-race2-${round}`);
      const results = await Promise.allSettled([
        updateUser(f.admin, { userId: f.adminB.userId, isActive: false }),
        deleteUser(f.adminB, f.admin.userId),
      ]);
      const won = results.filter((r) => r.status === "fulfilled").length;
      const remaining = await db.user.count({ where: { farmId: f.farm.id, role: "ADMIN", isActive: true } });
      if (won !== 1 || remaining !== 1) throw new Error(`round ${round}: ${won} succeeded, ${remaining} admins remain`);
    }
  });

  // ---------- email ----------
  await check("emails are trimmed and lowercased when a user is created or changed", async () => {
    const f = await makeFarm("auth-email");
    const s = stamp();
    const u = await createUser(f.admin, { name: "Mixed", email: `  Mixed.Case-${s}@Example.COM `, password: PW, role: "FARM_USER" });
    const row = await db.user.findUniqueOrThrow({ where: { id: u.id } });
    if (row.email !== `mixed.case-${s}@example.com`) throw new Error(row.email);
    await updateUser(f.admin, { userId: u.id, email: ` NEW-${s}@Example.com ` });
    const row2 = await db.user.findUniqueOrThrow({ where: { id: u.id } });
    if (row2.email !== `new-${s}@example.com`) throw new Error(row2.email);
  });

  await check("a taken email gives the friendly error (create, update, any letter case, other farm too)", async () => {
    const f = await makeFarm("auth-dup");
    const other = await makeFarm("auth-dup-other");
    const taken = (await db.user.findUniqueOrThrow({ where: { id: f.worker.userId } })).email;
    const friendly = isService("DUPLICATE_EMAIL", EMAIL_TAKEN_MESSAGE);
    await rejects(createUser(f.admin, { name: "X", email: taken, password: PW, role: "FARM_USER" }), friendly, "create same email");
    await rejects(createUser(f.admin, { name: "X", email: ` ${taken.toUpperCase()} `, password: PW, role: "FARM_USER" }), friendly, "create same email, upper case");
    const otherEmail = (await db.user.findUniqueOrThrow({ where: { id: other.worker.userId } })).email;
    await rejects(createUser(f.admin, { name: "X", email: otherEmail, password: PW, role: "FARM_USER" }), friendly, "create email of another farm's user");
    await rejects(updateUser(f.admin, { userId: f.admin.userId, email: taken }), friendly, "update to taken email");
    await updateUser(f.admin, { userId: f.worker.userId, email: taken.toUpperCase() }); // own email: fine
  });

  await check("RACE: two creates with the same new email: one wins, the other gets the friendly error", async () => {
    for (let round = 0; round < 5; round++) {
      const f = await makeFarm(`auth-duprace${round}`);
      const email = `race-${stamp()}@example.com`;
      const results = await Promise.allSettled([
        createUser(f.admin, { name: "R1", email, password: PW, role: "FARM_USER" }),
        createUser(f.admin, { name: "R2", email, password: PW, role: "FARM_USER" }),
      ]);
      const won = results.filter((r) => r.status === "fulfilled").length;
      const lost = results.find((r) => r.status === "rejected") as PromiseRejectedResult | undefined;
      if (won !== 1 || !lost || !isService("DUPLICATE_EMAIL", EMAIL_TAKEN_MESSAGE)(lost.reason))
        throw new Error(`round ${round}: ${won} won; loser: ${lost && String(lost.reason)}`);
    }
  });

  await check("RACE: two updates to the same new email: one wins, the other gets the friendly error", async () => {
    const f = await makeFarm("auth-duprace-upd");
    const email = `upd-race-${stamp()}@example.com`;
    const results = await Promise.allSettled([
      updateUser(f.admin, { userId: f.admin.userId, email }),
      updateUser(f.admin, { userId: f.worker.userId, email }),
    ]);
    const won = results.filter((r) => r.status === "fulfilled").length;
    const lost = results.find((r) => r.status === "rejected") as PromiseRejectedResult | undefined;
    if (won !== 1 || !lost || !isService("DUPLICATE_EMAIL", EMAIL_TAKEN_MESSAGE)(lost.reason))
      throw new Error(`${won} won; loser: ${lost && String(lost.reason)}`);
  });

  await check("signup with an email already used (also concurrent) gives the friendly error and no orphan farm", async () => {
    const s = stamp();
    const email = `Signup-${s}@Example.com`;
    const results = await Promise.allSettled([
      createFarmWithAdmin({ farmName: `Race farm ${s}`, adminName: "A", email, password: PW }),
      createFarmWithAdmin({ farmName: `Race farm ${s}`, adminName: "B", email: email.toUpperCase(), password: PW }),
    ]);
    const won = results.filter((r) => r.status === "fulfilled").length;
    const lost = results.find((r) => r.status === "rejected") as PromiseRejectedResult | undefined;
    if (won !== 1 || !lost || !isService("DUPLICATE_EMAIL", EMAIL_TAKEN_MESSAGE)(lost.reason)) throw new Error(`${won} won; loser: ${lost && String(lost.reason)}`);
    const farms = await db.farm.count({ where: { name: `Race farm ${s}` } });
    if (farms !== 1) throw new Error(`${farms} farms were created`);
    await rejects(createFarmWithAdmin({ farmName: "Again", adminName: "C", email, password: PW }), isService("DUPLICATE_EMAIL", EMAIL_TAKEN_MESSAGE), "later signup");
  });

  // ---------- password rule ----------
  await check("passwords: 8 to 72 bytes; longer or shorter is refused and nothing changes", async () => {
    const f = await makeFarm("auth-pw");
    const bad = isService("INVALID_INPUT");
    const mk = (password: string) => createUser(f.admin, { name: "P", email: `pw-${stamp()}@example.com`, password, role: "FARM_USER" });
    await rejects(mk("a".repeat(7)), bad, "7 chars");
    await rejects(mk("a".repeat(73)), bad, "73 bytes");
    await rejects(mk("é".repeat(37)), bad, "37 two-byte chars = 74 bytes");
    await mk("a".repeat(72));
    await mk("é".repeat(36));
    const hashBefore = (await db.user.findUniqueOrThrow({ where: { id: f.worker.userId } })).passwordHash;
    await rejects(updateUser(f.admin, { userId: f.worker.userId, password: "a".repeat(100) }), bad, "reset to 100 bytes");
    const hashAfter = (await db.user.findUniqueOrThrow({ where: { id: f.worker.userId } })).passwordHash;
    if (hashBefore !== hashAfter) throw new Error("hash changed on a refused reset");
  });

  // ---------- audit ----------
  await check("audit: role change, deactivation, email change and password reset are logged with before/after, never the hash", async () => {
    const f = await makeFarm("auth-audit");
    const s = stamp();
    const target = await db.user.findUniqueOrThrow({ where: { id: f.worker.userId } });
    const rows = () =>
      db.auditLog.findMany({ where: { farmId: f.farm.id, entityType: "User", entityId: target.id, action: "UPDATE" }, orderBy: { createdAt: "asc" } });

    await updateUser(f.admin, { userId: target.id, role: "ADMIN" });
    await updateUser(f.admin, { userId: target.id, password: "brand-new-password-9" });
    await updateUser(f.admin, { userId: target.id, email: `audit-${s}@example.com`, name: "Renamed" });
    await updateUser(f.admin, { userId: target.id, isActive: false });
    const log = await rows();
    if (log.length !== 4) throw new Error(`${log.length} audit rows, expected 4`);
    const j = log.map((r) => ({ before: JSON.parse(r.before!), after: JSON.parse(r.after!), who: r.userId }));
    if (j.some((r) => r.who !== f.admin.userId)) throw new Error("audit rows are not attributed to the acting admin");
    if (j[0].before.role !== "FARM_USER" || j[0].after.role !== "ADMIN") throw new Error("role change not recorded: " + JSON.stringify(j[0]));
    if (j[1].before.passwordChanged !== false || j[1].after.passwordChanged !== true) throw new Error("password reset not recorded: " + JSON.stringify(j[1]));
    if (j[2].before.email !== target.email || j[2].after.email !== `audit-${s}@example.com` || j[2].after.name !== "Renamed")
      throw new Error("email/name change not recorded: " + JSON.stringify(j[2]));
    if (j[3].before.isActive !== true || j[3].after.isActive !== false) throw new Error("deactivation not recorded");
    const dump = JSON.stringify(log);
    const newHash = (await db.user.findUniqueOrThrow({ where: { id: target.id } })).passwordHash;
    if (dump.includes("$2") || dump.includes(newHash) || dump.includes("brand-new-password")) throw new Error("audit row leaks a password or hash");
  });

  await check("audit: creating and deleting a user are logged; a no-op update writes nothing", async () => {
    const f = await makeFarm("auth-audit2");
    const u = await createUser(f.admin, { name: "Temp", email: `temp-${stamp()}@example.com`, password: PW, role: "FARM_USER" });
    await updateUser(f.admin, { userId: u.id, name: "Temp" }); // nothing changes
    await deleteUser(f.admin, u.id);
    const log = await db.auditLog.findMany({ where: { farmId: f.farm.id, entityType: "User", entityId: u.id }, orderBy: { createdAt: "asc" } });
    const actions = log.map((r) => r.action).join(",");
    if (actions !== "CREATE,DELETE") throw new Error(actions);
    if (JSON.parse(log[1].before!).isActive !== true || JSON.parse(log[1].after!).isActive !== false) throw new Error("delete before/after missing");
  });

  await check("audit is in the same transaction: a refused change leaves no audit row", async () => {
    const f = await makeFarm("auth-audit-tx");
    const count = () => db.auditLog.count({ where: { farmId: f.farm.id } });
    const n = await count();
    await rejects(updateUser(f.admin, { userId: f.admin.userId, role: "FARM_USER" }), isService("INVALID_INPUT"), "last admin");
    await rejects(updateUser(f.admin, { userId: f.admin.userId, email: (await db.user.findUniqueOrThrow({ where: { id: f.worker.userId } })).email }), isService("DUPLICATE_EMAIL"), "dup email");
    if ((await count()) !== n) throw new Error("audit rows were written for refused changes");
  });

  await check("audit: join code regeneration and farm rename are logged (no codes in the log)", async () => {
    const f = await makeFarm("auth-farm-audit");
    const oldCode = f.farm.joinCode;
    const newCode = await regenerateJoinCode(f.admin);
    if (!/^[0-9A-F]{8}$/.test(newCode) || newCode === oldCode) throw new Error(newCode);
    await renameFarm(f.admin, "  Sunny Acres  ");
    await renameFarm(f.admin, "Sunny Acres"); // unchanged: no second row
    await rejects(regenerateJoinCode(f.worker), isPerm, "worker regenerates code");
    await rejects(renameFarm(f.worker, "Hijack"), isPerm, "worker renames farm");
    const log = await db.auditLog.findMany({ where: { farmId: f.farm.id, entityType: "Farm" }, orderBy: { createdAt: "asc" } });
    if (log.length !== 2) throw new Error(`${log.length} farm audit rows`);
    if (JSON.stringify(log).includes(newCode) || JSON.stringify(log).includes(oldCode)) throw new Error("join code in audit log");
    const rename = log[1];
    if (JSON.parse(rename.before!).name !== `auth-farm-audit farm` || JSON.parse(rename.after!).name !== "Sunny Acres") throw new Error(`${rename.before} ${rename.after}`);
  });

  // ---------- join ----------
  await check("joining: code is case-insensitive; a wrong or odd code gives one generic message", async () => {
    const f = await makeFarm("auth-join");
    const s = stamp();
    const lower = f.farm.joinCode.toLowerCase();
    const r = await joinFarmAsWorker({ joinCode: ` ${lower} `, name: "New Hand", email: `Join-${s}@Example.com`, password: PW });
    if (r.farmId !== f.farm.id) throw new Error("joined the wrong farm");
    const u = await db.user.findUniqueOrThrow({ where: { email: `join-${s}@example.com` } });
    if (u.role !== "FARM_USER") throw new Error(u.role);
    const generic = isService("INVALID_INPUT", JOIN_FAILED_MESSAGE);
    for (const code of ["NOSUCH12", "", "   ", "%", "_", "%%%%%%%%", f.farm.joinCode.slice(0, 7)])
      await rejects(joinFarmAsWorker({ joinCode: code, name: "X", email: `j-${stamp()}@example.com`, password: PW }), generic, `code ${JSON.stringify(code)}`);
    await rejects(joinFarmAsWorker({ joinCode: f.farm.joinCode, name: "Dup", email: `JOIN-${s}@example.com`, password: PW }), isService("DUPLICATE_EMAIL", EMAIL_TAKEN_MESSAGE), "join with used email");
    await rejects(joinFarmAsWorker({ joinCode: f.farm.joinCode, name: "Long", email: `j-${stamp()}@example.com`, password: "a".repeat(80) }), isService("INVALID_INPUT"), "join with 80-byte password");
  });

  summary();
  await db.$disconnect();
}

main().catch(async (e) => {
  console.error(e);
  await db.$disconnect();
  process.exit(1);
});
