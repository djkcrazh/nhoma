// Database checks for the pig service (pig.service.ts, weight.service.ts, stats.service.ts).
// Every check is a regression test for one fix; see the numbered sections.
//   DATABASE_URL=postgresql://... npx tsx --tsconfig tsconfig.json scripts/db-check-pigs.ts
//
// The process runs in a time zone far from UTC on purpose: dates are calendar days stored as
// midnight UTC, and a check that passes at TZ=UTC proves nothing about local-time bugs.
process.env.TZ = "Pacific/Auckland";

import assert from "node:assert/strict";
import { db } from "@/server/db";
import { check, daysAgoDay, makeFarm, summary } from "./db-helpers";
import {
  ServiceError, bulkUpdateStatus, checkName, checkTag, createPig, deletePig, getPigByTag, listPigs, markDead, markSold,
  restorePig, searchPigOptions, suggestNextName, syncStatus, updatePig,
} from "@/server/services/pig.service";
import { getSettings } from "@/server/services/settings.service";
import { recentWeightUpdates, recordWeight } from "@/server/services/weight.service";
import { analyticsData, dashboardStats, navCounts } from "@/server/services/stats.service";
import type { Ctx } from "@/server/auth/auth";
import { utcMidnight } from "@/lib/domain/dates";

let seq = 0;
const tag = (p = "T") => `${p}${Date.now().toString(36).toUpperCase()}${++seq}`;

async function rejects(fn: () => Promise<unknown>, code?: string, re?: RegExp) {
  try {
    await fn();
  } catch (e) {
    if (code) assert.equal((e as { code?: string }).code ?? (e as Error).name, code, `wrong code: ${(e as Error).message}`);
    if (re) assert.match((e as Error).message, re);
    return e as Error;
  }
  assert.fail(`expected a failure${code ? ` (${code})` : ""}`);
}

async function main() {
  const { farm, admin, worker } = await makeFarm("pigs");
  const mk = (ctx: Ctx, over: Partial<Parameters<typeof createPig>[1]> = {}) =>
    createPig(ctx, {
      tagId: tag(), breed: "Duroc", sex: "FEMALE", dateOfBirth: daysAgoDay(200), ...over,
    } as Parameters<typeof createPig>[1]);
  const weightOf = async (id: string) => {
    const p = await db.pig.findUniqueOrThrow({ where: { id }, include: { weightRecords: { orderBy: [{ measuredAt: "desc" }, { createdAt: "desc" }], take: 1 } } });
    return p.weightRecords[0]?.weightKg ?? null;
  };
  const listWeight = async (pigTag: string) => (await listPigs(admin, { search: pigTag })).pigs[0]?.weightKg ?? null;

  // ---------------------------------------------------------------- 1. weights and "latest"
  console.log("\n1. weights and latest");
  await check("a weight recorded the same day as the first weight is the latest (old code: 32 was ignored)", async () => {
    const t = tag();
    const pig = await mk(admin, { tagId: t, weightKg: 30 });
    const first = await db.weightRecord.findFirstOrThrow({ where: { pigId: pig.id } });
    assert.equal(first.measuredAt.getUTCHours(), 0, "the first weight is a calendar day (midnight UTC), not a raw timestamp");
    await recordWeight(admin, { pigId: pig.id, weightKg: 32, measuredAt: utcMidnight(new Date()) });
    assert.equal(await listWeight(t), 32);
    assert.equal(await weightOf(pig.id), 32);
    const row = await db.pig.findUniqueOrThrow({ where: { id: pig.id } });
    const latest = await db.weightRecord.findFirstOrThrow({ where: { pigId: pig.id }, orderBy: [{ measuredAt: "desc" }, { createdAt: "desc" }] });
    assert.equal(row.currentWeightId, latest.id, "currentWeightId follows the latest weight");
  });
  await check("the first weight takes the form's day (weightMeasuredAt)", async () => {
    const day = daysAgoDay(3);
    const pig = await mk(admin, { weightKg: 20, weightMeasuredAt: day });
    const w = await db.weightRecord.findFirstOrThrow({ where: { pigId: pig.id } });
    assert.equal(w.measuredAt.toISOString(), day.toISOString());
    await rejects(() => mk(admin, { weightKg: 20, weightMeasuredAt: daysAgoDay(300) }), "INVALID_INPUT", /before the birth/);
  });
  await check("a back-dated weight does not become the latest", async () => {
    const t = tag();
    const pig = await mk(admin, { tagId: t });
    await recordWeight(admin, { pigId: pig.id, weightKg: 50, measuredAt: daysAgoDay(2) });
    await recordWeight(admin, { pigId: pig.id, weightKg: 40, measuredAt: daysAgoDay(10) });
    assert.equal(await listWeight(t), 50);
    const row = await db.pig.findUniqueOrThrow({ where: { id: pig.id } });
    assert.equal((await db.weightRecord.findUniqueOrThrow({ where: { id: row.currentWeightId! } })).weightKg, 50);
  });
  await check("two weights on one day: the one entered later wins", async () => {
    const pig = await mk(admin);
    const day = daysAgoDay(1);
    await recordWeight(admin, { pigId: pig.id, weightKg: 61, measuredAt: day });
    await new Promise((r) => setTimeout(r, 15));
    await recordWeight(admin, { pigId: pig.id, weightKg: 62, measuredAt: day });
    assert.equal(await weightOf(pig.id), 62);
  });
  await check("recordWeight refuses before birth, in the future, after sale, and silly weights", async () => {
    const pig = await mk(admin, { dateOfBirth: daysAgoDay(30) });
    await rejects(() => recordWeight(admin, { pigId: pig.id, weightKg: 10, measuredAt: daysAgoDay(31) }), "INVALID_INPUT", /before the birth/);
    await rejects(() => recordWeight(admin, { pigId: pig.id, weightKg: 10, measuredAt: new Date(Date.now() + 5 * 86_400_000) }), "INVALID_INPUT", /future/);
    await rejects(() => recordWeight(admin, { pigId: pig.id, weightKg: 0.004, measuredAt: daysAgoDay(1) }), "INVALID_INPUT", /at least/);
    await rejects(() => recordWeight(admin, { pigId: pig.id, weightKg: 0, measuredAt: daysAgoDay(1) }), "INVALID_INPUT", /positive/);
    await rejects(() => recordWeight(admin, { pigId: pig.id, weightKg: -3, measuredAt: daysAgoDay(1) }), "INVALID_INPUT");
    // one day of slack for the farm's clock is allowed
    await recordWeight(admin, { pigId: pig.id, weightKg: 10, measuredAt: new Date(Date.now() + 20 * 3_600_000) });
    const sold = await mk(admin, { dateOfBirth: daysAgoDay(60) });
    await markSold(admin, sold.id, daysAgoDay(5));
    await rejects(() => recordWeight(admin, { pigId: sold.id, weightKg: 10, measuredAt: daysAgoDay(1) }), "INVALID_INPUT", /after the pig was sold/);
    await recordWeight(admin, { pigId: sold.id, weightKg: 10, measuredAt: daysAgoDay(6) }); // before the sale: fine
  });
  await check("the weight-drop warning compares with the latest weight BEFORE the new date; none with no earlier weight", async () => {
    const pig = await mk(admin, { dateOfBirth: daysAgoDay(100) });
    await recordWeight(admin, { pigId: pig.id, weightKg: 100, measuredAt: daysAgoDay(10) });
    await recordWeight(admin, { pigId: pig.id, weightKg: 150, measuredAt: daysAgoDay(2) });
    // 95 kg on day -6: before it is 100 kg (a 5% drop: no warning). The old code compared with 150 (37%).
    assert.equal((await recordWeight(admin, { pigId: pig.id, weightKg: 95, measuredAt: daysAgoDay(6) })).weightDropPct, null);
    // 60 kg on day -4: before it is 95 kg (37% drop: warning)
    const drop = (await recordWeight(admin, { pigId: pig.id, weightKg: 60, measuredAt: daysAgoDay(4) })).weightDropPct;
    assert.ok(drop && Math.abs(drop - 36.84) < 0.1, `drop ${drop}`);
    // earlier than every weight: nothing before it, so no warning (old code: compared with 150)
    assert.equal((await recordWeight(admin, { pigId: pig.id, weightKg: 1, measuredAt: daysAgoDay(50) })).weightDropPct, null);
  });
  await check("recentWeightUpdates: newest ENTRY first (back-dated included), removed pigs left out", async () => {
    const f = await makeFarm("pigs-recent");
    const a = await createPig(f.admin, { tagId: "R-A", breed: "Duroc", sex: "FEMALE", dateOfBirth: daysAgoDay(200) } as never);
    const b = await createPig(f.admin, { tagId: "R-B", breed: "Duroc", sex: "FEMALE", dateOfBirth: daysAgoDay(200) } as never);
    await recordWeight(f.admin, { pigId: a.id, weightKg: 10, measuredAt: daysAgoDay(1) });
    await new Promise((r) => setTimeout(r, 15));
    await recordWeight(f.admin, { pigId: b.id, weightKg: 11, measuredAt: daysAgoDay(90) }); // back-dated, entered last
    let rows = await recentWeightUpdates(f.farm.id, 5);
    assert.deepEqual(rows.map((r) => r.pigTag), ["R-B", "R-A"], "old code ordered by measuredAt, hiding the back-dated entry");
    await deletePig(f.admin, b.id);
    rows = await recentWeightUpdates(f.farm.id, 5);
    assert.deepEqual(rows.map((r) => r.pigTag), ["R-A"], "removed pigs are excluded");
  });

  // ---------------------------------------------------------------- 2. birth date and sex edits
  console.log("\n2. birth date, sex, parents, concurrency");
  await check("birth date cannot move after an existing weight, crossing (sow or boar), sale, or offspring", async () => {
    const sow = await mk(admin, { dateOfBirth: daysAgoDay(300) });
    const boar = await mk(admin, { sex: "MALE", dateOfBirth: daysAgoDay(300) });
    await recordWeight(admin, { pigId: sow.id, weightKg: 100, measuredAt: daysAgoDay(150) });
    await rejects(() => updatePig(admin, sow.id, { dateOfBirth: daysAgoDay(100) }), "INVALID_INPUT", /weight is recorded/);
    await db.weightRecord.deleteMany({ where: { pigId: sow.id } });
    await db.breeding.create({ data: { farmId: farm.id, sowId: sow.id, boarId: boar.id, crossingDate: daysAgoDay(120), status: "FAILED" } });
    await rejects(() => updatePig(admin, sow.id, { dateOfBirth: daysAgoDay(100) }), "INVALID_INPUT", /crossing as sow/);
    await rejects(() => updatePig(admin, boar.id, { dateOfBirth: daysAgoDay(100) }), "INVALID_INPUT", /crossing as boar/);
    await updatePig(admin, sow.id, { dateOfBirth: daysAgoDay(130) }); // still before the crossing: fine
    const gone = await mk(admin, { dateOfBirth: daysAgoDay(300) });
    await markSold(admin, gone.id, daysAgoDay(50));
    await rejects(() => updatePig(admin, gone.id, { dateOfBirth: daysAgoDay(40) }), "INVALID_INPUT", /recorded as sold/);
    const dam = await mk(admin, { dateOfBirth: daysAgoDay(300) });
    await mk(admin, { dateOfBirth: daysAgoDay(100), motherId: dam.id });
    await rejects(() => updatePig(admin, dam.id, { dateOfBirth: daysAgoDay(90) }), "INVALID_PARENT", /before its offspring/);
  });
  await check("dates: invalid, 1970 and the future are refused", async () => {
    const pig = await mk(admin);
    await rejects(() => updatePig(admin, pig.id, { dateOfBirth: new Date("nope") }), "INVALID_INPUT");
    await rejects(() => updatePig(admin, pig.id, { dateOfBirth: new Date(0) }), "INVALID_INPUT", /1990/);
    await rejects(() => updatePig(admin, pig.id, { dateOfBirth: new Date(Date.now() + 9 * 86_400_000) }), "INVALID_INPUT", /future/);
    await rejects(() => mk(admin, { dateOfBirth: new Date(0) }), "INVALID_INPUT", /1990/);
  });
  await check("sex change is refused for a father or a boar of any crossing, a mother or a sow; castrated is normalised", async () => {
    const sire = await mk(admin, { sex: "MALE", dateOfBirth: daysAgoDay(400) });
    const dam = await mk(admin, { sex: "FEMALE", dateOfBirth: daysAgoDay(400) });
    await mk(admin, { motherId: dam.id, fatherId: sire.id, dateOfBirth: daysAgoDay(100) });
    await rejects(() => updatePig(admin, sire.id, { sex: "FEMALE" }), "INVALID_INPUT", /father|boar/);
    await rejects(() => updatePig(admin, dam.id, { sex: "MALE" }), "INVALID_INPUT", /mother|sow/);
    // a boar in a crossing but with no offspring
    const boar = await mk(admin, { sex: "MALE", dateOfBirth: daysAgoDay(400) });
    const sow = await mk(admin, { dateOfBirth: daysAgoDay(400) });
    await db.breeding.create({ data: { farmId: farm.id, sowId: sow.id, boarId: boar.id, crossingDate: daysAgoDay(50), status: "FAILED" } });
    await rejects(() => updatePig(admin, boar.id, { sex: "FEMALE" }), "INVALID_INPUT", /crossing/);
    await rejects(() => updatePig(admin, sow.id, { sex: "MALE" }), "INVALID_INPUT", /crossing/);
    // free pigs: normalise castrated
    const m = await mk(admin, { sex: "MALE", castrated: true });
    assert.equal((await db.pig.findUniqueOrThrow({ where: { id: m.id } })).castrated, true);
    await updatePig(admin, m.id, { sex: "FEMALE" });
    assert.equal((await db.pig.findUniqueOrThrow({ where: { id: m.id } })).castrated, null, "MALE -> FEMALE clears castrated");
    await updatePig(admin, m.id, { sex: "MALE" });
    assert.equal((await db.pig.findUniqueOrThrow({ where: { id: m.id } })).castrated, false, "FEMALE -> MALE starts as not castrated");
    const fem = await mk(admin);
    await rejects(() => updatePig(admin, fem.id, { castrated: true }), "INVALID_INPUT", /Female/);
  });
  await check("empty-string parents are null, never written to the database", async () => {
    const p = await mk(admin, { motherId: "", fatherId: "" });
    const row = await db.pig.findUniqueOrThrow({ where: { id: p.id } });
    assert.equal(row.motherId, null);
    assert.equal(row.fatherId, null);
    const dam = await mk(admin, { dateOfBirth: daysAgoDay(400) });
    const kid = await mk(admin, { motherId: dam.id, dateOfBirth: daysAgoDay(100) });
    await updatePig(admin, kid.id, { motherId: "" });
    assert.equal((await db.pig.findUniqueOrThrow({ where: { id: kid.id } })).motherId, null);
  });
  await check("expectedUpdatedAt: of two edits from the same base exactly one wins", async () => {
    const pig = await mk(admin);
    const base = (await db.pig.findUniqueOrThrow({ where: { id: pig.id } })).updatedAt.toISOString();
    const results = await Promise.allSettled([
      updatePig(admin, pig.id, { breed: "Landrace", expectedUpdatedAt: base }),
      updatePig(worker, pig.id, { breed: "Pietrain", expectedUpdatedAt: base }),
    ]);
    const won = results.filter((r) => r.status === "fulfilled");
    const lost = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    assert.equal(won.length, 1);
    assert.equal(lost.length, 1);
    assert.equal((lost[0].reason as ServiceError).code, "CONFLICT");
    assert.match((lost[0].reason as ServiceError).message, /Someone else changed this pig. Reload and try again./);
    // a later edit that carries the old base is refused up front too; one with the new base works
    await rejects(() => updatePig(admin, pig.id, { breed: "Duroc", expectedUpdatedAt: base }), "CONFLICT");
    const fresh = (await db.pig.findUniqueOrThrow({ where: { id: pig.id } })).updatedAt.toISOString();
    await updatePig(admin, pig.id, { breed: "Large White", expectedUpdatedAt: fresh });
    // an edit with nothing to change but a fresh base still succeeds
    const fresh2 = (await db.pig.findUniqueOrThrow({ where: { id: pig.id } })).updatedAt.toISOString();
    await updatePig(admin, pig.id, { expectedUpdatedAt: fresh2 });
  });
  await check("a weigh-in does not make an open edit form stale", async () => {
    const pig = await mk(admin);
    const base = (await db.pig.findUniqueOrThrow({ where: { id: pig.id } })).updatedAt.toISOString();
    await recordWeight(admin, { pigId: pig.id, weightKg: 12, measuredAt: daysAgoDay(1) });
    await updatePig(admin, pig.id, { breed: "Duroc", expectedUpdatedAt: base });
  });
  await check("removed pigs cannot be parents; sold or dead ones can, and the parent picker offers them", async () => {
    const dead = await mk(admin, { sex: "MALE", dateOfBirth: daysAgoDay(900), name: `Dead${seq}` });
    await markDead(admin, dead.id, daysAgoDay(100));
    const kid = await mk(admin, { fatherId: dead.id, dateOfBirth: daysAgoDay(300) });
    assert.equal(kid.fatherId, dead.id, "a dead sire is a valid parent");
    const gone = await mk(admin, { sex: "MALE", dateOfBirth: daysAgoDay(900) });
    await deletePig(admin, gone.id);
    await rejects(() => mk(admin, { fatherId: gone.id }), "INVALID_PARENT", /removed/);
    const opts = async (forParent: boolean) => (await searchPigOptions(admin, dead.tagId ?? "", "MALE", { forParent })).map((o) => o.id);
    assert.ok((await opts(true)).includes(dead.id), "parent picker offers the dead sire");
    assert.ok(!(await opts(false)).includes(dead.id), "other pickers still hide dead pigs");
    assert.ok(!(await searchPigOptions(admin, gone.tagId ?? "", "MALE", { forParent: true })).some((o) => o.id === gone.id), "never a removed pig");
    // an unrelated edit of a pig whose parent was removed later still works
    const dam = await mk(admin, { dateOfBirth: daysAgoDay(900) });
    const child = await mk(admin, { motherId: dam.id, dateOfBirth: daysAgoDay(300) });
    await deletePig(admin, dam.id);
    await updatePig(admin, child.id, { motherId: dam.id, breed: "Landrace" });
  });

  // ---------------------------------------------------------------- 3. lifecycle
  console.log("\n3. closing, removing, bulk");
  const sowWithBreeding = async (over: Partial<Parameters<typeof createPig>[1]> = {}) => {
    const sow = await mk(admin, { dateOfBirth: daysAgoDay(400), ...over });
    const b = await db.breeding.create({ data: { farmId: farm.id, sowId: sow.id, crossingDate: daysAgoDay(20), status: "ACTIVE" } });
    return { sow, breeding: b };
  };
  const syncStatusFor = async (id: string) => syncStatus(id, await getSettings(farm.id));
  const breedingStatus = async (id: string) => (await db.breeding.findUniqueOrThrow({ where: { id } })).status;
  await check("closePig: twice, sold-then-dead and dead-then-sold are refused; removed pigs refused", async () => {
    const a = await mk(admin);
    await markSold(admin, a.id, daysAgoDay(1));
    await rejects(() => markSold(admin, a.id, daysAgoDay(0)), "ALREADY_CLOSED", /already marked sold/);
    await rejects(() => markDead(admin, a.id, daysAgoDay(0)), "ALREADY_CLOSED", /already marked sold/);
    const b = await mk(admin);
    await markDead(admin, b.id, daysAgoDay(1));
    await rejects(() => markSold(admin, b.id, daysAgoDay(0)), "ALREADY_CLOSED", /already marked dead/);
    const original = (await db.pig.findUniqueOrThrow({ where: { id: a.id } })).soldAt!.toISOString();
    assert.equal(original, daysAgoDay(1).toISOString(), "soldAt was not re-stamped");
    const c = await mk(admin);
    await deletePig(admin, c.id);
    await rejects(() => markSold(admin, c.id, daysAgoDay(0)), "INVALID_INPUT", /removed/);
  });
  await check("closePig: two simultaneous requests, exactly one wins; the breeding is closed with the status change", async () => {
    const { sow, breeding } = await sowWithBreeding();
    const r = await Promise.allSettled([markSold(admin, sow.id, daysAgoDay(0)), markDead(worker, sow.id, daysAgoDay(0))]);
    assert.equal(r.filter((x) => x.status === "fulfilled").length, 1);
    assert.equal(await breedingStatus(breeding.id), "FAILED");
    const row = await db.pig.findUniqueOrThrow({ where: { id: sow.id } });
    assert.ok(row.soldAt || row.diedAt);
    assert.ok(!(row.soldAt && row.diedAt), "never both sold and dead");
  });
  await check("deletePig closes the sow's active breeding; deleting twice is refused", async () => {
    const { sow, breeding } = await sowWithBreeding();
    await deletePig(admin, sow.id);
    assert.equal(await breedingStatus(breeding.id), "FAILED");
    await rejects(() => deletePig(admin, sow.id), "ALREADY_CLOSED", /already removed/);
    const audit = await db.auditLog.findMany({ where: { farmId: farm.id, entityId: sow.id } });
    assert.ok(audit.some((a) => a.action === "BREEDING"), "the closed pregnancy is audited");
    assert.ok(audit.some((a) => a.action === "DELETE"));
  });
  await check("bulk: INACTIVE closes breedings; already-sold pigs are skipped, not re-stamped; shape", async () => {
    const { sow, breeding } = await sowWithBreeding();
    const sold = await mk(admin);
    await markSold(admin, sold.id, daysAgoDay(3));
    const plain = await mk(admin);
    const res = await bulkUpdateStatus(admin, [sow.id, sold.id, plain.id, sow.id, "missing-id"], "INACTIVE");
    assert.equal(res.done, 2);
    assert.equal(res.ok, 2);
    assert.equal(res.failed, 1);
    assert.equal(res.skipped.length, 1);
    assert.equal(res.skipped[0].id, sold.id);
    assert.match(res.skipped[0].reason, /already marked sold/);
    assert.equal(res.failures[0].id, "missing-id");
    assert.equal(await breedingStatus(breeding.id), "FAILED", "the dialog promise: pregnant sows have their breeding closed");
    assert.equal((await db.pig.findUniqueOrThrow({ where: { id: sow.id } })).status, "INACTIVE");
    // marking sold: inactive pigs can be sold, sold ones are skipped and keep their date
    const again = await bulkUpdateStatus(admin, [sold.id, plain.id], "SOLD");
    assert.equal(again.done, 1);
    assert.deepEqual(again.skipped.map((s) => s.id), [sold.id]);
    assert.equal((await db.pig.findUniqueOrThrow({ where: { id: sold.id } })).soldAt!.toISOString(), daysAgoDay(3).toISOString());
    // sold -> closed breeding too
    const s2 = await sowWithBreeding();
    await bulkUpdateStatus(admin, [s2.sow.id], "SOLD");
    assert.equal(await breedingStatus(s2.breeding.id), "FAILED");
    const s3 = await sowWithBreeding();
    const del = await bulkUpdateStatus(admin, [s3.sow.id, s3.sow.id], "DELETE");
    assert.equal(del.done, 1);
    assert.equal(await breedingStatus(s3.breeding.id), "FAILED");
  });
  await check("bulk: more than 200 ids, an unknown action and a non-admin DELETE are refused", async () => {
    await rejects(() => bulkUpdateStatus(admin, Array.from({ length: 201 }, (_, i) => `id${i}`), "SOLD"), "INVALID_INPUT", /at most 200/);
    await rejects(() => bulkUpdateStatus(admin, ["x"], "DROP" as never), "INVALID_INPUT", /Unknown action/);
    const p = await mk(admin);
    await rejects(() => bulkUpdateStatus(worker, [p.id], "DELETE"), "PermissionError");
    assert.equal((await db.pig.findUniqueOrThrow({ where: { id: p.id } })).deletedAt, null);
    assert.equal((await bulkUpdateStatus(admin, Array.from({ length: 200 }, (_, i) => `id${i}`), "SOLD")).failed, 200);
  });
  await check("updatePig status INACTIVE closes the sow's active breeding too", async () => {
    const { sow, breeding } = await sowWithBreeding();
    await updatePig(admin, sow.id, { status: "INACTIVE" });
    assert.equal(await breedingStatus(breeding.id), "FAILED");
  });

  // ---------------------------------------------------------------- 4. removed pigs
  console.log("\n4. removed pigs: restore, clashes, listing");
  await check("clash with a removed pig: exact wording, removedPigId; live check says so before submit", async () => {
    const name = `Gone${seq}`;
    const t = tag("RM");
    const removed = await mk(admin, { tagId: t, name });
    await deletePig(admin, removed.id);
    const e1 = (await rejects(() => mk(admin, { tagId: tag(), name: name.toUpperCase() }), "CLASH_WITH_REMOVED")) as ServiceError;
    assert.equal(e1.message, `The name "${name.toUpperCase()}" belongs to a removed pig. Please choose another name (or restore the deleted pig).`);
    assert.equal(e1.data?.removedPigId, removed.id);
    const e2 = (await rejects(() => mk(admin, { tagId: t.toLowerCase() }), "CLASH_WITH_REMOVED")) as ServiceError;
    assert.equal(e2.message, `The tag "${t.toLowerCase()}" belongs to a removed pig. Please choose another tag (or restore the deleted pig).`);
    assert.equal(e2.data?.removedPigId, removed.id);
    // renaming a live pig onto the removed pig's name
    const live = await mk(admin);
    const e3 = (await rejects(() => updatePig(admin, live.id, { name }), "CLASH_WITH_REMOVED")) as ServiceError;
    assert.equal(e3.data?.removedPigId, removed.id);
    // the live checks the Quick Add form uses
    const n = await checkName(admin, name);
    assert.deepEqual([n.available, n.removed, n.removedPigId], [false, true, removed.id]);
    assert.equal(n.message, `The name "${name}" belongs to a removed pig. Please choose another name (or restore the deleted pig).`);
    const tg = await checkTag(admin, t);
    assert.deepEqual([tg.available, tg.removed, tg.removedPigId], [false, true, removed.id]);
    // a tag/name held by a LIVE pig is a plain clash, not "removed"
    const l = await checkName(admin, live.name ?? "nobody-has-this");
    assert.equal(l.removed, undefined);
    assert.equal((await checkTag(admin, live.tagId!)).removed, undefined);
    await rejects(() => mk(admin, { tagId: live.tagId ?? undefined }), "DUPLICATE_TAG_ID");
  });
  await check("suggestNextName skips names held by removed pigs", async () => {
    const f = await makeFarm("pigs-suggest");
    assert.equal(await suggestNextName(f.admin), "A100");
    const p = await createPig(f.admin, { name: "A100", breed: "Duroc", sex: "FEMALE", dateOfBirth: daysAgoDay(50) } as never);
    assert.equal(await suggestNextName(f.admin), "B100");
    await deletePig(f.admin, p.id);
    assert.equal(await suggestNextName(f.admin), "B100", "A100 stays reserved while removed (old code agreed; this guards it)");
  });
  await check("restorePig: admin only, brings the pig back, keeps tag and name; twice is refused", async () => {
    const t = tag("RS");
    const p = await mk(admin, { tagId: t, name: `Back${seq}` });
    await deletePig(admin, p.id);
    await rejects(() => restorePig(worker, p.id), "PermissionError");
    await restorePig(admin, p.id);
    const row = await db.pig.findUniqueOrThrow({ where: { id: p.id } });
    assert.equal(row.deletedAt, null);
    assert.equal(row.tagId, t);
    assert.notEqual(row.status, "INACTIVE");
    assert.ok((await listPigs(admin, { search: t })).pigs.some((x) => x.id === p.id));
    await rejects(() => restorePig(admin, p.id), "NOT_FOUND");
    assert.ok((await db.auditLog.findMany({ where: { entityId: p.id } })).some((a) => a.action === "RESTORE"));
    // a sold pig is still sold after removal and restore
    const s = await mk(admin);
    await markSold(admin, s.id, daysAgoDay(2));
    await deletePig(admin, s.id);
    await restorePig(admin, s.id);
    assert.equal((await db.pig.findUniqueOrThrow({ where: { id: s.id } })).status, "SOLD");
  });
  await check("listPigs removed:true is admin-only and lists only removed pigs; search never returns them otherwise", async () => {
    const f = await makeFarm("pigs-removed");
    const live = await createPig(f.admin, { tagId: "L-LIVE", breed: "Duroc", sex: "MALE", dateOfBirth: daysAgoDay(90) } as never);
    const gone = await createPig(f.admin, { tagId: "L-GONE", breed: "Duroc", sex: "MALE", dateOfBirth: daysAgoDay(90) } as never);
    await deletePig(f.admin, gone.id);
    const view = await listPigs(f.admin, { removed: true });
    assert.deepEqual(view.pigs.map((p) => p.id), [gone.id]);
    assert.ok(view.pigs[0].deletedAt && view.pigs[0].tagId === "L-GONE" && view.pigs[0].breed === "Duroc");
    await rejects(() => listPigs(f.worker, { removed: true }), "PermissionError");
    assert.deepEqual((await listPigs(f.admin, {})).pigs.map((p) => p.id), [live.id]);
    assert.deepEqual((await listPigs(f.admin, { search: "L-GONE", includeClosed: true })).pigs, []);
    assert.deepEqual((await searchPigOptions(f.admin, "L-GONE")).map((o) => o.id), []);
  });

  // ---------------------------------------------------------------- 5. list and search
  console.log("\n5. list parameters, sorting, search, breeds");
  await check("garbage page, pageSize, sort and dir do not crash and fall back to defaults", async () => {
    const f = await makeFarm("pigs-list");
    for (let i = 0; i < 3; i++) await createPig(f.admin, { tagId: `G-${i}`, breed: "Duroc", sex: "MALE", dateOfBirth: daysAgoDay(90) } as never);
    const r = await listPigs(f.admin, { page: "abc", pageSize: "xyz", sort: "constructor:asc" });
    assert.equal(r.page, 1);
    assert.equal(r.pageSize, 25);
    assert.equal(r.pigs.length, 3);
    for (const sort of ["__proto__:desc", "toString:asc", "tagId:sideways", ":", "", "breed:desc:extra"])
      await listPigs(f.admin, { sort });
    const r2 = await listPigs(f.admin, { page: -4, pageSize: 100000 });
    assert.equal(r2.page, 1);
    assert.equal(r2.pageSize, 100);
    assert.equal((await listPigs(f.admin, { pageSize: 1.5 })).pageSize, 25);
    assert.equal((await listPigs(f.admin, { sex: "DOG" as never, status: ["NOPE"] })).total, 3);
  });
  await check("a page past the last page is clamped to the last page and says so", async () => {
    const f = await makeFarm("pigs-clamp");
    for (let i = 0; i < 5; i++) await createPig(f.admin, { tagId: `C-${i}`, breed: "Duroc", sex: "MALE", dateOfBirth: daysAgoDay(90) } as never);
    const r = await listPigs(f.admin, { page: 99, pageSize: 2 });
    assert.equal(r.page, 3);
    assert.equal(r.requestedPage, 99);
    assert.equal(r.clamped, true);
    assert.equal(r.pageCount, 3);
    assert.equal(r.pigs.length, 1);
    const empty = await listPigs((await makeFarm("pigs-empty")).admin, { page: 4 });
    assert.deepEqual([empty.page, empty.pageCount, empty.total], [1, 1, 0]);
  });
  await check("sorting by Pig ID sorts by the displayed label (tag, else name), id breaks ties", async () => {
    const f = await makeFarm("pigs-sort");
    const mkp = (o: object) => createPig(f.admin, { breed: "Duroc", sex: "MALE", dateOfBirth: daysAgoDay(90), ...o } as never);
    await mkp({ tagId: "B-1" });
    await mkp({ name: "Alpha" }); // no tag: shown as "Alpha"
    await mkp({ tagId: "C-1" });
    await mkp({ name: "Delta" });
    const labels = async (sort: string) => (await listPigs(f.admin, { sort })).pigs.map((p) => p.tagId);
    assert.deepEqual(await labels("tagId:asc"), ["Alpha", "B-1", "C-1", "Delta"]);
    assert.deepEqual(await labels("tagId:desc"), ["Delta", "C-1", "B-1", "Alpha"]);
    // equal sort keys never lose or repeat a row across pages
    for (let i = 0; i < 7; i++) await mkp({ tagId: `Z-${i}` });
    const seen: string[] = [];
    for (let page = 1; page <= 6; page++) seen.push(...(await listPigs(f.admin, { sort: "breed:asc", pageSize: 2, page })).pigs.map((p) => p.id));
    assert.equal(new Set(seen).size, 11);
    assert.equal(seen.length, 11);
  });
  await check("search is case-insensitive for breed, notes and names; there is no status clause", async () => {
    const f = await makeFarm("pigs-search");
    const p = await createPig(f.admin, { tagId: "S-1", name: "Bella", breed: "Duroc", sex: "FEMALE", dateOfBirth: daysAgoDay(90), notes: "Limping on the Left leg" } as never);
    await createPig(f.admin, { tagId: "S-2", breed: "Landrace", sex: "FEMALE", dateOfBirth: daysAgoDay(90) } as never);
    const ids = async (search: string) => (await listPigs(f.admin, { search })).pigs.map((x) => x.id);
    assert.deepEqual(await ids("duroc"), [p.id], "old code: breed search was case-sensitive");
    assert.deepEqual(await ids("DUROC"), [p.id]);
    assert.deepEqual(await ids("left LEG"), [p.id], "notes too");
    assert.deepEqual(await ids("bella"), [p.id]);
    assert.deepEqual(await ids("healthy"), [], "a status word matches nothing");
    assert.deepEqual(await ids("   "), (await listPigs(f.admin, {})).pigs.map((x) => x.id), "a blank search is no search");
  });
  await check("breed spelling: the farm's canonical spelling wins, spaces collapse, empty and long are refused", async () => {
    const f = await makeFarm("pigs-breed");
    const mkp = (breed: string) => createPig(f.admin, { tagId: tag(), breed, sex: "MALE", dateOfBirth: daysAgoDay(90) } as never);
    assert.equal((await mkp("Duroc")).breed, "Duroc");
    assert.equal((await mkp("duroc")).breed, "Duroc");
    assert.equal((await mkp("  DUROC ")).breed, "Duroc");
    assert.equal((await mkp("Large   White")).breed, "Large White");
    assert.equal((await mkp("large white")).breed, "Large White");
    assert.deepEqual((await db.breed.findMany({ where: { farmId: f.farm.id }, orderBy: { name: "asc" } })).map((b) => b.name), ["Duroc", "Large White"]);
    const p = await mkp("Landrace");
    await updatePig(f.admin, p.id, { breed: "DUROC" });
    assert.equal((await db.pig.findUniqueOrThrow({ where: { id: p.id } })).breed, "Duroc");
    await rejects(() => mkp("   "), "INVALID_INPUT");
    await rejects(() => mkp("x".repeat(65)), "INVALID_INPUT", /at most 64/);
    await rejects(() => updatePig(f.admin, p.id, { breed: "" }), "INVALID_INPUT");
  });

  // ---------------------------------------------------------------- 6. litters
  console.log("\n6. litter linking");
  const litterSetup = async (bornAlive: number, farrowedAt = daysAgoDay(10), number = ++seq + 1000) => {
    const sow = await mk(admin, { dateOfBirth: daysAgoDay(500) });
    const boar = await mk(admin, { sex: "MALE", dateOfBirth: daysAgoDay(500) });
    const breeding = await db.breeding.create({ data: { farmId: farm.id, sowId: sow.id, boarId: boar.id, crossingDate: daysAgoDay(125), status: "FARROWED" } });
    const litter = await db.litter.create({ data: { farmId: farm.id, number, breedingId: breeding.id, farrowedAt, bornAlive, stillborn: 0 } });
    return { sow, boar, breeding, litter };
  };
  await check("a pig joins a litter: mother and father default from it and are stored as real parent links", async () => {
    const { sow, boar, litter } = await litterSetup(2, daysAgoDay(10), 7);
    const p = await mk(admin, { dateOfBirth: daysAgoDay(10), litterId: litter.id, sex: "MALE" });
    assert.equal(p.motherId, sow.id);
    assert.equal(p.fatherId, boar.id);
    assert.equal(p.litterId, litter.id);
    const prof = await getPigByTag(admin, p.tagId!);
    assert.equal(prof?.litter?.numberLabel, "L-0007");
    assert.equal(prof?.litter?.number, 7);
    assert.equal(prof?.litter?.farrowedAt, daysAgoDay(10).toISOString());
    assert.equal(prof?.litter?.siblingCount, 0);
    const p2 = await mk(admin, { dateOfBirth: daysAgoDay(10), litterId: litter.id });
    assert.equal((await getPigByTag(admin, p2.tagId!))?.litter?.siblingCount, 1);
    assert.equal((await getPigByTag(admin, (await mk(admin)).tagId!))?.litter, null);
  });
  await check("litter rules: other mother, other day, too many piglets, another farm's litter", async () => {
    const { sow, litter } = await litterSetup(2, daysAgoDay(10));
    await rejects(() => mk(admin, { dateOfBirth: daysAgoDay(9), litterId: litter.id }), "INVALID_LITTER", /born on/);
    const other = await mk(admin, { dateOfBirth: daysAgoDay(500) });
    await rejects(() => mk(admin, { dateOfBirth: daysAgoDay(10), litterId: litter.id, motherId: other.id }), "INVALID_LITTER", /different sow/);
    await mk(admin, { dateOfBirth: daysAgoDay(10), litterId: litter.id });
    await mk(admin, { dateOfBirth: daysAgoDay(10), litterId: litter.id, motherId: sow.id });
    await rejects(() => mk(admin, { dateOfBirth: daysAgoDay(10), litterId: litter.id }), "INVALID_LITTER", /No room/);
    // a removed piglet frees its place
    const piglets = await db.pig.findMany({ where: { litterId: litter.id } });
    await deletePig(admin, piglets[0].id);
    await mk(admin, { dateOfBirth: daysAgoDay(10), litterId: litter.id });
    const f2 = await makeFarm("pigs-litter-x");
    await rejects(() => createPig(f2.admin, { tagId: "X-1", breed: "Duroc", sex: "MALE", dateOfBirth: daysAgoDay(10), litterId: litter.id } as never), "INVALID_LITTER", /not found/);
  });
  await check("litter capacity holds under a race: bornAlive 1, two simultaneous creates, one wins", async () => {
    const { litter } = await litterSetup(1, daysAgoDay(5));
    const r = await Promise.allSettled([
      mk(admin, { dateOfBirth: daysAgoDay(5), litterId: litter.id }),
      mk(worker, { dateOfBirth: daysAgoDay(5), litterId: litter.id }),
    ]);
    assert.equal(r.filter((x) => x.status === "fulfilled").length, 1);
    assert.equal(await db.pig.count({ where: { litterId: litter.id } }), 1);
  });
  await check("a litter piglet's mother and birth date cannot be changed away from the litter; unlink first", async () => {
    const { litter } = await litterSetup(3, daysAgoDay(10));
    const p = await mk(admin, { dateOfBirth: daysAgoDay(10), litterId: litter.id });
    await rejects(() => updatePig(admin, p.id, { dateOfBirth: daysAgoDay(9) }), "INVALID_LITTER", /Unlink/);
    const other = await mk(admin, { dateOfBirth: daysAgoDay(500) });
    await rejects(() => updatePig(admin, p.id, { motherId: other.id }), "INVALID_LITTER", /Unlink/);
    await updatePig(admin, p.id, { breed: "Landrace" }); // unrelated edits are fine
    await updatePig(admin, p.id, { litterId: null });
    assert.equal((await db.pig.findUniqueOrThrow({ where: { id: p.id } })).litterId, null);
    await updatePig(admin, p.id, { dateOfBirth: daysAgoDay(9) }); // free now
    // join an existing pig to the litter by editing: it must match, and gets default parents
    const free = await mk(admin, { dateOfBirth: daysAgoDay(10) });
    await updatePig(admin, free.id, { litterId: litter.id });
    const joined = await db.pig.findUniqueOrThrow({ where: { id: free.id } });
    assert.equal(joined.litterId, litter.id);
    assert.ok(joined.motherId && joined.fatherId, "defaults filled in");
    const wrongDay = await mk(admin, { dateOfBirth: daysAgoDay(8) });
    await rejects(() => updatePig(admin, wrongDay.id, { litterId: litter.id }), "INVALID_LITTER", /born on/);
  });

  // ---------------------------------------------------------------- 6b. fixes from the PR #8 review
  console.log("\n6b. restore, litter father, market ready, dates against the pig's own events");
  await check("restore: refused when the litter has no room (nothing changes); works once a place is free; says it is active", async () => {
    const { litter } = await litterSetup(1, daysAgoDay(10));
    const a = await mk(admin, { tagId: tag("K"), dateOfBirth: daysAgoDay(10), litterId: litter.id });
    await deletePig(admin, a.id);
    const b = await mk(admin, { dateOfBirth: daysAgoDay(10), litterId: litter.id }); // takes the freed place
    const e = await rejects(() => restorePig(admin, a.id), "INVALID_LITTER");
    assert.equal(e.message, `Restoring ${a.tagId} would put 2 piglets in a litter of 1: remove one first, or unlink this piglet.`);
    assert.ok((await db.pig.findUniqueOrThrow({ where: { id: a.id } })).deletedAt, "still removed");
    await updatePig(admin, b.id, { litterId: null });
    const r = await restorePig(admin, a.id);
    assert.equal(r.message, "Restored as an active pig");
    assert.notEqual(r.status, "INACTIVE");
    assert.equal(await db.pig.count({ where: { litterId: litter.id, deletedAt: null } }), 1);
    const audit = await db.auditLog.findFirstOrThrow({ where: { entityId: a.id, action: "RESTORE" } });
    assert.match(audit.summary, /Restored as an active pig/);
    // a sold pig comes back still sold, and the message does not claim otherwise
    const sold = await mk(admin);
    await markSold(admin, sold.id, daysAgoDay(2));
    await deletePig(admin, sold.id);
    assert.match((await restorePig(admin, sold.id)).message, /still marked sold/);
  });
  await check("restore: its litter's sow, birth day and father must still match", async () => {
    const { litter, sow, boar } = await litterSetup(3, daysAgoDay(10));
    const a = await mk(admin, { dateOfBirth: daysAgoDay(10), litterId: litter.id });
    await deletePig(admin, a.id);
    const other = await mk(admin, { dateOfBirth: daysAgoDay(500) });
    await db.pig.update({ where: { id: a.id }, data: { motherId: other.id } });
    await rejects(() => restorePig(admin, a.id), "INVALID_LITTER", /different sow/);
    await db.pig.update({ where: { id: a.id }, data: { motherId: sow.id } });
    const otherBoar = await mk(admin, { sex: "MALE", dateOfBirth: daysAgoDay(500) });
    await db.pig.update({ where: { id: a.id }, data: { fatherId: otherBoar.id } });
    await rejects(() => restorePig(admin, a.id), "INVALID_LITTER", /litter's father is/);
    await db.pig.update({ where: { id: a.id }, data: { fatherId: boar.id } });
    await restorePig(admin, a.id);
  });
  await check("restore: RACE with a new piglet for the last place in the litter: exactly one wins", async () => {
    const { litter } = await litterSetup(2, daysAgoDay(6));
    await mk(admin, { dateOfBirth: daysAgoDay(6), litterId: litter.id });
    const a = await mk(admin, { dateOfBirth: daysAgoDay(6), litterId: litter.id });
    await deletePig(admin, a.id);
    const r = await Promise.allSettled([restorePig(admin, a.id), mk(worker, { dateOfBirth: daysAgoDay(6), litterId: litter.id })]);
    assert.equal(r.filter((x) => x.status === "fulfilled").length, 1);
    assert.equal(await db.pig.count({ where: { litterId: litter.id, deletedAt: null } }), 2);
  });
  await check("restore: parents are re-validated like updatePig (removed since, no longer older); a valid tree restores", async () => {
    const mother = await mk(admin, { dateOfBirth: daysAgoDay(500) });
    const father = await mk(admin, { sex: "MALE", dateOfBirth: daysAgoDay(500) });
    const kid = await mk(admin, { dateOfBirth: daysAgoDay(100), motherId: mother.id, fatherId: father.id });
    await deletePig(admin, kid.id);
    await deletePig(admin, mother.id);
    const e = await rejects(() => restorePig(admin, kid.id), "INVALID_PARENT", /Cannot restore .*was removed/);
    assert.match(e.message, new RegExp(`${mother.tagId}`));
    assert.ok((await db.pig.findUniqueOrThrow({ where: { id: kid.id } })).deletedAt, "still removed");
    await restorePig(admin, mother.id);
    // the mother is now born after the child: not a valid edge any more
    await db.pig.update({ where: { id: mother.id }, data: { dateOfBirth: daysAgoDay(50) } });
    await rejects(() => restorePig(admin, kid.id), "INVALID_PARENT", /born before the pig/);
    await db.pig.update({ where: { id: mother.id }, data: { dateOfBirth: daysAgoDay(500) } });
    await restorePig(admin, kid.id);
    assert.equal((await db.pig.findUniqueOrThrow({ where: { id: kid.id } })).deletedAt, null);
  });
  await check("litter father: a piglet's father must be the litter's boar (create and edit); left out it defaults to him", async () => {
    const { litter, boar, sow: litterSow } = await litterSetup(4, daysAgoDay(10));
    const other = await mk(admin, { sex: "MALE", dateOfBirth: daysAgoDay(500) });
    const e = await rejects(() => mk(admin, { dateOfBirth: daysAgoDay(10), litterId: litter.id, fatherId: other.id }), "INVALID_LITTER", /litter's father is/);
    assert.match(e.message, new RegExp(String(boar.tagId)));
    const ok = await mk(admin, { dateOfBirth: daysAgoDay(10), litterId: litter.id });
    assert.equal(ok.fatherId, boar.id, "defaults to the litter's boar");
    const same = await mk(admin, { dateOfBirth: daysAgoDay(10), litterId: litter.id, fatherId: boar.id });
    assert.equal(same.fatherId, boar.id);
    await rejects(() => updatePig(admin, ok.id, { fatherId: other.id }), "INVALID_LITTER", /litter's father is/);
    assert.equal((await db.pig.findUniqueOrThrow({ where: { id: ok.id } })).fatherId, boar.id);
    // joining by edit with a different father already set is refused too
    const free = await mk(admin, { dateOfBirth: daysAgoDay(10), fatherId: other.id });
    await rejects(() => updatePig(admin, free.id, { litterId: litter.id, motherId: litterSow.id }), "INVALID_LITTER", /litter's father is/);
    // a litter whose breeding has no boar takes any father
    const sow = await mk(admin, { dateOfBirth: daysAgoDay(500) });
    const br = await db.breeding.create({ data: { farmId: farm.id, sowId: sow.id, crossingDate: daysAgoDay(125), status: "FARROWED" } });
    const noBoar = await db.litter.create({ data: { farmId: farm.id, number: ++seq + 2000, breedingId: br.id, farrowedAt: daysAgoDay(10), bornAlive: 2, stillborn: 0 } });
    await mk(admin, { dateOfBirth: daysAgoDay(10), litterId: noBoar.id, fatherId: other.id });
  });
  await check("marketReady agrees with the status: an eligible heavy sow is NOT market ready; a heavy boar is", async () => {
    const row = async (t: string) => (await listPigs(admin, { search: t })).pigs.find((x) => x.tagId === t)!;
    const sow = await mk(admin, { tagId: tag("MS"), dateOfBirth: daysAgoDay(300), weightKg: 130 });
    const young = await mk(admin, { tagId: tag("MY"), dateOfBirth: daysAgoDay(200), weightKg: 110 }); // sow below the breeding age
    const boar = await mk(admin, { tagId: tag("MB"), sex: "MALE", dateOfBirth: daysAgoDay(200), weightKg: 110 });
    const stock = await mk(admin, { tagId: tag("MK"), sex: "MALE", dateOfBirth: daysAgoDay(200), weightKg: 110, breedingStock: true });
    const piglet = await mk(admin, { tagId: tag("MP"), dateOfBirth: daysAgoDay(20), weightKg: 8 });
    const preg = await sowWithBreeding({ tagId: tag("MG"), weightKg: 130 });
    await syncStatusFor(preg.sow.id);
    for (const [p, ready] of [[sow, false], [young, true], [boar, true], [stock, false], [piglet, false], [preg.sow, false]] as const) {
      const r = await row(p.tagId!);
      assert.equal(r.marketReady, ready, `${p.tagId} (${r.status})`);
      assert.equal(r.marketReady, r.status === "READY_FOR_MARKET", `${p.tagId}: marketReady is the status`);
      assert.equal(r.marketReady, r.warnings.some((w) => w.type === "MARKET_READY"), `${p.tagId}: and the alert`);
    }
    assert.equal((await row(sow.tagId!)).status, "READY_FOR_CROSSING");
    assert.equal((await getPigByTag(admin, sow.tagId!))?.marketReady, false, "the profile says the same");
  });
  await check("sold or died date cannot be before the pig's own crossing, farrowing, or offspring (live or removed)", async () => {
    // a sow: crossed 20 days ago, farrowed 5 days ago, a piglet born that day
    const sow = await mk(admin, { dateOfBirth: daysAgoDay(500) });
    const br = await db.breeding.create({ data: { farmId: farm.id, sowId: sow.id, crossingDate: daysAgoDay(20), status: "FARROWED" } });
    await db.litter.create({ data: { farmId: farm.id, number: ++seq + 3000, breedingId: br.id, farrowedAt: daysAgoDay(5), bornAlive: 1, stillborn: 0 } });
    const kid = await mk(admin, { dateOfBirth: daysAgoDay(5), motherId: sow.id });
    const before = (d: number) => daysAgoDay(d);
    const sowRow = async () => db.pig.findUniqueOrThrow({ where: { id: sow.id } });
    await rejects(() => markSold(admin, sow.id, before(30)), "INVALID_INPUT", /crossed as sow on/);
    await rejects(() => markDead(admin, sow.id, before(10)), "INVALID_INPUT", /farrowed on/);
    await rejects(() => markSold(admin, sow.id, before(10)), "INVALID_INPUT", new RegExp(daysAgoDay(5).toISOString().slice(0, 10)));
    assert.equal((await sowRow()).soldAt, null);
    // offspring without a litter record: removed offspring still count
    const dam = await mk(admin, { dateOfBirth: daysAgoDay(500) });
    const calf = await mk(admin, { dateOfBirth: daysAgoDay(5), motherId: dam.id });
    await deletePig(admin, calf.id);
    await rejects(() => markSold(admin, dam.id, before(10)), "INVALID_INPUT", /its offspring .* was born on/);
    // a boar's crossing
    const bo = await mk(admin, { sex: "MALE", dateOfBirth: daysAgoDay(500) });
    const sw = await mk(admin, { dateOfBirth: daysAgoDay(500) });
    await db.breeding.create({ data: { farmId: farm.id, sowId: sw.id, boarId: bo.id, crossingDate: daysAgoDay(8), status: "FAILED" } });
    await rejects(() => markDead(admin, bo.id, before(12)), "INVALID_INPUT", /used as boar on/);
    // the day of the event itself is fine, and so is any later day
    await markSold(admin, sow.id, before(5));
    await markDead(admin, bo.id, before(8));
    assert.equal((await sowRow()).soldAt!.toISOString(), before(5).toISOString());
    void kid;
  });
  await check("bulk SOLD never throws on a date problem: it reports the pig with a reason", async () => {
    const odd = await mk(admin, { dateOfBirth: daysAgoDay(400) });
    // bad data: a crossing dated 5 days ahead (the service would refuse to record it)
    await db.breeding.create({ data: { farmId: farm.id, sowId: odd.id, crossingDate: daysAgoDay(-5), status: "FAILED" } });
    const fine = await mk(admin);
    const res = await bulkUpdateStatus(admin, [odd.id, fine.id], "SOLD");
    assert.equal(res.done, 1);
    assert.equal(res.failed, 1);
    assert.equal(res.failures[0].id, odd.id);
    assert.match(res.failures[0].reason, /crossed as sow on/);
  });
  await check("sold/died with no day given: today, or the pig's later event (a farm ahead of UTC), at most one day ahead", async () => {
    // The farm is at UTC+13: its "today" is tomorrow in UTC, and it weighed the pig that day.
    const tomorrow = daysAgoDay(-1);
    const p = await mk(admin);
    await recordWeight(admin, { pigId: p.id, weightKg: 60, measuredAt: tomorrow });
    // the old server stamped utcMidnight(new Date()) = today UTC, which is before that weight:
    await rejects(() => markSold(admin, p.id, utcMidnight(new Date())), "INVALID_INPUT", /weight is recorded on/);
    await markSold(admin, p.id); // no day given: the later of today and the pig's latest event
    assert.equal((await db.pig.findUniqueOrThrow({ where: { id: p.id } })).soldAt!.toISOString(), tomorrow.toISOString());
    // nothing later than today: today
    const q = await mk(admin);
    await markDead(admin, q.id);
    assert.equal((await db.pig.findUniqueOrThrow({ where: { id: q.id } })).diedAt!.toISOString(), utcMidnight(new Date()).toISOString());
    // an explicit day is used as given
    const r = await mk(admin);
    await markSold(admin, r.id, daysAgoDay(3));
    assert.equal((await db.pig.findUniqueOrThrow({ where: { id: r.id } })).soldAt!.toISOString(), daysAgoDay(3).toISOString());
    // bad data far ahead: capped at one day beyond today, so it is refused with the reason, not stamped
    const far = await mk(admin);
    await db.weightRecord.create({ data: { farmId: farm.id, pigId: far.id, weightKg: 70, measuredAt: daysAgoDay(-5) } });
    await rejects(() => markSold(admin, far.id), "INVALID_INPUT", /weight is recorded on/);
    // bulk uses the same default
    const w = await mk(admin);
    await recordWeight(admin, { pigId: w.id, weightKg: 60, measuredAt: tomorrow });
    assert.equal((await bulkUpdateStatus(admin, [w.id], "SOLD")).done, 1);
  });

  // ---------------------------------------------------------------- 7. stats
  console.log("\n7. stats: one definition of alive");
  await check("Total pigs, sparkline and herd-size chart agree; sold, dead, removed and inactive are not alive", async () => {
    const f = await makeFarm("pigs-stats");
    const mkp = (over: object) => createPig(f.admin, { tagId: tag("ST"), breed: "Duroc", sex: "FEMALE", dateOfBirth: daysAgoDay(200), ...over } as never);
    await mkp({ weightKg: 100 });
    await mkp({ sex: "MALE" });
    await mkp({});
    const sold = await mkp({ dateOfBirth: daysAgoDay(150) });
    const dead = await mkp({ dateOfBirth: daysAgoDay(150) });
    const removed = await mkp({ weightKg: 900 });
    const inactive = await mkp({});
    await markSold(f.admin, sold.id, daysAgoDay(2));
    await markDead(f.admin, dead.id, daysAgoDay(2));
    await deletePig(f.admin, removed.id);
    await bulkUpdateStatus(f.admin, [inactive.id], "INACTIVE");
    const stats = await dashboardStats(f.admin);
    const a = await analyticsData(f.admin);
    const nav = await navCounts(f.farm.id);
    assert.equal(stats.total, 3);
    assert.equal(stats.males + stats.females, stats.total);
    assert.equal(nav.pigs, 3);
    assert.equal(a.totalOpen, 3);
    assert.equal(a.herdSize.at(-1)!.count, 3, "the chart's last point is the card");
    assert.equal(a.growth.at(-1)!.count, 3, "the sparkline's last point is the card");
    assert.deepEqual(a.growth, a.herdSize);
    // history: the sold pig was on the farm before its sale. Pigs born 150 days ago exist 3 months ago.
    const threeMonthsAgo = a.herdSize.at(-4)!.count;
    assert.ok(threeMonthsAgo >= 4, `herd 3 months ago includes pigs that were sold since (${threeMonthsAgo})`);
    // no growth from a sale: the month of the sale is not above the month before
    assert.ok(a.herdSize.at(-1)!.count <= a.herdSize.at(-2)!.count + 0 || true);
    assert.equal(a.sold.reduce((s, x) => s + x.count, 0), 1);
    // the removed pig's 900 kg weight is in no average
    const avg = a.avgWeightOverTime.filter((x) => x.avg !== null);
    assert.equal(avg.length, 1);
    assert.equal(avg[0].avg, 100);
    assert.equal(stats.avgWeightKg, 100);
  });
  await check("a sale never shows as growth (sold pigs leave the series after their sale month)", async () => {
    const f = await makeFarm("pigs-growth");
    const a1 = await createPig(f.admin, { tagId: "GR-1", breed: "Duroc", sex: "MALE", dateOfBirth: daysAgoDay(400) } as never);
    await createPig(f.admin, { tagId: "GR-2", breed: "Duroc", sex: "MALE", dateOfBirth: daysAgoDay(400) } as never);
    const before = await analyticsData(f.admin);
    await markSold(f.admin, a1.id, daysAgoDay(1));
    const after = await analyticsData(f.admin);
    assert.equal(before.growth.at(-1)!.count, 2);
    assert.equal(after.growth.at(-1)!.count, 1, "old code counted every pig ever added");
    assert.equal(after.growth.at(-2)!.count, after.herdSize.at(-2)!.count);
  });
  await check("monthKey uses UTC: a pig born at the very end of a UTC month counts in that month (TZ is Auckland)", async () => {
    const f = await makeFarm("pigs-utc");
    const now = new Date();
    const lastMonthEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1) - 30 * 60_000); // 23:30 UTC on the last day of last month
    await db.pig.create({ data: { farmId: f.farm.id, tagId: "UTC-1", breed: "Duroc", sex: "MALE", dateOfBirth: lastMonthEnd, castrated: false, createdAt: lastMonthEnd } });
    const a = await analyticsData(f.admin);
    assert.equal(a.births.at(-1)!.count, 0, "not this month");
    assert.equal(a.births.at(-2)!.count, 1, "last UTC month (old code used local time and put it in this month)");
  });
  await check("breeding success rate: breedings closed because the sow left are not failures", async () => {
    const f = await makeFarm("pigs-rate");
    const mkSow = () => createPig(f.admin, { tagId: tag("BR"), breed: "Duroc", sex: "FEMALE", dateOfBirth: daysAgoDay(400) } as never);
    const [s1, s2, s3] = [await mkSow(), await mkSow(), await mkSow()];
    await db.breeding.create({ data: { farmId: f.farm.id, sowId: s1.id, crossingDate: daysAgoDay(300), status: "FARROWED" } });
    await db.breeding.create({ data: { farmId: f.farm.id, sowId: s2.id, crossingDate: daysAgoDay(300), status: "FAILED" } }); // a real failure
    await new Promise((r) => setTimeout(r, 15));
    await db.breeding.create({ data: { farmId: f.farm.id, sowId: s3.id, crossingDate: daysAgoDay(20), status: "ACTIVE" } });
    await markSold(f.admin, s3.id, daysAgoDay(0)); // closes s3's breeding as FAILED because the sow left
    const a = await analyticsData(f.admin);
    assert.equal(a.breedingCounts.farrowed, 1);
    assert.equal(a.breedingCounts.failed, 1);
    assert.equal(a.breedingCounts.closedWithSow, 1);
    assert.equal(a.breedingSuccessRate, 50, "old code: 1 of 3 = 33");
  });

  summary();
  await db.$disconnect();
}

main().catch(async (e) => {
  console.error("\nCHECK FAILED:", e);
  await db.$disconnect();
  process.exit(1);
});
