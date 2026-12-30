// =============================================================================
// parse.ts: turns CSV text into rows, and keeps track of WHERE each row came from.
//
// Context: the browser uses a library called PapaParse to turn CSV text into a
// list of rows. Python equivalent: `csv.DictReader(...)` giving one dict per row.
//
// What this file adds on top of the library:
//   * the real LINE NUMBER of every row in the file (blank lines and the lines inside a quoted
//     multi-line cell are counted), so "row 5" in the report is line 5 in the person's editor;
//   * rows with MORE cells than the file has columns are not quietly trimmed: they are marked,
//     because an unquoted comma ("big, healthy") shifts the cells and the tail would be lost;
//   * the library's errors are sorted into "harmless" (a short row, a one-column file) and
//     "blocking" (an unclosed quote, anything we have not seen before).
// =============================================================================

import Papa from "papaparse";
import type { ImportRowMeta } from "./validate";

/**
 * Papa.parse(header: true) is lenient in ways the server's strict record schema
 * is not: a row with more cells than headers gets an extra `__parsed_extra`
 * array. Reduce parsed rows to plain header -> string records before they are
 * sent, so one ragged row never rejects the whole import. (parseCsvText has already
 * recorded the extra cells by then, so they are reported, not silently lost.)
 */
// Input : a list of dicts whose values could be anything.   `Record<string, unknown>` = `dict[str, Any]`
// Output: a list of dicts whose values are always strings.  `Record<string, string>`  = `dict[str, str]`
export function cleanRecords(rows: Record<string, unknown>[]): Record<string, string>[] {
  return rows.map((row) => {
    const clean: Record<string, string> = {};
    for (const [key, value] of Object.entries(row)) {
      if (key === "__parsed_extra") continue;
      clean[key] = typeof value === "string" ? value : "";
    }
    return clean;
  });
}

/**
 * Parser problems that change nothing for us: a row with FEWER cells than the header (the missing
 * cells are blank, and the validator reports a missing required value on its own), and a file with
 * a single column (no delimiter to find). Every other kind of problem blocks the import.
 * (An allowlist: a new kind of error from a library update blocks until someone looks at it.)
 */
const BENIGN_PAPA_CODES = new Set(["TooFewFields", "UndetectableDelimiter"]);

export interface ParsedCsv {
  /** The column names of the first non-blank line, trimmed, blanks removed. */
  headers: string[];
  /** One dict per non-blank data row, keyed by header. */
  records: Record<string, string>[];
  /** Index-aligned with `records`: the line each came from, and how many extra cells it had. */
  meta: ImportRowMeta[];
  /** Problems that stop the import, worded for a person. Empty means the file can go on. */
  blockingErrors: string[];
}

const isBlankRow = (row: Record<string, unknown>): boolean =>
  Object.entries(row).every(([k, v]) =>
    k === "__parsed_extra" ? (Array.isArray(v) ? v : []).every((c) => String(c ?? "").trim() === "") : String(v ?? "").trim() === "",
  );

/** Count line breaks (\r\n, \n or a lone \r) in a piece of text. */
const countLineBreaks = (text: string): number => (text.match(/\r\n|\n|\r/g) ?? []).length;

/** Index just after one line break at `i` (\r\n counts as one), or `i` when there is none. */
function skipLineBreak(text: string, i: number): number {
  if (text[i] === "\r" && text[i + 1] === "\n") return i + 2;
  return text[i] === "\r" || text[i] === "\n" ? i + 1 : i;
}

/**
 * Parses a CSV file's text. Header = the first non-blank line. Blank lines are dropped, but still
 * counted for the line numbers. A row's `line` is where it STARTS (a quoted multi-line cell makes a
 * row span several lines).
 */
export function parseCsvText(input: string): ParsedCsv {
  const blocking: string[] = [];
  let text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input; // a leading byte-order mark is not part of the first header

  // Skip blank lines before the header (a blank first line must not become the header), counting them.
  let lineBase = 0; // lines skipped before `text` starts
  for (;;) {
    const m = /^[ \t,;|]*(\r\n|\n|\r)/.exec(text);
    if (!m) break;
    text = text.slice(m[0].length);
    lineBase++;
  }

  // Pass 1: the header row, and where it ends.
  let headerCells: string[] = [];
  let headerEnd = 0;
  Papa.parse<string[]>(text, {
    preview: 1,
    skipEmptyLines: false,
    step: (r) => {
      headerCells = (r.data as unknown as string[]).map((h) => String(h ?? "").trim());
      headerEnd = r.meta.cursor;
    },
  });
  const headers = headerCells.filter(Boolean);
  if (headers.length === 0) return { headers: [], records: [], meta: [], blockingErrors: [] };

  // Pass 2: the data rows. `step` hands over one row at a time with the position it ended at, which is
  // how each row's starting line is found without re-reading the file.
  const records: Record<string, string>[] = [];
  const meta: ImportRowMeta[] = [];
  let scanned = 0; // text[0..scanned) has been counted for line breaks
  let breaks = 0; // line breaks in text[0..scanned)
  let prevEnd = headerEnd; // where the previous row's text ended
  const seenProblems = new Set<string>();

  const parsed = Papa.parse<Record<string, unknown>>(text, {
    header: true,
    skipEmptyLines: false,
    transformHeader: (h) => h.trim(),
    step: (r) => {
      // This row starts after the previous row's line break; its line is 1 + the breaks before it.
      const start = skipLineBreak(text, prevEnd);
      breaks += countLineBreaks(text.slice(scanned, start));
      scanned = start;
      const line = lineBase + 1 + breaks;
      prevEnd = r.meta.cursor;

      const row = r.data;
      const extra = Array.isArray(row.__parsed_extra) ? (row.__parsed_extra as unknown[]) : [];
      for (const e of r.errors) {
        if (BENIGN_PAPA_CODES.has(e.code) || e.code === "TooManyFields") continue;
        const msg =
          e.type === "Quotes"
            ? `The file has a formatting problem near line ${line}: ${e.message}. Check for an unclosed quote.`
            : `The file could not be read near line ${line}: ${e.message}.`;
        if (!seenProblems.has(msg)) {
          seenProblems.add(msg);
          blocking.push(msg);
        }
      }
      if (isBlankRow(row)) return;
      records.push(cleanRecords([row])[0]);
      meta.push({ line, extraCells: extra.some((c) => String(c ?? "").trim() !== "") ? extra.length : undefined });
    },
  });
  // Errors that are not about one row (Papa reports an unclosed quote at the end of the file this way).
  for (const e of parsed.errors) {
    if (BENIGN_PAPA_CODES.has(e.code) || e.code === "TooManyFields") continue;
    const msg = `The file has a formatting problem: ${e.message}. Check for an unclosed quote.`;
    if (!seenProblems.has(msg) && !blocking.some((b) => b.includes(e.message))) blocking.push(msg);
  }

  return { headers, records, meta, blockingErrors: blocking };
}
