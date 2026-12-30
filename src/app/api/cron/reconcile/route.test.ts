import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

const findMany = vi.fn();
const reconcileFarm = vi.fn();
vi.mock("@/server/db", () => ({ db: { farm: { findMany } } }));
vi.mock("@/server/services/notification.service", () => ({ reconcileFarm }));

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

  it("refuses with 503 when CRON_SECRET is not set, in every environment", async () => {
    const { GET } = await import("./route");
    for (const env of ["development", "test", "production"]) {
      delete process.env.CRON_SECRET;
      (process.env as Record<string, string>).NODE_ENV = env;
      const res = await GET(req("Bearer anything"));
      expect(res.status, env).toBe(503);
      const none = await GET(req());
      expect(none.status, env).toBe(503);
    }
    expect(findMany).not.toHaveBeenCalled();
  });

  it("refuses a missing or wrong secret with 401 and touches nothing", async () => {
    process.env.CRON_SECRET = "s3cret";
    const { GET } = await import("./route");
    expect((await GET(req())).status).toBe(401);
    expect((await GET(req("Bearer nope"))).status).toBe(401);
    expect((await GET(req("s3cret"))).status).toBe(401);
    expect(findMany).not.toHaveBeenCalled();
  });

  it("runs with the right secret and never returns raw error text", async () => {
    process.env.CRON_SECRET = "s3cret";
    findMany.mockResolvedValue([{ id: "f1" }, { id: "f2" }]);
    reconcileFarm.mockResolvedValueOnce({ changed: 1 }).mockRejectedValueOnce(new Error("secret db detail: password=hunter2"));
    const { GET } = await import("./route");
    const res = await GET(req("Bearer s3cret"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.results[0]).toMatchObject({ farmId: "f1", ok: true });
    expect(body.results[1]).toEqual({ farmId: "f2", ok: false, error: "Reconcile failed" });
    expect(JSON.stringify(body)).not.toContain("hunter2");
  });

  it("returns a generic 500 when the farm list itself fails", async () => {
    process.env.CRON_SECRET = "s3cret";
    findMany.mockRejectedValue(new Error("connection refused at 10.0.0.5"));
    const { GET } = await import("./route");
    const res = await GET(req("Bearer s3cret"));
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("10.0.0.5");
  });
});
