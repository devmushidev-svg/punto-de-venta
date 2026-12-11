import { describe, expect, it } from "vitest";
import { defaultSaleCustomer } from "./defaultCustomer";

describe("defaultSaleCustomer", () => {
  it("elige el Consumidor final aunque no sea el primero", () => {
    const list = [{ name: "Maria Lopez" }, { name: "CONSUMIDOR FINAL" }];
    expect(defaultSaleCustomer(list)?.name).toBe("CONSUMIDOR FINAL");
  });

  it("sin Consumidor final no toma el primer cliente de la lista", () => {
    expect(defaultSaleCustomer([{ name: "Maria Lopez" }])).toBeUndefined();
    expect(defaultSaleCustomer([])).toBeUndefined();
  });
});
