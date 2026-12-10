import { describe, expect, it } from "vitest";
import { normalizePaymentMethod, resolveSalePayment, SalePaymentError } from "../src/lib/salePayment.js";
import { isImmediateSaleTerm, isNonCashSaleTerm, resolveSalePaid } from "../src/lib/saleTerms.js";

describe("transferencia", () => {
  it("es pago inmediato pero no efectivo de caja", () => {
    expect(isImmediateSaleTerm("transferencia")).toBe(true);
    expect(isNonCashSaleTerm("TRANSFERENCIA")).toBe(true);
    expect(isNonCashSaleTerm("TARJETA")).toBe(true);
    expect(isNonCashSaleTerm("CONTADO")).toBe(false);
    expect(resolveSalePaid(230, "TRANSFERENCIA")).toBe(230);
  });

  it("exige el número y lo guarda recortado", () => {
    expect(() => resolveSalePayment("TRANSFERENCIA", 230, {})).toThrow(SalePaymentError);
    expect(() => resolveSalePayment("TRANSFERENCIA", 230, { paymentReference: "   " })).toThrow(SalePaymentError);
    expect(resolveSalePayment("TRANSFERENCIA", 230, { paymentReference: " 778899 ", amountTendered: 500 })).toEqual({
      paymentReference: "778899",
      amountTendered: null,
    });
  });
});

describe("efectivo entregado", () => {
  it("se guarda en contado si cubre el total (para EFECTIVO y CAMBIO)", () => {
    expect(resolveSalePayment("CONTADO", 230, { amountTendered: 500 })).toEqual({ paymentReference: null, amountTendered: 500 });
    expect(resolveSalePayment("EFECTIVO", 230, { amountTendered: 230 })).toEqual({ paymentReference: null, amountTendered: 230 });
  });

  it("se ignora si no alcanza, si no es número o en tarjeta y crédito", () => {
    expect(resolveSalePayment("CONTADO", 230, { amountTendered: 100 }).amountTendered).toBeNull();
    expect(resolveSalePayment("CONTADO", 230, { amountTendered: "x" }).amountTendered).toBeNull();
    expect(resolveSalePayment("TARJETA", 230, { amountTendered: 500 }).amountTendered).toBeNull();
    expect(resolveSalePayment("CREDITO", 230, { amountTendered: 500, paymentReference: "1" })).toEqual({
      paymentReference: null,
      amountTendered: null,
    });
  });
});

describe("formas de pago en abonos, pagos CxP y gastos", () => {
  it("normaliza acentos y valores permitidos con respaldo seguro en EFECTIVO", () => {
    expect(normalizePaymentMethod("depósito")).toBe("DEPOSITO");
    expect(normalizePaymentMethod("Transferencia")).toBe("TRANSFERENCIA");
    expect(normalizePaymentMethod("cheque")).toBe("CHEQUE");
    expect(normalizePaymentMethod("tarjeta")).toBe("TARJETA");
    expect(normalizePaymentMethod("CONTADO")).toBe("EFECTIVO");
    expect(normalizePaymentMethod(undefined)).toBe("EFECTIVO");
    expect(normalizePaymentMethod("desconocido")).toBe("EFECTIVO");
  });
});
