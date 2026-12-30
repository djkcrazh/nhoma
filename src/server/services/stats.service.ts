import { db } from "@/server/db";
import { Ctx } from "@/server/auth/auth";
import { assertCan } from "@/server/auth/permissions";
import { getSettings } from "./settings.service";
import { ageDays } from "@/lib/domain/compute";
import { LATEST_WEIGHT_ORDER } from "./pig.service";

// ONE DEFINITION of "alive on the farm" (the dashboard's Total pigs card, the sparkline, the
// herd-size chart, the sidebar badge, the breed/weight/age charts all use it):
//   a pig is alive when it is NOT removed, NOT sold, NOT dead and NOT inactive.
// INACTIVE pigs stay on the farm record but are not active stock (the Pigs list hides them by
// default too), so they are not counted. We do not store WHEN a pig went inactive, so for the
// month-by-month charts an inactive pig is treated as not on the farm in every month. That
// understates past months slightly if pigs were set inactive recently; it is the one case the
// history cannot know. The LAST point of the herd series is computed with exactly the card's
// filter (isAliveNow), so the card and the chart always agree.
const ALIVE_STATUS = { notIn: ["SOLD", "DEAD", "INACTIVE"] };
const ALIVE_NOW = { deletedAt: null, soldAt: null, diedAt: null, status: ALIVE_STATUS } as const;

const isAliveNow = (p: { soldAt: Date | null; diedAt: Date | null; status: string }) =>
  !p.soldAt && !p.diedAt && !["SOLD", "DEAD", "INACTIVE"].includes(p.status);

const utcMonthKey = (d: Date) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;

/** Cheap counts for the sidebar badges. No permission gate: counts only, and
 *  the layout already requires a signed-in user for the farm. */
export async function navCounts(farmId: string) {
  const [pigs, pregnant] = await Promise.all([
    db.pig.count({ where: { farmId, ...ALIVE_NOW } }),
    db.pig.count({ where: { farmId, deletedAt: null, status: { in: ["PREGNANT", "READY_TO_FARROW"] } } }),
  ]);
  return { pigs, pregnant };
}

export async function dashboardStats(ctx: Ctx) {
  assertCan(ctx.role, "analytics:view");
  const settings = await getSettings(ctx.farmId);
  const farmId = ctx.farmId;
  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

  const [
    total, males, females, piglets, pregnant, readyToFarrow,
    readyForCrossing, readyForMarket, newThisMonth, openPigs,
  ] = await Promise.all([
    db.pig.count({ where: { farmId, ...ALIVE_NOW } }),
    db.pig.count({ where: { farmId, ...ALIVE_NOW, sex: "MALE" } }),
    db.pig.count({ where: { farmId, ...ALIVE_NOW, sex: "FEMALE" } }),
    db.pig.count({ where: { farmId, deletedAt: null, status: "PIGLET" } }),
    db.pig.count({ where: { farmId, deletedAt: null, status: { in: ["PREGNANT", "READY_TO_FARROW"] } } }),
    db.pig.count({ where: { farmId, deletedAt: null, status: "READY_TO_FARROW" } }),
    db.pig.count({ where: { farmId, deletedAt: null, status: "READY_FOR_CROSSING" } }),
    db.pig.count({ where: { farmId, deletedAt: null, status: "READY_FOR_MARKET" } }),
    db.pig.count({ where: { farmId, ...ALIVE_NOW, createdAt: { gte: monthStart } } }),
    db.pig.findMany({
      where: { farmId, ...ALIVE_NOW },
      select: { dateOfBirth: true, weightRecords: { orderBy: LATEST_WEIGHT_ORDER, take: 1, select: { weightKg: true } } },
    }),
  ]);

  const weights = openPigs
    .map((p) => p.weightRecords[0]?.weightKg)
    .filter((w): w is number => w != null);
  const avgWeight = weights.length
    ? weights.reduce((a, b) => a + b, 0) / weights.length
    : null;
  const ages = openPigs.map((p) => ageDays(p.dateOfBirth));
  const avgAgeDays = ages.length ? ages.reduce((a, b) => a + b, 0) / ages.length : null;

  return {
    total,
    males,
    females,
    piglets,
    adults: total - piglets,
    pregnant,
    readyToFarrow,
    readyForCrossing,
    readyForMarket,
    newThisMonth,
    avgWeightKg: avgWeight,
    avgAgeDays,
    settings,
  };
}

/**
 * All the analytics. Months are UTC calendar months (the same days the app stores).
 *   herdSize / growth: pigs alive at each month end (see the definition at the top). `growth` is
 *   the same series as `herdSize` (kept under both names for the dashboard sparkline and exports):
 *   a pig that is sold or dies is no longer counted, so a sale never shows up as growth.
 *   breedingSuccessRate: farrowed / (farrowed + failed + aborted), where a failed or aborted
 *   breeding is NOT counted when it was closed because its sow left (sold, died or removed):
 *   a closure on or after the sow's exit day. Those are reported as `breedingCounts.closedWithSow`.
 *   (A sow set to inactive cannot be told apart: no date is stored, so that closure still counts as failed.)
 */
export async function analyticsData(ctx: Ctx) {
  assertCan(ctx.role, "analytics:view");
  const farmId = ctx.farmId;
  const settings = await getSettings(ctx.farmId);
  const pigs = await db.pig.findMany({
    where: { farmId, deletedAt: null },
    select: {
      breed: true, sex: true, status: true, dateOfBirth: true, createdAt: true,
      soldAt: true, diedAt: true,
      weightRecords: { orderBy: LATEST_WEIGHT_ORDER, take: 1, select: { weightKg: true } },
    },
  });
  const open = pigs.filter(isAliveNow);

  // Breed distribution
  const breedMap = new Map<string, number>();
  for (const p of open) breedMap.set(p.breed, (breedMap.get(p.breed) ?? 0) + 1);
  const breedDistribution = [...breedMap].map(([breed, count]) => ({ breed, count }))
    .sort((a, b) => b.count - a.count);

  // Weight buckets (10 kg)
  const weightBuckets = new Map<number, number>();
  for (const p of open) {
    const w = p.weightRecords[0]?.weightKg;
    if (w == null) continue;
    const bucket = Math.floor(w / 10) * 10;
    weightBuckets.set(bucket, (weightBuckets.get(bucket) ?? 0) + 1);
  }
  const weightDistribution = [...weightBuckets]
    .sort((a, b) => a[0] - b[0])
    .map(([from, count]) => ({ range: `${from}–${from + 10}`, count }));

  // Age buckets (months)
  const ageBuckets = new Map<string, number>();
  const ageOrder = ["<2mo", "2–6mo", "6–12mo", "1–2y", "2y+"];
  for (const p of open) {
    const d = ageDays(p.dateOfBirth);
    const label = d < 60 ? "<2mo" : d < 180 ? "2–6mo" : d < 365 ? "6–12mo" : d < 730 ? "1–2y" : "2y+";
    ageBuckets.set(label, (ageBuckets.get(label) ?? 0) + 1);
  }
  const ageDistribution = ageOrder.map((range) => ({ range, count: ageBuckets.get(range) ?? 0 }));

  // Last 12 UTC calendar months, oldest first
  const now = new Date();
  const months: { key: string; label: string; end: Date }[] = [];
  for (let i = 11; i >= 0; i--) {
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    months.push({
      key: utcMonthKey(start),
      label: start.toLocaleString("en", { month: "short", timeZone: "UTC" }),
      end: new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1) - 1), // last ms of the month
    });
  }
  const monthKey = utcMonthKey;
  const births = months.map((m) => ({
    month: m.label,
    count: pigs.filter((p) => monthKey(p.dateOfBirth) === m.key).length,
  }));

  // Herd size at each month end: born by then and not yet sold or dead (see the top of the file).
  // Uses date of birth (not createdAt) so a herd imported later still shows its real history.
  // The LAST month is the card's own filter, so the card and the chart can never disagree.
  const herdSize = months.map((m, i) => {
    if (i === months.length - 1) return { month: m.label, count: pigs.filter(isAliveNow).length };
    const alive = (p: (typeof pigs)[number]) =>
      p.status !== "INACTIVE" && // an inactive pig is not on the farm in any month (no inactive date is stored)
      p.dateOfBirth <= m.end && !(p.soldAt && p.soldAt <= m.end) && !(p.diedAt && p.diedAt <= m.end);
    return { month: m.label, count: pigs.filter(alive).length };
  });
  const growth = herdSize.map((h) => ({ ...h }));
  const sold = months.map((m) => ({
    month: m.label,
    count: pigs.filter((p) => p.soldAt && monthKey(p.soldAt) === m.key).length,
  }));

  // Average weight over time from all weight records of live (not removed) pigs (monthly mean)
  const allWeights = await db.weightRecord.findMany({
    where: { farmId, pig: { deletedAt: null } },
    select: { weightKg: true, measuredAt: true },
  });
  const weightByMonth = new Map<string, number[]>();
  for (const w of allWeights) {
    const k = monthKey(w.measuredAt);
    if (!weightByMonth.has(k)) weightByMonth.set(k, []);
    weightByMonth.get(k)!.push(w.weightKg);
  }
  const avgWeightOverTime = months.map((m) => {
    const arr = weightByMonth.get(m.key) ?? [];
    return {
      month: m.label,
      avg: arr.length ? +(arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(1) : null,
    };
  });

  // Breeding success rate (see the note above on breedings closed because the sow left)
  const breedings = await db.breeding.findMany({
    where: { farmId },
    select: {
      status: true,
      updatedAt: true,
      sow: { select: { soldAt: true, diedAt: true, deletedAt: true } },
    },
  });
  let active = 0, farrowed = 0, failed = 0, closedWithSow = 0;
  for (const b of breedings) {
    if (b.status === "ACTIVE") {
      if (!b.sow.deletedAt) active++;
    } else if (b.status === "FARROWED") farrowed++;
    else {
      const exitAt = b.sow.soldAt ?? b.sow.diedAt ?? b.sow.deletedAt;
      if (exitAt && b.updatedAt >= exitAt) closedWithSow++;
      else failed++;
    }
  }
  const totalClosed = farrowed + failed;
  const breedingSuccessRate = totalClosed ? Math.round((farrowed / totalClosed) * 100) : null;

  const genderRatio = {
    male: open.filter((p) => p.sex === "MALE").length,
    female: open.filter((p) => p.sex === "FEMALE").length,
  };

  const marketReadyCount = open.filter((p) => p.status === "READY_FOR_MARKET").length;

  return {
    breedDistribution,
    weightDistribution,
    ageDistribution,
    births,
    growth,
    herdSize,
    sold,
    avgWeightOverTime,
    breedingSuccessRate,
    breedingCounts: { active, farrowed, failed, closedWithSow },
    genderRatio,
    marketReadyCount,
    totalOpen: open.length,
    settings,
  };
}

export async function exportAnalyticsSummary(ctx: Ctx) {
  assertCan(ctx.role, "data:export");
  const data = await analyticsData(ctx);
  const rows: { metric: string; label: string; value: string | number }[] = [];
  for (const b of data.breedDistribution) rows.push({ metric: "Breed distribution", label: b.breed, value: b.count });
  for (const w of data.weightDistribution) rows.push({ metric: "Weight distribution (kg)", label: w.range, value: w.count });
  for (const a of data.ageDistribution) rows.push({ metric: "Age distribution", label: a.range, value: a.count });
  for (const m of data.births) rows.push({ metric: "Monthly births", label: m.month, value: m.count });
  for (const h of data.herdSize) rows.push({ metric: "Herd size", label: h.month, value: h.count });
  for (const m of data.sold) rows.push({ metric: "Pigs sold", label: m.month, value: m.count });
  for (const a of data.avgWeightOverTime) rows.push({ metric: "Avg weight over time (kg)", label: a.month, value: a.avg ?? "" });
  rows.push({ metric: "Gender ratio", label: "Male", value: data.genderRatio.male });
  rows.push({ metric: "Gender ratio", label: "Female", value: data.genderRatio.female });
  rows.push({ metric: "Breeding outcomes", label: "Active", value: data.breedingCounts.active });
  rows.push({ metric: "Breeding outcomes", label: "Farrowed", value: data.breedingCounts.farrowed });
  rows.push({ metric: "Breeding outcomes", label: "Failed", value: data.breedingCounts.failed });
  rows.push({ metric: "Breeding outcomes", label: "Closed because the sow left", value: data.breedingCounts.closedWithSow });
  rows.push({ metric: "Summary", label: "Breeding success rate (%)", value: data.breedingSuccessRate ?? "" });
  rows.push({ metric: "Summary", label: "Market ready count", value: data.marketReadyCount });
  rows.push({ metric: "Summary", label: "Total open herd", value: data.totalOpen });
  return rows;
}
