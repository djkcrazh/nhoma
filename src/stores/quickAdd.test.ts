import { beforeEach, describe, expect, it } from "vitest";
import { useQuickAddStore } from "./quickAdd";

const store = () => useQuickAddStore.getState();

describe("quickAdd store", () => {
  beforeEach(() => store().close());

  it("open() with no arguments does NOT reuse the previous defaults", () => {
    store().open({ motherId: "m1", breed: "Duroc" });
    store().close();
    store().open();
    expect(store().isOpen).toBe(true);
    expect(store().defaults).toEqual({});
  });

  it("open() even without a close in between starts clean", () => {
    store().open({ motherId: "m1" });
    store().open();
    expect(store().defaults).toEqual({});
  });

  it("close() clears the defaults and closes", () => {
    store().open({ motherId: "m1", litterId: "l1" });
    store().close();
    expect(store().isOpen).toBe(false);
    expect(store().defaults).toEqual({});
  });

  it("carries the litter defaults", () => {
    store().open({ litterId: "l1", litterNumber: 12, litterBornAlive: 9, motherId: "s", fatherId: "b", dateOfBirth: "2026-12-29" });
    expect(store().defaults).toMatchObject({ litterId: "l1", litterNumber: 12, litterBornAlive: 9 });
  });

  it("does not alias the caller's object", () => {
    const d = { breed: "Duroc" };
    store().open(d);
    d.breed = "changed";
    expect(store().defaults.breed).toBe("Duroc");
  });
});
