import { requireCtxOrRedirect } from "@/server/auth/auth";
import { listPigs } from "@/server/services/pig.service";
import { getSettings } from "@/server/services/settings.service";
import { db } from "@/server/db";
import { Sex } from "@/lib/domain/types";
import { PigTable } from "@/components/pigs/PigTable";

export const dynamic = "force-dynamic";

// searchParams is a Promise in this version of Next.js. Every value is untrusted text from the
// address bar: page and pageSize are coerced (and the page clamped) by listPigs, never here.
export default async function PigsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const raw = await searchParams;
  // ?search=a&search=b arrives as an array: take the first, so the page never receives an array.
  const one = (k: string): string | undefined => {
    const v = raw[k];
    return Array.isArray(v) ? v[0] : v;
  };
  const ctx = await requireCtxOrRedirect();
  const isAdmin = ctx.role === "ADMIN";
  const removed = isAdmin && one("removed") === "1"; // the removed-pigs view is for admins only

  const [result, breeds, settings] = await Promise.all([
    listPigs(ctx, {
      search: one("search"),
      quick: one("quick"),
      breed: one("breed"),
      sex: one("sex") as Sex | undefined,
      status: one("status") ? one("status")!.split(",") : undefined,
      page: one("page"),
      pageSize: one("pageSize"),
      sort: one("sort"),
      includeClosed: one("closed") === "1",
      removed,
    }),
    db.breed.findMany({ where: { farmId: ctx.farmId }, orderBy: { name: "asc" } }),
    getSettings(ctx.farmId),
  ]);

  return (
    <div className="fade-up">
      <PigTable
        data={result.pigs}
        total={result.total}
        page={result.page}
        pageCount={result.pageCount}
        pageSize={result.pageSize}
        breeds={breeds.map((b) => b.name)}
        isAdmin={isAdmin}
        gestationDays={settings.gestationDays}
        params={{
          search: one("search") ?? "",
          quick: one("quick") ?? "",
          breed: one("breed") ?? "",
          sort: one("sort") ?? "tagId:asc",
          closed: one("closed") === "1",
          removed,
          pageSizeParam: one("pageSize") ?? "",
          requestedPage: result.requestedPage,
        }}
      />
    </div>
  );
}
