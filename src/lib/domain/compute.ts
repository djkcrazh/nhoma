import { DomainPig, FarmSettings, PigStatus } from "./types";

const DAY_MS = 86_400_000;

export function ageDays(dob: Date, now: Date = new Date()): number {
  return Math.max(0, Math.floor((now.getTime() - dob.getTime()) / DAY_MS));
}

/** Human age label: "3w", "7mo 2w", "2y 3mo". */
export function ageLabel(dob: Date, now: Date = new Date()): string {
  const days = ageDays(dob, now);
  if (days < 7) return `${days}d`;
  if (days < 60) {
    const w = Math.floor(days / 7);
    const d = days % 7;
    return d > 0 ? `${w}w ${d}d` : `${w}w`;
  }
  if (days < 365) {
    const mo = Math.floor(days / 30.44);
    const w = Math.floor((days - mo * 30.44) / 7);
    return w > 0 ? `${mo}mo ${w}w` : `${mo}mo`;
  }
  // 365 days is exactly one year: "1y", never "0y 11mo".
  const y = Math.floor(days / 365);
  const mo = Math.floor((days - y * 365) / 30.44);
  return mo > 0 ? `${y}y ${mo}mo` : `${y}y`;
}

export interface Gestation {
  daysPregnant: number;
  daysRemaining: number;
  expectedFarrowingDate: Date;
  isOverdue: boolean;
  overdueDays: number;
}

export function gestation(
  crossingDate: Date,
  settings: FarmSettings,
  now: Date = new Date()
): Gestation {
  const elapsed = Math.max(
    0,
    Math.floor((now.getTime() - crossingDate.getTime()) / DAY_MS)
  );
  const daysPregnant = Math.min(elapsed, settings.gestationDays);
  const daysRemaining = Math.max(settings.gestationDays - elapsed, 0);
  const expectedFarrowingDate = new Date(
    crossingDate.getTime() + settings.gestationDays * DAY_MS
  );
  const overdueDays = Math.max(0, elapsed - settings.gestationDays);
  return {
    daysPregnant,
    daysRemaining,
    expectedFarrowingDate,
    isOverdue: overdueDays > settings.overdueGraceDays,
    overdueDays,
  };
}

export function isPiglet(pig: DomainPig, s: FarmSettings, now = new Date()) {
  return ageDays(pig.dateOfBirth, now) < s.pigletMaxAgeDays;
}

export function isMarketReady(pig: DomainPig, s: FarmSettings, now = new Date()) {
  return (
    pig.currentWeightKg !== null &&
    pig.currentWeightKg >= s.marketMinWeightKg &&
    ageDays(pig.dateOfBirth, now) >= s.marketMinAgeDays
  );
}

export interface BreedingShortfall {
  tooYoung: boolean;
  tooLight: boolean;
  /** Age in days at the `at` date. */
  ageDays: number;
  /** Latest known weight, or null when the pig was never weighed. */
  weightKg: number | null;
}

/**
 * How far a female is below the breeding thresholds (age and weight) on the day `at`.
 * Returns null when she meets both, and also for a male (the thresholds are for sows).
 * A pig that was never weighed counts as too light. Age is measured AT `at`, so a crossing
 * dated in the past is judged by her age that day; weight is the latest known weight.
 * Does not look at sold/dead/pregnant: see isBreedingEligible for that.
 */
export function breedingShortfall(
  pig: Pick<DomainPig, "sex" | "dateOfBirth" | "currentWeightKg">,
  s: FarmSettings,
  at: Date = new Date()
): BreedingShortfall | null {
  if (pig.sex !== "FEMALE") return null;
  const age = ageDays(pig.dateOfBirth, at);
  const tooYoung = age < s.breedingMinAgeDaysFemale;
  const tooLight = pig.currentWeightKg === null || pig.currentWeightKg < s.breedingMinWeightKgFemale;
  if (!tooYoung && !tooLight) return null;
  return { tooYoung, tooLight, ageDays: age, weightKg: pig.currentWeightKg };
}

export function isBreedingEligible(pig: DomainPig, s: FarmSettings, now = new Date()) {
  if (pig.sex !== "FEMALE") return false;
  if (pig.soldAt || pig.diedAt) return false;
  if (pig.activeBreeding) return false;
  return breedingShortfall(pig, s, now) === null;
}

/**
 * Should this pig show as ready for crossing? A manual flag or the thresholds say so.
 * It wins over "ready for market": a market-ready sow that can also breed is a decision the
 * farmer must see (a sow that is meant for the market is simply not flagged and the farmer
 * sells her; see resolveStatus).
 */
function wantsCrossing(pig: DomainPig, s: FarmSettings, now: Date) {
  return pig.readyForCrossing || isBreedingEligible(pig, s, now);
}

/**
 * Single source of truth for a pig's materialized status.
 * Precedence: terminal manual states, then breeding states, then ready for crossing
 * (a manual flag, or an eligible sow: she beats market, see wantsCrossing), then market,
 * then age class.
 */
export function resolveStatus(
  pig: DomainPig,
  s: FarmSettings,
  now: Date = new Date()
): PigStatus {
  if (pig.diedAt) return "DEAD";
  if (pig.soldAt) return "SOLD";
  if (pig.status === "INACTIVE") return "INACTIVE";

  if (pig.activeBreeding) {
    const g = gestation(pig.activeBreeding.crossingDate, s, now);
    return g.daysRemaining === 0 ? "READY_TO_FARROW" : "PREGNANT";
  }

  if (wantsCrossing(pig, s, now)) return "READY_FOR_CROSSING";
  if (isMarketReady(pig, s, now) && !pig.breedingStock) return "READY_FOR_MARKET";
  if (isPiglet(pig, s, now)) return "PIGLET";
  return "HEALTHY";
}

/**
 * Does this pig show as "ready for market" RIGHT NOW? True exactly when resolveStatus says
 * READY_FOR_MARKET: weight and age met, not breeding stock, not pregnant, not inactive, sold or
 * dead, and not a sow that is ready for crossing (she wins). The table, the profile, the CSV
 * export, the dashboard, the filter and the MARKET_READY alert all use this one predicate.
 * (isMarketReady alone is only the weight and age test.)
 */
export function isReadyForMarket(pig: DomainPig, s: FarmSettings, now: Date = new Date()): boolean {
  return resolveStatus(pig, s, now) === "READY_FOR_MARKET";
}

export type WarningType =
  | "OVERDUE_PREGNANCY"
  | "PREGNANCY_ENDING_SOON"
  | "MISSING_PARENTS"
  | "STALE_WEIGHT"
  | "MARKET_READY"
  | "BREEDING_READY"
  | "WEIGHT_DROP";

export interface PigWarning {
  type: WarningType;
  severity: "info" | "warning" | "critical" | "success";
  message: string;
}

export function computeWarnings(
  pig: DomainPig,
  s: FarmSettings,
  now: Date = new Date()
): PigWarning[] {
  const warnings: PigWarning[] = [];
  if (pig.diedAt || pig.soldAt || pig.status === "INACTIVE") return warnings;

  if (pig.activeBreeding) {
    const g = gestation(pig.activeBreeding.crossingDate, s, now);
    if (g.isOverdue) {
      warnings.push({
        type: "OVERDUE_PREGNANCY",
        severity: "critical",
        message: `Pregnancy overdue by ${g.overdueDays} day${g.overdueDays === 1 ? "" : "s"}`,
      });
    } else if (g.daysRemaining <= 7) {
      warnings.push({
        type: "PREGNANCY_ENDING_SOON",
        severity: "warning",
        message: `Farrowing due in ${g.daysRemaining} day${g.daysRemaining === 1 ? "" : "s"}`,
      });
    }
  }

  if (!pig.motherId && !pig.fatherId && !isPigletExempt(pig, s, now)) {
    warnings.push({
      type: "MISSING_PARENTS",
      severity: "info",
      message: "No parents recorded",
    });
  }

  if (
    pig.lastWeighedAt &&
    ageDays(pig.lastWeighedAt, now) > s.staleWeightDays
  ) {
    warnings.push({
      type: "STALE_WEIGHT",
      severity: "warning",
      message: `No weight update in ${ageDays(pig.lastWeighedAt, now)} days`,
    });
  } else if (!pig.lastWeighedAt) {
    warnings.push({
      type: "STALE_WEIGHT",
      severity: "warning",
      message: "Never weighed",
    });
  }

  // Same precedence as resolveStatus: never both "ready for market" and "ready for crossing",
  // and no market nag for a pig that is pregnant.
  if (isReadyForMarket(pig, s, now)) {
    warnings.push({
      type: "MARKET_READY",
      severity: "success",
      message: "Meets market weight and age thresholds",
    });
  }

  if (!pig.activeBreeding && isBreedingEligible(pig, s, now)) {
    warnings.push({
      type: "BREEDING_READY",
      severity: "info",
      message: "Eligible for crossing",
    });
  }

  return warnings;
}

// Purchased adult stock legitimately lacks parents; only nag for farm-born ages.
function isPigletExempt(pig: DomainPig, s: FarmSettings, now: Date) {
  return ageDays(pig.dateOfBirth, now) > 365 * 2;
}
