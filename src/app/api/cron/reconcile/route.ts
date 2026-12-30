import { NextRequest, NextResponse } from "next/server";
import { db } from "@/server/db";
import { reconcileFarm } from "@/server/services/notification.service";
import { bearerMatches } from "@/server/auth/secret";

/**
 * Daily reconciliation endpoint, called by the scheduler in vercel.json (or cron + curl) with
 * `Authorization: Bearer $CRON_SECRET`. Recomputes time-dependent statuses and materializes
 * notifications for every farm even when nobody has the app open.
 *
 * It is a public path in src/proxy.ts (a scheduler has no session), so the secret below is the
 * only gate. With no CRON_SECRET configured it refuses in every environment.
 */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return NextResponse.json({ error: "Cron not configured" }, { status: 503 });
  }
  if (!bearerMatches(req.headers.get("authorization"), secret)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const farms = await db.farm.findMany({ select: { id: true } });
    const results = [];
    // One bad farm (bad data, a constraint violation) must not stop the rest
    // from reconciling — this runs unattended, so a single failure shouldn't
    // silently starve every farm after it in the list.
    for (const farm of farms) {
      try {
        results.push({ farmId: farm.id, ok: true, ...(await reconcileFarm(farm.id)) });
      } catch (err) {
        console.error(`Reconcile failed for farm ${farm.id}:`, err);
        results.push({ farmId: farm.id, ok: false, error: "Reconcile failed" });
      }
    }
    return NextResponse.json({ ok: true, results });
  } catch (err) {
    console.error("Cron reconcile failed:", err);
    return NextResponse.json({ ok: false, error: "Reconcile failed" }, { status: 500 });
  }
}
