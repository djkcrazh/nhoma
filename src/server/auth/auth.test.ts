// requireCtx / requireCtxOrRedirect with next-auth, the database and next/navigation mocked.
import { beforeEach, describe, expect, it, vi } from "vitest";

const authMock = vi.fn();
const findUnique = vi.fn();
const redirect = vi.fn((url: string) => {
  throw new Error(`NEXT_REDIRECT:${url}`);
});

vi.mock("next-auth", () => ({
  default: () => ({ handlers: {}, signIn: vi.fn(), signOut: vi.fn(), auth: (...a: unknown[]) => authMock(...a) }),
}));
vi.mock("next-auth/providers/credentials", () => ({ default: () => ({}) }));
vi.mock("bcryptjs", () => ({ default: { compare: vi.fn() } }));
vi.mock("next/navigation", () => ({ redirect: (u: string) => redirect(u) }));
// A stand-in for React's cache(): one memo per "request". The real one is scoped to one render pass
// of one request by React; `newRequest()` below simulates the next request.
let memo = new Map<unknown, unknown>();
vi.mock("react", () => ({
  cache: (fn: () => unknown) => () => {
    if (!memo.has(fn)) memo.set(fn, fn());
    return memo.get(fn);
  },
}));
vi.mock("@/server/db", () => ({ db: { user: { findUnique: (...a: unknown[]) => findUnique(...a) } } }));

import { requireCtx, requireCtxOrRedirect } from "./auth";

const newRequest = () => {
  memo = new Map();
};
const user = (over: Record<string, unknown> = {}) => ({ id: "u1", farmId: "f1", role: "ADMIN", isActive: true, name: "Ana", ...over });

beforeEach(() => {
  authMock.mockReset().mockResolvedValue({ user: { id: "u1" } });
  findUnique.mockReset().mockResolvedValue(user());
  redirect.mockClear();
  newRequest();
});

describe("requireCtx (actions and routes)", () => {
  it("throws UNAUTHENTICATED when there is no session, and never reads the database", async () => {
    authMock.mockResolvedValue(null);
    await expect(requireCtx()).rejects.toThrow("UNAUTHENTICATED");
    authMock.mockResolvedValue({ user: {} });
    await expect(requireCtx()).rejects.toThrow("UNAUTHENTICATED");
    expect(findUnique).not.toHaveBeenCalled();
  });

  it("ignores role/farm in the session: the database row wins", async () => {
    authMock.mockResolvedValue({ user: { id: "u1", role: "ADMIN", farmId: "evil" } });
    findUnique.mockResolvedValue(user({ role: "FARM_USER", farmId: "f1" }));
    expect(await requireCtx()).toMatchObject({ role: "FARM_USER", farmId: "f1" });
  });

  it("is never cached: every call reads the database again, even within one request", async () => {
    findUnique.mockResolvedValueOnce(user({ role: "ADMIN" })).mockResolvedValueOnce(user({ role: "FARM_USER" }));
    expect((await requireCtx()).role).toBe("ADMIN");
    expect((await requireCtx()).role).toBe("FARM_USER");
    expect(findUnique).toHaveBeenCalledTimes(2);
  });
});

describe("requireCtxOrRedirect (pages and layouts)", () => {
  it("sends a signed-out visitor and a deactivated user to /login instead of throwing", async () => {
    authMock.mockResolvedValue(null);
    await expect(requireCtxOrRedirect()).rejects.toThrow("NEXT_REDIRECT:/login");
    newRequest();
    authMock.mockResolvedValue({ user: { id: "u1" } });
    findUnique.mockResolvedValue(user({ isActive: false }));
    await expect(requireCtxOrRedirect()).rejects.toThrow("NEXT_REDIRECT:/login");
    expect(redirect).toHaveBeenCalledWith("/login");
  });

  it("does not hide other failures behind a redirect (a database outage is an error, not a sign-out)", async () => {
    findUnique.mockRejectedValue(new Error("connection refused"));
    await expect(requireCtxOrRedirect()).rejects.toThrow("connection refused");
    expect(redirect).not.toHaveBeenCalled();
  });

  it("the layout and the page of ONE request share one lookup", async () => {
    await requireCtxOrRedirect();
    await requireCtxOrRedirect();
    expect(findUnique).toHaveBeenCalledTimes(1);
  });

  it("the NEXT request reads the database again: a demotion shows at once", async () => {
    findUnique.mockResolvedValueOnce(user({ role: "ADMIN" })).mockResolvedValueOnce(user({ role: "FARM_USER" }));
    expect((await requireCtxOrRedirect()).role).toBe("ADMIN");
    newRequest();
    expect((await requireCtxOrRedirect()).role).toBe("FARM_USER");
    expect(findUnique).toHaveBeenCalledTimes(2);
  });
});
