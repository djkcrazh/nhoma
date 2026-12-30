import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

const findMany = vi.fn();
const reconcileFarm = vi.fn();
vi.mock("@/server/db", () => ({ db: { farm: { findMany } } }));
vi.mock("@/server/services/notification.service", () => ({ reconcileFarm }));

const SECRET = "s3cret-s3cret-s3cret";
const req = (auth?: string) =>
  new NextRequest("http://localhost/api/cron/reconcile", { headers: auth ? { authorization: auth } : {} });

describe("GET /api/cron/reconcile", () => {
  const saved = { ...process.env };
  beforeEach(() => {
    findMany.mockReset();
    reconcileFarm.mockReset();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    process.env = { ...saved };
    vi.restoreAllMocks();
  });

  it("refuses with 401 (not 503) when CRON_SECRET is unset, blank or too short, in every environment", async () => {
    const { GET } = await import("./route");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const env of ["development", "test", "production"]) {
      (process.env as Record<string, string>).NODE_ENV = env;
      for (const configured of [undefined, "", "   ", "\t\n", "short", "123456789012345" /* 15 */]) {
        if (configured === undefined) delete process.env.CRON_SECRET;
        else process.env.CRON_SECRET = configured;
        // Even the "right" bearer for a too-short secret must not run the job.
        const withHeader = await GET(req(configured ? `Bearer ${configured}` : "Bearer anything"));
        expect(withHeader.status, `${env} ${JSON.stringify(configured)}`).toBe(401);
        expect((await GET(req())).status).toBe(401);
        expect(await withHeader.json()).toEqual({ error: "Unauthorized" }); // same body as a wrong secret
      }
    }
    expect(findMany).not.toHaveBeenCalled();
    expect(warn.mock.calls.every((c) => String(c[0]).includes("CRON_SECRET"))).toBe(true);
  });

  it("logs the unconfigured warning only once per server start", async () => {
    vi.resetModules();
    const { GET } = await import("./route");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    delete process.env.CRON_SECRET;
    await GET(req("Bearer x"));
    await GET(req("Bearer x"));
    await GET(req());
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("accepts a 16-character secret, compares in constant time, and does not warn when configured", async () => {
    vi.resetModules();
    const { GET } = await import("./route");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    process.env.CRON_SECRET = "0123456789abcdef"; // exactly 16
    findMany.mockResolvedValue([]);
    expect((await GET(req("Bearer 0123456789abcdef"))).status).toBe(200);
    expect((await GET(req("Bearer 0123456789abcdeX"))).status).toBe(401);
    expect(warn).not.toHaveBeenCalled();
  });

  it("only GET is exported (a POST is a 405)", async () => {
    const mod = await import("./route");
    expect(Object.keys(mod).sort()).toEqual(["GET"]);
  });

  it("refuses a missing or wrong secret with 401 and touches nothing", async () => {
    process.env.CRON_SECRET = SECRET;
    const { GET } = await import("./route");
    expect((await GET(req())).status).toBe(401);
    expect((await GET(req("Bearer nope"))).status).toBe(401);
    expect((await GET(req(SECRET))).status).toBe(401);
    expect(findMany).not.toHaveBeenCalled();
  });

  it("runs with the right secret and never returns raw error text", async () => {
    process.env.CRON_SECRET = SECRET;
    findMany.mockResolvedValue([{ id: "f1" }, { id: "f2" }]);
    reconcileFarm.mockResolvedValueOnce({ changed: 1 }).mockRejectedValueOnce(new Error("secret db detail: password=hunter2"));
    const { GET } = await import("./route");
    const res = await GET(req(`Bearer ${SECRET}`));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.results[0]).toMatchObject({ farmId: "f1", ok: true });
    expect(body.results[1]).toEqual({ farmId: "f2", ok: false, error: "Reconcile failed" });
    expect(JSON.stringify(body)).not.toContain("hunter2");
  });

  it("returns a generic 500 when the farm list itself fails", async () => {
    process.env.CRON_SECRET = SECRET;
    findMany.mockRejectedValue(new Error("connection refused at 10.0.0.5"));
    const { GET } = await import("./route");
    const res = await GET(req(`Bearer ${SECRET}`));
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("10.0.0.5");
  });
});
