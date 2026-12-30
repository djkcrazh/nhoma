// Database checks for breeding: crossings (hard and soft blocks, one active pregnancy, overlap),
// farrowing (litter numbers, races), alerts (reconcile), settings (gestation days), the export.
//   DATABASE_URL=postgresql://nhoma@localhost:54329/nhoma_a npx tsx --tsconfig tsconfig.json scripts/db-check-breeding.ts
import assert from "node:assert/strict";
import Papa from "papaparse";
import { db } from "@/server/db";
import type { Ctx } from "@/server/auth/auth";
import { check, daysAgoDay, makeFarm, summary } from "./db-helpers";
import {
  BREEDING_EXPORT_COLUMNS,
  closeBreeding,
  exportBreedings,
  listActivePregnancies,
  listRecentLitters,
  recordCrossing,
  recordFarrowing,
} from "@/server/services/breeding.service";
import { reconcileFarm, dismiss, listNotifications, markRead } from "@/server/services/notification.service";
import { getSettings, updateSettings } from "@/server/services/settings.service";
import { bulkUpdateStatus, deletePig, markDead, markSold, updatePig } from "@/server/services/pig.service";

const dayMs = 86_400_000;
const addDay = (d: Date, n: number) => new Date(d.getTime() + n * dayMs);

/** Run `fn` and require it to throw a ServiceError with this code (and text, if given). */
async function refuses(fn: () => Promise<unknown>, code: string, text?: string | RegExp) {
  try {
    await fn();
  } catch (e) {
    const err = e as Error & { code?: string; data?: { needs?: string[] } };
    assert.equal(err.code, code, `expected ${code}, got ${err.code}: ${err.message}`);
    if (text) assert.match(err.message, typeof text === "string" ? new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) : text);
    return err;
  }
  assert.fail(`expected ${code}, but it succeeded`);
}

async function main() {
  const { farm, admin, worker } = await makeFarm("breeding");
  const ctx: Ctx = admin;
  let n = 0;

  async function pig(opts: {
    sex: "MALE" | "FEMALE";
    ageDays?: number;
    kg?: number | null;
    label?: string;
    motherId?: string;
    fatherId?: string;
    castrated?: boolean;
  }) {
    const tag = opts.label ?? `${opts.sex === "FEMALE" ? "S" : "B"}${++n}`;
    const p = await db.pig.create({
      data: {
        farmId: farm.id,
        tagId: tag,
        breed: "Landrace",
        sex: opts.sex,
        dateOfBirth: daysAgoDay(opts.ageDays ?? 500),
        motherId: opts.motherId,
        fatherId: opts.fatherId,
        castrated: opts.sex === "MALE" ? (opts.castrated ?? false) : null,
      },
    });
    const kg = opts.kg === undefined ? 140 : opts.kg;
    if (kg !== null)
      await db.weightRecord.create({ data: { farmId: farm.id, pigId: p.id, weightKg: kg, measuredAt: daysAgoDay(1) } });
    return p;
  }
  const sow = (o: Parameters<typeof pig>[0] extends infer T ? Omit<Extract<T, object>, "sex"> : never = {}) => pig({ ...o, sex: "FEMALE" });
  const boar = (o: Parameters<typeof pig>[0] extends infer T ? Omit<Extract<T, object>, "sex"> : never = {}) => pig({ ...o, sex: "MALE" });
  const activeCount = (sowId: string) => db.breeding.count({ where: { sowId, status: "ACTIVE" } });
  const cross = (sowId: string, daysAgo: number, extra: Record<string, unknown> = {}) =>
    recordCrossing(ctx, { sowId, crossingDate: daysAgoDay(daysAgo), ...extra });

  // ---------------------------------------------------------------- crossing basics
  await check("a normal crossing is stored; the sow becomes PREGNANT and loses her ready flag", async () => {
    const s = await sow();
    await db.pig.update({ where: { id: s.id }, data: { readyForCrossing: true } });
    const b = await cross(s.id, 10, { eligibilityOverrideReason: "not needed, she is eligible", overrideReason: "ignored" });
    const after = await db.pig.findUniqueOrThrow({ where: { id: s.id } });
    assert.equal(after.status, "PREGNANT");
    assert.equal(after.readyForCrossing, false);
    assert.equal(b.eligibilityOverrideReason, null, "a reason sent for an eligible sow is dropped");
    assert.equal(b.relatednessOverrideReason, null);
    const audit = await db.auditLog.findFirst({ where: { entityId: s.id, action: "BREEDING" } });
    assert.ok(audit && !audit.summary.includes("anyway"));
  });

  await check("a second crossing while pregnant is refused with CONFLICT", async () => {
    const s = await sow();
    await cross(s.id, 10);
    await refuses(() => cross(s.id, 5), "CONFLICT", "already has an active pregnancy");
    assert.equal(await activeCount(s.id), 1);
  });

  await check("the database itself refuses two ACTIVE breedings for one sow (partial unique index)", async () => {
    const s = await sow();
    const data = { farmId: farm.id, sowId: s.id, crossingDate: daysAgoDay(3) };
    await db.breeding.create({ data });
    await assert.rejects(() => db.breeding.create({ data }), (e: { code?: string }) => e.code === "P2002");
    // a closed one beside an active one is fine
    await db.breeding.create({ data: { ...data, status: "FAILED" } });
  });

  await check("RACE: two simultaneous crossings of one sow: exactly one wins, one ACTIVE row", async () => {
    for (let round = 0; round < 6; round++) {
      const s = await sow();
      const results = await Promise.allSettled([cross(s.id, 4), cross(s.id, 3)]);
      const ok = results.filter((r) => r.status === "fulfilled");
      const bad = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
      assert.equal(ok.length, 1, `round ${round}: ${JSON.stringify(results.map((r) => r.status))}`);
      assert.equal((bad[0].reason as { code?: string }).code, "CONFLICT");
      assert.match((bad[0].reason as Error).message, /already has an active pregnancy/);
      assert.equal(await activeCount(s.id), 1);
      assert.equal((await db.pig.findUniqueOrThrow({ where: { id: s.id } })).status, "PREGNANT");
    }
  });

  // ---------------------------------------------------------------- hard blocks
  await check("hard blocks: boar sold, dead, removed, castrated, wrong sex; sow sold, dead, removed, male", async () => {
    const s = await sow();
    const sold = await boar();
    await db.pig.update({ where: { id: sold.id }, data: { soldAt: daysAgoDay(2) } });
    await refuses(() => cross(s.id, 1, { boarId: sold.id }), "INVALID_INPUT", "was sold");
    const dead = await boar();
    await db.pig.update({ where: { id: dead.id }, data: { diedAt: daysAgoDay(2) } });
    await refuses(() => cross(s.id, 1, { boarId: dead.id }), "INVALID_INPUT", "is dead");
    const removed = await boar();
    await db.pig.update({ where: { id: removed.id }, data: { deletedAt: new Date() } });
    await refuses(() => cross(s.id, 1, { boarId: removed.id }), "INVALID_INPUT", "was removed");
    const cast = await boar({ castrated: true });
    await refuses(() => cross(s.id, 1, { boarId: cast.id }), "INVALID_INPUT", "castrated");
    const other = await sow();
    await refuses(() => cross(s.id, 1, { boarId: other.id }), "INVALID_INPUT", "must be male");
    await refuses(() => cross(s.id, 1, { boarId: "nope" }), "NOT_FOUND");

    const gone = await sow();
    await db.pig.update({ where: { id: gone.id }, data: { deletedAt: new Date() } });
    await refuses(() => cross(gone.id, 1), "INVALID_INPUT", "was removed");
    const soldSow = await sow();
    await db.pig.update({ where: { id: soldSow.id }, data: { soldAt: daysAgoDay(1) } });
    await refuses(() => cross(soldSow.id, 1), "INVALID_INPUT", "was sold");
    const deadSow = await sow();
    await db.pig.update({ where: { id: deadSow.id }, data: { diedAt: daysAgoDay(1) } });
    await refuses(() => cross(deadSow.id, 1), "INVALID_INPUT", "is dead");
    const male = await boar();
    await refuses(() => cross(male.id, 1), "INVALID_INPUT", "female");
    // none of them left a breeding behind
    assert.equal(await db.breeding.count({ where: { sowId: { in: [s.id, gone.id, soldSow.id, deadSow.id] } } }), 0);
  });

  await check("hard blocks: crossing before the sow's or boar's birth, or in the future", async () => {
    const s = await sow({ ageDays: 400 });
    await refuses(() => cross(s.id, 401), "INVALID_INPUT", "before");
    const young = await boar({ ageDays: 100 });
    await refuses(() => cross(s.id, 150, { boarId: young.id }), "INVALID_INPUT", /before .* was born/);
    await refuses(() => cross(s.id, -3), "INVALID_INPUT", "future");
    assert.equal(await db.breeding.count({ where: { sowId: s.id } }), 0);
    // the day of birth itself is not "before"; tomorrow (a day of time-zone slack) is accepted
    const t = await sow({ ageDays: 400 });
    await cross(t.id, -1, { eligibilityOverrideReason: "planned early crossing" });
  });

  // ---------------------------------------------------------------- eligibility (soft block)
  await check("NOT_ELIGIBLE: a young sow is refused with the numbers; '.' and '??' are not reasons", async () => {
    const s = await sow({ ageDays: 120, kg: 130 });
    const e = await refuses(() => cross(s.id, 0), "NOT_ELIGIBLE", /120 days old; crossing normally starts at 240 days and 120 kg/);
    assert.deepEqual(e.data?.needs, ["eligibility"]);
    for (const bad of [".", "??", "  ", "a."])
      await refuses(() => cross(s.id, 0, { eligibilityOverrideReason: bad }), "NOT_ELIGIBLE");
    assert.equal(await activeCount(s.id), 0);
  });

  await check("NOT_ELIGIBLE: a light sow, and a sow that was never weighed", async () => {
    const light = await sow({ ageDays: 400, kg: 90 });
    await refuses(() => cross(light.id, 0), "NOT_ELIGIBLE", /weighs 90 kg/);
    const unweighed = await sow({ ageDays: 400, kg: null });
    await refuses(() => cross(unweighed.id, 0), "NOT_ELIGIBLE", /no weight recorded/);
  });

  await check("NOT_ELIGIBLE: age is measured AT the crossing date", async () => {
    const s = await sow({ ageDays: 250, kg: 130 }); // 250 days old today
    await cross(s.id, 0); // 250 >= 240: fine
    await closeBreeding(ctx, (await db.breeding.findFirstOrThrow({ where: { sowId: s.id } })).id, "FAILED");
    // the same sow, crossing dated 20 days ago, was only 230 days old that day
    await refuses(() => cross(s.id, 20), "NOT_ELIGIBLE", /230 days old/);
  });

  await check("NOT_ELIGIBLE with a real reason: stored on the breeding and in the audit summary", async () => {
    const s = await sow({ ageDays: 120, kg: 130 });
    const b = await cross(s.id, 0, { eligibilityOverrideReason: "  late maturing line, trial  " });
    assert.equal(b.eligibilityOverrideReason, "late maturing line, trial");
    const audit = await db.auditLog.findFirstOrThrow({ where: { entityId: s.id, action: "BREEDING" } });
    assert.match(audit.summary, /below the breeding age or weight, crossed anyway: late maturing line, trial/);
    assert.match(audit.after ?? "", /late maturing line, trial/);
  });

  await check("NOT_ELIGIBLE: an over-long reason is refused as INVALID_INPUT", async () => {
    const s = await sow({ ageDays: 120, kg: 130 });
    await refuses(() => cross(s.id, 0, { eligibilityOverrideReason: "x".repeat(501) }), "INVALID_INPUT");
  });

  await check("BOTH overrides needed: one error names both; each reason is stored where it belongs", async () => {
    const mother = await sow({ label: "MOM" });
    const brother = await boar({ ageDays: 300, motherId: mother.id });
    const young = await sow({ ageDays: 130, kg: 130, motherId: mother.id });
    const e = await refuses(() => cross(young.id, 0, { boarId: brother.id }), "NOT_ELIGIBLE", /days old[\s\S]*too closely related/);
    assert.deepEqual(e.data?.needs, ["eligibility", "relatedness"]);
    // only the eligibility reason given: still refused, and now it asks for the other one
    const e2 = await refuses(
      () => cross(young.id, 0, { boarId: brother.id, eligibilityOverrideReason: "early trial" }),
      "TOO_RELATED"
    );
    assert.deepEqual(e2.data?.needs, ["relatedness"]);
    const b = await cross(young.id, 0, { boarId: brother.id, eligibilityOverrideReason: "early trial", overrideReason: "no other boar" });
    assert.equal(b.eligibilityOverrideReason, "early trial");
    assert.equal(b.relatednessOverrideReason, "no other boar");
  });

  await check("TOO_RELATED alone still works as before", async () => {
    const mother = await sow({ label: "MOM2" });
    const son = await boar({ ageDays: 300, motherId: mother.id });
    const daughter = await sow({ motherId: mother.id });
    await refuses(() => cross(daughter.id, 0, { boarId: son.id }), "TOO_RELATED", /siblings/);
    await refuses(() => cross(daughter.id, 0, { boarId: son.id, overrideReason: "??" }), "TOO_RELATED");
    const b = await cross(daughter.id, 0, { boarId: son.id, overrideReason: "no other boar" });
    assert.equal(b.relatednessOverrideReason, "no other boar");
    assert.equal(b.eligibilityOverrideReason, null);
  });

  // ---------------------------------------------------------------- overlap with an earlier pregnancy
  await check("overlap: same day as farrowing is blocked, the day after is allowed", async () => {
    const s = await sow({ ageDays: 700 });
    const b1 = await cross(s.id, 150);
    await recordFarrowing(ctx, { breedingId: b1.id, farrowedAt: daysAgoDay(36), bornAlive: 9, stillborn: 0 });
    await refuses(() => cross(s.id, 36), "INVALID_INPUT", /still pregnant/);
    await refuses(() => cross(s.id, 37), "INVALID_INPUT", /still pregnant/);
    await refuses(() => cross(s.id, 100), "INVALID_INPUT", /still pregnant/);
    const b2 = await cross(s.id, 35);
    assert.equal(b2.status, "ACTIVE");
  });

  await check("overlap: a FAILED or ABORTED breeding never blocks (not even its own day)", async () => {
    const s = await sow({ ageDays: 700 });
    const b1 = await cross(s.id, 20);
    await closeBreeding(ctx, b1.id, "FAILED");
    const b2 = await cross(s.id, 20);
    await closeBreeding(ctx, b2.id, "ABORTED");
    const b3 = await cross(s.id, 30);
    assert.equal(b3.status, "ACTIVE");
  });

  // ---------------------------------------------------------------- farrowing
  await check("farrowing: validation (date, counts) leaves no litter and no gap in the numbers", async () => {
    const seq0 = (await db.farm.findUniqueOrThrow({ where: { id: farm.id } })).litterSeq;
    const s = await sow({ ageDays: 700 });
    const b = await cross(s.id, 100);
    const bad = (over: Partial<{ farrowedAt: Date; bornAlive: number; stillborn: number }>, text: string | RegExp) =>
      refuses(
        () => recordFarrowing(ctx, { breedingId: b.id, farrowedAt: daysAgoDay(0), bornAlive: 5, stillborn: 0, ...over }),
        "INVALID_INPUT",
        text
      );
    await bad({ farrowedAt: daysAgoDay(100) }, "after the crossing");
    await bad({ farrowedAt: daysAgoDay(101) }, "after the crossing");
    await bad({ farrowedAt: daysAgoDay(-3) }, "future");
    await bad({ bornAlive: 0, stillborn: 0 }, "at least one");
    await bad({ bornAlive: -1 }, "whole number");
    await bad({ stillborn: 1.5 }, "whole number");
    await bad({ bornAlive: 41 }, "at most");
    assert.equal(await db.litter.count({ where: { breedingId: b.id } }), 0);
    assert.equal((await db.farm.findUniqueOrThrow({ where: { id: farm.id } })).litterSeq, seq0, "failed attempts must not use up numbers");
    assert.equal(await activeCount(s.id), 1);
    // the day after the crossing is the earliest allowed; all stillborn is a litter too
    const lit = await recordFarrowing(ctx, { breedingId: b.id, farrowedAt: daysAgoDay(99), bornAlive: 0, stillborn: 3 });
    assert.equal(lit.litter.number, seq0 + 1);
  });

  await check("farrowing returns the contract shape; sow status moves on; her pregnancy alerts are resolved", async () => {
    const s = await sow({ ageDays: 700 });
    const bo = await boar();
    const b = await cross(s.id, 118, { boarId: bo.id });
    await db.notification.create({
      data: { farmId: farm.id, pigId: s.id, type: "OVERDUE_PREGNANCY", dedupeKey: `OVERDUE_PREGNANCY:${b.id}`, message: "x", severity: "critical" },
    });
    await db.notification.create({
      data: { farmId: farm.id, pigId: s.id, type: "DUPLICATE_ID", dedupeKey: `DUP:${s.id}`, message: "other code owns this", severity: "warning" },
    });
    const r = await recordFarrowing(ctx, { breedingId: b.id, farrowedAt: daysAgoDay(2), bornAlive: 10, stillborn: 1 });
    assert.equal(typeof r.litter.id, "string");
    assert.equal(typeof r.litter.number, "number");
    assert.equal(r.litter.bornAlive, 10);
    assert.equal(r.litter.stillborn, 1);
    assert.equal(r.litter.farrowedAt.getTime(), daysAgoDay(2).getTime());
    assert.equal(r.sow.id, s.id);
    assert.equal(r.breeding.boarId, bo.id);
    assert.notEqual((await db.pig.findUniqueOrThrow({ where: { id: s.id } })).status, "PREGNANT");
    assert.equal((await db.breeding.findUniqueOrThrow({ where: { id: b.id } })).status, "FARROWED");
    const od = await db.notification.findFirstOrThrow({ where: { pigId: s.id, type: "OVERDUE_PREGNANCY" } });
    assert.ok(od.resolvedAt, "overdue alert resolved at once");
    const dup = await db.notification.findFirstOrThrow({ where: { pigId: s.id, type: "DUPLICATE_ID" } });
    assert.equal(dup.resolvedAt, null, "alerts of other types are not touched");
    // a second farrowing for the same breeding is refused
    await refuses(() => recordFarrowing(ctx, { breedingId: b.id, farrowedAt: daysAgoDay(2), bornAlive: 1, stillborn: 0 }), "INVALID_INPUT");
  });

  await check("RACE: farrowings on two DIFFERENT breedings of one farm get different numbers", async () => {
    const seqBefore = (await db.farm.findUniqueOrThrow({ where: { id: farm.id } })).litterSeq;
    const [s1, s2] = await Promise.all([sow({ ageDays: 700 }), sow({ ageDays: 700 })]);
    const [b1, b2] = [await cross(s1.id, 100), await cross(s2.id, 100)];
    const [r1, r2] = await Promise.all([
      recordFarrowing(ctx, { breedingId: b1.id, farrowedAt: daysAgoDay(1), bornAlive: 7, stillborn: 0 }),
      recordFarrowing(ctx, { breedingId: b2.id, farrowedAt: daysAgoDay(1), bornAlive: 8, stillborn: 0 }),
    ]);
    assert.notEqual(r1.litter.number, r2.litter.number);
    assert.deepEqual([r1.litter.number, r2.litter.number].sort((a, b) => a - b), [seqBefore + 1, seqBefore + 2]);
  });

  await check("RACE: two farrowings on the SAME breeding: exactly one wins, no number is wasted", async () => {
    const seqBefore = (await db.farm.findUniqueOrThrow({ where: { id: farm.id } })).litterSeq;
    const s = await sow({ ageDays: 700 });
    const b = await cross(s.id, 100);
    const results = await Promise.allSettled([
      recordFarrowing(ctx, { breedingId: b.id, farrowedAt: daysAgoDay(1), bornAlive: 7, stillborn: 0 }),
      recordFarrowing(ctx, { breedingId: b.id, farrowedAt: daysAgoDay(1), bornAlive: 9, stillborn: 0 }),
    ]);
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal(await db.litter.count({ where: { breedingId: b.id } }), 1);
    const seq = (await db.farm.findUniqueOrThrow({ where: { id: farm.id } })).litterSeq;
    assert.equal(seq, seqBefore + 1, "the loser rolled its number back");
    const numbers = (await db.litter.findMany({ where: { farmId: farm.id }, select: { number: true } })).map((l) => l.number).sort((a, b) => a - b);
    assert.deepEqual(numbers, numbers.map((_, i) => i + 1), "numbers run 1..N with no gap and no repeat");
  });

  await check("RACE: closing one pregnancy twice at once: one wins", async () => {
    const s = await sow({ ageDays: 700 });
    const b = await cross(s.id, 10);
    const results = await Promise.allSettled([closeBreeding(ctx, b.id, "FAILED"), closeBreeding(ctx, b.id, "ABORTED")]);
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    assert.notEqual((await db.pig.findUniqueOrThrow({ where: { id: s.id } })).status, "PREGNANT");
    assert.equal(await activeCount(s.id), 0);
  });

  await check("farrowing and closing need the right permission and the right farm", async () => {
    const s = await sow({ ageDays: 700 });
    const b = await cross(s.id, 10);
    const other = await makeFarm("elsewhere");
    await refuses(() => recordFarrowing(other.admin, { breedingId: b.id, farrowedAt: daysAgoDay(0), bornAlive: 5, stillborn: 0 }), "NOT_FOUND");
    await refuses(() => closeBreeding(other.admin, b.id, "FAILED"), "NOT_FOUND");
    await closeBreeding(worker, b.id, "FAILED"); // a farm worker may
  });

  // ---------------------------------------------------------------- lists
  await check("listActivePregnancies: leaves out removed, sold and dead sows; most overdue first", async () => {
    const f = await makeFarm("lists");
    const c = f.admin;
    const mk = async (tag: string, daysAgo: number) => {
      const p = await db.pig.create({ data: { farmId: f.farm.id, tagId: tag, breed: "Duroc", sex: "FEMALE", dateOfBirth: daysAgoDay(700) } });
      await db.weightRecord.create({ data: { farmId: f.farm.id, pigId: p.id, weightKg: 150, measuredAt: daysAgoDay(1) } });
      await recordCrossing(c, { sowId: p.id, crossingDate: daysAgoDay(daysAgo) });
      return p;
    };
    const soon = await mk("SOON", 100); // due in 14
    const late = await mk("LATE", 120); // 6 over
    const later = await mk("LATER", 125); // 11 over
    const today = await mk("TODAY", 114); // due today
    const removed = await mk("GONE", 90);
    const sold = await mk("SOLD", 90);
    const dead = await mk("DEAD", 90);
    await db.pig.update({ where: { id: removed.id }, data: { deletedAt: new Date() } });
    await db.pig.update({ where: { id: sold.id }, data: { soldAt: daysAgoDay(0) } });
    await db.pig.update({ where: { id: dead.id }, data: { diedAt: daysAgoDay(0) } });
    const list = await listActivePregnancies(c);
    assert.deepEqual(list.map((p) => p.sowTag), ["LATER", "LATE", "TODAY", "SOON"]);
    assert.equal(late.id, list[1].sowId);
    assert.equal(list[0].overdueDays, 11);
    assert.equal(list[0].isOverdue, true);
    assert.equal(list[2].daysRemaining, 0);
    void soon; void later; void today;
  });

  await check("gestationDays setting moves the expected farrowing date and the overdue boundary", async () => {
    const f = await makeFarm("gest");
    const p = await db.pig.create({ data: { farmId: f.farm.id, tagId: "G1", breed: "Duroc", sex: "FEMALE", dateOfBirth: daysAgoDay(700) } });
    await db.weightRecord.create({ data: { farmId: f.farm.id, pigId: p.id, weightKg: 150, measuredAt: daysAgoDay(1) } });
    await recordCrossing(f.admin, { sowId: p.id, crossingDate: daysAgoDay(118) });
    let row = (await listActivePregnancies(f.admin))[0];
    assert.equal(row.gestationDays, 114);
    assert.equal(row.expectedFarrowingDate.slice(0, 10), addDay(daysAgoDay(118), 114).toISOString().slice(0, 10));
    assert.equal(row.isOverdue, true); // 4 days over, grace 3
    assert.equal(row.overdueDays, 4);
    await updateSettings(f.admin, { gestationDays: 120 });
    row = (await listActivePregnancies(f.admin))[0];
    assert.equal(row.gestationDays, 120);
    assert.equal(row.expectedFarrowingDate.slice(0, 10), addDay(daysAgoDay(118), 120).toISOString().slice(0, 10));
    assert.equal(row.isOverdue, false);
    assert.equal(row.daysRemaining, 2);
    // a new crossing's audit summary shows the due date from the setting
    const q = await db.pig.create({ data: { farmId: f.farm.id, tagId: "G2", breed: "Duroc", sex: "FEMALE", dateOfBirth: daysAgoDay(700) } });
    await db.weightRecord.create({ data: { farmId: f.farm.id, pigId: q.id, weightKg: 150, measuredAt: daysAgoDay(1) } });
    await recordCrossing(f.admin, { sowId: q.id, crossingDate: daysAgoDay(10) });
    const audit = await db.auditLog.findFirstOrThrow({ where: { entityId: q.id, action: "BREEDING" } });
    assert.ok(audit.summary.includes(`due ${addDay(daysAgoDay(10), 120).toISOString().slice(0, 10)}`), audit.summary);
  });

  await check("settings: gestation range is enforced and a failed update changes nothing", async () => {
    const f = await makeFarm("setrange");
    for (const bad of [99, 131, 114.5, 0]) await refuses(() => updateSettings(f.admin, { gestationDays: bad }), "INVALID_INPUT", "Gestation");
    await refuses(() => updateSettings(f.admin, { marketMinWeightKg: 90, gestationDays: 5 }), "INVALID_INPUT");
    assert.equal((await getSettings(f.farm.id)).marketMinWeightKg, 100, "nothing was saved");
    await updateSettings(f.admin, { gestationDays: 100 });
    await updateSettings(f.admin, { gestationDays: 130 });
    assert.equal((await getSettings(f.farm.id)).gestationDays, 130);
    await assert.rejects(() => updateSettings(f.worker, { gestationDays: 115 }), /permitted/);
  });

  await check("settings: a malformed, null, zero or out-of-range stored value falls back to the default", async () => {
    const f = await makeFarm("setbad");
    for (const raw of ["null", "not json", "0", '"abc"', "[]", "{}", "-5", "7", "500", '""', "true", "114.5"]) {
      await db.setting.upsert({
        where: { farmId_key: { farmId: f.farm.id, key: "gestation.days" } },
        create: { farmId: f.farm.id, key: "gestation.days", value: raw },
        update: { value: raw },
      });
      assert.equal((await getSettings(f.farm.id)).gestationDays, 114, `stored ${raw}`);
    }
    await db.setting.update({ where: { farmId_key: { farmId: f.farm.id, key: "gestation.days" } }, data: { value: '"118"' } });
    assert.equal((await getSettings(f.farm.id)).gestationDays, 118, "a numeric string is accepted");
    await db.setting.upsert({
      where: { farmId_key: { farmId: f.farm.id, key: "market.minWeightKg" } },
      create: { farmId: f.farm.id, key: "market.minWeightKg", value: "null" },
      update: { value: "null" },
    });
    assert.equal((await getSettings(f.farm.id)).marketMinWeightKg, 100, "other settings too: never 0");
  });

  // ---------------------------------------------------------------- recent litters and export
  await check("listRecentLitters returns the number and its label", async () => {
    const list = await listRecentLitters(ctx, 50);
    assert.ok(list.length >= 3);
    for (const l of list) assert.match(l.numberLabel, /^L-\d{4}$/);
    assert.equal(list[0].numberLabel, `L-${String(list[0].number).padStart(4, "0")}`);
    const sorted = [...list].sort((a, b) => b.farrowedAt.localeCompare(a.farrowedAt) || b.number - a.number);
    assert.deepEqual(list.map((l) => l.id), sorted.map((l) => l.id));
  });

  await check("export: LITTER rows carry boar tag, litter number and farrowedAt; PREGNANCY rows leave them empty", async () => {
    const f = await makeFarm("export");
    const mkp = async (tag: string, sex: "MALE" | "FEMALE") => {
      const p = await db.pig.create({ data: { farmId: f.farm.id, tagId: tag, breed: "Duroc", sex, dateOfBirth: daysAgoDay(700), castrated: sex === "MALE" ? false : null } });
      if (sex === "FEMALE") await db.weightRecord.create({ data: { farmId: f.farm.id, pigId: p.id, weightKg: 150, measuredAt: daysAgoDay(1) } });
      return p;
    };
    const [s1, s2, bo] = [await mkp("=EXP1", "FEMALE"), await mkp("EXP2", "FEMALE"), await mkp("BOAR9", "MALE")];
    const b1 = await recordCrossing(f.admin, { sowId: s1.id, boarId: bo.id, crossingDate: daysAgoDay(110) });
    await recordFarrowing(f.admin, { breedingId: b1.id, farrowedAt: daysAgoDay(1), bornAlive: 6, stillborn: 1 });
    await recordCrossing(f.admin, { sowId: s2.id, crossingDate: daysAgoDay(20) });
    const rows = await exportBreedings(f.admin);
    for (const r of rows) assert.deepEqual(Object.keys(r), [...BREEDING_EXPORT_COLUMNS]);
    const litter = rows.find((r) => r.type === "LITTER")!;
    assert.equal(litter.litterNumber, "L-0001");
    assert.equal(litter.boarTag, "BOAR9");
    assert.equal(litter.farrowedAt, daysAgoDay(1).toISOString().slice(0, 10));
    assert.equal(litter.expectedFarrowingDate, "");
    assert.equal(litter.crossingDate, daysAgoDay(110).toISOString().slice(0, 10));
    assert.equal(litter.bornAlive, 6);
    const preg = rows.find((r) => r.type === "PREGNANCY")!;
    assert.equal(preg.litterNumber, "");
    assert.equal(preg.farrowedAt, "");
    assert.equal(preg.sowTag, "EXP2");
    assert.equal(preg.expectedFarrowingDate, addDay(daysAgoDay(20), 114).toISOString().slice(0, 10));
    // the same options as the route: a tag starting with = is exported as text
    const csv = Papa.unparse(rows, { escapeFormulae: true, columns: [...BREEDING_EXPORT_COLUMNS] });
    assert.ok(csv.includes("'=EXP1"), "formula cell escaped");
    assert.ok(!/(^|,)=EXP1/m.test(csv));
  });

  await check("export: not truncated at 1000 litters", async () => {
    const f = await makeFarm("bigexport");
    const p = await db.pig.create({ data: { farmId: f.farm.id, tagId: "BIG", breed: "Duroc", sex: "FEMALE", dateOfBirth: daysAgoDay(900) } });
    const total = 1005;
    await db.breeding.createMany({
      data: Array.from({ length: total }, (_, i) => ({ id: `bg${f.farm.id}${i}`, farmId: f.farm.id, sowId: p.id, crossingDate: daysAgoDay(1000 + i), status: "FARROWED" })),
    });
    await db.litter.createMany({
      data: Array.from({ length: total }, (_, i) => ({ farmId: f.farm.id, number: i + 1, breedingId: `bg${f.farm.id}${i}`, farrowedAt: daysAgoDay(900 + i), bornAlive: 8, stillborn: 0 })),
    });
    const rows = await exportBreedings(f.admin);
    assert.equal(rows.filter((r) => r.type === "LITTER").length, total);
  });

  // ---------------------------------------------------------------- reconcile (alerts)
  await check("reconcile: one overdue alert per breeding, refreshed in place; read and dismissed stay that way", async () => {
    const f = await makeFarm("recon1");
    const p = await db.pig.create({ data: { farmId: f.farm.id, tagId: "OD1", breed: "Duroc", sex: "FEMALE", dateOfBirth: daysAgoDay(700) } });
    await db.weightRecord.create({ data: { farmId: f.farm.id, pigId: p.id, weightKg: 150, measuredAt: daysAgoDay(1) } });
    const b = await recordCrossing(f.admin, { sowId: p.id, crossingDate: daysAgoDay(120) });
    // yesterday's per-day alert, as the old code made them
    await db.notification.create({
      data: { farmId: f.farm.id, pigId: p.id, type: "OVERDUE_PREGNANCY", severity: "critical", message: "old", dedupeKey: `OVERDUE_PREGNANCY:${p.id}:2020-01-01` },
    });
    await reconcileFarm(f.farm.id);
    await reconcileFarm(f.farm.id);
    const overdue = () => db.notification.findMany({ where: { farmId: f.farm.id, type: "OVERDUE_PREGNANCY" }, orderBy: { createdAt: "asc" } });
    let rows = await overdue();
    const open = rows.filter((r) => !r.resolvedAt);
    assert.equal(open.length, 1, "exactly one open overdue alert");
    assert.equal(open[0].dedupeKey, `OVERDUE_PREGNANCY:${b.id}`);
    assert.match(open[0].message, /overdue by 6 days/);
    assert.ok(rows.find((r) => r.message === "old")?.resolvedAt, "the old per-day alert is resolved");

    // the day count moves: same row, new message
    await db.breeding.update({ where: { id: b.id }, data: { crossingDate: daysAgoDay(125) } });
    await reconcileFarm(f.farm.id);
    rows = (await overdue()).filter((r) => !r.resolvedAt);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].id, open[0].id);
    assert.match(rows[0].message, /overdue by 11 days/);

    // read but unresolved: not raised again
    await markRead(f.admin, rows[0].id);
    await reconcileFarm(f.farm.id);
    const afterRead = (await overdue()).filter((r) => !r.resolvedAt);
    assert.equal(afterRead.length, 1);
    assert.ok(afterRead[0].readAt);
    assert.equal(afterRead[0].id, open[0].id);

    // dismissed: stays dismissed, nothing new opens for this breeding
    await dismiss(f.admin, rows[0].id);
    await reconcileFarm(f.farm.id);
    assert.equal((await overdue()).filter((r) => !r.resolvedAt).length, 0);
    assert.equal((await overdue()).filter((r) => r.dedupeKey === `OVERDUE_PREGNANCY:${b.id}`).length, 1);
  });

  await check("reconcile RESOLVES alerts that no longer hold: farrowed, closed, sold, died, removed", async () => {
    const f = await makeFarm("recon2");
    const mk = async (tag: string) => {
      const p = await db.pig.create({ data: { farmId: f.farm.id, tagId: tag, breed: "Duroc", sex: "FEMALE", dateOfBirth: daysAgoDay(700) } });
      await db.weightRecord.create({ data: { farmId: f.farm.id, pigId: p.id, weightKg: 150, measuredAt: daysAgoDay(1) } });
      const b = await recordCrossing(f.admin, { sowId: p.id, crossingDate: daysAgoDay(120) });
      return { p, b };
    };
    const farrow = await mk("FARROW");
    const closed = await mk("CLOSED");
    const sold = await mk("SOLDX");
    const died = await mk("DIEDX");
    const removed = await mk("REMOVEDX");
    const keeps = await mk("KEEPS");
    await reconcileFarm(f.farm.id);
    const openFor = (id: string) => db.notification.count({ where: { pigId: id, type: "OVERDUE_PREGNANCY", resolvedAt: null } });
    for (const x of [farrow, closed, sold, died, removed, keeps]) assert.equal(await openFor(x.p.id), 1, x.p.tagId ?? "");

    // each ending is made behind the service's back, so only reconcile can notice
    await db.litter.create({ data: { farmId: f.farm.id, number: 900, breedingId: farrow.b.id, farrowedAt: daysAgoDay(1), bornAlive: 5, stillborn: 0 } });
    await db.breeding.update({ where: { id: farrow.b.id }, data: { status: "FARROWED" } });
    await db.breeding.update({ where: { id: closed.b.id }, data: { status: "FAILED" } });
    await db.pig.update({ where: { id: sold.p.id }, data: { soldAt: daysAgoDay(0), status: "SOLD" } });
    await db.pig.update({ where: { id: died.p.id }, data: { diedAt: daysAgoDay(0), status: "DEAD" } });
    await db.pig.update({ where: { id: removed.p.id }, data: { deletedAt: new Date() } });
    await reconcileFarm(f.farm.id);
    for (const x of [farrow, closed, sold, died, removed]) assert.equal(await openFor(x.p.id), 0, `${x.p.tagId} resolved`);
    assert.equal(await openFor(keeps.p.id), 1, "a pregnancy that is still overdue keeps its alert");
    const listed = await listNotifications(f.admin);
    assert.ok(listed.every((n) => n.pigTag === "KEEPS" || n.pigTag === null || !["FARROW", "CLOSED", "SOLDX", "DIEDX", "REMOVEDX"].includes(n.pigTag) || n.type !== "OVERDUE_PREGNANCY"));
  });

  await check("reconcile: stale-weight and market alerts resolve when no longer true; other types are left alone", async () => {
    const f = await makeFarm("recon3");
    const p = await db.pig.create({ data: { farmId: f.farm.id, tagId: "STALE", breed: "Duroc", sex: "MALE", dateOfBirth: daysAgoDay(200), castrated: false } });
    await db.weightRecord.create({ data: { farmId: f.farm.id, pigId: p.id, weightKg: 110, measuredAt: daysAgoDay(60) } });
    const dup = await db.notification.create({
      data: { farmId: f.farm.id, pigId: p.id, type: "DUPLICATE_ID", severity: "warning", message: "dup", dedupeKey: "DUP:1" },
    });
    await reconcileFarm(f.farm.id);
    const open = async (type: string) => db.notification.findMany({ where: { pigId: p.id, type, resolvedAt: null } });
    const stale = await open("STALE_WEIGHT");
    assert.equal(stale.length, 1);
    assert.match(stale[0].dedupeKey, /^STALE_WEIGHT:.+:\d{4}-W\d{2}$/, "weekly (ISO week) key");
    assert.equal((await open("MARKET_READY")).length, 1);
    // weigh him lighter, today: stale gone, no longer market weight
    await db.weightRecord.create({ data: { farmId: f.farm.id, pigId: p.id, weightKg: 80, measuredAt: daysAgoDay(0) } });
    await reconcileFarm(f.farm.id);
    assert.equal((await open("STALE_WEIGHT")).length, 0);
    assert.equal((await open("MARKET_READY")).length, 0);
    assert.equal((await db.notification.findUniqueOrThrow({ where: { id: dup.id } })).resolvedAt, null, "DUPLICATE_ID untouched");
  });

  await check("reconcile: an eligible, market-weight sow is READY_FOR_CROSSING with BREEDING_READY only", async () => {
    const f = await makeFarm("recon4");
    const p = await db.pig.create({ data: { farmId: f.farm.id, tagId: "SOWR", breed: "Duroc", sex: "FEMALE", dateOfBirth: daysAgoDay(300) } });
    await db.weightRecord.create({ data: { farmId: f.farm.id, pigId: p.id, weightKg: 130, measuredAt: daysAgoDay(0) } });
    await reconcileFarm(f.farm.id);
    assert.equal((await db.pig.findUniqueOrThrow({ where: { id: p.id } })).status, "READY_FOR_CROSSING");
    const types = (await db.notification.findMany({ where: { pigId: p.id, resolvedAt: null } })).map((n) => n.type);
    assert.ok(types.includes("BREEDING_READY"));
    assert.ok(!types.includes("MARKET_READY"));
  });

  // ---------------------------------------------------------------- inactive pigs, alerts when a sow leaves
  await check("INACTIVE is a hard block for the sow and the boar (set her active first); no breeding is left behind", async () => {
    const s = await sow();
    await bulkUpdateStatus(ctx, [s.id], "INACTIVE");
    assert.equal((await db.pig.findUniqueOrThrow({ where: { id: s.id } })).status, "INACTIVE");
    const e = await refuses(() => cross(s.id, 3, { eligibilityOverrideReason: "a person typed this", overrideReason: "and this" }), "INVALID_INPUT", "is inactive: set her active before crossing");
    assert.ok(e.message.startsWith(s.tagId!));
    assert.equal(await db.breeding.count({ where: { sowId: s.id } }), 0);
    const b = await boar();
    await db.pig.update({ where: { id: b.id }, data: { status: "INACTIVE" } });
    const ok = await sow();
    await refuses(() => cross(ok.id, 3, { boarId: b.id }), "INVALID_INPUT", "is inactive: set him active before crossing");
    assert.equal(await db.breeding.count({ where: { sowId: ok.id } }), 0);
    // set her active again (status is recomputed from her facts) and the crossing goes through
    await updatePig(ctx, s.id, { status: "HEALTHY" });
    await cross(s.id, 3);
    assert.equal((await db.pig.findUniqueOrThrow({ where: { id: s.id } })).status, "PREGNANT");
  });

  await check("RACE: crossing while the sow is set inactive: never an ACTIVE breeding on an inactive sow", async () => {
    for (let round = 0; round < 8; round++) {
      const s = await sow();
      await Promise.allSettled([cross(s.id, 3), bulkUpdateStatus(ctx, [s.id], "INACTIVE")]);
      const row = await db.pig.findUniqueOrThrow({ where: { id: s.id } });
      assert.equal(row.status, "INACTIVE", `round ${round}`);
      assert.equal(await activeCount(s.id), 0, `round ${round}: an inactive sow carries no active pregnancy`);
    }
  });

  await check("an INACTIVE sow that somehow has an ACTIVE breeding can still farrow or have it closed (not stranded)", async () => {
    const s = await sow();
    const b = await db.breeding.create({ data: { farmId: farm.id, sowId: s.id, crossingDate: daysAgoDay(120) } });
    await db.pig.update({ where: { id: s.id }, data: { status: "INACTIVE" } });
    const r = await recordFarrowing(ctx, { breedingId: b.id, farrowedAt: daysAgoDay(1), bornAlive: 9, stillborn: 0 });
    assert.equal(r.litter.bornAlive, 9);
    assert.equal((await db.breeding.findUniqueOrThrow({ where: { id: b.id } })).status, "FARROWED");
    assert.equal((await db.pig.findUniqueOrThrow({ where: { id: s.id } })).status, "INACTIVE", "she stays inactive");
    const s2 = await sow();
    const b2 = await db.breeding.create({ data: { farmId: farm.id, sowId: s2.id, crossingDate: daysAgoDay(120) } });
    await db.pig.update({ where: { id: s2.id }, data: { status: "INACTIVE" } });
    await closeBreeding(ctx, b2.id, "ABORTED");
    assert.equal((await db.breeding.findUniqueOrThrow({ where: { id: b2.id } })).status, "ABORTED");
  });

  await check("a sow that leaves (sold, dead, removed, inactive) has her pregnancy alerts resolved at once, not at the next reconcile", async () => {
    const f = await makeFarm("leaves");
    const mk = async (tag: string) => {
      const p = await db.pig.create({ data: { farmId: f.farm.id, tagId: tag, breed: "Duroc", sex: "FEMALE", dateOfBirth: daysAgoDay(700) } });
      await db.weightRecord.create({ data: { farmId: f.farm.id, pigId: p.id, weightKg: 150, measuredAt: daysAgoDay(1) } });
      await recordCrossing(f.admin, { sowId: p.id, crossingDate: daysAgoDay(120) }); // overdue
      return p;
    };
    const [a, b, c, d, keep] = [await mk("LV-SOLD"), await mk("LV-DEAD"), await mk("LV-GONE"), await mk("LV-INACT"), await mk("LV-KEEP")];
    await reconcileFarm(f.farm.id);
    const open = (id: string) => db.notification.count({ where: { pigId: id, type: "OVERDUE_PREGNANCY", resolvedAt: null } });
    for (const p of [a, b, c, d, keep]) assert.equal(await open(p.id), 1, p.tagId!);
    await markSold(f.admin, a.id, daysAgoDay(0));
    await markDead(f.admin, b.id, daysAgoDay(0));
    await deletePig(f.admin, c.id);
    await bulkUpdateStatus(f.admin, [d.id], "INACTIVE");
    for (const p of [a, b, c, d]) assert.equal(await open(p.id), 0, `${p.tagId} resolved without a reconcile`);
    assert.equal(await open(keep.id), 1, "other sows keep theirs");
  });

  await check("notification actions only touch the caller's farm", async () => {
    const f = await makeFarm("recon5");
    const g = await makeFarm("recon5b");
    const n = await db.notification.create({ data: { farmId: f.farm.id, type: "STALE_WEIGHT", severity: "warning", message: "m", dedupeKey: "k1" } });
    await dismiss(g.admin, n.id);
    await markRead(g.admin, n.id);
    const row = await db.notification.findUniqueOrThrow({ where: { id: n.id } });
    assert.equal(row.resolvedAt, null);
    assert.equal(row.readAt, null);
  });

  summary();
  await db.$disconnect();
}

main().catch(async (e) => {
  console.error(e);
  await db.$disconnect();
  process.exit(1);
});
