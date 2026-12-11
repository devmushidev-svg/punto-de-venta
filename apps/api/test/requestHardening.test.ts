import { describe, expect, it } from "vitest";
import { findNonScalarId, isAllowedLogoUrl } from "../src/lib/requestGuards.js";

describe("findNonScalarId", () => {
  it("acepta ids de texto, números, null y listas de texto", () => {
    expect(findNonScalarId({ customerId: "c1", lines: [{ productId: "p1", qty: 2 }], sellerId: null, ids: ["a", "b"] })).toBeNull();
  });
  it("rechaza operadores de Prisma en lugar de un id", () => {
    expect(findNonScalarId({ lines: [{ productId: { in: ["p1"] }, qty: 1 }] })).toBe("lines[0].productId");
    expect(findNonScalarId({ customerId: { not: "" } })).toBe("customerId");
    expect(findNonScalarId({ id: { gt: "" } })).toBe("id");
    expect(findNonScalarId({ productIds: ["a", { not: "" }] })).toBe("productIds");
  });
  it("no confunde otros campos que terminan distinto", () => {
    expect(findNonScalarId({ settings: { touch: { grid: 4 } }, paid: { amount: 1 } })).toBeNull();
  });
});

describe("isAllowedLogoUrl", () => {
  it("acepta imágenes subidas y direcciones https", () => {
    expect(isAllowedLogoUrl("data:image/png;base64,iVBORw0KGgo=")).toBe(true);
    expect(isAllowedLogoUrl("/uploads/logos/abc-123.png")).toBe(true);
    expect(isAllowedLogoUrl("https://ejemplo.com/logo.png")).toBe(true);
  });
  it("rechaza javascript:, HTML y comillas", () => {
    expect(isAllowedLogoUrl("javascript:alert(1)")).toBe(false);
    expect(isAllowedLogoUrl("data:text/html,<script>alert(1)</script>")).toBe(false);
    expect(isAllowedLogoUrl('https://x" onerror="alert(1)')).toBe(false);
    expect(isAllowedLogoUrl("/uploads/logos/../secreto")).toBe(false);
  });
});
