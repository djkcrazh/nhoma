import { NextResponse } from "next/server";
import Papa from "papaparse";
import { requireCtx } from "@/server/auth/auth";
import { BREEDING_EXPORT_COLUMNS, exportBreedings } from "@/server/services/breeding.service";
import { toDateInput } from "@/lib/domain/dates";

// Excel opens a CSV as the local ANSI code page unless it starts with a byte order mark, which
// turns accents and Chinese into garbage. The BOM is invisible to every other reader.
const UTF8_BOM = "﻿";

export async function GET() {
  try {
    const ctx = await requireCtx();
    const rows = await exportBreedings(ctx);
    // escapeFormulae: a cell that starts with = + - @ is shown as text, never run by a spreadsheet.
    // fields + data (not bare rows) so an empty export still has its header row.
    const fields = [...BREEDING_EXPORT_COLUMNS];
    const csv =
      UTF8_BOM +
      Papa.unparse({ fields, data: rows.map((r) => fields.map((f) => r[f] ?? "")) }, { escapeFormulae: true });
    return new NextResponse(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="breeding-${toDateInput(new Date())}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    if (e instanceof Error && e.message === "UNAUTHENTICATED")
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (e instanceof Error && e.name === "PermissionError")
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    console.error("Breeding export failed:", e);
    return NextResponse.json({ error: "Export failed" }, { status: 500 });
  }
}
