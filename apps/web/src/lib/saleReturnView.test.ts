import { describe, expect, it } from "vitest";
import type { SaleLine } from "../types";
import { estimateReturnAmount, remainingByLine } from "./saleReturnView";

const line = (id: string, productId: string, qty: number, lineTotal: number) =>
  ({ id, qty, unitPrice: lineTotal / qty, discountPercent: 0, taxPercent: 15, lineTotal, product: { id: productId } }) as unknown as SaleLine;

describe("devolución en pantalla", () => {
  const lines = [line("a", "jabon", 3, 150), line("b", "arroz", 2, 195)];
  it("descuenta lo ya devuelto de cada producto", () => {
    const left = remainingByLine(lines, [{ lines: [{ productId: "jabon", qty: -2 }] }]);
    expect(left.get("a")).toBe(1);
    expect(left.get("b")).toBe(2);
  });
  it("estima el monto con el descuento global de la venta", () => {
    expect(estimateReturnAmount({ total: 345, lines }, { a: 1 })).toBe(50);
    expect(estimateReturnAmount({ total: 310.5, lines }, { a: 1 })).toBe(45);
  });
});
