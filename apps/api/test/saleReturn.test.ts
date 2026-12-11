import { describe, expect, it } from "vitest";
import { planSaleReturn, ReturnError, splitCreditRefund, type SoldLine } from "../src/lib/saleReturn.js";

const line = (id: string, productId: string, qty: number, unitPrice: number, taxPercent = 15): SoldLine => ({
  id, productId, qty, unitPrice, unitCost: unitPrice / 2, discountPercent: 0, taxPercent, lineTotal: qty * unitPrice,
});
const sale = { total: 345, subtotal: 300, tax: 45, discount: 0, lines: [line("l1", "jabon", 3, 50), line("l2", "arroz", 2, 97.5)] };

describe("devolución parcial", () => {
  it("devolver 1 de 3 jabones genera una línea negativa con el mismo precio y costo", () => {
    const p = planSaleReturn(sale, [], [{ saleLineId: "l1", qty: 1 }]);
    expect(p.lines).toEqual([{ productId: "jabon", qty: -1, unitPrice: 50, unitCost: 25, discountPercent: 0, taxPercent: 15, lineTotal: -50 }]);
    expect(p.amount).toBe(50);
    expect(p.tax + p.subtotal).toBeCloseTo(50, 1);
  });

  it("no deja devolver más de lo vendido, contando devoluciones anteriores", () => {
    expect(() => planSaleReturn(sale, [{ productId: "jabon", qty: -2 }], [{ saleLineId: "l1", qty: 2 }])).toThrow(/Solo quedan 1/);
    expect(() => planSaleReturn(sale, [{ productId: "jabon", qty: -3 }], [{ saleLineId: "l1", qty: 1 }])).toThrow(/devolvió completo/);
    expect(() => planSaleReturn(sale, [], [{ saleLineId: "l1", qty: 4 }])).toThrow(ReturnError);
  });

  it("rechaza cantidades inválidas y líneas de otra venta", () => {
    expect(() => planSaleReturn(sale, [], [])).toThrow(/qué productos/);
    expect(() => planSaleReturn(sale, [], [{ saleLineId: "l1", qty: -1 }])).toThrow(ReturnError);
    expect(() => planSaleReturn(sale, [], [{ saleLineId: "otra", qty: 1 }])).toThrow(/no pertenece/);
  });

  it("con descuento global, el monto devuelto lleva el mismo descuento", () => {
    const withDiscount = { ...sale, total: 310.5, discount: 34.5 }; // 10 % sobre 345
    expect(planSaleReturn(withDiscount, [], [{ saleLineId: "l1", qty: 1 }]).amount).toBe(45);
  });

  it("devolver todo nunca supera el total de la venta", () => {
    const p = planSaleReturn(sale, [], [{ saleLineId: "l1", qty: 3 }, { saleLineId: "l2", qty: 2 }]);
    expect(p.amount).toBe(345);
  });

  it("a crédito: primero baja la deuda, el resto se devuelve en efectivo", () => {
    expect(splitCreditRefund(50, 200)).toEqual({ creditApplied: 50, cashRefund: 0 });
    expect(splitCreditRefund(50, 20)).toEqual({ creditApplied: 20, cashRefund: 30 });
    expect(splitCreditRefund(50, 0)).toEqual({ creditApplied: 0, cashRefund: 50 });
  });
});
