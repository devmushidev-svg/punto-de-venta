import { describe, expect, it } from "vitest";
import {
  formatCompactDecimal,
  marginPercentFromCostAndPrice,
  parseNumericInput,
  priceFromCostAndMargin,
  profitFromCostAndPrice,
  taxBreakdownFromGrossPrice,
} from "./productPricing";

describe("productPricing", () => {
  it("parsea cadenas numéricas y descarta vacíos o inválidos", () => {
    expect(parseNumericInput("")).toBeNull();
    expect(parseNumericInput("   ")).toBeNull();
    expect(parseNumericInput("abc")).toBeNull();
    expect(parseNumericInput("125.5")).toBe(125.5);
    expect(parseNumericInput("0")).toBe(0);
  });

  it("calcula utilidad % sobre el costo", () => {
    expect(marginPercentFromCostAndPrice(100, 135)).toBeCloseTo(35, 5);
    expect(marginPercentFromCostAndPrice(100, 80)).toBeCloseTo(-20, 5);
    expect(marginPercentFromCostAndPrice(0, 100)).toBeNull();
    expect(marginPercentFromCostAndPrice(100, null)).toBeNull();
  });

  it("calcula precio desde costo y utilidad % sin ruido flotante", () => {
    expect(priceFromCostAndMargin(100, 15)).toBe(115);
    expect(priceFromCostAndMargin(79.9, 25)).toBe(99.88);
    expect(priceFromCostAndMargin(100, -150)).toBe(0);
    expect(priceFromCostAndMargin(0, 30)).toBeNull();
  });

  it("calcula ganancia unitaria aunque el costo esté vacío", () => {
    expect(profitFromCostAndPrice(100, 145)).toBe(45);
    expect(profitFromCostAndPrice(100, 90)).toBe(-10);
    expect(profitFromCostAndPrice(null, 50)).toBe(50);
    expect(profitFromCostAndPrice(100, null)).toBeNull();
  });

  it("desglosa base gravable e ISV desde precio bruto", () => {
    const res = taxBreakdownFromGrossPrice(115, 15);
    expect(res).not.toBeNull();
    expect(res!.netBase).toBeCloseTo(100, 4);
    expect(res!.taxAmount).toBeCloseTo(15, 4);
    expect(taxBreakdownFromGrossPrice(100, 0)).toEqual({ netBase: 100, taxAmount: 0 });
    expect(taxBreakdownFromGrossPrice(0, 15)).toBeNull();
  });

  it("formatea decimales compactos para inputs numéricos", () => {
    expect(formatCompactDecimal(35)).toBe("35");
    expect(formatCompactDecimal(35.5)).toBe("35.5");
    expect(formatCompactDecimal(35.567)).toBe("35.57");
    expect(formatCompactDecimal(null)).toBe("");
  });
});
