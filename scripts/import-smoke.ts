/**
 * End-to-end check of the CSV import against a REAL Postgres (the Vitest suite
 * covers the pure logic; this covers the transaction, parent linking, weights,
 * notes, breeds, audit log and the server-side guards).
 *
 *   docker run -d --name nhoma-test-pg -e POSTGRES_PASSWORD=pw -e POSTGRES_DB=nhoma -p 55433:5432 postgres:16-alpine
 *   export DATABASE_URL=postgresql://postgres:pw@localhost:55433/nhoma
 *   npx prisma migrate deploy
 *   npm run test:db
 *
 * Each run creates its own throwaway farm, so it is safe to run repeatedly.
 * Never point it at a database whose data you care about.
 */
// =============================================================================
// HOW TO READ THIS FILE IF YOU KNOW PYTHON
//   It is a plain script, like a long Python file full of `assert` statements:
//     1. create a throwaway farm + user in a real database
//     2. call the real `importPigs` function with different inputs
//     3. `assert` what ended up in the database
//   Each `ok("...")` line is one human-readable result printed when its asserts pass.
//   If any assert fails the script prints the error and exits with code 1.
//
//   Python near-equivalents:
//     import assert from "node:assert/strict"  ->  plain `assert`
//     assert.equal(a, b)                       ->  assert a == b
//     assert.deepEqual(a, b)                   ->  assert a == b   (compares lists/dicts by value)
//     assert.match(text, /regex/)              ->  assert re.search(regex, text)
//     assert.rejects(fn, check)                ->  with pytest.raises(...)  (an async call MUST fail)
//     await db.pig.findFirstOrThrow(...)       ->  session.query(Pig).filter(...).one()   (error if none)
//     `...obj` inside { }                      ->  `**obj`  (copy a dict, then override some keys)
//   See src/lib/import/README.md for the full TypeScript <-> Python cheat sheet.
// =============================================================================
import assert from "node:assert/strict";
import { db } from "@/server/db"; // the database connection
import { exportPigs, importPigs, type ImportRow } from "@/server/services/import.service"; // the function under test
import { ServiceError, createPig, findTagClash, updatePig, getPigByTag, getPigLineage, listPigs, markSold, searchPigOptions, suggestNextName } from "@/server/services/pig.service"; // the error type the server raises on purpose, plus the pig writers/readers
import { exportBreedings, listActivePregnancies, listRecentLitters, recordCrossing, recordFarrowing } from "@/server/services/breeding.service";
import { recentWeightUpdates, recordWeight } from "@/server/services/weight.service";
import { listNotifications, reconcileFarm } from "@/server/services/notification.service";
import { getPairRelatedness } from "@/server/services/relatedness.service";
import { defaultMapping, type ImportMapping } from "@/lib/import/mapping";
import { suggestMapping } from "@/lib/import/suggest";
import type { Ctx } from "@/server/auth/auth";

// A helper: copy a mapping and set dateFormatConfirmed = true.
// This is how the script plays the part of "a human who clicked the day-first/month-first button".
// Python: `{**m, "transforms": {**m["transforms"], "dateFormatConfirmed": True}}`
const confirmed = (m: ImportMapping): ImportMapping => ({ ...m, transforms: { ...m.transforms, dateFormatConfirmed: true } });
let passed = 0; // how many `ok(...)` lines have printed
const ok = (name: string) => {
  passed++;
  console.log(`  ok  ${name}`);
};

// Refuse to run against anything but a local database: this script creates farms, users and
// pigs. Set ALLOW_NONLOCAL_TEST_DB=1 only for a throwaway remote database you own.
function assertLocalDatabase() {
  const host = (() => {
    try {
      return new URL(process.env.DATABASE_URL ?? "").hostname;
    } catch {
      return "";
    }
  })();
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host) && process.env.ALLOW_NONLOCAL_TEST_DB !== "1") {
    console.error(`Refusing to run: DATABASE_URL points at "${host || "(unreadable)"}", not a local database.`);
    process.exit(2);
  }
}

// `async function main()` = `async def main():`. Everything inside awaits database calls.
async function main() {
  assertLocalDatabase();
  // ---- SETUP: a brand-new farm and an admin user, unique per run (the timestamp avoids clashes) ----
  const stamp = Date.now();
  const farm = await db.farm.create({ data: { name: "Import smoke farm", joinCode: `SM${stamp}` } });
  const user = await db.user.create({
    data: { farmId: farm.id, email: `smoke-${stamp}@example.com`, passwordHash: "x", name: "Smoke", role: "ADMIN" },
  });
  // "ctx" = the logged-in caller. `as unknown as Ctx` just tells the type checker "trust me".
  const ctx = { userId: user.id, farmId: farm.id, role: "ADMIN", userName: "Smoke" } as unknown as Ctx;
  // count({...}) = how many pigs this farm has that match the filter. (A tiny Python-style helper.)
  const count = (where: object) => db.pig.count({ where: { farmId: farm.id, ...where } });
  // run(rows, mapping, dry) = call the real importPigs as this user.
  const run = (rows: unknown[], mapping: ImportMapping, dry: boolean) => importPigs(ctx, rows as never, mapping, dry);

  // Two pigs that already exist before any import: a boar (BOAR-1) and a REMOVED sow (GONE-1).
  const base = { farmId: farm.id, breed: "Duroc", dateOfBirth: new Date("2019-01-01") };
  const boar = await db.pig.create({ data: { ...base, tagId: "BOAR-1", sex: "MALE", castrated: false } });
  await db.pig.create({ data: { ...base, tagId: "GONE-1", sex: "FEMALE", deletedAt: new Date() } });

  // ========== SECTION 1: a file that already uses Nhoma's own column names ==========
  console.log("default template");
  // Five rows: two good, three bad (BAD-1 has no breed; KID-2's mother GONE-1 was removed;
  // GONE-1's tag is held by the removed pig).
  const rows: ImportRow[] = [
    { tagId: "KID-1", breed: "Large White", sex: "F", dateOfBirth: "2025-05-01", weightKg: "12.5", motherTagId: "MOM-1", fatherTagId: "BOAR-1", notes: "healthy piglet" },
    { tagId: "MOM-1", breed: "Duroc", sex: "FEMALE", dateOfBirth: "2022-01-01" },
    { tagId: "BAD-1", breed: "", sex: "F", dateOfBirth: "2022-01-01" },
    { tagId: "KID-2", breed: "Duroc", sex: "M", dateOfBirth: "2025-06-01", motherTagId: "GONE-1" },
    { tagId: "GONE-1", breed: "Duroc", sex: "F", dateOfBirth: "2022-01-01" },
  ];
  // A DRY RUN: validate only. (`true` as the last argument.)
  const dry = await run(rows, defaultMapping(), true);
  assert.equal(dry.valid, 2);
  assert.equal(dry.invalid, 3);
  assert.equal(await count({}), 2, "a dry run must not write"); // still just the 2 pre-existing pigs
  // Index the verdicts by tag: Python `{r["tagId"]: r for r in dry["results"]}`
  const byTag = Object.fromEntries(dry.results.map((r) => [r.tagId, r]));
  assert.match(byTag["KID-2"].errors.join(), /removed from the farm/);
  assert.match(byTag["GONE-1"].errors.join(), /removed pig/);
  ok("dry run validates and writes nothing; removed pigs can't be parents or reuse a tag");

  // The REAL import (`false` = not a dry run). Only the 2 valid rows should be written.
  assert.equal((await run(rows, defaultMapping(), false)).imported, 2);
  // Now look in the database to check the links were made correctly.
  const kid = await db.pig.findFirstOrThrow({ where: { farmId: farm.id, tagId: "KID-1" } });
  const mom = await db.pig.findFirstOrThrow({ where: { farmId: farm.id, tagId: "MOM-1" } });
  assert.equal(kid.motherId, mom.id); // mother is the pig created in the SAME file
  assert.equal(kid.fatherId, boar.id, "father linked to an existing farm pig"); // father was already on the farm
  const weight = await db.weightRecord.findUniqueOrThrow({ where: { id: kid.currentWeightId! } });
  assert.equal(weight.weightKg, 12.5);
  const notes = await db.note.findMany({ where: { pigId: kid.id } });
  assert.deepEqual([notes.length, notes[0].farmId, notes[0].authorId], [1, farm.id, user.id]);
  const breeds = await db.breed.findMany({ where: { farmId: farm.id }, orderBy: { name: "asc" } });
  assert.deepEqual(breeds.map((b) => b.name), ["Duroc", "Large White"]);
  assert.equal(await db.auditLog.count({ where: { farmId: farm.id, action: "IMPORT" } }), 1);
  ok("real import links parents, weight, note, breeds and writes one audit entry");

  // Importing the same two rows again: every row is now a duplicate, so nothing is valid.
  assert.equal((await run(rows.slice(0, 2), defaultMapping(), true)).valid, 0);
  ok("re-importing the same file is detected as duplicates");

  // 2001 rows is over the 2000-row limit, so the server must refuse with a specific error code.
  // `Array.from({ length: 2001 }, (_, i) => ...)` = `[... for i in range(2001)]`.
  const tooMany = Array.from({ length: 2001 }, (_, i) => ({ tagId: `X-${i}`, breed: "Duroc", sex: "F", dateOfBirth: "2022-01-01" }));
  await assert.rejects(() => run(tooMany, defaultMapping(), true), (e) => e instanceof ServiceError && e.code === "IMPORT_TOO_LARGE");
  ok("more than 2000 rows is refused with a clear error");

  // ========== SECTION 2: a French farm's file (different headers, words, date and number style) ==========
  console.log("a French farm's file");
  // Note the farm's own column names ("Numéro", "Race", ...), "Truie"/"Verrat" for sow/boar,
  // day-first dates, and decimal commas in the weights ("180,5").
  const frRecords = [
    { Numéro: "FR-T1", Race: "Landrace", Sexe: "Truie", "Date de naissance": "15/01/2024", "Poids (kg)": "180,5", Mère: "", Castré: "n/a" },
    { Numéro: "FR-V1", Race: "Duroc", Sexe: "Verrat", "Date de naissance": "20/03/2024", "Poids (kg)": "210", Mère: "", Castré: "oui" },
    { Numéro: "FR-P1", Race: "Landrace", Sexe: "Truie", "Date de naissance": "25/06/2025", "Poids (kg)": "12,5", Mère: "FR-T1", Castré: "" },
  ];
  // Ask the rule-based guesser (suggest.ts) to propose a mapping from the headers + rows.
  const suggested = suggestMapping(["Numéro", "Race", "Sexe", "Date de naissance", "Poids (kg)", "Mère", "Castré"], frRecords);
  // The ONLY thing it should leave for a person is confirming the date order.
  assert.deepEqual(suggested.unresolved.map((u) => u.kind), ["confirmDateOrder"], "only the date order is left for a person");
  ok("suggestMapping needs nothing from a person except the date order");

  // A dry run is allowed even though the date order is unconfirmed (it only previews).
  assert.equal((await run(frRecords, suggested.mapping, true)).valid, 3);
  ok("a dry run is allowed before the date order is confirmed");

  // A REAL import with the date order still unconfirmed must be REFUSED by the server,
  // and nothing may have been written. This is the human-in-the-loop guarantee.
  await assert.rejects(() => run(frRecords, suggested.mapping, false), (e) => e instanceof ServiceError && e.code === "DATE_ORDER_UNCONFIRMED");
  assert.equal(await count({ tagId: { startsWith: "FR-" } }), 0);
  ok("the server REFUSES to write until a person confirms day vs month");

  // Now "the human clicks day-first" (confirmed(...)) and the import is allowed.
  assert.equal((await run(frRecords, confirmed(suggested.mapping), false)).imported, 3);
  const frP = await db.pig.findFirstOrThrow({ where: { farmId: farm.id, tagId: "FR-P1" } });
  const frT = await db.pig.findFirstOrThrow({ where: { farmId: farm.id, tagId: "FR-T1" } });
  const frV = await db.pig.findFirstOrThrow({ where: { farmId: farm.id, tagId: "FR-V1" } });
  assert.equal(frP.motherId, frT.id);
  assert.equal(frP.sex, "FEMALE"); // "Truie" was translated
  assert.equal(frP.dateOfBirth.toISOString().slice(0, 10), "2025-06-25"); // "25/06/2025" read day-first
  assert.equal(frV.castrated, true, '"oui" means castrated');
  assert.equal(frT.castrated, null, "a sow's 'n/a' is ignored, not an error");
  assert.equal((await db.weightRecord.findFirstOrThrow({ where: { pigId: frP.id } })).weightKg, 12.5); // "12,5" read as 12.5
  // The audit log must say which date order was used.
  const audit = await db.auditLog.findFirstOrThrow({ where: { farmId: farm.id, action: "IMPORT" }, orderBy: { createdAt: "desc" } });
  assert.match(audit.summary, /dates read as dd\/MM\/yyyy/);
  ok("confirmed import: Truie->FEMALE, day-first dates, decimal commas, oui->castrated, mother link, audit says which order");

  // ========== SECTION 2b: a file with only a CLASS column (what the farm calls each pig) ==========
  console.log("a file whose only sex information is a class column");
  // No Sex column: "Sow", "Boars", "Barrow" say the sex, and boar/barrow say whether the pig is castrated.
  // The age class column is only a claim about the birth date; it must never reach the database.
  const clsRecords = [
    { Tag: "CL-S1", Breed: "Landrace", Class: "Sow", "Age Class": "Finisher", Born: "2024-01-10" },
    { Tag: "CL-B1", Breed: "Duroc", Class: "Boars", "Age Class": "Finisher", Born: "2024-02-10" },
    { Tag: "CL-H1", Breed: "Duroc", Class: "Stag", "Age Class": "Piglet", Born: "2024-03-10" },
  ];
  const clsMapping = suggestMapping(["Tag", "Breed", "Class", "Age Class", "Born"], clsRecords).mapping;
  assert.equal(clsMapping.fields.classification?.source, "Class"); // "Stag" is not a built-in word, so the header decides: a general class column
  assert.equal(clsMapping.fields.ageClassification?.source, "Age Class");
  // "Stag" is a farm word nobody has translated yet: that row is refused, the others are fine.
  assert.equal((await run(clsRecords, clsMapping, true)).valid, 2);
  const withFarmWord = { ...clsMapping, transforms: { ...clsMapping.transforms, classValues: { Stag: "barrow" as const } } };
  assert.equal((await run(clsRecords, withFarmWord, true)).valid, 3);
  assert.equal((await run(clsRecords, withFarmWord, false)).imported, 3);
  const clsPig = (tagId: string) => db.pig.findFirstOrThrow({ where: { farmId: farm.id, tagId } });
  assert.deepEqual([(await clsPig("CL-S1")).sex, (await clsPig("CL-B1")).sex, (await clsPig("CL-H1")).sex], ["FEMALE", "MALE", "MALE"]);
  assert.deepEqual([(await clsPig("CL-S1")).castrated, (await clsPig("CL-B1")).castrated, (await clsPig("CL-H1")).castrated], [null, false, true]);
  ok("a class column fills in sex and castrated; a farm word is translated through classValues; no class is stored");

  // ========== SECTION 3: the same text, two meanings ==========
  console.log("day vs month really matters");
  // Same cell "03/04/2024" imported twice with two different (confirmed) date orders.
  const ambiguous = [{ tagId: "AMB-1", breed: "Duroc", sex: "F", dateOfBirth: "03/04/2024" }];
  const dayFirst = confirmed({ ...defaultMapping(), transforms: { ...defaultMapping().transforms, dateFormat: "dd/MM/yyyy" } });
  const monthFirst = confirmed({ ...defaultMapping(), transforms: { ...defaultMapping().transforms, dateFormat: "MM/dd/yyyy" } });
  await run(ambiguous, dayFirst, false);
  await run([{ ...ambiguous[0], tagId: "AMB-2" }], monthFirst, false);
  // dob(tag) = the stored birth date of that pig as "YYYY-MM-DD".
  const dob = async (tagId: string) => (await db.pig.findFirstOrThrow({ where: { farmId: farm.id, tagId } })).dateOfBirth.toISOString().slice(0, 10);
  assert.deepEqual([await dob("AMB-1"), await dob("AMB-2")], ["2024-04-03", "2024-03-04"]);
  ok("the same cell 03/04/2024 stores 2024-04-03 day-first and 2024-03-04 month-first");

  // ========== SECTION 4: commas and periods in numbers ==========
  console.log("commas and periods");
  // "1,200" could be 1200 (English: comma = thousands) or 1.2 (European: comma = decimal).
  const weights = [{ tagId: "NUM-1", breed: "Duroc", sex: "F", dateOfBirth: "2024-03-04", weightKg: "1,200" }];
  // Unconfirmed -> the server must refuse a real import and write nothing.
  await assert.rejects(() => run(weights, defaultMapping(), false), (e) => e instanceof ServiceError && e.code === "NUMBER_FORMAT_UNCONFIRMED");
  assert.equal(await count({ tagId: "NUM-1" }), 0);
  ok("the server REFUSES to write an ambiguous weight (1,200) until the number format is confirmed");

  // Confirmed English vs confirmed European: the SAME cell must store different weights.
  // `"en" as const` keeps TypeScript from widening the literal to a generic string.
  const english = { ...defaultMapping(), transforms: { ...defaultMapping().transforms, numberFormat: "en" as const, numberFormatConfirmed: true } };
  const european = { ...english, transforms: { ...english.transforms, numberFormat: "eu" as const } };
  await run(weights, english, false);
  await run([{ ...weights[0], tagId: "NUM-2" }], european, false);
  // kg(tag) = the stored current weight of that pig.
  const kg = async (tagId: string) => {
    const pig = await db.pig.findFirstOrThrow({ where: { farmId: farm.id, tagId } });
    return (await db.weightRecord.findUniqueOrThrow({ where: { id: pig.currentWeightId! } })).weightKg;
  };
  assert.deepEqual([await kg("NUM-1"), await kg("NUM-2")], [1200, 1.2]);
  ok('the same cell "1,200" stores 1200 kg with a thousands comma (English) and 1.2 kg with a decimal comma (European)');

  // ========== SECTION 5: size / speed ==========
  console.log("a big batch");
  // One sow plus 1500 piglets, each with a weight, a note and the sow as mother, imported in ONE call.
  const big: ImportRow[] = [{ tagId: "SOW-0", breed: "Landrace", sex: "F", dateOfBirth: "2021-01-01" }];
  for (let i = 1; i <= 1500; i++) // a C-style loop: `for i in range(1, 1501)`
    big.push({ tagId: `BIG-${i}`, breed: i % 2 ? "Landrace" : "Mixed Breed", sex: i % 3 ? "F" : "M", dateOfBirth: "2025-09-01", weightKg: "20", motherTagId: "SOW-0", notes: `note ${i}` });
  const t0 = Date.now(); // start a stopwatch (milliseconds since 1970)
  assert.equal((await run(big, defaultMapping(), false)).imported, 1501);
  assert.equal(await count({ motherId: { not: null }, tagId: { startsWith: "BIG-" } }), 1500);
  ok(`1,501 pigs with weights, notes and parent links in one transaction (${((Date.now() - t0) / 1000).toFixed(1)}s)`);


  // ========== SECTION 6: free-form names, optional tags, unique names ==========
  console.log("names and tags");
  const mk = (extra: object) =>
    createPig(ctx, { breed: "Duroc", sex: "FEMALE", dateOfBirth: new Date("2020-01-01"), ...extra } as never);
  const dupName = (e: unknown) => e instanceof ServiceError && e.code === "DUPLICATE_NAME" && /same name/.test(e.message);

  // Nothing is named yet, so the suggestion is the first name in the scheme and it reserves nothing.
  assert.equal(await suggestNextName(ctx), "A100");
  assert.equal(await suggestNextName(ctx), "A100");
  const a100 = await mk({ tagId: "N-1", name: "A100" });
  await mk({ tagId: "N-2", name: "B100" });
  assert.equal(await suggestNextName(ctx), "C100");
  await mk({ tagId: "N-3", name: "Z999" }); // a far-away name does not move the suggestion
  await mk({ tagId: "N-4", name: "Bella" }); // a name outside the scheme never blocks it
  assert.equal(await suggestNextName(ctx), "C100");
  ok("the suggested name is the lowest free A100-style name; custom and free-form names do not move it");

  await mk({ tagId: "C100" }); // an older pig whose TAG is C100: suggesting the name C100 would collide with it
  assert.equal(await suggestNextName(ctx), "D100");
  ok("a name already used as some pig's tag is skipped by the suggestion");

  // Names are free text, kept as typed.
  const bella = await db.pig.findFirstOrThrow({ where: { farmId: farm.id, tagId: "N-4" } });
  assert.equal(bella.name, "Bella");
  ok("a name does not have to follow the scheme and is stored as typed");

  // Two pigs cannot share a name (case does not matter), and nothing is written when refused.
  await assert.rejects(() => mk({ tagId: "N-5", name: "Bella" }), dupName);
  await assert.rejects(() => mk({ tagId: "N-6", name: "bella" }), dupName);
  await assert.rejects(() => mk({ tagId: "N-7", name: "A100" }), dupName);
  assert.equal(await count({ tagId: { in: ["N-5", "N-6", "N-7"] } }), 0, "a refused name leaves no half-created pig");
  ok("a name that is already used is refused with a clear message, ignoring case");

  // Two simultaneous saves of the same name: exactly one wins (the unique index backs up the check).
  const race = await Promise.allSettled([mk({ tagId: "N-R1", name: "Rex" }), mk({ tagId: "N-R2", name: "Rex" }), mk({ tagId: "N-R3", name: "REX" })]);
  assert.equal(race.filter((r) => r.status === "fulfilled").length, 1);
  assert.ok(race.filter((r) => r.status === "rejected").every((r) => dupName((r as PromiseRejectedResult).reason)));
  ok("three simultaneous saves of one name: one succeeds, the others get the same clear error");

  // Pigs without a name are fine, many of them.
  await mk({ tagId: "N-8" });
  await mk({ tagId: "N-9" });
  ok("any number of pigs can have no name");

  // Renaming.
  await assert.rejects(() => updatePig(ctx, a100.id, { name: "Bella" }), dupName);
  await updatePig(ctx, a100.id, { name: "a100" }); // a pig may change the case of its own name
  assert.equal((await db.pig.findUniqueOrThrow({ where: { id: a100.id } })).name, "a100");
  await updatePig(ctx, a100.id, { name: "A100" });
  ok("renaming to a name in use is refused; a pig may keep or re-case its own name");

  // A pig with no tag is shown, found and searched by its name.
  const loose = await mk({ name: "Pigletta" });
  assert.equal(loose.tagId, null);
  const found = await getPigByTag(ctx, "Pigletta");
  assert.equal(found?.id, loose.id);
  assert.equal(found?.tagId, "Pigletta", "the name is shown in place of the missing tag");
  assert.equal(found?.hasTag, false);
  assert.deepEqual((await listPigs(ctx, { search: "GLETTA" })).pigs.map((p) => p.id), [loose.id]);
  const options = await searchPigOptions(ctx, "GLETTA");
  assert.deepEqual(options.map((o) => [o.id, o.name, o.tagId]), [[loose.id, "Pigletta", "Pigletta"]]);
  ok("a pig without a tag is shown, opened and searched by its name, ignoring case");

  // One label, one pig: a tagless pig's name and other pigs' tags never collide (ignoring case).
  const tagClash = (e: unknown) => e instanceof ServiceError && e.code === "DUPLICATE_TAG_ID";
  await assert.rejects(() => mk({ tagId: "n-1" }), tagClash); // "N-1" exists: tags ignore case
  await assert.rejects(() => mk({ tagId: "PIGLETTA" }), tagClash); // a tagless pig is called Pigletta
  await assert.rejects(() => mk({ name: "n-2" }), (e) => e instanceof ServiceError && e.code === "NAME_IS_A_TAG");
  await mk({ tagId: "N-NT", name: "n-2-friend" }); // a pig WITH a tag may have any free name
  ok("tags are unique ignoring case, and a tagless pig's name can never be another pig's tag (or vice versa)");

  // The CSV import can name a tagless pig as a parent, and refuses a new tag equal to its name.
  const mama = await mk({ name: "Mama", dateOfBirth: new Date("2019-01-01") });
  const mamaImport = await run(
    [
      { tagId: "MAMA-KID", breed: "Duroc", sex: "F", dateOfBirth: "2024-01-01", motherTagId: "mama" },
      { tagId: "Mama", breed: "Duroc", sex: "F", dateOfBirth: "2024-01-01" },
    ],
    defaultMapping(),
    false,
  );
  assert.equal(mamaImport.imported, 1);
  assert.match(mamaImport.results[1].errors.join(), /is the name of a pig on the farm that has no tag/);
  assert.equal((await db.pig.findFirstOrThrow({ where: { farmId: farm.id, tagId: "MAMA-KID" } })).motherId, mama.id);
  ok("a CSV can name a tagless parent by its name, and cannot reuse that name as a tag");

  // Export writes real values: blank tag for a tagless pig, its name in its own column, parents by tag or name.
  const exported = await exportPigs(ctx);
  const mamaRow = exported.find((r) => r.name === "Mama")!;
  const kidRow = exported.find((r) => r.tagId === "MAMA-KID")!;
  assert.deepEqual([mamaRow.tagId, mamaRow.name, kidRow.motherTagId], ["", "Mama", "Mama"]);
  ok("export keeps tag and name apart, so a re-import reads the same pigs and parents back");

  // An unrelated edit does not touch a birth date stored with a time of day.
  const timed = await mk({ tagId: "N-TIME", dateOfBirth: new Date("2020-03-03T15:00:00Z") });
  await updatePig(ctx, timed.id, { breed: "Landrace", dateOfBirth: new Date("2020-03-03") });
  assert.equal((await db.pig.findUniqueOrThrow({ where: { id: timed.id } })).dateOfBirth.toISOString(), "2020-03-03T15:00:00.000Z");
  ok("a birth date is compared by day: the same day sent by a form changes nothing");

  // A pig needs a tag or a name.
  await assert.rejects(() => updatePig(ctx, loose.id, { name: null }), (e) => e instanceof ServiceError && e.code === "INVALID_INPUT");
  await updatePig(ctx, loose.id, { tagId: "N-L", name: null });
  assert.equal((await db.pig.findUniqueOrThrow({ where: { id: loose.id } })).name, null);
  ok("a pig keeps at least a tag or a name");

  // Tags are still unique.
  await assert.rejects(() => mk({ tagId: "N-1" }), (e) => e instanceof ServiceError && e.code === "DUPLICATE_TAG_ID");
  ok("a duplicate tag is still refused");

  // ========== SECTION 7: a parent must be older than its offspring (CSV import) ==========
  console.log("parent older than child");
  const older = await run(
    [
      { tagId: "AGE-P", breed: "Duroc", sex: "F", dateOfBirth: "2023-01-01" },
      { tagId: "AGE-OK", breed: "Duroc", sex: "F", dateOfBirth: "2024-01-01", motherTagId: "AGE-P" },
      { tagId: "AGE-YOUNG", breed: "Duroc", sex: "F", dateOfBirth: "2022-01-01", motherTagId: "AGE-P" }, // mother born after
      { tagId: "AGE-TWIN", breed: "Duroc", sex: "F", dateOfBirth: "2023-01-01", motherTagId: "AGE-P" }, // same day
      { tagId: "AGE-EXIST", breed: "Duroc", sex: "F", dateOfBirth: "2018-01-01", fatherTagId: "BOAR-1" }, // BOAR-1 (existing) born 2019
      { tagId: "LOOP-A", breed: "Duroc", sex: "F", dateOfBirth: "2021-01-01", motherTagId: "LOOP-B" },
      { tagId: "LOOP-B", breed: "Duroc", sex: "F", dateOfBirth: "2021-06-01", motherTagId: "LOOP-A" },
    ],
    defaultMapping(),
    true,
  );
  const verdict = Object.fromEntries(older.results.map((r) => [r.tagId, r]));
  assert.equal(verdict["AGE-OK"].ok, true);
  assert.match(verdict["AGE-YOUNG"].errors.join(), /must be born before this pig/);
  assert.match(verdict["AGE-TWIN"].errors.join(), /must be born before this pig/);
  assert.match(verdict["AGE-EXIST"].errors.join(), /Father "BOAR-1" \(born 2019-01-01\) must be born before this pig \(born 2018-01-01\)/);
  assert.equal(verdict["LOOP-A"].ok === false || verdict["LOOP-B"].ok === false, true, "a two-pig family loop is refused");
  ok("a parent born on or after its offspring is refused, for parents in the file and on the farm; a two-pig loop cannot pass");

  // ========== SECTION 8: breeding relatedness (family tree only) ==========
  console.log("breeding relatedness");
  // F, M founders (2016) -> S1 (sow), S2 (boar) full siblings (2018)
  // S1 x X1 -> A (sow);  Y x S2 -> B (boar)  (A and B are first cousins);  A x X2 -> C (sow);  Y2 x B -> D (boar)
  const tree = async (tag: string, sex: "MALE" | "FEMALE", dob: string, motherId?: string, fatherId?: string) =>
    (await createPig(ctx, { tagId: tag, breed: "Duroc", sex, dateOfBirth: new Date(dob), motherId, fatherId } as never)).id;
  const F = await tree("T-F", "FEMALE", "2016-01-01"), M = await tree("T-M", "MALE", "2016-01-01");
  const S1 = await tree("T-S1", "FEMALE", "2018-01-01", F, M), S2 = await tree("T-S2", "MALE", "2018-01-01", F, M);
  const X1 = await tree("T-X1", "MALE", "2018-01-01"), Y = await tree("T-Y", "FEMALE", "2018-01-01");
  const A = await tree("T-A", "FEMALE", "2020-01-01", S1, X1), B = await tree("T-B", "MALE", "2020-01-01", Y, S2);
  const X2 = await tree("T-X2", "MALE", "2020-01-01"), Y2 = await tree("T-Y2", "FEMALE", "2020-01-01");
  const C = await tree("T-C", "FEMALE", "2022-01-01", A, X2), D = await tree("T-D", "MALE", "2022-01-01", Y2, B);
  const tooRelated = (e: unknown) => e instanceof ServiceError && e.code === "TOO_RELATED";
  const cross = (sowId: string, boarId: string | null, overrideReason?: string) =>
    recordCrossing(ctx, { sowId, boarId, crossingDate: new Date("2026-12-01"), overrideReason });

  await assert.rejects(() => cross(S1, S2), (e) => tooRelated(e) && /siblings/.test((e as Error).message));
  await assert.rejects(() => cross(S1, M), (e) => tooRelated(e) && /parent and offspring/.test((e as Error).message));
  await assert.rejects(() => cross(A, B), (e) => tooRelated(e) && /first cousins/.test((e as Error).message));
  await assert.rejects(() => cross(C, M), (e) => tooRelated(e) && /great-grandparent/.test((e as Error).message));
  assert.equal(await db.breeding.count({ where: { farmId: farm.id, sowId: { in: [S1, A, C] } } }), 0, "a blocked pair writes nothing");
  ok("siblings, parent x offspring, first cousins and great-grandparent x great-grandchild are all refused");

  await cross(C, D); // second cousins share an ancestor 3 and 3 generations back (sum 6)
  await cross(A, null); // an unknown or off-farm boar has no recorded ancestry to compare
  assert.equal((await db.breeding.findFirstOrThrow({ where: { sowId: C } })).relatednessOverrideReason, null);
  ok("second cousins and an unrecorded boar are allowed, with no reason needed");

  // Going ahead anyway needs a reason, and the reason is kept with the breeding and in the audit log.
  await assert.rejects(() => cross(S1, S2, "   "), tooRelated);
  await cross(S1, S2, "No other boar available this season");
  const overridden = await db.breeding.findFirstOrThrow({ where: { sowId: S1 } });
  assert.equal(overridden.relatednessOverrideReason, "No other boar available this season");
  const crossingAudit = await db.auditLog.findFirstOrThrow({ where: { farmId: farm.id, entityId: S1, action: "BREEDING" } });
  assert.match(crossingAudit.summary, /bred anyway: No other boar available this season/);
  ok("a related pair is recorded only with a written reason, kept on the breeding and in the audit log");

  assert.deepEqual(await getPairRelatedness(ctx, A, B), { related: true, description: "first cousins (they share a grandparent)" });
  assert.deepEqual(await getPairRelatedness(ctx, C, D), { related: false, description: null });
  ok("the form's pre-check gives the same answer as the save");

  // The tree stays in time order when a birth date is edited, in both directions.
  const badParent = (e: unknown) => e instanceof ServiceError && e.code === "INVALID_PARENT";
  await assert.rejects(() => updatePig(ctx, S1, { dateOfBirth: new Date("2015-06-01") }), badParent); // before its mother (2016)
  await assert.rejects(() => updatePig(ctx, S1, { dateOfBirth: new Date("2020-01-01") }), (e) => badParent(e) && /offspring/.test((e as Error).message)); // same day as its child A
  await updatePig(ctx, S1, { dateOfBirth: new Date("2018-06-01") }); // still between its parents and its child
  assert.equal((await db.pig.findUniqueOrThrow({ where: { id: S1 } })).dateOfBirth.toISOString().slice(0, 10), "2018-06-01");
  ok("editing a birth date cannot make a pig older than its parents or younger than its offspring");


  // ========== SECTION 9: a pig with no tag, through every screen's data ==========
  // Regression guard: any read or write path that forgets a pig can be tagless would show
  // "null" or "(unnamed)" instead of its name. Drive a tagless sow and boar through weights,
  // breeding, farrowing, alerts, sale and export, then check what each screen would show.
  console.log("a pig with no tag, everywhere");
  const rosie = await createPig(ctx, { name: "Rosie", breed: "Duroc", sex: "FEMALE", dateOfBirth: new Date("2021-01-01") } as never);
  const brutus = await createPig(ctx, { name: "Brutus", breed: "Duroc", sex: "MALE", dateOfBirth: new Date("2021-02-01") } as never);
  const seller = await createPig(ctx, { name: "Goner", breed: "Duroc", sex: "MALE", dateOfBirth: new Date("2021-03-01") } as never);
  assert.deepEqual([rosie.tagId, brutus.tagId], [null, null]);
  await recordWeight(ctx, { pigId: rosie.id, weightKg: 140, measuredAt: new Date() });
  const rosieBreeding = await recordCrossing(ctx, { sowId: rosie.id, boarId: brutus.id, crossingDate: new Date("2026-08-01") });
  await recordFarrowing(ctx, { breedingId: rosieBreeding.id, farrowedAt: new Date("2026-11-23"), bornAlive: 9, stillborn: 0 });
  await recordCrossing(ctx, { sowId: rosie.id, boarId: brutus.id, crossingDate: new Date("2026-12-01") });
  await markSold(ctx, seller.id, new Date("2026-12-02"));
  await reconcileFarm(farm.id); // writes alerts (e.g. stale weight) whose text names the pig

  const labels: string[] = [];
  const pregnancy = (await listActivePregnancies(ctx)).find((p) => p.sowId === rosie.id)!;
  labels.push(pregnancy.sowTag, pregnancy.boarTag!);
  assert.deepEqual([pregnancy.sowTag, pregnancy.boarTag], ["Rosie", "Brutus"]);
  const litter = (await listRecentLitters(ctx, 100)).find((l) => l.sowTag === "Rosie");
  assert.ok(litter, "the litter is listed under the sow's name");
  const weighed = (await recentWeightUpdates(farm.id, 50)).find((w) => w.pigTag === "Rosie");
  assert.ok(weighed, "the weight update is listed under the pig's name");
  const profile = (await getPigByTag(ctx, "Rosie"))!;
  labels.push(profile.tagId, ...profile.breedingHistory.map((b) => b.boarTag ?? ""));
  assert.equal(profile.breedingHistory[0].boarTag, "Brutus");
  const boarProfile = (await getPigByTag(ctx, "Brutus"))!;
  assert.ok(boarProfile.siredBreedings.every((b) => b.sowTag === "Rosie"));
  assert.equal((await getPigLineage(ctx, "Rosie"))?.self.tagId, "Rosie");
  const row = (await listPigs(ctx, { search: "Rosie" })).pigs.find((p) => p.id === rosie.id)!;
  assert.deepEqual([row.tagId, row.name, row.hasTag], ["Rosie", "Rosie", false]);
  const breedingCsv = await exportBreedings(ctx);
  assert.ok(breedingCsv.some((r) => r.sowTag === "Rosie" && r.boarTag === "Brutus"));
  const alerts = await listNotifications(ctx, { limit: 500 });
  labels.push(...alerts.filter((n) => n.pigTag).map((n) => n.pigTag!), ...alerts.map((n) => n.message));
  const audits = await db.auditLog.findMany({ where: { farmId: farm.id, entityId: { in: [rosie.id, brutus.id, seller.id] } } });
  labels.push(...audits.map((a) => a.summary));
  assert.ok(audits.some((a) => /Goner/.test(a.summary)), "selling a tagless pig names it in the audit log");
  const bad = labels.filter((l) => /\bnull\b|\(unnamed\)|undefined/.test(l));
  assert.deepEqual(bad, [], "no label, alert or audit entry may say null, undefined or (unnamed)");
  ok(`a tagless pig shows its name in pregnancies, litters, weights, profile, family tree, list, exports, ${alerts.length} alerts and ${audits.length} audit entries`);


  // ========== SECTION 10: fixes from the outside review of PR #6 ==========
  console.log("outside-review fixes");
  const add = (extra: object) =>
    createPig(ctx, { breed: "Duroc", sex: "FEMALE", dateOfBirth: new Date("2020-01-01"), ...extra } as never);
  const isCode = (code: string) => (e: unknown) => e instanceof ServiceError && e.code === code;

  // Postgres owns label uniqueness: tags racing in different case, and a tag racing a tagless name.
  for (let round = 0; round < 5; round++) {
    const caseRace = await Promise.allSettled([add({ tagId: `RACE-${round}` }), add({ tagId: `race-${round}` })]);
    assert.equal(caseRace.filter((r) => r.status === "fulfilled").length, 1, `case race, round ${round}`);
    const crossRace = await Promise.allSettled([add({ tagId: `X-${round}` }), add({ name: `x-${round}` })]);
    assert.equal(crossRace.filter((r) => r.status === "fulfilled").length, 1, `tag-vs-name race, round ${round}`);
    for (const r of [...caseRace, ...crossRace])
      if (r.status === "rejected")
        assert.ok(isCode("DUPLICATE_TAG_ID")(r.reason) || isCode("NAME_IS_A_TAG")(r.reason), String(r.reason));
  }
  ok("five rounds of racing saves: one label always means one pig (tags in any case, tag vs tagless name)");

  // labelKey is computed by Postgres and follows every change.
  const keyed = await add({ tagId: "AbC-1", name: "Zoe" });
  const keyOf = async (id: string) => (await db.pig.findUniqueOrThrow({ where: { id } })).labelKey;
  assert.equal(await keyOf(keyed.id), "abc-1");
  await updatePig(ctx, keyed.id, { tagId: null });
  assert.equal(await keyOf(keyed.id), "zoe");
  ok("the label key is the lower-cased tag, or the name when there is no tag, kept by Postgres");

  // The live tag check gives the same answer as the save.
  assert.ok(await findTagClash(farm.id, "abc-1") === null, "freed tag is available again");
  assert.ok(await findTagClash(farm.id, "zoe"), "a tagless pig's name is not available as a tag");
  assert.ok(await findTagClash(farm.id, "n-1"), "tags match in any case");
  ok("the form's live tag check uses the same rule as saving");

  // createPig, called directly, still needs a tag or a name.
  await assert.rejects(() => add({}), isCode("INVALID_INPUT"));
  ok("a pig with neither a tag nor a name is refused by the service, not only by the form");

  // A parent born the same day is refused whatever the time of day.
  const dawnSow = await add({ tagId: "DAWN-SOW", dateOfBirth: new Date("2021-05-05T00:00:00Z") });
  await assert.rejects(() => add({ tagId: "DUSK-KID", dateOfBirth: new Date("2021-05-05T23:00:00Z"), motherId: dawnSow.id }), isCode("INVALID_PARENT"));
  await add({ tagId: "NEXT-DAY-KID", dateOfBirth: new Date("2021-05-06T00:30:00Z"), motherId: dawnSow.id });
  ok("createPig compares parent and child by calendar day, like edits and the import");

  // Override reasons are checked by the service, and a reason for an unrelated pair is not logged.
  const pa = await add({ tagId: "R-DAM", dateOfBirth: new Date("2015-01-01") });
  const pb = await createPig(ctx, { tagId: "R-SIRE", breed: "Duroc", sex: "MALE", dateOfBirth: new Date("2015-01-01") } as never);
  const sis = await add({ tagId: "R-SIS", dateOfBirth: new Date("2017-01-01"), motherId: pa.id, fatherId: pb.id });
  const bro = await createPig(ctx, { tagId: "R-BRO", breed: "Duroc", sex: "MALE", dateOfBirth: new Date("2017-01-01"), motherId: pa.id, fatherId: pb.id } as never);
  const stranger = await createPig(ctx, { tagId: "R-STRANGER", breed: "Duroc", sex: "MALE", dateOfBirth: new Date("2015-01-01") } as never);
  const crossOn = (boarId: string, overrideReason?: string) =>
    recordCrossing(ctx, { sowId: sis.id, boarId, crossingDate: new Date("2026-12-01"), overrideReason });
  await assert.rejects(() => crossOn(bro.id, "."), isCode("TOO_RELATED"));
  await assert.rejects(() => crossOn(bro.id, "x".repeat(501)), isCode("INVALID_INPUT"));
  await crossOn(stranger.id, "this pair is not related at all");
  const strangerAudit = await db.auditLog.findFirstOrThrow({ where: { farmId: farm.id, entityId: sis.id, action: "BREEDING" } });
  assert.equal(JSON.stringify(strangerAudit.after ?? {}).includes("not related at all"), false);
  assert.equal((await db.breeding.findFirstOrThrow({ where: { sowId: sis.id } })).relatednessOverrideReason, null);
  ok('an override reason like "." or over 500 characters is refused by the service; one sent for an unrelated pair is not logged');

  console.log(`\n${passed} checks passed`);
}

// Run main(). On success disconnect from the database; on any failure print the error and exit code 1.
// (`.then(...).catch(...)` is the older style of Python's `try: await main() except: ...`.)
main()
  .then(() => db.$disconnect())
  .catch(async (e) => {
    console.error("\nIMPORT SMOKE FAILED:", e);
    await db.$disconnect();
    process.exit(1);
  });
