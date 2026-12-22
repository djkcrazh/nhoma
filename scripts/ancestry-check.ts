/**
 * Checks (and optionally repairs) the grandparent lookup cache, Pig.grandparentIds.
 * The sire/dam links are the ground truth; this compares every pig's stored list
 * with what the links say.
 *
 *   npm run ancestry:check            report pigs whose list is wrong (exit code 1 if any)
 *   npm run ancestry:check -- --fix   recompute the wrong lists from the links
 *
 * Needs DATABASE_URL. See "Grandparent lookup" in Nhoma-pig-naming-system.md.
 */
import { db } from "@/server/db";
import { findGrandparentDrift, repairAllGrandparents } from "@/server/services/ancestry.service";

async function main() {
  const fix = process.argv.includes("--fix");
  if (fix) {
    const fixed = await db.$transaction((tx) => repairAllGrandparents(tx));
    console.log(fixed === 0 ? "No drift. Nothing to repair." : `Repaired ${fixed} pig(s).`);
    return;
  }
  const drifted = await db.$transaction((tx) => findGrandparentDrift(tx));
  if (drifted.length === 0) {
    console.log("No drift: every grandparent list matches the sire/dam links.");
    return;
  }
  console.error(`${drifted.length} pig(s) have a wrong grandparent list. Run with --fix to repair.`);
  for (const id of drifted.slice(0, 20)) console.error(`  ${id}`);
  process.exitCode = 1;
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
