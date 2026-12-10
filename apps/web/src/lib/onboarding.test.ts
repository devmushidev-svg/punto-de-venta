import { describe, expect, it } from "vitest";
import { isOnboardingPending, parseOnboarding, shouldAutoOpenOnboarding } from "./onboarding";

describe("asistente de inicio", () => {
  it("se abre solo en una empresa que nunca lo vio", () => {
    expect(shouldAutoOpenOnboarding(undefined)).toBe(true);
    expect(shouldAutoOpenOnboarding({})).toBe(true);
    expect(shouldAutoOpenOnboarding("basura")).toBe(true);
  });

  it("no vuelve a abrirse solo después de saltarlo o terminarlo", () => {
    expect(shouldAutoOpenOnboarding({ version: 1, skippedAt: "2026-12-10T00:00:00Z" })).toBe(false);
    expect(shouldAutoOpenOnboarding({ version: 1, completedAt: "2026-12-10T00:00:00Z" })).toBe(false);
  });

  it("la tarjeta de Inicio sigue mientras no se termine, aunque se haya saltado", () => {
    expect(isOnboardingPending(undefined)).toBe(true);
    expect(isOnboardingPending({ version: 1, skippedAt: "2026-12-10T00:00:00Z" })).toBe(true);
    expect(isOnboardingPending({ version: 1, completedAt: "2026-12-10T00:00:00Z" })).toBe(false);
  });

  it("ignora campos con tipos inválidos", () => {
    expect(parseOnboarding({ version: "1", completedAt: 5 })).toEqual({ version: 0, completedAt: undefined, skippedAt: undefined });
  });
});
