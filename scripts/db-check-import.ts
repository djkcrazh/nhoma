// Database checks for the CSV import and export (the pure rules are covered by Vitest in
// src/lib/import/*.test.ts; the older end-to-end checks are in scripts/import-smoke.ts).
//
//   DATABASE_URL=postgresql://nhoma@localhost:54329/nhoma_e npx tsx --tsconfig tsconfig.json scripts/db-check-import.ts
//
// Each check says in a comment what the OLD code did, so it is clear why it would have failed.
import assert from "node:assert/strict";
import { db } from "@/server/db";
import { check, makeFarm, summary } from "./db-helpers";
import { exportPigs, importPigs, importWriteFailure } from "@/server/services/import.service";
import { enrichPig, pigInclude, syncStatus, toDomainPig } from "@/server/services/pig.service";
import { getSettings } from "@/server/services/settings.service";
import { buildExportCsv } from "@/lib/import/export-csv";
import { decodeCsvBytes } from "@/lib/import/decode";
import { parseCsvText } from "@/lib/import/parse";
import { Prisma } from "@prisma/client";
import { defaultMapping, type ImportMapping } from "@/lib/import/mapping";
import { suggestMapping } from "@/lib/import/suggest";
import { resolveStatus } from "@/lib/domain/compute";
import { nameKey } from "@/lib/domain/names";
import { toDateInput } from "@/lib/domain/dates";

const day = (s: string) => new Date(`${s}T00:00:00Z`);
const confirmed = (m: ImportMapping): ImportMapping => ({ ...m, transforms: { ...m.transforms, dateFormatConfirmed: true, numberFormatConfirmed: true } });

type Farm = Awaited<ReturnType<typeof makeFarm>>;

/** Insert a pig straight into the database (so the check controls every column, including states the forms cannot make). */
async function seedPig(farm: Farm, p: Record<string, unknown> & { sex: "MALE" | "FEMALE"; dateOfBirth: Date }) {
  const name = (p.name as string | undefined) ?? null;
  return db.pig.create({
    data: { farmId: farm.farm.id, breed: "Landrace", ...p, name, nameKey: name ? nameKey(name) : null } as never,
  });
}

async function setWeight(farm: Farm, pigId: string, kg: number) {
  const w = await db.weightRecord.create({ data: { farmId: farm.farm.id, pigId, weightKg: kg, measuredAt: day("2026-12-01") } });
  await db.pig.update({ where: { id: pigId }, data: { currentWeightId: w.id } });
}

/** Run a real import (as an admin) and fail loudly if it does not go through. */
async function importAll(farm: Farm, records: Record<string, string>[], mapping: ImportMapping = confirmed(defaultMapping()), meta?: { line: number; extraCells?: number }[]) {
  return importPigs(farm.admin, records, mapping, false, { meta });
}

async function main() {
  // =============================================================================================
  // 1. EXPORT -> IMPORT ROUND TRIP: the herd comes back the same on a fresh farm
  // =============================================================================================
  const A = await makeFarm("rt-a");
  const B = await makeFarm("rt-b");
  const aid = A.farm.id;

  const sow = await seedPig(A, { tagId: "S-1", sex: "FEMALE", dateOfBirth: day("2022-01-01"), breedingStock: true, readyForCrossing: true });
  await setWeight(A, sow.id, 150.5);
  const boar = await seedPig(A, { tagId: "B-1", name: "Rex", sex: "MALE", dateOfBirth: day("2021-06-15"), castrated: false });
  const bella = await seedPig(A, { name: "Bella", sex: "FEMALE", dateOfBirth: day("2022-06-01"), castrated: null }); // no tag at all
  await seedPig(A, { tagId: "K-1", sex: "MALE", dateOfBirth: day("2025-01-01"), motherId: sow.id, fatherId: boar.id, castrated: null }); // castrated UNKNOWN
  await seedPig(A, { tagId: "K-2", sex: "MALE", dateOfBirth: day("2025-01-01"), motherId: sow.id, fatherId: boar.id, castrated: true });
  await seedPig(A, { tagId: "K-3", sex: "FEMALE", dateOfBirth: day("2025-01-01"), motherId: bella.id, fatherId: boar.id }); // mother is a pig with no tag
  await seedPig(A, { tagId: "SOLD-1", sex: "MALE", dateOfBirth: day("2024-02-02"), castrated: false, soldAt: day("2025-03-04"), status: "SOLD" });
  await seedPig(A, { tagId: "DEAD-1", sex: "FEMALE", dateOfBirth: day("2024-02-02"), diedAt: day("2025-05-06"), status: "DEAD" });
  await seedPig(A, { tagId: "OFF-1", sex: "FEMALE", dateOfBirth: day("2024-02-02"), status: "INACTIVE" });
  await seedPig(A, { tagId: "EVIL-1", name: '=HYPERLINK("http://example.com","click")', sex: "FEMALE", dateOfBirth: day("2024-03-03"), breed: "+Mixed" });
  await seedPig(A, { tagId: "UNI-1", name: 'Zoë 猪, "quoted"', sex: "FEMALE", dateOfBirth: day("2024-03-04"), breed: "Large White" });
  const gone = await seedPig(A, { tagId: "GONE-P", sex: "FEMALE", dateOfBirth: day("2020-01-01"), deletedAt: new Date(), status: "INACTIVE" }); // REMOVED
  await seedPig(A, { tagId: "ORPHAN-1", sex: "FEMALE", dateOfBirth: day("2023-01-01"), motherId: gone.id }); // its mother was removed
  const settingsA = await getSettings(aid);
  for (const p of await db.pig.findMany({ where: { farmId: aid, deletedAt: null } })) await syncStatus(p.id, settingsA);

  const exported = await exportPigs(A.admin);
  assert.ok(!exported.some((r) => r.tagId === "GONE-P"), "a removed pig is not exported");
  const csv = buildExportCsv(exported);
  assert.equal(csv.charCodeAt(0), 0xfeff, "the file starts with a UTF-8 byte-order mark");

  // Read the file the way the browser does: bytes -> decode -> parse -> suggest a mapping.
  const decoded = decodeCsvBytes(new TextEncoder().encode(csv));
  const parsed = parseCsvText(decoded.text);
  assert.deepEqual(parsed.blockingErrors, []);
  assert.equal(parsed.records.length, exported.length, "commas, quotes and non-Latin text survive");
  const suggestion = suggestMapping(parsed.headers, parsed.records);
  assert.deepEqual(suggestion.unresolved, [], "our own export needs nothing from a person on the way back in");

  await check("export -> import on a fresh farm: every pig, parent, name, status, date and flag comes back", async () => {
    const dry = await importPigs(B.admin, parsed.records, suggestion.mapping, true, { meta: parsed.meta });
    const bad = dry.results.filter((r) => !r.ok);
    // The one expected refusal: a pig whose mother was REMOVED points at a pig that is not in the file.
    assert.deepEqual(bad.map((r) => r.tagId), ["ORPHAN-1"], JSON.stringify(bad));
    assert.match(bad[0].errors.join(), /Mother "GONE-P" not found on farm or in file/);

    const res = await importPigs(B.admin, parsed.records, suggestion.mapping, false, { meta: parsed.meta });
    assert.equal(res.imported, exported.length - 1);
    assert.deepEqual(res.warnings, []);

    const label = (p: { tagId: string | null; name: string | null }) => p.tagId ?? p.name!;
    const load = async (farmId: string) => {
      const pigs = await db.pig.findMany({ where: { farmId, deletedAt: null }, include: { mother: true, father: true } });
      const weights = await db.weightRecord.findMany({ where: { farmId } });
      const wById = new Map(weights.map((w) => [w.id, w.weightKg]));
      return new Map(
        pigs.map((p) => [
          label(p),
          {
            tagId: p.tagId, name: p.name, nameKey: p.nameKey, breed: p.breed, sex: p.sex, dob: toDateInput(p.dateOfBirth),
            mother: p.mother ? label(p.mother) : null, father: p.father ? label(p.father) : null,
            status: p.status, soldAt: p.soldAt ? toDateInput(p.soldAt) : null, diedAt: p.diedAt ? toDateInput(p.diedAt) : null,
            castrated: p.castrated, breedingStock: p.breedingStock, readyForCrossing: p.readyForCrossing,
            weight: p.currentWeightId ? wById.get(p.currentWeightId) ?? null : null,
          },
        ]),
      );
    };
    const [before, after] = [await load(aid), await load(B.farm.id)];
    for (const [key, want] of before) {
      if (key === "ORPHAN-1") continue;
      assert.deepEqual(after.get(key), want, `pig ${key}`);
    }
    assert.equal(after.size, before.size - 1);
    // The spot checks that matter most, spelled out:
    assert.equal(after.get("K-1")!.castrated, null, "castrated UNKNOWN stays unknown (not false)");
    assert.equal(after.get("K-2")!.castrated, true);
    assert.equal(after.get("B-1")!.castrated, false);
    assert.deepEqual([after.get("SOLD-1")!.status, after.get("SOLD-1")!.soldAt], ["SOLD", "2025-03-04"]);
    assert.deepEqual([after.get("DEAD-1")!.status, after.get("DEAD-1")!.diedAt], ["DEAD", "2025-05-06"]);
    assert.equal(after.get("OFF-1")!.status, "INACTIVE");
    assert.equal(after.get("Bella")!.tagId, null, "a pig with a name and no tag comes back with no tag");
    assert.equal(after.get("K-3")!.mother, "Bella", "a mother with no tag is linked by her name");
    assert.equal(after.get("EVIL-1")!.name, '=HYPERLINK("http://example.com","click")', "the formula guard apostrophe is taken off on the way in");
    assert.equal(after.get("EVIL-1")!.breed, "+Mixed");
    assert.equal(after.get("UNI-1")!.name, 'Zoë 猪, "quoted"');
    // Old code: export had no soldAt/diedAt/breedingStock/readyForCrossing columns and import read neither
    // names nor statuses, so SOLD/DEAD/INACTIVE pigs came back as active HEALTHY pigs and tagless pigs were refused.
  });

  await check("the export writes formulas as text and numbers as numbers", async () => {
    const lines = csv.slice(1).split("\r\n");
    assert.ok(lines.some((l) => l.includes(`"'=HYPERLINK(`)), "a cell starting with = is written with a leading apostrophe");
    assert.ok(lines.some((l) => l.startsWith("S-1,") && l.includes(",150.5,")), "a weight is a plain number");
    assert.ok(!lines.some((l) => /(^|,)=HYPERLINK/.test(l)), "no bare formula cell");
    // Old code: Papa.unparse(rows) with no escaping at all.
  });

  await check("names that start with an apostrophe and a formula character survive export -> import", async () => {
    const f = await makeFarm("apostrophe");
    const names = ["=x", "'=x", "''=x", "+1", "'+1", "-5", "@home", "'plain", "O'Brien"];
    for (const [i, name] of names.entries()) await seedPig(f, { tagId: `AP-${i}`, name, sex: "FEMALE", dateOfBirth: day("2024-01-01") });
    const text = decodeCsvBytes(new TextEncoder().encode(buildExportCsv(await exportPigs(f.admin)))).text;
    const parsed = parseCsvText(text);
    const g = await makeFarm("apostrophe-back");
    const { mapping } = suggestMapping(parsed.headers, parsed.records);
    const res = await importPigs(g.admin, parsed.records, confirmed(mapping), false, { meta: parsed.meta });
    assert.equal(res.imported, names.length, JSON.stringify(res.results.filter((r) => !r.ok)));
    const back = await db.pig.findMany({ where: { farmId: g.farm.id }, orderBy: { tagId: "asc" } });
    assert.deepEqual(back.map((p) => p.name), names);
    // Old code: `'=x` was exported as it was and came back as `=x`.
  });

  await check("an empty farm exports a header-only file", async () => {
    const empty = await makeFarm("rt-empty");
    const rows = await exportPigs(empty.admin);
    assert.equal(rows.length, 0);
    const text = buildExportCsv(rows);
    assert.ok(text.slice(1).startsWith("tagId,name,breed,"), text.slice(0, 60));
    // Old code: Papa.unparse([]) is the empty string, so the file had no header at all.
  });

  // =============================================================================================
  // 2. BREEDS: only an admin adds to the list; spelling follows the farm's own
  // =============================================================================================
  await check("a worker cannot create breeds by importing; a known breed is matched ignoring case and spaces", async () => {
    const f = await makeFarm("breeds");
    await db.breed.createMany({ data: [{ farmId: f.farm.id, name: "Large White" }, { farmId: f.farm.id, name: "Duroc" }] });
    const rows = [
      { tagId: "BR-1", breed: "large   WHITE", sex: "F", dateOfBirth: "2024-01-01" },
      { tagId: "BR-2", breed: "Pietrain", sex: "F", dateOfBirth: "2024-01-01" },
      { tagId: "BR-3", breed: "duroc ", sex: "M", dateOfBirth: "2024-01-01" },
    ];
    const res = await importPigs(f.worker, rows, defaultMapping(), false);
    assert.equal(res.imported, 2);
    assert.match(res.results[1].errors.join(), /unknown breed "Pietrain": ask an admin to add it/);
    const pigs = await db.pig.findMany({ where: { farmId: f.farm.id }, orderBy: { tagId: "asc" } });
    assert.deepEqual(pigs.map((p) => [p.tagId, p.breed]), [["BR-1", "Large White"], ["BR-3", "Duroc"]]);
    assert.deepEqual((await db.breed.findMany({ where: { farmId: f.farm.id } })).map((b) => b.name).sort(), ["Duroc", "Large White"]);

    // An admin may add the new breed: once, in the first spelling the file uses.
    const admin = await importPigs(f.admin, [
      { tagId: "BR-4", breed: "Pietrain", sex: "F", dateOfBirth: "2024-01-01" },
      { tagId: "BR-5", breed: "PIETRAIN", sex: "F", dateOfBirth: "2024-01-01" },
    ], defaultMapping(), false);
    assert.equal(admin.imported, 2);
    assert.deepEqual((await db.pig.findMany({ where: { farmId: f.farm.id, tagId: { in: ["BR-4", "BR-5"] } } })).map((p) => p.breed), ["Pietrain", "Pietrain"]);
    assert.equal(await db.breed.count({ where: { farmId: f.farm.id } }), 3);
    // Old code: any user's import created every breed spelling it met ("large   WHITE" included).
  });

  // =============================================================================================
  // 3. NAMES, STATUS AND DATES THROUGH THE SERVER RULES
  // =============================================================================================
  await check("a pig with only a name is accepted; names are unique per farm (file, farm and removed pigs)", async () => {
    const f = await makeFarm("names");
    await seedPig(f, { tagId: "TAKEN", name: "Rex", sex: "MALE", dateOfBirth: day("2020-01-01") });
    await seedPig(f, { tagId: "GHOST", name: "Casper", sex: "MALE", dateOfBirth: day("2020-01-01"), deletedAt: new Date() });
    await seedPig(f, { tagId: "TAG-X", sex: "MALE", dateOfBirth: day("2020-01-01") });
    const map = { ...defaultMapping(), fields: { ...defaultMapping().fields, name: { source: "name" } } } as ImportMapping;
    const rows = [
      { tagId: "", name: "Daisy", breed: "Duroc", sex: "F", dateOfBirth: "2024-01-01" }, // ok: a name is enough
      { tagId: "", name: "daisy", breed: "Duroc", sex: "F", dateOfBirth: "2024-01-01" }, // same name in the file
      { tagId: "N-1", name: "REX", breed: "Duroc", sex: "F", dateOfBirth: "2024-01-01" }, // name used on the farm
      { tagId: "N-2", name: "Casper", breed: "Duroc", sex: "F", dateOfBirth: "2024-01-01" }, // name of a removed pig
      { tagId: "", name: "tag-x", breed: "Duroc", sex: "F", dateOfBirth: "2024-01-01" }, // a name that is another pig's tag
      { tagId: "", name: "", breed: "Duroc", sex: "F", dateOfBirth: "2024-01-01" }, // neither
      { tagId: "N-3", name: "Mia", breed: "Duroc", sex: "F", dateOfBirth: "2025-01-01", motherTagId: "Daisy" }, // parent by NAME
    ];
    const res = await importPigs(f.admin, rows, map, false);
    assert.deepEqual(res.results.map((r) => r.ok), [true, false, false, false, false, false, true]);
    assert.match(res.results[1].errors.join(), /Duplicate name within file \(also row 2\)/);
    assert.match(res.results[2].errors.join(), /Name "REX" already exists on the farm/);
    assert.match(res.results[3].errors.join(), /belongs to a removed pig/);
    assert.match(res.results[4].errors.join(), /already used as a tag ID or name/);
    assert.match(res.results[5].errors.join(), /Tag ID is required/);
    const mia = await db.pig.findFirstOrThrow({ where: { farmId: f.farm.id, tagId: "N-3" }, include: { mother: true } });
    assert.equal(mia.mother?.name, "Daisy");
    const daisy = await db.pig.findFirstOrThrow({ where: { farmId: f.farm.id, name: "Daisy" } });
    assert.deepEqual([daisy.tagId, daisy.nameKey], [null, "daisy"]);
    // Old code: the importer ignored a name column and demanded a tag on every row.
  });

  await check("a parent who was removed gets a clear row error naming the fix", async () => {
    const f = await makeFarm("removed-parent");
    await seedPig(f, { tagId: "OLD-MOM", sex: "FEMALE", dateOfBirth: day("2019-01-01"), deletedAt: new Date() });
    const res = await importPigs(f.admin, [{ tagId: "K", breed: "Duroc", sex: "F", dateOfBirth: "2024-01-01", motherTagId: "OLD-MOM" }], defaultMapping(), true);
    assert.match(res.results[0].errors.join(), /Mother "OLD-MOM" was removed from the farm: restore it first/);
  });

  await check("status and dates: a row that contradicts itself is refused, a consistent one is written as sold", async () => {
    const f = await makeFarm("lifecycle");
    const map = { ...defaultMapping(), fields: { ...defaultMapping().fields, status: { source: "status" }, soldAt: { source: "soldAt" }, diedAt: { source: "diedAt" } } } as ImportMapping;
    const base = { breed: "Duroc", sex: "M", dateOfBirth: "2024-01-01" };
    const rows = [
      { ...base, tagId: "L-1", status: "Sold", soldAt: "2025-02-02" },
      { ...base, tagId: "L-2", status: "Sold", soldAt: "" }, // sold without a date
      { ...base, tagId: "L-3", status: "Active", soldAt: "2025-02-02" }, // says active, has a sale date
      { ...base, tagId: "L-4", soldAt: "2025-02-02", diedAt: "2025-03-03" }, // both
      { ...base, tagId: "L-5", status: "Dead", diedAt: "2023-01-01" }, // died before it was born
      { ...base, tagId: "L-6", status: "Inactive" },
      { ...base, tagId: "L-7", soldAt: "2025-02-02" }, // a sale date alone means sold
      { ...base, tagId: "L-8", status: "Retired" }, // unknown word
    ];
    const res = await importPigs(f.admin, rows, map, false);
    assert.deepEqual(res.results.map((r) => r.ok), [true, false, false, false, false, true, true, false]);
    const st = Object.fromEntries((await db.pig.findMany({ where: { farmId: f.farm.id } })).map((p) => [p.tagId, [p.status, p.soldAt ? toDateInput(p.soldAt) : null]]));
    assert.deepEqual(st, { "L-1": ["SOLD", "2025-02-02"], "L-6": ["INACTIVE", null], "L-7": ["SOLD", "2025-02-02"] });
  });

  await check("castrated: blank or n/a on a boar is 'not stated' (null), a real answer is kept", async () => {
    const f = await makeFarm("castrated");
    const base = { breed: "Duroc", sex: "M", dateOfBirth: "2024-01-01" };
    const res = await importPigs(f.admin, [
      { ...base, tagId: "C-1", castrated: "" },
      { ...base, tagId: "C-2", castrated: "n/a" },
      { ...base, tagId: "C-3", castrated: "-" },
      { ...base, tagId: "C-4", castrated: "no" },
      { ...base, tagId: "C-5", castrated: "yes" },
    ], defaultMapping(), false);
    assert.equal(res.imported, 5, JSON.stringify(res.results.filter((r) => !r.ok)));
    const got = Object.fromEntries((await db.pig.findMany({ where: { farmId: f.farm.id } })).map((p) => [p.tagId, p.castrated]));
    assert.deepEqual(got, { "C-1": null, "C-2": null, "C-3": null, "C-4": false, "C-5": true });
    // Old code: "n/a" and "-" failed the row; a blank was written as false.
  });

  // =============================================================================================
  // 4. POST-COMMIT WORK, AUDIT, SPEED
  // =============================================================================================
  await check("a failure AFTER the commit is a warning: the import still succeeds and nothing is written twice", async () => {
    const f = await makeFarm("postcommit");
    const rows = [{ tagId: "PC-1", breed: "Duroc", sex: "F", dateOfBirth: "2024-01-01" }];
    const res = await importPigs(f.admin, rows, defaultMapping(), false, {
      afterCommit: async () => {
        throw new Error("simulated failure after commit");
      },
    });
    assert.equal(res.imported, 1);
    assert.equal(res.warnings.length, 1);
    assert.match(res.warnings[0], /imported, but a follow-up step failed/);
    assert.equal(await db.pig.count({ where: { farmId: f.farm.id } }), 1);
    // Old code: syncStatus and logAudit ran after the commit with no guard; a late failure surfaced as an
    // error although every pig was saved, so a second click reported every row as "already exists".
  });

  await check("the IMPORT audit row is written in the same transaction: if it cannot be written, no pig is saved", async () => {
    const f = await makeFarm("audit-tx");
    const brokenCtx = { ...f.admin, userId: "no-such-user" }; // the audit row references the user: this makes ONLY the audit insert fail
    await assert.rejects(() => importPigs(brokenCtx, [{ tagId: "AU-1", breed: "Duroc", sex: "F", dateOfBirth: "2024-01-01" }], defaultMapping(), false));
    assert.equal(await db.pig.count({ where: { farmId: f.farm.id } }), 0, "rolled back with the audit row");
    const ok = await importPigs(f.admin, [{ tagId: "AU-1", breed: "Duroc", sex: "F", dateOfBirth: "2024-01-01" }], defaultMapping(), false);
    assert.equal(ok.imported, 1);
    assert.equal(await db.auditLog.count({ where: { farmId: f.farm.id, action: "IMPORT" } }), 1);
    // Old code: the pigs were committed first and the audit insert failed afterwards: the pig stayed, the error was thrown.
  });

  await check("2000 rows import quickly and every status is the one the app would compute", async () => {
    const f = await makeFarm("big");
    const rows: Record<string, string>[] = [];
    for (let i = 0; i < 2000; i++) {
      const y = 2021 + (i % 5);
      rows.push({
        tagId: `BG-${i}`, breed: i % 2 ? "Landrace" : "Duroc", sex: i % 3 ? "F" : "M",
        dateOfBirth: `${y}-0${1 + (i % 9)}-15`, weightKg: String(5 + (i % 200)), notes: i % 4 ? "" : `note ${i}`,
        castrated: i % 6 === 0 ? "yes" : "",
      });
    }
    const t0 = Date.now();
    const res = await importAll(f, rows);
    const seconds = (Date.now() - t0) / 1000;
    assert.equal(res.imported, 2000, JSON.stringify(res.results.filter((r) => !r.ok).slice(0, 3)));
    assert.ok(seconds < 20, `took ${seconds}s`);
    const settings = await getSettings(f.farm.id);
    const pigs = await db.pig.findMany({ where: { farmId: f.farm.id }, include: pigInclude });
    const wrong = pigs.filter((p) => resolveStatus(toDomainPig(p), settings) !== p.status);
    assert.equal(wrong.length, 0, `${wrong.length} pigs have a stale status`);
    assert.ok(new Set(pigs.map((p) => p.status)).size >= 2, "a mix of statuses");
    assert.equal(await db.note.count({ where: { farmId: f.farm.id } }), 500);
    assert.equal(enrichPig(pigs[0], settings).status, pigs[0].status);
    console.log(`        (2000 rows in ${seconds.toFixed(1)}s)`);
  });

  await check("two imports of the same file at the same moment: exactly one writes, the other is refused and leaves nothing half-written", async () => {
    for (let round = 0; round < 4; round++) {
      const f = await makeFarm(`race${round}`);
      const rows = Array.from({ length: 40 }, (_, i) => ({ tagId: `RC-${i}`, name: `Rc${i}`, breed: "Duroc", sex: "F", dateOfBirth: "2024-01-01" }));
      const map = { ...defaultMapping(), fields: { ...defaultMapping().fields, name: { source: "name" } } } as ImportMapping;
      const settled = await Promise.allSettled([importPigs(f.admin, rows, map, false), importPigs(f.admin, rows, map, false)]);
      const wrote = settled.filter((r) => r.status === "fulfilled" && r.value.imported === 40).length;
      assert.equal(wrote, 1, `round ${round}: ${JSON.stringify(settled.map((r) => (r.status === "fulfilled" ? r.value.imported : String((r.reason as Error).message).slice(0, 60))))}`);
      for (const r of settled)
        if (r.status === "rejected") assert.equal((r.reason as { code?: string }).code, "IMPORT_CONFLICT");
      assert.equal(await db.pig.count({ where: { farmId: f.farm.id } }), 40, "no pig written twice, none half-written");
      assert.equal(await db.auditLog.count({ where: { farmId: f.farm.id, action: "IMPORT" } }), 1);
    }
  });

  // =============================================================================================
  // 4b. THE WRITE FAILS FOR A REASON THAT IS NOT A BUG
  // =============================================================================================
  await check("a deadlock or serialization failure is the friendly 'another import is running' message", async () => {
    const known = (code: string, meta?: Record<string, unknown>) => new Prisma.PrismaClientKnownRequestError("boom", { code, clientVersion: "test", meta });
    for (const e of [
      known("P2034"),
      known("P2010", { code: "40P01" }),
      known("P2010", { code: "40001" }),
      Object.assign(new Error("deadlock detected"), { code: "40P01" }),
    ]) {
      const friendly = importWriteFailure(e);
      assert.equal((friendly as { code?: string } | null)?.code, "IMPORT_CONFLICT");
      assert.equal(friendly?.message, "Another import is running. Wait a moment and try again.");
    }
    assert.equal((importWriteFailure(known("P2002")) as { code?: string }).code, "IMPORT_CONFLICT");
    assert.equal((importWriteFailure(known("P2028")) as { code?: string }).code, "IMPORT_TIMEOUT");
    assert.equal(importWriteFailure(new Error("connect ECONNREFUSED")), null);
    // Old code: only P2002 and P2028 were mapped; a deadlock reached the person as a raw Prisma error.
  });

  await check("a parent changed between validation and commit refuses the whole import", async () => {
    const f = await makeFarm("parent-race");
    const mom = await seedPig(f, { tagId: "MOM", sex: "FEMALE", dateOfBirth: day("2022-01-01") });
    const rows = [
      { tagId: "KID-1", breed: "Landrace", sex: "F", dateOfBirth: "2024-01-01", motherTagId: "MOM" },
      { tagId: "KID-2", breed: "Landrace", sex: "F", dateOfBirth: "2024-02-01" },
    ];
    const attempt = async (mutate: () => Promise<unknown>) => {
      await assert.rejects(
        () => importPigs(f.admin, rows, defaultMapping(), false, { beforeWrite: async () => void (await mutate()) }),
        (e: unknown) => (e as { code?: string }).code === "IMPORT_CONFLICT" && /parent "MOM" was changed or removed/.test((e as Error).message),
      );
      assert.equal(await db.pig.count({ where: { farmId: f.farm.id, tagId: { in: ["KID-1", "KID-2"] } } }), 0, "nothing written, not even the unrelated row");
      assert.equal(await db.auditLog.count({ where: { farmId: f.farm.id, action: "IMPORT" } }), 0);
    };
    await attempt(() => db.pig.update({ where: { id: mom.id }, data: { dateOfBirth: day("2024-06-01") } })); // now younger than the child
    await db.pig.update({ where: { id: mom.id }, data: { dateOfBirth: day("2022-01-01") } });
    await attempt(() => db.pig.update({ where: { id: mom.id }, data: { sex: "MALE" } }));
    await db.pig.update({ where: { id: mom.id }, data: { sex: "FEMALE" } });
    await attempt(() => db.pig.update({ where: { id: mom.id }, data: { deletedAt: new Date() } }));
    await db.pig.update({ where: { id: mom.id }, data: { deletedAt: null } });
    // An unchanged parent still imports (and an unrelated change elsewhere does not matter).
    const ok = await importPigs(f.admin, rows, defaultMapping(), false, { beforeWrite: async () => void (await seedPig(f, { tagId: "OTHER", sex: "MALE", dateOfBirth: day("2020-01-01") })) });
    assert.equal(ok.imported, 2);
    const kid = await db.pig.findFirstOrThrow({ where: { farmId: f.farm.id, tagId: "KID-1" } });
    assert.equal(kid.motherId, mom.id);
    // Old code: the parent's sex, birth date and removal were read once, before the transaction, and never re-checked.
  });

  // =============================================================================================
  // 5. LINE NUMBERS AND EXTRA CELLS REACH THE REPORT
  // =============================================================================================
  await check("a row's real line number is reported, and a row with extra cells is refused with a clear message", async () => {
    const f = await makeFarm("lines");
    const file = parseCsvText("tagId,breed,sex,dateOfBirth,notes\nA1,Duroc,F,2024-01-01,ok\n\n\nA2,Duroc,F,not-a-date,x\nA3,Duroc,F,2024-01-01,big, healthy\n");
    const res = await importPigs(f.admin, file.records, defaultMapping(), true, { meta: file.meta });
    assert.deepEqual(res.results.map((r) => [r.tagId, r.row, r.ok]), [["A1", 2, true], ["A2", 5, false], ["A3", 6, false]]);
    assert.match(res.results[2].errors.join(), /1 extra cell: probably an unquoted comma/);
    const real = await importPigs(f.admin, file.records, defaultMapping(), false, { meta: file.meta });
    assert.equal(real.imported, 1);
    // Old code: A2 was reported as row 3, and A3 imported with notes "big" (the " healthy" cell silently dropped).
  });

  summary();
}

main()
  .then(() => db.$disconnect())
  .catch(async (e) => {
    console.error(e);
    await db.$disconnect();
    process.exit(1);
  });
