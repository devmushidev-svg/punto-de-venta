import { describe, expect, it } from "vitest";
import { describeAuditEvent, matchParams } from "../src/lib/audit.js";

describe("bitácora", () => {
  it("editar factura muestra antes → después", () => {
    const e = describeAuditEvent({
      route: "PATCH /api/sales/:id",
      params: { id: "s1" },
      body: { adminPassword: "secreta" },
      res: { id: "s1", invoiceNumber: "000-001-01-00000012", total: 450, terms: "CONTADO", saleDate: "2026-11-30T16:00:00Z", customer: { name: "Ana" } },
      before: { id: "s1", invoiceNumber: "000-001-01-00000012", total: 500, terms: "CONTADO", saleDate: "2026-11-29T16:00:00Z", customerName: "Ana" },
    });
    expect(e?.summary).toContain("Total: L 500.00 → L 450.00");
    expect(e?.summary).toContain("Fecha:");
    expect(e?.summary).not.toContain("Cliente");
    expect(JSON.stringify(e)).not.toContain("secreta");
  });

  it("cambiar contraseña de usuario no guarda la contraseña", () => {
    const e = describeAuditEvent({
      route: "PATCH /api/users/:id",
      params: { id: "u1" },
      body: { password: "nueva12345" },
      res: { username: "CAJA2", role: "cajero", active: false },
      before: { username: "CAJA2", role: "cajero", active: true },
    });
    expect(e?.summary).toBe("Editó el usuario CAJA2. Estado: activo → desactivado; cambió la contraseña");
    expect(JSON.stringify(e)).not.toContain("nueva12345");
  });

  it("cierre de caja dice si falta o sobra", () => {
    const e = describeAuditEvent({ route: "POST /api/cash-sessions/:id/close", params: { id: "c1" }, body: {}, res: { closingCash: 900, expectedCash: 1000, cashDifference: -100 }, before: null });
    expect(e?.summary).toBe("Cerró caja: contado L 900.00, esperado L 1,000.00, faltante de L 100.00");
  });

  it("cliente reenviado sin cambios (cada cobro) no se anota; con cambios sí", () => {
    const before = { name: "Ana", phone: "9999", address: null, taxId: null };
    expect(describeAuditEvent({ route: "PATCH /api/customers/:id", params: { id: "c" }, body: {}, res: { ...before }, before })).toBeNull();
    expect(describeAuditEvent({ route: "PATCH /api/customers/:id", params: { id: "c" }, body: {}, res: { ...before, phone: "8888" }, before })?.summary).toBe("Editó el cliente Ana. Teléfono: 9999 → 8888");
  });

  it("rutas sin regla no se registran", () => {
    expect(describeAuditEvent({ route: "POST /api/settings/touch-favorites", params: {}, body: {}, res: {}, before: null })).toBeNull();
  });

  it("saca parámetros de la ruta", () => {
    expect(matchParams("/api/accounts/receivable/:saleId/pay", "/api/accounts/receivable/abc/pay")).toEqual({ saleId: "abc" });
  });
});
