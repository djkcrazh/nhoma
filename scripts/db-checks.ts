// Runs every scripts/db-check-*.ts one after another, each in its own process (so a crash or
// process.exit in one cannot hide the others). Used by `npm run test:db`.
import { readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";

const dir = __dirname;
const files = readdirSync(dir).filter((f) => /^db-check-.*\.ts$/.test(f)).sort();
let failed = 0;
for (const f of files) {
  console.log(`\n== ${f}`);
  const r = spawnSync("npx", ["tsx", "--tsconfig", path.join(dir, "..", "tsconfig.json"), path.join(dir, f)], {
    stdio: "inherit",
    env: process.env,
  });
  if (r.status !== 0) failed++;
}
console.log(`\n${files.length - failed}/${files.length} db check files passed`);
process.exit(failed ? 1 : 0);
