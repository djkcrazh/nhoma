// =============================================================================
// date-format-sync.test.ts: pins two things that the type checker cannot see.
//   1. The "day first / month first" labels in the import UI use startsWith("dd"); this checks that
//      rule really matches how each order-sensitive format reads a date.
//   2. The Python evals list the same date formats as the importer (DATE_FORMATS).
//   Run: npx vitest run src/lib/import/date-format-sync.test.ts
// =============================================================================

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DATE_FORMATS, dateOrderAlternative, isDateOrderSensitive, parseDate } from "./mapping";

// The import UI (ImportMappingStep orderName/pair, ImportCsvModal "dates read ..." badge) labels a
// format "day first" when it startsWith("dd") and "month first" otherwise, but only for formats that
// have a day/month alternative. These tests pin the invariant that makes that heuristic correct.
describe("day/month order heuristic", () => {
  const sensitive = DATE_FORMATS.filter(isDateOrderSensitive);

  it("every order-sensitive format starts with dd or MM, and its alternative starts with the other", () => {
    for (const f of sensitive) {
      const alt = dateOrderAlternative(f)!;
      expect(f.startsWith("dd") || f.startsWith("MM")).toBe(true);
      expect(f.startsWith("dd")).toBe(!alt.startsWith("dd"));
    }
  });

  it("startsWith('dd') agrees with how the format actually reads 03/04 (day first => April 3)", () => {
    const sample: Record<string, string> = {
      "/yyyy": "03/04/2024",
      ".yyyy": "03.04.2024",
      "-yyyy": "03-04-2024",
      "/yy": "03/04/24",
    };
    for (const f of sensitive) {
      const raw = Object.entries(sample).find(([suffix]) => f.endsWith(suffix))?.[1];
      expect(raw, `no sample for ${f}`).toBeDefined();
      expect(parseDate(raw!, f)).toBe(f.startsWith("dd") ? "2024-04-03" : "2024-03-04");
    }
  });

  it("month-name formats are not order-sensitive, so no day/month badge or radio pair is shown", () => {
    expect(dateOrderAlternative("dd-MMM-yy")).toBeNull();
    expect(dateOrderAlternative("d MMM yyyy")).toBeNull();
  });
});

describe("Python evals stay in sync with DATE_FORMATS", () => {
  const read = (p: string) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), "utf8");

  it("qwen.py DATE_EXAMPLES has exactly the importer's formats", () => {
    const src = read("../../../evals/nhoma_evals/qwen.py");
    // Python: re.search(r'DATE_EXAMPLES = \{(.*?)\n\}', src, re.S).group(1)
    const block = src.match(/DATE_EXAMPLES = \{([\s\S]*?)\n\}/)![1];
    const keys = [...block.matchAll(/^\s*"([^"]+)":/gm)].map((m) => m[1]);
    expect(keys).toEqual([...DATE_FORMATS]);
  });

  it("styles.py SUPPORTED_DATE_FORMATS is a subset of the importer's formats", () => {
    // Find the list at the start of a line, then drop "# comments" inside it only (file-wide stripping
    // would also cut strings such as "Pig #"). Python: re.search(r'^SUPPORTED_DATE_FORMATS = \[(.*?)\]', src, re.S | re.M)
    const src = read("../../../evals/nhoma_evals/styles.py");
    const block = src.match(/^SUPPORTED_DATE_FORMATS = \[([\s\S]*?)\]/m)![1].replace(/#.*$/gm, "");
    const names = [...block.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    expect(names.length).toBeGreaterThan(0);
    for (const n of names) expect(DATE_FORMATS as readonly string[]).toContain(n);
  });
});
