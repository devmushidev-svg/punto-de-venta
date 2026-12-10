import { describe, expect, it } from "vitest";
import { parsePosBehavior } from "./posBehavior";

describe("parsePosBehavior", () => {
  it("normaliza autoLockMinutes (0 por defecto, acotado a 240)", () => {
    expect(parsePosBehavior(null).autoLockMinutes).toBe(0);
    expect(parsePosBehavior({ autoLockMinutes: -5 }).autoLockMinutes).toBe(0);
    expect(parsePosBehavior({ autoLockMinutes: 15 }).autoLockMinutes).toBe(15);
    expect(parsePosBehavior({ autoLockMinutes: 999 }).autoLockMinutes).toBe(240);
  });
});
