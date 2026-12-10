import { describe, expect, it } from "vitest";
import { salePaymentRows } from "../src/lib/saleComprobantePdf.js";

const base = { total: 95, paid: 95, paymentReference: null, amountTendered: null };

describe("salePaymentRows (comprobante en carta)", () => {
  it("efectivo con lo recibido muestra efectivo y cambio", () => {
    expect(salePaymentRows({ ...base, terms: "CONTADO", amountTendered: 200 })).toEqual({
      rows: [
        { label: "Efectivo", amount: 200 },
        { label: "Cambio", amount: 105 },
      ],
      reference: null,
    });
  });

  it("transferencia muestra el número", () => {
    expect(salePaymentRows({ ...base, terms: "TRANSFERENCIA", paymentReference: " 4455-ABC " })).toEqual({
      rows: [{ label: "Transferencia", amount: 95 }],
      reference: "4455-ABC",
    });
  });

  it("tarjeta y ventas sin lo recibido quedan como antes", () => {
    expect(salePaymentRows({ ...base, terms: "TARJETA" }).rows).toEqual([{ label: "Tarjeta", amount: 95 }]);
    expect(salePaymentRows({ ...base, terms: "CREDITO", paid: 20 }).rows).toEqual([{ label: "Pagado", amount: 20 }]);
  });
});
