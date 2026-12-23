/**
 * Gives a name to every pig that does not have one yet. Safe to run any number of times:
 * a pig that already has a name is never touched, and nothing is changed when every pig is named.
 *
 * Why it exists: the naming migration names every pig that exists when it runs. Pigs created
 * between "migration applied" and "new code live" (by the old code, which does not issue
 * names) have no name. Run this once after deploying.
 *
 *   npm run names:backfill -- --dry-run   count the unnamed pigs per farm, change nothing
 *   npm run names:backfill                name them (oldest first, lowest free names)
 *
 * Then run `npm run ancestry:check -- --fix` for the same gap in grandparent lists.
 * Needs DATABASE_URL. See "Name issuance" in Nhoma-pig-naming-system.md.
 */
import { db } from "@/server/db";
import { allocateNames, lockFarmNames } from "@/server/services/name.service";

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const farms = await db.farm.findMany({ select: { id: true, name: true }, orderBy: { createdAt: "asc" } });
  let total = 0;

  for (const farm of farms) {
    const count = await db.$transaction(
      async (tx) => {
        // Take the farm's naming lock before reading, so a pig created while we run is either
        // seen here or named by its own creator, never both.
        await lockFarmNames(tx, farm.id);
        const unnamed = await tx.pig.findMany({
          where: { farmId: farm.id, nameIssuance: null },
          orderBy: [{ dateOfBirth: "asc" }, { createdAt: "asc" }, { id: "asc" }],
          select: { id: true },
        });
        if (!dryRun && unnamed.length > 0)
          await allocateNames(tx, farm.id, unnamed.map((p) => p.id), "BACKFILL");
        return unnamed.length;
      },
      { timeout: 120_000, maxWait: 30_000 },
    );
    total += count;
    if (count > 0) console.log(`${farm.name}: ${dryRun ? "would name" : "named"} ${count} pig(s)`);
  }

  console.log(
    total === 0
      ? "Every pig already has a name. Nothing to do."
      : `${dryRun ? "Would name" : "Named"} ${total} pig(s) in total.`,
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
