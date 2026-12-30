import { beforeEach, describe, expect, it, vi } from "vitest";

const requireCtx = vi.fn();
const exportBreedings = vi.fn();
vi.mock("@/server/auth/auth", () => ({ requireCtx: () => requireCtx() }));
vi.mock("@/server/services/breeding.service", () => ({
  BREEDING_EXPORT_COLUMNS: ["type", "litterNumber", "sowTag"],
  exportBreedings: (...a: unknown[]) => exportBreedings(...a),
}));

import { GET } from "./route";

beforeEach(() => {
  requireCtx.mockReset().mockResolvedValue({ farmId: "f" });
  exportBreedings.mockReset().mockResolvedValue([]);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("GET /api/breeding/export", () => {
  it("starts with a UTF-8 byte order mark so Excel reads accents and Chinese", async () => {
    exportBreedings.mockResolvedValue([{ type: "LITTER", litterNumber: "L-0001", sowTag: "母猪é" }]);
    const res = await GET();
    expect(res.status).toBe(200);
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(new TextDecoder().decode(bytes.slice(3))).toContain("母猪é");
    expect(res.headers.get("Content-Type")).toContain("text/csv");
  });
  it("keeps the header row when there is nothing to export", async () => {
    const text = await (await GET()).text();
    expect(text.trim()).toBe("type,litterNumber,sowTag");
  });
  it("turns a formula-looking cell into text", async () => {
    exportBreedings.mockResolvedValue([{ type: "LITTER", litterNumber: "", sowTag: "=HYPERLINK(\"x\")" }]);
    const text = await (await GET()).text();
    expect(text).toContain("'=HYPERLINK");
    expect(text).not.toMatch(/(^|,)"?=HYPERLINK/m);
  });
  it("answers 401 for a missing session, 403 for no permission, 500 for anything else", async () => {
    requireCtx.mockRejectedValue(new Error("UNAUTHENTICATED"));
    expect((await GET()).status).toBe(401);
    requireCtx.mockResolvedValue({});
    exportBreedings.mockRejectedValue(Object.assign(new Error("Not permitted: data:export"), { name: "PermissionError" }));
    expect((await GET()).status).toBe(403);
    exportBreedings.mockRejectedValue(new Error("connection refused"));
    expect((await GET()).status).toBe(500);
  });
});
