import { redirect } from "next/navigation";
import { requireCtxOrRedirect } from "@/server/auth/auth";
import { can } from "@/server/auth/permissions";
import { getSettings } from "@/server/services/settings.service";
import { listUsers } from "@/server/services/user.service";
import { listBreeds } from "@/server/services/breed.service";
import { getJoinCode, getFarmName } from "@/server/services/farm.service";
import { SettingsPanel } from "@/components/settings/SettingsPanel";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const ctx = await requireCtxOrRedirect();
  // The role comes from the database (requireCtx), so a demoted admin is turned away at once.
  // The proxy cannot do this check: it only sees the session cookie.
  if (!can(ctx.role, "settings:manage")) redirect("/dashboard?forbidden=1");
  const [settings, users, breeds, joinCode, farmName] = await Promise.all([
    getSettings(ctx.farmId),
    listUsers(ctx),
    listBreeds(ctx),
    getJoinCode(ctx),
    getFarmName(ctx),
  ]);
  return (
    <div className="fade-up">
      <div className="mb-5">
        <h1 className="font-display text-2xl font-bold">Farm settings</h1>
        <p className="mt-0.5 text-sm text-ink-soft">
          Thresholds drive automatic statuses; changes recompute the whole herd immediately.
        </p>
      </div>
      <SettingsPanel
        settings={settings}
        users={users.map((u) => ({ ...u, createdAt: u.createdAt.toISOString() }))}
        breeds={breeds.map((b) => ({ id: b.id, name: b.name }))}
        currentUserId={ctx.userId}
        joinCode={joinCode}
        farmName={farmName}
      />
    </div>
  );
}
