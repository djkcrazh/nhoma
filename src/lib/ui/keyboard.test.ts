import { describe, expect, it } from "vitest";
import { enterDecision, plainEnter } from "./keyboard";

describe("enterDecision", () => {
  it("ignores other keys", () => expect(enterDecision({ key: "a" })).toBe("ignore"));
  it("plain Enter is left to the form", () => expect(enterDecision({ key: "Enter" })).toBe("native"));
  it("blocks Enter while an IME is composing (both signals)", () => {
    expect(enterDecision({ key: "Enter", isComposing: true })).toBe("block");
    expect(enterDecision({ key: "Enter", keyCode: 229 })).toBe("block");
    expect(enterDecision({ key: "Enter", isComposing: true, metaKey: true })).toBe("block");
  });
  it("ignores an Enter another handler already took (the picker choosing a pig)", () => {
    expect(enterDecision({ key: "Enter", defaultPrevented: true })).toBe("ignore");
    expect(enterDecision({ key: "Enter", defaultPrevented: true, metaKey: true })).toBe("ignore");
  });
  it("Cmd/Ctrl+Enter means save and add another", () => {
    expect(enterDecision({ key: "Enter", metaKey: true })).toBe("submit-another");
    expect(enterDecision({ key: "Enter", ctrlKey: true })).toBe("submit-another");
  });
});

describe("plainEnter", () => {
  it("true only for an unmodified, uncomposed, unhandled Enter", () => {
    expect(plainEnter({ key: "Enter" })).toBe(true);
    expect(plainEnter({ key: "Enter", isComposing: true })).toBe(false);
    expect(plainEnter({ key: "Enter", keyCode: 229 })).toBe(false);
    expect(plainEnter({ key: "Enter", shiftKey: true })).toBe(false);
    expect(plainEnter({ key: "Enter", defaultPrevented: true })).toBe(false);
    expect(plainEnter({ key: "x" })).toBe(false);
  });
});
