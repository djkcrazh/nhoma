import { requireCtxOrRedirect } from "@/server/auth/auth";
import { db } from "@/server/db";
import { unreadCount } from "@/server/services/notification.service";
import { navCounts } from "@/server/services/stats.service";
import { maybeReconcile } from "@/server/services/notification.service";
import { Sidebar } from "@/components/layout/Sidebar";
import { Topbar } from "@/components/layout/Topbar";
import { Providers } from "./providers";
import { QuickAddModal } from "@/components/pigs/QuickAddModal";
import { FloatingBadge } from "@/components/brand/FloatingBadge";
import { AgentPanel } from "@/components/agent/AgentPanel";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  // Who the user is, their role and farm come from the database on every request (a deactivated
  // user goes to /login at once, a demoted one loses admin links at once), never from the token.
  const ctx = await requireCtxOrRedirect();

  const farm = await db.farm.findUnique({ where: { id: ctx.farmId } });

  // A stale session can point at a farm that no longer exists (only reachable
  // today via manual DB surgery — there's no farm-deletion feature yet — but
  // cheap to guard). Skip reconcile outright rather than let it hit the
  // Setting_farmId_fkey constraint; the try/catch stays as defense-in-depth
  // for unrelated reconcile failures (e.g. a transient DB error).
  if (farm) {
    try {
      await maybeReconcile(ctx.farmId);
    } catch (err) {
      console.error(`maybeReconcile failed for farm ${ctx.farmId}:`, err);
    }
  }

  const unread = await unreadCount(ctx);

  const counts = await navCounts(ctx.farmId);
  const farmName = farm?.name ?? "Farm";

  return (
    <Providers>
      <Sidebar
        isAdmin={ctx.role === "ADMIN"}
        farmName={farmName}
        counts={{ ...counts, unread }}
      />
      {/* Content column + the agent panel (docked beside it on wide screens) */}
      <div className="flex min-[560px]:pl-60 max-[900px]:min-[560px]:pl-16 pb-16 min-[560px]:pb-0">
        <div className="min-w-0 flex-1">
          <Topbar
            userName={ctx.userName}
            role={ctx.role}
            unreadCount={unread}
            farmName={farmName}
          />
          <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">{children}</main>
        </div>
        <AgentPanel userName={ctx.userName} farmName={farmName} role={ctx.role} />
      </div>
      <QuickAddModal />
      <FloatingBadge />
    </Providers>
  );
}
