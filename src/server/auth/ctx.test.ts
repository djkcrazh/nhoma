// resolveCtxForUser with the database mocked: the context comes from the DATABASE row, and
// anything unusable is "UNAUTHENTICATED". (The real-database version is scripts/db-check-auth.ts.)
import { beforeEach, describe, expect, it, vi } from "vitest";

const findUnique = vi.fn();
vi.mock("@/server/db", () => ({ db: { user: { findUnique: (...a: unknown[]) => findUnique(...a) } } }));

import { resolveCtxForUser } from "./ctx";

const row = (over: Record<string, unknown> = {}) => ({
  id: "u1",
  farmId: "farm-1",
  role: "FARM_USER",
  isActive: true,
  name: "Ana",
  ...over,
});

beforeEach(() => findUnique.mockReset());

describe("resolveCtxForUser", () => {
  it("refuses an empty or non-string id without touching the database", async () => {
    for (const bad of [undefined, null, "", 0, 42, {}, [], true] as unknown[]) {
      await expect(resolveCtxForUser(bad as string), String(bad)).rejects.toThrow("UNAUTHENTICATED");
    }
    expect(findUnique).not.toHaveBeenCalled();
  });

  it("refuses a user that does not exist", async () => {
    findUnique.mockResolvedValue(null);
    await expect(resolveCtxForUser("ghost")).rejects.toThrow("UNAUTHENTICATED");
  });

  it("refuses a deactivated user", async () => {
    findUnique.mockResolvedValue(row({ isActive: false }));
    await expect(resolveCtxForUser("u1")).rejects.toThrow("UNAUTHENTICATED");
  });

  it("refuses a missing farm (null, undefined, empty string): a farm-scoped query must never lose its farmId", async () => {
    for (const farmId of [null, undefined, ""]) {
      findUnique.mockResolvedValue(row({ farmId }));
      await expect(resolveCtxForUser("u1"), String(farmId)).rejects.toThrow("UNAUTHENTICATED");
    }
  });

  it("refuses an unknown or missing role", async () => {
    for (const role of ["SUPERADMIN", "admin", "", null, undefined, "FARM_USER "]) {
      findUnique.mockResolvedValue(row({ role }));
      await expect(resolveCtxForUser("u1"), String(role)).rejects.toThrow("UNAUTHENTICATED");
    }
  });

  it("returns the role, farm and name the DATABASE holds, for an active ADMIN and FARM_USER", async () => {
    findUnique.mockResolvedValue(row({ role: "ADMIN", farmId: "farm-9", name: "Boss" }));
    expect(await resolveCtxForUser("u1")).toEqual({ userId: "u1", farmId: "farm-9", role: "ADMIN", userName: "Boss" });
    findUnique.mockResolvedValue(row());
    expect(await resolveCtxForUser("u1")).toEqual({ userId: "u1", farmId: "farm-1", role: "FARM_USER", userName: "Ana" });
  });

  it("looks the user up by the id it was given and takes nothing else from the caller (a demotion shows on the next call)", async () => {
    findUnique.mockResolvedValueOnce(row({ role: "ADMIN" })).mockResolvedValueOnce(row({ role: "FARM_USER" }));
    expect((await resolveCtxForUser("u1")).role).toBe("ADMIN");
    expect((await resolveCtxForUser("u1")).role).toBe("FARM_USER");
    expect(findUnique).toHaveBeenCalledTimes(2);
    expect(findUnique.mock.calls[0][0].where).toEqual({ id: "u1" });
  });

  it("uses the DB row's id, not a different one", async () => {
    findUnique.mockResolvedValue(row({ id: "db-id" }));
    expect((await resolveCtxForUser("u1")).userId).toBe("db-id");
  });
});
