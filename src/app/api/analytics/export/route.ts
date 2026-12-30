import { NextResponse } from "next/server";
import Papa from "papaparse";
import { requireCtx } from "@/server/auth/auth";
import { exportAnalyticsSummary } from "@/server/services/stats.service";
import { exportFailure } from "@/lib/import/export-csv";

export async function GET() {
  try {
    const ctx = await requireCtx();
    const rows = await exportAnalyticsSummary(ctx);
    const csv = Papa.unparse(rows);
    return new NextResponse(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="analytics-${new Date().toISOString().slice(0, 10)}.csv"`,
      },
    });
  } catch (e) {
    // 401 only when nobody is signed in, 403 for a permission error, 500 for anything else.
    const { status, message } = exportFailure(e);
    if (status === 500) console.error("Analytics export failed:", e);
    return NextResponse.json({ error: message }, { status });
  }
}
