import { describe, expect, it } from "vitest";
import type { Customer } from "../types";
import { isGenericCustomerName, planSaleCustomer } from "./saleCustomer";

const cust = (id: string, name: string, extra: Partial<Customer> = {}): Customer => ({
  id,
  code: "0",
  name,
  address: null,
  phone: null,
  taxId: null,
  notes: null,
  ...extra,
});

const generic = cust("cf", "CONSUMIDOR FINAL");
const ferre = cust("fe", "Ferretería El Tornillo", { taxId: "0801", phone: "2222" });
const list = [generic, ferre];
const input = (over: Partial<Parameters<typeof planSaleCustomer>[0]>) => ({
  customerId: "",
  name: "",
  taxId: "",
  phone: "",
  address: "",
  ...over,
});

describe("isGenericCustomerName", () => {
  it("reconoce variantes de consumidor final", () => {
    expect(isGenericCustomerName("CONSUMIDOR FINAL")).toBe(true);
    expect(isGenericCustomerName(" consumidor  final ")).toBe(true);
    expect(isGenericCustomerName("Consumidor")).toBe(true);
    expect(isGenericCustomerName("Consumidores SA")).toBe(false);
  });
});

describe("planSaleCustomer", () => {
  it("nunca modifica Consumidor final aunque se escriba RTN", () => {
    expect(planSaleCustomer(input({ customerId: "cf", name: "CONSUMIDOR FINAL", taxId: "999" }), list)).toEqual({
      kind: "use",
      customerId: "cf",
    });
  });

  it("crea cliente propio si sobre Consumidor final se escribe otro nombre", () => {
    expect(planSaleCustomer(input({ customerId: "cf", name: "Juan Pérez", taxId: "0801199" }), list)).toEqual({
      kind: "create",
      data: { name: "Juan Pérez", taxId: "0801199" },
    });
  });

  it("no renombra un cliente real: otro nombre es otro comprador", () => {
    expect(planSaleCustomer(input({ customerId: "fe", name: "Pedro", taxId: "0801" }), list).kind).toBe("create");
  });

  it("reutiliza un cliente existente con el mismo nombre", () => {
    expect(planSaleCustomer(input({ name: "ferretería el tornillo" }), list)).toEqual({ kind: "use", customerId: "fe" });
  });

  it("actualiza RTN/teléfono de un cliente real sin tocar el nombre", () => {
    expect(planSaleCustomer(input({ customerId: "fe", name: "Ferretería El Tornillo", taxId: "0801", phone: "3333" }), list)).toEqual({
      kind: "patch",
      customerId: "fe",
      data: { name: "Ferretería El Tornillo", taxId: "0801", phone: "3333", address: null },
    });
  });

  it("no hace PATCH si nada cambió", () => {
    expect(planSaleCustomer(input({ customerId: "fe", name: "Ferretería El Tornillo", taxId: "0801", phone: "2222" }), list)).toEqual({
      kind: "use",
      customerId: "fe",
    });
  });

  it("sin nombre usa Consumidor final", () => {
    expect(planSaleCustomer(input({}), list)).toEqual({ kind: "use", customerId: "cf" });
  });
});
