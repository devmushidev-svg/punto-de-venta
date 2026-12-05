import { describe, it, expect } from "vitest";
import {
  normalizeSaleTerms,
  isCreditSaleTerm,
  isImmediateSaleTerm,
  isNonCashImmediateSaleTerm,
  resolveAllowedSaleTerms,
  resolveSalePaid,
  saleDueDate,
} from "../src/lib/saleTerms.js";

describe("normalizeSaleTerms", () => {
  it("recorta, pasa a mayúsculas y colapsa espacios", () => {
    expect(normalizeSaleTerms("  contado ")).toBe("CONTADO");
    expect(normalizeSaleTerms("15   dias")).toBe("15 DIAS");
  });

  it("quita acentos en Í y Á", () => {
    expect(normalizeSaleTerms("crédito")).toBe("CREDITO");
    expect(normalizeSaleTerms("15 días")).toBe("15 DIAS");
  });
});

describe("saleDueDate", () => {
  it.each([15, 30, 45, 60])("asigna vencimiento a %i días", (days) => {
    const sold = new Date("2026-11-21T18:06:00.000Z");
    expect(saleDueDate(`${days} días`, sold)?.getTime()).toBe(sold.getTime() + days * 86400000);
  });

  it("deja sin fecha los términos que no fijan un plazo", () => {
    const sold = new Date("2026-11-21T18:06:00.000Z");
    expect(saleDueDate("CRÉDITO", sold)).toBeNull();
    expect(saleDueDate("TARJETA", sold)).toBeNull();
  });
});

describe("isCreditSaleTerm", () => {
  it("reconoce términos de crédito exactos", () => {
    expect(isCreditSaleTerm("CREDITO")).toBe(true);
    expect(isCreditSaleTerm("30 DIAS")).toBe(true);
    expect(isCreditSaleTerm("crédito")).toBe(true);
  });

  it("reconoce cualquier 'N DIAS' como crédito (incluye 90 DIAS)", () => {
    expect(isCreditSaleTerm("90 DIAS")).toBe(true);
    expect(isCreditSaleTerm("7 dias")).toBe(true);
  });

  it("no marca contado/tarjeta/transferencia/efectivo/depósito/cheque como crédito", () => {
    expect(isCreditSaleTerm("CONTADO")).toBe(false);
    expect(isCreditSaleTerm("TARJETA")).toBe(false);
    expect(isCreditSaleTerm("TRANSFERENCIA")).toBe(false);
    expect(isCreditSaleTerm("EFECTIVO")).toBe(false);
    expect(isCreditSaleTerm("DEPOSITO")).toBe(false);
    expect(isCreditSaleTerm("depósito")).toBe(false);
    expect(isCreditSaleTerm("CHEQUE")).toBe(false);
  });
});

describe("isImmediateSaleTerm", () => {
  it("contado, tarjeta, transferencia, efectivo, depósito y cheque son inmediatos", () => {
    expect(isImmediateSaleTerm("CONTADO")).toBe(true);
    expect(isImmediateSaleTerm("TARJETA")).toBe(true);
    expect(isImmediateSaleTerm("TRANSFERENCIA")).toBe(true);
    expect(isImmediateSaleTerm("EFECTIVO")).toBe(true);
    expect(isImmediateSaleTerm("DEPOSITO")).toBe(true);
    expect(isImmediateSaleTerm("depósito")).toBe(true);
    expect(isImmediateSaleTerm("CHEQUE")).toBe(true);
    expect(isImmediateSaleTerm("CREDITO")).toBe(false);
    expect(isImmediateSaleTerm("30 DIAS")).toBe(false);
  });
});

describe("isNonCashImmediateSaleTerm", () => {
  it("identifica pagos inmediatos que no entran en billetes al cajón", () => {
    expect(isNonCashImmediateSaleTerm("TARJETA")).toBe(true);
    expect(isNonCashImmediateSaleTerm("TRANSFERENCIA")).toBe(true);
    expect(isNonCashImmediateSaleTerm("DEPOSITO")).toBe(true);
    expect(isNonCashImmediateSaleTerm("CHEQUE")).toBe(true);
    expect(isNonCashImmediateSaleTerm("CONTADO")).toBe(false);
    expect(isNonCashImmediateSaleTerm("EFECTIVO")).toBe(false);
    expect(isNonCashImmediateSaleTerm("CREDITO")).toBe(false);
  });
});

describe("resolveAllowedSaleTerms", () => {
  it("agrega transferencia, depósito y cheque a configuraciones legacy sin versión v2", () => {
    const terms = resolveAllowedSaleTerms({
      allowedSaleTerms: ["CONTADO", "TARJETA", "EFECTIVO", "CREDITO"],
    });
    expect(terms).toContain("TRANSFERENCIA");
    expect(terms).toContain("DEPOSITO");
    expect(terms).toContain("CHEQUE");
  });

  it("respeta exclusiones explícitas cuando allowedSaleTermsV2 es true", () => {
    const terms = resolveAllowedSaleTerms({
      allowedSaleTerms: ["CONTADO", "TARJETA", "TRANSFERENCIA"],
      allowedSaleTermsV2: true,
    });
    expect(terms).toContain("TRANSFERENCIA");
    expect(terms).not.toContain("CHEQUE");
    expect(terms).not.toContain("DEPOSITO");
  });
});

describe("resolveSalePaid", () => {
  it("contado: paga el total completo aunque no se indique monto", () => {
    expect(resolveSalePaid(100, "CONTADO")).toBe(100);
  });

  it("contado: nunca paga menos ni más que el total (se ajusta al total)", () => {
    expect(resolveSalePaid(100, "CONTADO", 50)).toBe(100);
    expect(resolveSalePaid(100, "CONTADO", 200)).toBe(100);
  });

  it("crédito: sin abono inicial el pagado es 0", () => {
    expect(resolveSalePaid(100, "CREDITO")).toBe(0);
  });

  it("crédito: respeta el abono dentro del rango [0, total]", () => {
    expect(resolveSalePaid(100, "CREDITO", 30)).toBe(30);
    expect(resolveSalePaid(100, "CREDITO", -5)).toBe(0);
    expect(resolveSalePaid(100, "CREDITO", 150)).toBe(100);
  });
});
