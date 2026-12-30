import { NextResponse } from "next/server";
import { requireCtx } from "@/server/auth/auth";
import { exportPigs } from "@/server/services/import.service";
import { buildExportCsv, exportFailure } from "@/lib/import/export-csv";

export async function GET() {
  try {
    const ctx = await requireCtx();
    const rows = await exportPigs(ctx);
    return new NextResponse(buildExportCsv(rows), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="herd-${new Date().toISOString().slice(0, 10)}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    const { status, message } = exportFailure(e);
    if (status === 500) console.error("Export failed:", e);
    return NextResponse.json({ error: message }, { status });
  }
}
