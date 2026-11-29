import type { Organization } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import { buildSaleComprobantePdf, type SaleComprobanteModel } from "../src/lib/saleComprobantePdf.js";

const sale = {
  id: "factura-qa",
  invoiceNumber: "QA-00001",
  saleDate: new Date("2026-11-29T12:00:00Z"),
  terms: "CONTADO",
  total: 10,
  paid: 10,
  subtotal: 10,
  tax: 0,
  lines: [],
} as unknown as SaleComprobanteModel;

const company = {
  id: "empresa-qa",
  name: "Empresa de prueba",
  currencySymbol: "L",
} as Organization;

describe("logo del PDF de venta", () => {
  it("genera un PDF sin descargar logos de sitios externos", async () => {
    const network = vi.spyOn(globalThis, "fetch");
    try {
      const pdf = await buildSaleComprobantePdf({ ...company, logoUrl: "https://example.invalid/logo.png" }, sale, {});
      expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
      expect(network).not.toHaveBeenCalled();
    } finally {
      network.mockRestore();
    }
  });

  it("incrusta un PNG admitido", async () => {
    const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X9uoAAAAASUVORK5CYII=";
    const pdf = await buildSaleComprobantePdf({ ...company, logoUrl: `data:image/png;base64,${png}` }, sale, {});
    expect(pdf.toString("latin1")).toContain("/Subtype /Image");
  });
});
