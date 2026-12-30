import { describe, it, expect } from "vitest";
import { isLocalDatabaseUrl, databaseHostForMessage } from "./local-database";

describe("isLocalDatabaseUrl", () => {
  it("accepts local hosts", () => {
    for (const u of [
      "postgresql://nhoma@localhost:54329/nhoma_d",
      "postgresql://u:p@localhost/db",
      "postgres://u:p@LOCALHOST:5432/db",
      "postgresql://nhoma@127.0.0.1:5432/db",
      "postgresql://nhoma@[::1]:5432/db",
    ])
      expect(isLocalDatabaseUrl(u), u).toBe(true);
  });
  it("rejects remote hosts and look-alikes", () => {
    for (const u of [
      "postgresql://u:p@db.example.com:5432/db",
      "postgresql://u:p@localhost.evil.com:5432/db",
      "postgresql://u:p@evil.com/localhost",
      "postgresql://localhost@evil.com/db",
      "postgresql://u:p@evil.com:5432/db?host=localhost",
      "postgresql://u:p@127.0.0.1.evil.com/db",
      "postgresql://u:p@notlocalhost/db",
      "postgresql://u:p@10.0.0.5/db",
    ])
      expect(isLocalDatabaseUrl(u), u).toBe(false);
  });
  it("rejects unreadable and missing URLs", () => {
    for (const u of ["", "not a url", "localhost", "postgresql://", undefined, null]) expect(isLocalDatabaseUrl(u as string | undefined), String(u)).toBe(false);
  });
  it("names the host for the refusal message", () => {
    expect(databaseHostForMessage("postgresql://u:p@db.example.com/db")).toBe("db.example.com");
    expect(databaseHostForMessage("garbage")).toBe("(unreadable)");
    expect(databaseHostForMessage(undefined)).toBe("(unreadable)");
  });
});
