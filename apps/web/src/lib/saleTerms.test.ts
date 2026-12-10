import { describe, expect, it } from "vitest";
import { groupSaleTermOptions, SALE_TERMS_OPTIONS } from "./saleTerms";

describe("groupSaleTermOptions", () => {
  it("separa pago inmediato y crédito, con un solo Efectivo", () => {
    const groups = groupSaleTermOptions(SALE_TERMS_OPTIONS, "CONTADO");
    expect(groups.map((g) => g.label)).toEqual(["Paga ahora", "A crédito"]);
    const now = groups[0].options;
    expect(now.find((o) => o.value === "CONTADO")?.label).toBe("Efectivo");
    expect(now.some((o) => o.value === "EFECTIVO")).toBe(false);
    expect(groups[1].options.map((o) => o.value)).toEqual(["CREDITO", "15 DIAS", "30 DIAS", "45 DIAS", "60 DIAS"]);
  });

  it("conserva EFECTIVO si es el valor actual (venta antigua)", () => {
    const now = groupSaleTermOptions(SALE_TERMS_OPTIONS, "EFECTIVO")[0].options;
    expect(now.some((o) => o.value === "EFECTIVO")).toBe(true);
    expect(now.find((o) => o.value === "CONTADO")?.label).toBe("Contado");
  });

  it("omite grupos vacíos", () => {
    const groups = groupSaleTermOptions([{ value: "CONTADO", label: "Contado" }], "CONTADO");
    expect(groups).toHaveLength(1);
    expect(groups[0].options[0].label).toBe("Contado");
  });
});
