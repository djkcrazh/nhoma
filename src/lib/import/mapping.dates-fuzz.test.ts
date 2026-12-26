// =============================================================================
// mapping.dates-fuzz.test.ts: adversarial and brute-force checks of parseDate for the date
// formats added in Phase 3 (dashed, two-digit-year and spelled-out-month dates).
//   Spelled-out months skip the human day/month confirmation, so a wrong parse there would write
//   a wrong birth date silently. These tests try hard to make parseDate accept something it
//   should not, or read a real date wrongly.
//   Run just this file:  npx vitest run src/lib/import/mapping.dates-fuzz.test.ts
// =============================================================================

import { describe, expect, it } from "vitest";
import { DATE_FORMATS, type DateFormat, parseDate } from "./mapping";

const NEW_FORMATS = ["dd-MM-yyyy", "MM-dd-yyyy", "dd/MM/yy", "MM/dd/yy", "dd-MMM-yy", "d MMM yyyy"] as const;
const SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const p2 = (n: number) => String(n).padStart(2, "0");
const iso = (y: number, m: number, d: number) => `${y}-${p2(m)}-${p2(d)}`;
const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const daysIn = (y: number, m: number) => [31, isLeap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];

/** Renders y/m/d in a numeric new format. */
function render(format: (typeof NEW_FORMATS)[number], y: number, m: number, d: number, monthWord = SHORT[m - 1]): string {
  const yy = p2(y % 100);
  switch (format) {
    case "dd-MM-yyyy": return `${p2(d)}-${p2(m)}-${y}`;
    case "MM-dd-yyyy": return `${p2(m)}-${p2(d)}-${y}`;
    case "dd/MM/yy": return `${p2(d)}/${p2(m)}/${yy}`;
    case "MM/dd/yy": return `${p2(m)}/${p2(d)}/${yy}`;
    case "dd-MMM-yy": return `${p2(d)}-${monthWord}-${yy}`;
    case "d MMM yyyy": return `${d} ${monthWord} ${y}`;
  }
}

describe("parseDate brute force: every day 2000-01-01 .. 2099-12-31 round-trips", () => {
  it("in all six new formats (short and, for the word formats, long month names)", () => {
    const failures: string[] = [];
    for (let t = Date.UTC(2000, 0, 1); t <= Date.UTC(2099, 11, 31); t += 86_400_000) {
      const dt = new Date(t);
      const y = dt.getUTCFullYear(), m = dt.getUTCMonth() + 1, d = dt.getUTCDate();
      const want = iso(y, m, d);
      for (const f of NEW_FORMATS) {
        const txt = render(f, y, m, d);
        if (parseDate(txt, f) !== want) failures.push(`${f} ${txt}`);
      }
      // Long names and unpadded day for the word formats.
      if (parseDate(`${d}-${LONG[m - 1]}-${p2(y % 100)}`, "dd-MMM-yy") !== want) failures.push(`long dd-MMM-yy ${d} ${m} ${y}`);
      if (parseDate(`${d} ${LONG[m - 1].toUpperCase()} ${y}`, "d MMM yyyy") !== want) failures.push(`long d MMM yyyy ${d} ${m} ${y}`);
      // Unpadded numeric parts.
      if (parseDate(`${d}-${m}-${y}`, "dd-MM-yyyy") !== want) failures.push(`unpadded dd-MM-yyyy ${want}`);
      if (parseDate(`${m}/${d}/${p2(y % 100)}`, "MM/dd/yy") !== want) failures.push(`unpadded MM/dd/yy ${want}`);
    }
    expect(failures.slice(0, 20)).toEqual([]);
  });
});

describe("parseDate brute force: every (day, month) in 0..32 x 0..13", () => {
  // Leap: 2000 (divisible by 400) and 2024. Not leap: 2023 and 2025. (2100 cannot be written with a two-digit year.)
  const YEARS = [2000, 2023, 2024, 2025];
  it("accepts exactly the real calendar dates and rejects the rest, in each numeric new format", () => {
    const failures: string[] = [];
    for (const y of YEARS) {
      for (let m = 0; m <= 13; m++) {
        for (let d = 0; d <= 32; d++) {
          const valid = m >= 1 && m <= 12 && d >= 1 && d <= daysIn(y, m);
          const want = valid ? iso(y, m, d) : null;
          const texts: [DateFormat, string][] = [
            ["dd-MM-yyyy", `${p2(d)}-${p2(m)}-${y}`],
            ["MM-dd-yyyy", `${p2(m)}-${p2(d)}-${y}`],
            ["dd/MM/yy", `${p2(d)}/${p2(m)}/${p2(y % 100)}`],
            ["MM/dd/yy", `${p2(m)}/${p2(d)}/${p2(y % 100)}`],
          ];
          for (const [f, txt] of texts) if (parseDate(txt, f) !== want) failures.push(`${f} ${txt} -> ${parseDate(txt, f)}`);
          // Word formats: day range against every real month.
          if (m >= 1 && m <= 12) {
            for (const f of ["dd-MMM-yy", "d MMM yyyy"] as const) {
              const txt = render(f, y, m, d);
              if (parseDate(txt, f) !== want) failures.push(`${f} ${txt} -> ${parseDate(txt, f)}`);
            }
          }
        }
      }
    }
    expect(failures.slice(0, 20)).toEqual([]);
  });
});

describe("parseDate Feb 29 and two-digit years", () => {
  it.each([
    ["29/02/00", "dd/MM/yy", "2000-02-29"], // 2000 is a leap year (divisible by 400)
    ["29/02/24", "dd/MM/yy", "2024-02-29"],
    ["02/29/24", "MM/dd/yy", "2024-02-29"],
    ["29-Feb-24", "dd-MMM-yy", "2024-02-29"],
    ["29-Feb-00", "dd-MMM-yy", "2000-02-29"],
    ["29 Feb 2024", "d MMM yyyy", "2024-02-29"],
    ["29-02-2024", "dd-MM-yyyy", "2024-02-29"],
    ["00/01/00", "dd/MM/yy", null],
    ["01/01/00", "dd/MM/yy", "2000-01-01"],
    ["31/12/99", "dd/MM/yy", "2099-12-31"], // documented: 2-digit years are 20yy; the importer rejects future dates
  ] as const)("%s as %s -> %s", (raw, f, want) => expect(parseDate(raw, f)).toBe(want));

  it.each([
    ["29/02/25", "dd/MM/yy"],
    ["02/29/25", "MM/dd/yy"],
    ["29-Feb-25", "dd-MMM-yy"],
    ["29-Feb-23", "dd-MMM-yy"],
    ["29 Feb 2025", "d MMM yyyy"],
    ["29 Feb 1900", "d MMM yyyy"], // 1900 is not a leap year
    ["29-02-2100", "dd-MM-yyyy"], // 2100 is not a leap year
    ["31-Apr-24", "dd-MMM-yy"],
    ["31 June 2024", "d MMM yyyy"],
    ["31 Sep 2024", "d MMM yyyy"],
    ["31-Nov-24", "dd-MMM-yy"],
    ["0 Apr 2024", "d MMM yyyy"],
    ["00-Apr-24", "dd-MMM-yy"],
    ["32 Jan 2024", "d MMM yyyy"],
  ] as const)("rejects %s as %s", (raw, f) => expect(parseDate(raw, f)).toBeNull());
});

describe("parseDate year width", () => {
  it.each([
    ["3 Apr 0024", "d MMM yyyy"], // Date.UTC maps 0..99 to 19xx; the round-trip check must reject
    ["03-04-0024", "dd-MM-yyyy"],
    ["03-04-0099", "MM-dd-yyyy"],
    ["03-Apr-2024", "dd-MMM-yy"], // a 4-digit year in a 2-digit format must not be read as 20yy of "20" etc.
    ["03/04/2024", "dd/MM/yy"],
    ["03/04/024", "dd/MM/yy"],
    ["03/04/4", "MM/dd/yy"],
    ["3 Apr 24", "d MMM yyyy"],
    ["3 Apr 20245", "d MMM yyyy"],
    ["03-04-24", "dd-MM-yyyy"],
  ] as const)("rejects %s as %s", (raw, f) => expect(parseDate(raw, f)).toBeNull());

  it("reads year 0100+ in 4-digit formats literally (no 19xx shift)", () => {
    expect(parseDate("03-04-0100", "dd-MM-yyyy")).toBe("0100-04-03");
  });
});

describe("parseDate month words", () => {
  it.each([
    ["3 Sept 2024", "2024-09-03"],
    ["3 Sept. 2024", "2024-09-03"],
    ["3 SEPT 2024", "2024-09-03"],
    ["3 sep 2024", "2024-09-03"],
    ["3 Jun 2024", "2024-06-03"],
    ["3 June 2024", "2024-06-03"],
    ["3 jUnE 2024", "2024-06-03"],
    ["3 May. 2024", "2024-05-03"],
    ["3 Apr. 2024", "2024-04-03"],
    ["3 September 2024", "2024-09-03"],
  ] as const)("accepts %s", (raw, want) => expect(parseDate(raw, "d MMM yyyy")).toBe(want));

  it.each([
    "Ap", "A", "Aprl", "Aprli", "Mayy", "Marc", "Ma", "Jn", "Junee", "Sepember", "Septe", "Septem",
    "Janu", "Febr", "Augu", "Octo", "Nove", "Dece", "Foo", "Mars", "Juni", "Mai", "Okt", "Dez", "Avr",
  ])("rejects unknown or partial month word %s", (w) => {
    expect(parseDate(`3 ${w} 2024`, "d MMM yyyy")).toBeNull();
    expect(parseDate(`03-${w}-24`, "dd-MMM-yy")).toBeNull();
  });

  it.each(["Apr..", ".Apr", "Ap.r", "Apr,", "Apr-", "4", "04", "Apr4", "Ａpr", "Äpr", "Apř"])("rejects malformed month %s", (w) => {
    expect(parseDate(`3 ${w} 2024`, "d MMM yyyy")).toBeNull();
    expect(parseDate(`03-${w}-24`, "dd-MMM-yy")).toBeNull();
  });

  it("only knows its own month words, even if Object.prototype is polluted", () => {
    // MONTH_NUMBER is a Map, so .get() never looks at Object.prototype. With a plain object,
    // a key planted on the prototype would read "3 smarch 2024" as 3 April.
    // (Python has no prototype chain: a dict lookup only ever sees its own keys.)
    const proto = Object.prototype as Record<string, unknown>;
    proto.smarch = 4;
    let got: (string | null)[];
    try {
      got = [parseDate("3 smarch 2024", "d MMM yyyy"), parseDate("03-smarch-24", "dd-MMM-yy")];
    } finally {
      delete proto.smarch;
    }
    expect(got).toEqual([null, null]);
  });

  it("the word formats reject numeric months", () => {
    expect(parseDate("03-04-24", "dd-MMM-yy")).toBeNull();
    expect(parseDate("3 4 2024", "d MMM yyyy")).toBeNull();
  });
});

describe("parseDate whitespace, digits and junk", () => {
  it("trims surrounding whitespace (tabs, NBSP, newlines)", () => {
    expect(parseDate("  03-04-2024\t", "dd-MM-yyyy")).toBe("2024-04-03");
    expect(parseDate(" 3 Apr 2024 ", "d MMM yyyy")).toBe("2024-04-03");
    expect(parseDate("\n03/04/24\n", "dd/MM/yy")).toBe("2024-04-03");
    expect(parseDate("\u00a03 Apr 2024\u00a0", "d MMM yyyy")).toBe("2024-04-03");
  });

  it("allows any whitespace run between the parts of d MMM yyyy (intended: \\s+)", () => {
    expect(parseDate("3  Apr\t2024", "d MMM yyyy")).toBe("2024-04-03");
    expect(parseDate("3 Apr 2024", "d MMM yyyy")).toBe("2024-04-03");
  });

  it.each([
    ["03 -04-2024", "dd-MM-yyyy"],
    ["03-04-2024x", "dd-MM-yyyy"],
    ["x03-04-2024", "dd-MM-yyyy"],
    ["03-04-2024 10:00", "dd-MM-yyyy"],
    ["03 - Apr - 24", "dd-MMM-yy"],
    ["03-Apr-24.", "dd-MMM-yy"],
    ["03 Apr 24", "dd-MMM-yy"],
    ["3-Apr-2024", "d MMM yyyy"],
    ["3Apr2024", "d MMM yyyy"],
    ["3 Apr, 2024", "d MMM yyyy"],
    ["3rd Apr 2024", "d MMM yyyy"],
    ["Apr 3 2024", "d MMM yyyy"],
    ["003 Apr 2024", "d MMM yyyy"],
    ["003-04-2024", "dd-MM-yyyy"],
    ["+3-04-2024", "dd-MM-yyyy"],
    ["-3-04-2024", "dd-MM-yyyy"],
    ["3.5-04-2024", "dd-MM-yyyy"],
    ["03/04/2４", "dd/MM/yy"], // fullwidth digit
    ["٠٣/٠٤/٢٤", "dd/MM/yy"], // Arabic-Indic digits
    ["०३-०४-२०२४", "dd-MM-yyyy"], // Devanagari digits
    ["03-04-2024", "dd/MM/yy"],
    ["03/04/24", "dd-MM-yyyy"],
    ["", "d MMM yyyy"],
    ["   ", "dd-MMM-yy"],
  ] as const)("rejects %j as %s", (raw, f) => expect(parseDate(raw, f)).toBeNull());
});

describe("parseDate formats do not accept each other's text", () => {
  // One unambiguous sample per format (day 13 so day/month order is fixed where it matters).
  const SAMPLES: Record<DateFormat, string> = {
    iso: "2024-04-13",
    "dd/MM/yyyy": "13/04/2024",
    "MM/dd/yyyy": "04/13/2024",
    "dd.MM.yyyy": "13.04.2024",
    "MM.dd.yyyy": "04.13.2024",
    "dd-MM-yyyy": "13-04-2024",
    "MM-dd-yyyy": "04-13-2024",
    "dd/MM/yy": "13/04/24",
    "MM/dd/yy": "04/13/24",
    "dd-MMM-yy": "13-Apr-24",
    "d MMM yyyy": "13 Apr 2024",
    "yyyy/MM/dd": "2024/04/13",
    "yyyy年M月d日": "2024年4月13日",
  };
  // Pairs that share a regex and differ only in order: same text, both parse (to different
  // results or null). That is the human-confirmed ambiguity, not a bug.
  const SAME_SHAPE = new Set(["dd/MM/yyyy|MM/dd/yyyy", "dd.MM.yyyy|MM.dd.yyyy", "dd-MM-yyyy|MM-dd-yyyy", "dd/MM/yy|MM/dd/yy"]);
  const sameShape = (a: string, b: string) => SAME_SHAPE.has(`${a}|${b}`) || SAME_SHAPE.has(`${b}|${a}`);

  it("each sample parses to 2024-04-13 in its own format", () => {
    for (const f of DATE_FORMATS) expect(parseDate(SAMPLES[f], f), f).toBe("2024-04-13");
  });

  it("no other format (except its day/month twin) accepts a sample", () => {
    const leaks: string[] = [];
    for (const src of DATE_FORMATS) {
      for (const f of DATE_FORMATS) {
        if (f === src || sameShape(f, src)) continue;
        const got = parseDate(SAMPLES[src], f);
        if (got !== null) leaks.push(`${src} text ${SAMPLES[src]} accepted as ${f} -> ${got}`);
      }
    }
    expect(leaks).toEqual([]);
  });
});
