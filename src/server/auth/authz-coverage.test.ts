// Authorization coverage: reads the SOURCE of every entry point (server actions, route handlers,
// pages, the (app) layout) and fails when one does not start with an auth gate. If this test is red
// after you added an action, route or page, add `await requireCtx()` (or requireCtxOrRedirect for a
// page) as the first thing it does. Only add it to an allowlist below when the entry point is public
// ON PURPOSE, and write down why.
//
// The proxy (src/proxy.ts) is only a front door and cannot be the authorization: role, farm and
// active status are read from the database by requireCtx().
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import {
  exportedEntryPoints,
  findUngated,
  gateBeforeWork,
  hasUseServer,
  importsFrom,
  resolveDefaultExport,
  startsWithGate,
} from "./authz-scan";

const ROOT = join(__dirname, "../../..");
const SRC = join(ROOT, "src");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}
const rel = (p: string) => relative(ROOT, p).split("\\").join("/");
const all = walk(SRC).map(rel);

const AUTH_MODULE = "@/server/auth/auth";

// ---------------------------------------------------------------------------------------------
// Allowlists. Every entry needs a reason; the scanner refuses an empty one.
// ---------------------------------------------------------------------------------------------

/** Server actions that need no session. */
const PUBLIC_ACTIONS: Record<string, string> = {
  createFarmAction: "self-serve signup: the caller has no account yet (input is validated; it creates a NEW farm only)",
  joinFarmAction: "joins an existing farm with its join code as a worker: the caller has no account yet (the code is the credential)",
};

/** Route files that do not use requireCtx, with the check they use instead (asserted separately). */
const ROUTE_ALLOW: Record<string, string> = {
  "src/app/api/auth/[...nextauth]/route.ts": "NextAuth's own handlers: this is the sign-in endpoint",
  "src/app/api/cron/reconcile/route.ts": "called by the scheduler with CRON_SECRET; checked in the dedicated test below",
};

/** Pages outside src/app/(app) (no layout gate): public on purpose. */
const PUBLIC_PAGES: Record<string, string> = {
  "src/app/login/page.tsx": "the sign-in form",
  "src/app/onboarding/page.tsx": "farm signup / join form",
};

/** Pages under (app) that may skip the page-level gate. None: the layout gates, but a page must gate too (a layout does not protect a direct RSC/prefetch request on its own). */
const APP_PAGE_ALLOW: Record<string, string> = {};

describe("server actions: every exported action starts with the auth gate", () => {
  const src = read("src/server/actions.ts");

  it("is a 'use server' file whose exports are all async functions", () => {
    expect(hasUseServer(src)).toBe(true);
    const entries = exportedEntryPoints(src, "actions.ts");
    expect(entries.length).toBeGreaterThan(30);
    for (const e of entries) {
      expect(e.kind, `${e.name} must be a plain exported function`).toBe("function");
      expect(e.node && (e.node.modifiers ?? []).some((m) => m.kind === 134 /* AsyncKeyword */), `${e.name} must be async`).toBeTruthy();
    }
  });

  it("every action awaits requireCtx() first, except the documented public ones", () => {
    const findings = findUngated(src, { gates: ["requireCtx"], gateModule: AUTH_MODULE, allow: PUBLIC_ACTIONS, fileName: "actions.ts" });
    expect(findings).toEqual([]);
  });

  it("the public actions really do not call requireCtx (so the allowlist is not stale)", () => {
    const strict = findUngated(src, { gates: ["requireCtx"], gateModule: AUTH_MODULE, fileName: "actions.ts" });
    expect(strict.map((f) => f.name).sort()).toEqual(Object.keys(PUBLIC_ACTIONS).sort());
  });

  it("no other file has a 'use server' directive (so no action escapes this scan)", () => {
    const others = all
      .filter((f) => /\.(ts|tsx)$/.test(f) && f !== "src/server/actions.ts" && !f.endsWith(".test.ts"))
      .filter((f) => hasUseServer(read(f)));
    expect(others).toEqual([]);
  });
});

describe("route handlers: every route.ts is gated", () => {
  const routes = all.filter((f) => /(^|\/)route\.ts$/.test(f));

  it("finds the routes we know about", () => {
    expect(routes.sort()).toEqual(
      [
        "src/app/api/analytics/export/route.ts",
        "src/app/api/auth/[...nextauth]/route.ts",
        "src/app/api/breeding/export/route.ts",
        "src/app/api/cron/reconcile/route.ts",
        "src/app/api/pigs/export/route.ts",
      ].sort(),
    );
  });

  for (const f of routes) {
    if (ROUTE_ALLOW[f]) continue;
    it(`${f}: each handler awaits requireCtx() before any other work`, () => {
      const src = read(f);
      const entries = exportedEntryPoints(src, "route.ts");
      expect(entries.length).toBeGreaterThan(0);
      expect(findUngated(src, { gates: ["requireCtx"], gateModule: AUTH_MODULE, fileName: "route.ts" })).toEqual([]);
    });
  }

  it("the allowlisted routes are exactly the NextAuth handler and the cron route", () => {
    expect(Object.keys(ROUTE_ALLOW).sort()).toEqual(
      ["src/app/api/auth/[...nextauth]/route.ts", "src/app/api/cron/reconcile/route.ts"].sort(),
    );
    for (const [f, why] of Object.entries(ROUTE_ALLOW)) {
      expect(routes, f).toContain(f);
      expect(why.length).toBeGreaterThan(10);
    }
  });

  it("the NextAuth route only re-exports the handlers of the app's own auth config", () => {
    const src = read("src/app/api/auth/[...nextauth]/route.ts");
    expect(importsFrom(src, "handlers", AUTH_MODULE)).toBe(true);
    expect(src).toMatch(/export const \{\s*GET,\s*POST\s*\}\s*=\s*handlers\s*;/);
  });

  describe("cron route: checks CRON_SECRET (constant time) before touching anything", () => {
    const src = read("src/app/api/cron/reconcile/route.ts");
    const entries = exportedEntryPoints(src, "route.ts");

    it("exports GET only (a POST is a 405)", () => {
      expect(entries.map((e) => e.name)).toEqual(["GET"]);
    });
    it("uses the constant-time helper from the secret module, not === / startsWith", () => {
      expect(importsFrom(src, "bearerMatches", "@/server/auth/secret")).toBe(true);
      const get = entries[0].node!;
      const body = get.getText();
      expect(body).toContain("bearerMatches(");
      expect(body).not.toMatch(/authorization[^;\n]*(===|!==|==|startsWith|includes)/i);
      expect(body).not.toMatch(/(===|!==)\s*(secret|process\.env\.CRON_SECRET)/);
    });
    it("the check, and a 401, come before any database or reconcile work", () => {
      const body = entries[0].node!.getText();
      const check = body.indexOf("bearerMatches(");
      const firstWork = Math.min(...["db.", "reconcileFarm(", "findMany("].map((w) => body.indexOf(w)).filter((i) => i >= 0));
      expect(check).toBeGreaterThan(-1);
      expect(check).toBeLessThan(firstWork);
      const refuse = body.indexOf("status: 401", check);
      expect(refuse).toBeGreaterThan(check);
      expect(refuse).toBeLessThan(firstWork);
    });
  });
});

describe("pages: every page under (app) is gated, and the layout redirects", () => {
  const appPages = all.filter((f) => f.startsWith("src/app/(app)/") && /(^|\/)page\.tsx$/.test(f));
  const otherPages = all.filter((f) => f.startsWith("src/app/") && !f.startsWith("src/app/(app)/") && /(^|\/)page\.tsx$/.test(f));

  it("finds the pages we know about", () => {
    expect(appPages.sort()).toEqual(
      [
        "src/app/(app)/analytics/page.tsx",
        "src/app/(app)/breeding/page.tsx",
        "src/app/(app)/dashboard/page.tsx",
        "src/app/(app)/notifications/page.tsx",
        "src/app/(app)/pigs/[tagId]/page.tsx",
        "src/app/(app)/pigs/page.tsx",
        "src/app/(app)/settings/page.tsx",
      ].sort(),
    );
  });

  for (const f of appPages) {
    if (APP_PAGE_ALLOW[f]) continue;
    it(`${f}: the default export awaits requireCtx/requireCtxOrRedirect before any other work`, () => {
      const src = read(f);
      const fn = resolveDefaultExport(src, "page.tsx");
      expect(fn, "page must have a default-exported function").not.toBeNull();
      expect(
        importsFrom(src, "requireCtxOrRedirect", AUTH_MODULE) || importsFrom(src, "requireCtx", AUTH_MODULE),
        "gate must come from @/server/auth/auth",
      ).toBe(true);
      expect(gateBeforeWork(fn!, ["requireCtxOrRedirect", "requireCtx"])).toBe(true);
    });
  }

  it("pages use requireCtxOrRedirect (a signed-out visit redirects; it must not throw and log a server error)", () => {
    for (const f of appPages) {
      const src = read(f);
      expect(importsFrom(src, "requireCtxOrRedirect", AUTH_MODULE), f).toBe(true);
      expect(importsFrom(src, "requireCtx", AUTH_MODULE), `${f} should not use the throwing requireCtx`).toBe(false);
    }
  });

  it("the (app) layout starts with requireCtxOrRedirect", () => {
    const src = read("src/app/(app)/layout.tsx");
    const fn = resolveDefaultExport(src, "layout.tsx");
    expect(fn).not.toBeNull();
    expect(importsFrom(src, "requireCtxOrRedirect", AUTH_MODULE)).toBe(true);
    expect(startsWithGate(fn!, ["requireCtxOrRedirect"])).toBe(true);
  });

  it("the only pages outside (app) are the public ones, named here on purpose", () => {
    expect(otherPages.sort()).toEqual(Object.keys(PUBLIC_PAGES).sort());
  });

  it("no layout other than the (app) one wraps pages with no gate (a new layout is a new decision)", () => {
    const layouts = all.filter((f) => f.startsWith("src/app/") && /(^|\/)layout\.tsx$/.test(f)).sort();
    expect(layouts).toEqual(["src/app/(app)/layout.tsx", "src/app/layout.tsx"]);
  });
});

// ---------------------------------------------------------------------------------------------
// Prove the scanner bites: run it on small fixtures that LACK the gate.
// ---------------------------------------------------------------------------------------------
describe("the scanner itself (fixtures)", () => {
  const imp = `import { requireCtx } from "@/server/auth/auth";\n`;
  const opts = { gates: ["requireCtx"], gateModule: AUTH_MODULE, fileName: "actions.ts" };

  it("passes a correct action", () => {
    const good = `"use server";\n${imp}\nasync function run(fn){return fn()}\nexport async function a(x: unknown) { return run(async () => { const ctx = await requireCtx(); return ctx; }); }\n`;
    expect(findUngated(good, opts)).toEqual([]);
  });

  it("reports an action that never calls requireCtx", () => {
    const bad = `"use server";\n${imp}\nexport async function good() { await requireCtx(); }\nexport async function leaky(x) { return db.pig.findMany(); }\n`;
    const f = findUngated(bad, opts);
    expect(f.map((x) => x.name)).toEqual(["leaky"]);
  });

  it("reports a call that is not awaited (the promise is dropped)", () => {
    const bad = `${imp}export async function a() { requireCtx(); await db.x(); }\n`;
    expect(findUngated(bad, opts).map((x) => x.name)).toEqual(["a"]);
  });

  it("reports a gate that comes after other work", () => {
    const bad = `${imp}export async function a() { await db.x(); await requireCtx(); }\n`;
    expect(findUngated(bad, opts).map((x) => x.name)).toEqual(["a"]);
  });

  it("reports an arrow-function export and a re-export it cannot see into", () => {
    const bad = `${imp}export const a = async () => { await db.x(); };\nexport { b } from "./other";\nexport const { GET } = handlers;\n`;
    expect(findUngated(bad, opts).map((x) => x.name).sort()).toEqual(["a", "b", "{ GET }"]);
  });

  it("reports a gate that is only a local function of the same name (not imported from the auth module)", () => {
    const bad = `async function requireCtx() { return {}; }\nexport async function a() { await requireCtx(); }\n`;
    expect(findUngated(bad, opts).map((x) => x.name)).toEqual(["a"]);
  });

  it("an allowlist entry needs a reason and must still exist", () => {
    const src = `${imp}export async function a() { await requireCtx(); }\n`;
    expect(findUngated(src, { ...opts, allow: { a: "" } }).length).toBeGreaterThan(0);
    expect(findUngated(src, { ...opts, allow: { gone: "was public" } }).map((x) => x.name)).toEqual(["gone"]);
  });

  it("a route handler fixture without the gate is reported", () => {
    const bad = `import { NextResponse } from "next/server";\nexport async function GET() { return NextResponse.json({ pigs: await db.pig.findMany() }); }\n`;
    expect(findUngated(bad, { ...opts, fileName: "route.ts" }).map((x) => x.name)).toEqual(["GET"]);
  });

  it("page rule: only plain awaits (searchParams) may precede the gate", () => {
    const fnOf = (s: string) => resolveDefaultExport(s, "page.tsx")!;
    const ok = `export default async function P({ searchParams }) { const raw = await searchParams; const ctx = await requireCtxOrRedirect(); }`;
    const bad = `export default async function P() { const rows = await listPigs(); const ctx = await requireCtxOrRedirect(); }`;
    const none = `export default async function P() { const rows = await listPigs(); }`;
    const gates = ["requireCtxOrRedirect", "requireCtx"];
    expect(gateBeforeWork(fnOf(ok), gates)).toBe(true);
    expect(gateBeforeWork(fnOf(bad), gates)).toBe(false);
    expect(gateBeforeWork(fnOf(none), gates)).toBe(false);
  });

  it("resolves `export default Page` declared separately", () => {
    const s = `async function Page() { await requireCtxOrRedirect(); }\nexport default Page;`;
    expect(resolveDefaultExport(s, "page.tsx")).not.toBeNull();
  });

  it("the cron-route ordering rule would catch work before the check (fixture)", () => {
    const bad = `export async function GET(req) { const farms = await db.farm.findMany(); if (!bearerMatches(h, s)) return r(401); }`;
    const body = bad;
    expect(body.indexOf("bearerMatches(")).toBeGreaterThan(body.indexOf("db."));
  });
});
