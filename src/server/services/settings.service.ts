import { db } from "@/server/db";
import { DEFAULT_SETTINGS, FarmSettings, GESTATION_DAYS_MAX, GESTATION_DAYS_MIN } from "@/lib/domain/types";
import { Ctx } from "@/server/auth/auth";
import { assertCan } from "@/server/auth/permissions";
import { logAudit } from "./audit.service";
import { ServiceError } from "./pig.service"; // only used inside functions, so the import cycle is harmless

const KEY_MAP: Record<keyof FarmSettings, string> = {
  marketMinWeightKg: "market.minWeightKg",
  marketMinAgeDays: "market.minAgeDays",
  breedingMinAgeDaysFemale: "breeding.minAgeDaysFemale",
  breedingMinWeightKgFemale: "breeding.minWeightKgFemale",
  gestationDays: "gestation.days",
  pigletMaxAgeDays: "piglet.maxAgeDays",
  staleWeightDays: "alerts.staleWeightDays",
  overdueGraceDays: "alerts.overdueGraceDays",
};

/**
 * One stored value, or null when it cannot be used. A stored value is JSON text; it may be
 * malformed, "null", a string, zero or out of range (hand-edited, or from an older version).
 * It must never throw and never turn into 0: the caller falls back to the default.
 */
export function parseStoredSetting(field: keyof FarmSettings, raw: string): number | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value === "string" && value.trim() !== "") value = Number(value);
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  if (field === "gestationDays")
    return Number.isInteger(value) && value >= GESTATION_DAYS_MIN && value <= GESTATION_DAYS_MAX ? value : null;
  if (field === "overdueGraceDays") return value >= 0 ? value : null;
  return value > 0 ? value : null;
}

export async function getSettings(farmId: string): Promise<FarmSettings> {
  const rows = await db.setting.findMany({ where: { farmId } });
  const byKey = new Map(rows.map((r) => [r.key, r.value]));
  const result = { ...DEFAULT_SETTINGS };
  for (const [field, key] of Object.entries(KEY_MAP) as [keyof FarmSettings, string][]) {
    const raw = byKey.get(key);
    if (raw === undefined) continue;
    const parsed = parseStoredSetting(field, raw);
    if (parsed !== null) result[field] = parsed;
  }
  return result;
}

export async function updateSettings(ctx: Ctx, input: Partial<FarmSettings>) {
  assertCan(ctx.role, "settings:manage");
  for (const [field, value] of Object.entries(input) as [keyof FarmSettings, number | undefined][]) {
    if (value !== undefined && KEY_MAP[field] && parseStoredSetting(field, JSON.stringify(value)) === null)
      throw new ServiceError(
        "INVALID_INPUT",
        field === "gestationDays"
          ? `Gestation must be a whole number of days from ${GESTATION_DAYS_MIN} to ${GESTATION_DAYS_MAX}`
          : `Invalid value for ${field}`
      );
  }
  const before = await getSettings(ctx.farmId);
  const entries = (Object.entries(input) as [keyof FarmSettings, number][]).filter(
    ([field, value]) => KEY_MAP[field] && value !== undefined
  );
  // All or nothing: a failure half way must not leave some thresholds changed and others not.
  await db.$transaction(
    entries.map(([field, value]) =>
      db.setting.upsert({
        where: { farmId_key: { farmId: ctx.farmId, key: KEY_MAP[field] } },
        create: { farmId: ctx.farmId, key: KEY_MAP[field], value: JSON.stringify(value) },
        update: { value: JSON.stringify(value) },
      })
    )
  );
  const after = await getSettings(ctx.farmId);
  await logAudit(ctx, {
    action: "UPDATE",
    entityType: "Settings",
    entityId: ctx.farmId,
    summary: "Updated farm thresholds",
    before,
    after,
  });
  return after;
}
