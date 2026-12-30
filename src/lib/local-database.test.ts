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
  it("rejects every way of overriding or hiding the host", () => {
    for (const u of [
      "postgresql://u@localhost/db?host=prod.example.com",
      "postgresql://u@localhost/db?host=/cloudsql/p:r:i",
      "postgresql://u@localhost/db?host=127.0.0.1",
      "postgresql://u@localhost/db?hostaddr=10.0.0.5",
      "postgresql://u@localhost/db?HOST=evil.example",
      "postgresql://u@localhost/db?HostAddr=10.0.0.5",
      "postgresql://u@localhost/db?%68ost=evil.example",
      "postgresql://u@localhost/db?host%61ddr=10.0.0.5",
      "postgresql://u@localhost/db?%48%4F%53%54=evil.example",
      "postgresql://u@localhost/db?schema=public&host=evil.example",
      "postgresql://u@localhost/db?host=127.0.0.1&host=evil.example",
      "postgresql://u@localhost/db?host=evil.example&host=127.0.0.1",
      "postgresql://u@localhost/db?schema=public;host=evil.example",
      "postgresql://u@localhost/db?host",
      "postgresql://u@localhost/db?+host=evil.example",
      "postgresql://u@localhost/db?options=-c%20search_path=x",
      "postgresql://u@localhost/db?service=prod",
      "postgresql://u@localhost/db?socket=/tmp/x",
      "postgresql://u@localhost:5432/db?sslmode=require&connect_timeout=5&Host=evil.example",
    ])
      expect(isLocalDatabaseUrl(u), u).toBe(false);
  });
  it("accepts harmless query parameters", () => {
    for (const u of [
      "postgresql://u@localhost:5432/db?schema=public",
      "postgresql://u@localhost/db?connection_limit=5&pool_timeout=10&sslmode=disable",
      "postgresql://u@localhost/db?application_name=host",
      "postgresql://u@localhost/db#host=evil.example",
    ])
      expect(isLocalDatabaseUrl(u), u).toBe(true);
  });
  it("rejects host tricks: case, dot, IPv4-mapped, lists, userinfo, backslash, odd schemes", () => {
    for (const u of [
      "postgresql://localhost./db",
      "postgresql://LOCALHOST.:5432/db",
      "postgresql://u@localhost.localdomain/db",
      "postgresql://u@[::ffff:127.0.0.1]/db",
      "postgresql://u@[::ffff:7f00:1]/db",
      "postgresql://u@[::2]/db",
      "postgresql://u@127.0.0.2/db",
      "postgresql://u@0.0.0.0/db",
      "postgresql://u@2130706433/db",
      "postgresql://u@0x7f.0.0.1/db",
      "postgresql://@evil.com/localhost",
      "postgresql://user:pw@evil.com/localhost",
      "postgresql://user:pw@localhost@evil.com/db",
      "postgresql://localhost:5432@evil.com/db",
      "postgresql://localhost:pw@evil.com:5432/db",
      "postgresql://evil.com\\@localhost/db",
      "postgresql://evil.com#@localhost/db",
      "postgresql://evil.com?@localhost/db",
      "postgres://localhost,evil.com/db",
      "postgres://evil.com,localhost/db",
      "postgres://localhost:5432,evil.com:5432/db",
      "postgresql://%6Cocalhost/db",
      "postgresql://%2Fvar%2Frun%2Fpostgresql/db",
      "postgresql:///db",
      "postgresql://localhost\n.evil.com/db",
      " postgresql://evil.com/db",
      "http://localhost/db",
      "mysql://u@localhost/db",
      "file://localhost/db",
    ])
      expect(isLocalDatabaseUrl(u), JSON.stringify(u)).toBe(false);
  });
  it("accepts a plain password on a local host", () => {
    expect(isLocalDatabaseUrl("postgresql://user:pw@localhost/db")).toBe(true);
    expect(isLocalDatabaseUrl("postgres://user:p%40ss@127.0.0.1:5433/db")).toBe(true);
  });
  it("rejects unreadable and missing URLs", () => {
    for (const u of ["", "not a url", "localhost", "postgresql://", undefined, null]) expect(isLocalDatabaseUrl(u as string | undefined), String(u)).toBe(false);
  });
  it("names the host for the refusal message", () => {
    expect(databaseHostForMessage("postgresql://u:p@db.example.com/db")).toBe("db.example.com");
    expect(databaseHostForMessage("garbage")).toBe("(unreadable)");
    expect(databaseHostForMessage(undefined)).toBe("(none)");
    expect(databaseHostForMessage("postgresql://u@localhost/db?host=evil.example")).toContain("overrides the host");
    expect(databaseHostForMessage("postgresql://u@localhost/db")).toBe("localhost");
  });
});
