import { beforeEach, describe, expect, it, vi } from "vitest";

const requireCtx = vi.fn();
const exportAnalyticsSummary = vi.fn();
vi.mock("@/server/auth/auth", () => ({ requireCtx: () => requireCtx() }));
vi.mock("@/server/services/stats.service", () => ({
  exportAnalyticsSummary: (...a: unknown[]) => exportAnalyticsSummary(...a),
}));

import { GET } from "./route";

beforeEach(() => {
  requireCtx.mockReset().mockResolvedValue({ farmId: "f" });
  exportAnalyticsSummary.mockReset().mockResolvedValue([{ metric: "pigs", value: 3 }]);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("GET /api/analytics/export", () => {
  it("returns the CSV for a signed-in user", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("text/csv");
    expect(await res.text()).toContain("metric,value");
  });
  it("answers 401 only for a missing session, 403 for no permission, 500 (generic) for anything else", async () => {
    requireCtx.mockRejectedValue(new Error("UNAUTHENTICATED"));
    expect((await GET()).status).toBe(401);
    expect(exportAnalyticsSummary).not.toHaveBeenCalled();

    requireCtx.mockResolvedValue({});
    exportAnalyticsSummary.mockRejectedValue(Object.assign(new Error("Not permitted: data:export"), { name: "PermissionError" }));
    expect((await GET()).status).toBe(403);

    exportAnalyticsSummary.mockRejectedValue(new Error("connection refused at 10.0.0.5"));
    const res = await GET();
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("10.0.0.5");
  });
});
