# CSV import: a guide for people who read Python

This folder turns a farm's messy spreadsheet into clean Nhoma pigs. Every file
has a comment block at the top explaining what it is for, and TypeScript syntax
is translated into Python inline ("Python: ..."). Start here, then read the files
in the order below.

## The pipeline

```
 uploaded file (bytes)
      |  decode.ts      bytes -> text            (UTF-8, UTF-16, or old Windows code pages)
      v
 text
      |  parse.ts       text -> list of dicts    (Papa.parse underneath; like csv.DictReader)
      |                 also records each row's real LINE in the file, and marks rows with
      |                 extra cells (an unquoted comma), and refuses a file with an unclosed quote
      v
 records = [{"Pig No": "GH-001", "Sex": "Sow", ...}, ...]       <- the FARM's own column names
 meta    = [{"line": 2}, {"line": 5, "extraCells": 1}, ...]     <- where each record came from
      |  suggest.ts     guess a mapping          (headers + sample values; no AI)
      |  mapping.ts     the mapping format + checks + applyMapping
      v
 mapping = {"fields": {...}, "transforms": {...}}               <- a plain JSON "recipe"
      |  applyMapping(records, mapping)
      v
 rows = [{"tagId": "GH-001", "sex": "FEMALE", "dateOfBirth": "2024-03-12", ...}]   <- Nhoma's columns
      |  validate.ts    which rows are OK?
      v
 verdicts + valid rows
      |  import.service.ts   (src/server/services/)  the ONLY step that writes to the database
      v
 pigs in Postgres
```

A **dry run** stops before the last step and just returns the verdicts. The mapping
screen and the validation report in the browser are built on exactly these functions.

## Read the files in this order

| # | File | One-line purpose | Pure? |
|---|---|---|---|
| 1 | `columns.ts` | Constants: Nhoma's column names (9 original + 6 optional), size limits | yes |
| 2 | `mapping.ts` | **The mapping format**, the human-confirmation guards, `applyMapping` | yes |
| 3 | `validate.ts` | Row-by-row rules: required fields, duplicates, parents | yes |
| 4 | `suggest.ts` | The rule-based guesser = the **baseline an AI must beat** | yes |
| 5 | `decode.ts` | Bytes to text (encodings) | yes |
| 6 | `parse.ts` | CSV text -> rows, with line numbers and extra-cell marks | yes |
| 6b | `export-csv.ts` | The export file: columns, formula guard, byte-order mark | yes |
| 7 | `../../server/services/import.service.ts` | The database write, with the server-side refusals | no (database) |

"Pure" means: no database, no network, no clock; the same inputs always give the
same outputs. Pure functions are what the Python evaluations will exercise.

## Columns

Original nine: `tagId, breed, sex, dateOfBirth, weightKg, motherTagId, fatherTagId, castrated, notes`.
Optional (matched by header when the file has them; this is what lets an export come back whole):
`name` (a pig needs a tag ID **or** a name), `status` (active / sold / dead / inactive; the derived
statuses such as "ready for market" just mean active), `soldAt`, `diedAt`, `breedingStock`,
`readyForCrossing`. A sold or dead pig needs its date; a status that contradicts the dates is a row error.
A blank castrated cell on a boar is "not stated" (stored as unknown), not "no".

Rules worth knowing:

- **Two-digit years are 20yy, no pivot.** `dd/MM/yy`, `MM/dd/yy` and `dd-MMM-yy` read `24` as 2024 and
  `98` as **2098** (not 1998).
- **`parseDate` is a pure calendar reader.** It reads any real year and gives `None` only for text that is
  not a real day in that style. The 1990 floor lives in `readDate`, which `applyMapping` (so the import)
  uses: a year before 1990 is refused with `"..." is before 1990`. The hint "a two-digit year may be read
  the wrong way" is added only for a two-digit-year style (it cannot apply to a four-digit year).
- **The validator refuses future dates**: later than today by the UTC calendar, so tomorrow is refused (the
  Add-pig form keeps one day of slack; an import does not). A two-digit year such as 98 is therefore read
  as 2098 and refused as a future date, and the row error says it was read as 2098, that two-digit years
  are read as 20yy, and to write the year in four digits if the pig is older.
- An ISO date may be followed only by a valid time; a weight must be between 0.1 and 2000 kg.

Parents are found by their tag (or their name when they have no tag) and must be strictly older than the
pig; a removed parent is an error ("restore it first"). Only an admin's import may add a breed to the
farm's list; anyone else gets "unknown breed X: ask an admin to add it", and a known breed is matched
ignoring case and spacing using the farm's own spelling. Names are unique per farm ignoring case,
removed pigs' names stay reserved.

## What the import does when the file is written (all in one transaction)

Pigs (with parents, status and first weight already worked out in memory), notes, new breeds and the
audit-log row are inserted together or not at all, in a handful of multi-row INSERTs (2000 rows take
about a second). Nothing is left to do after the commit; anything the caller asks to run after it
(`options.afterCommit`) is non-fatal: if it throws, the import still succeeds and the problem comes back in
`warnings`.

Before the INSERTs, inside the same transaction, the farm pigs the file names as parents are read again
(one query by id, `FOR SHARE`) and compared with what validation saw (still there, not removed, same sex
and birth date). If one changed, nothing is written and the person gets `IMPORT_CONFLICT`. Two imports
that deadlock, or a write that cannot be serialized, get the same code with "Another import is running.
Wait a moment and try again."

## What the export contains (and does not)

Written: tag, name, breed, sex, birth date, current weight, mother and father (by tag, or by name when
they have no tag), status, sold and died dates, castrated (blank = unknown), breeding stock, ready for
crossing, plus read-only columns (age, last weighed, market ready, days pregnant, days remaining,
expected farrowing) that the import ignores. The file starts with a UTF-8 byte-order mark so Excel reads
accents and Chinese. A text cell starting with `=`, `+`, `-`, `@`, a tab or a carriage return is written
with a leading apostrophe so a spreadsheet cannot run it as a formula; the import takes that apostrophe
off again. The same goes for a text that already starts with apostrophes before such a character: a pig
named `'=x` is written `''=x`. The import removes exactly one leading apostrophe, and only when what
follows is `=`, `+`, `-`, `@`, a tab, a carriage return or more apostrophes before one of them, so every
text comes back unchanged (a leading space is trimmed, as for every cell). Numbers are never escaped.

**Not exported:** weight history (only the current weight, dated the day of the import when read back),
notes, breedings, pregnancies and litters, alerts, and removed pigs. A pig whose parent was removed is
exported with that parent's label; importing the file on another farm reports "not found" for that
parent, so restore the parent first or clear the cell.

## The two human-in-the-loop rules

Both live in the mapping and are enforced by the **server**, so no model or script
can skip them:

| Flag in `transforms` | Why a person must confirm | Guard function | Server error |
|---|---|---|---|
| `dateFormatConfirmed` | `03/04/2024` is 3 April (most of the world) or March 4 (US) | `needsDateOrderConfirmation` | `DATE_ORDER_UNCONFIRMED` |
| `numberFormatConfirmed` | `1,200` is 1200 (comma = thousands, Ghana/UK/US) or 1.2 (decimal comma, France/Spain) | `needsNumberFormatConfirmation` | `NUMBER_FORMAT_UNCONFIRMED` |

An evaluation plays the part of the person: after a proposer produces a mapping,
the harness sets these flags to `True` (simulating a human click) before grading.
A proposer must never set them itself.

Both flags are plain booleans in the request today. They are human decisions exactly like an override
reason on a crossing (AGENTS.md, "Before any agent writes pig or breeding data", item 1): when the
agent layer can call the import they need the same actor marker or human-confirmation token. That is not
built yet.

## The functions an evaluation cares about, as Python signatures

```python
# mapping.ts
def apply_mapping(records: list[dict[str, Any]], mapping: ImportMapping) -> MappedRows: ...
    # MappedRows = {"rows": list[ImportRow], "issues": list[list[{"field": str, "message": str}]]}
def parse_date(raw: str, fmt: DateFormat) -> str | None: ...      # "03/04/2024","dd/MM/yyyy" -> "2024-04-03"; None only when not a real day (any real year reads; the 1990 floor is in readDate)
def parse_number(raw: str, fmt: Literal["en","eu"]) -> float | None: ...
def parse_weight(raw: str, default_unit: Literal["kg","lb"], number_format="en") -> str | None: ...
def needs_date_order_confirmation(mapping) -> bool: ...
def needs_number_format_confirmation(mapping, records) -> bool: ...

# suggest.ts   (the baseline)
def suggest_mapping(headers: list[str], records: list[dict]) -> MappingSuggestion: ...
    # {"mapping": ..., "unresolved": [...], "dateHint": ..., "numberHint": ...}
def check_mapping(mapping, records, headers=None) -> list[MappingProblem]: ...  # BLOCKING problems; [] means safe to continue.
    # Pass the file's real `headers`: a mapping that names a column the file lacks is flagged as `unknownColumn`.
def mapping_warnings(mapping, records) -> list[MappingWarning]: ...

# validate.ts
def validate_import_rows(rows, existing_by_tag: dict, mapping_issues=[]) -> {"results": [...], "valid": [...]}: ...
```

## TypeScript to Python cheat sheet

| TypeScript | Python | Notes |
|---|---|---|
| `const x = 5` / `let x = 5` | `x = 5` | `const` = never reassigned; `let` = may change |
| `x === y`, `x !== y` | `x == y`, `x != y` | Always use three-character versions in TS |
| `a && b`, `a \|\| b`, `!a` | `a and b`, `a or b`, `not a` | `\|\|` returns the first truthy value, like Python's `or` |
| `a ?? b` | `a if a is not None else b` | Only replaces missing values, not `0` or `""` |
| `a?.b` | `(a or {}).get("b")` / `a.b if a else None` | "Safe access": missing -> `undefined` instead of an error |
| `cond ? x : y` | `x if cond else y` | |
| `` `hi ${name}` `` | `f"hi {name}"` | Backtick strings are f-strings |
| `(x) => x + 1` | `lambda x: x + 1` | Arrow functions; may have a multi-line `{ ... }` body |
| `list.map(f)` | `[f(x) for x in list]` | |
| `list.filter(f)` | `[x for x in list if f(x)]` | |
| `list.some(f)` / `list.every(f)` | `any(f(x) ...)` / `all(f(x) ...)` | |
| `list.includes(x)` | `x in list` | |
| `list.find(f)` | `next((x for x in list if f(x)), None)` | |
| `[...a, ...b]` | `[*a, *b]` or `a + b` | "Spread" |
| `{ ...d, k: 1 }` | `{**d, "k": 1}` | |
| `const { a, b } = obj` | `a, b = obj["a"], obj["b"]` | Destructuring |
| `Object.entries(d)` | `d.items()` | |
| `Object.keys(d)` | `d.keys()` | |
| `Object.fromEntries(pairs)` | `dict(pairs)` | |
| `new Map()` / `new Set()` | `{}` (dict) / `set()` | Use `Map` when keys come from user data |
| `null`, `undefined` | `None` | TS has two "nothings"; here `undefined` usually means "unknown" |
| `string`, `number`, `boolean` | `str`, `float`/`int`, `bool` | One `number` type for ints and floats |
| `string[]` | `list[str]` | |
| `Record<string, T>` | `dict[str, T]` | |
| `A \| B` | `Union[A, B]` / `A \| B` | "Either". `"a" \| "b"` is `Literal["a","b"]` |
| `x?: string` (in an interface) | `NotRequired[str]` | Key may be absent |
| `interface Foo { a: string }` | `class Foo(TypedDict): a: str` | Describes a dict's shape; erased at runtime |
| `type X = ...` | `X = ...` (alias) | Types vanish when the program runs |
| `as const` | `Final` / `tuple` / `Literal` | Freezes a literal and keeps its exact values |
| `import { a } from "./b"` | `from .b import a` | |
| `export function f()` | `def f()` (public) | `export` = importable elsewhere |
| `async function` / `await` | `async def` / `await` | Same idea as asyncio |
| `throw new Error("x")` | `raise Exception("x")` | |
| `try { } catch (e) { }` | `try: ... except Exception as e:` | |
| `for (const x of xs)` | `for x in xs` | |
| `x++` | `x += 1` | |
| `/regex/g`, `s.match(re)`, `re.test(s)` | `re.fullmatch`, `re.sub`, ... | `g` = all matches; `u` = Unicode |
| `z.object({...})` (Zod) | `pydantic.BaseModel` | Validation library; `.safeParse` returns a result instead of raising |
| `x!` | (no equivalent) | "Trust me, this is not None": tells the type checker, no runtime effect |

## Tests

The tests use Vitest, which is TypeScript's pytest.

| Vitest | pytest |
|---|---|
| `describe("group", () => { ... })` | a test class / module section |
| `it("does X", () => { ... })` | `def test_does_x():` |
| `expect(a).toBe(b)` / `toEqual(b)` | `assert a == b` |
| `expect(fn).toThrow()` | `with pytest.raises(...)` |
| `expect(x).toContainEqual(y)` | `assert y in x` |

Run them with `npm test` (see the root README "Testing" section). Every `it(...)`
sentence is written to read like a requirement, so the test files double as a
specification you can skim.
