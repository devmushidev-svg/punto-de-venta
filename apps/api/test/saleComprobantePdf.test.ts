import type { Organization } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import {
  buildSaleComprobantePdf,
  computeSarTaxGroups,
  type SaleComprobanteModel,
} from "../src/lib/saleComprobantePdf.js";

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

describe("PDF de comprobante / factura carta", () => {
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

  it("calcula el desglose fiscal SAR (exento, gravado 15%/18% e ISV 15%/18%) y genera factura con bloque SAR", async () => {
    const lines = [
      { taxPercent: 0, lineTotal: 100 },
      { taxPercent: 15, lineTotal: 115 },
      { taxPercent: 18, lineTotal: 118 },
    ];
    const g = computeSarTaxGroups(lines);
    expect(g["0"].base).toBeCloseTo(100, 4);
    expect(g["15"].base).toBeCloseTo(100, 4);
    expect(g["15"].tax).toBeCloseTo(15, 4);
    expect(g["18"].base).toBeCloseTo(100, 4);
    expect(g["18"].tax).toBeCloseTo(18, 4);

    const sarSale = {
      ...sale,
      subtotal: 300,
      tax: 33,
      total: 333,
      paid: 333,
      lines: lines.map((l, idx) => ({
        id: `l-${idx}`,
        qty: 1,
        unitPrice: l.lineTotal,
        discountPercent: 0,
        taxPercent: l.taxPercent,
        lineTotal: l.lineTotal,
        product: { sku: `SKU-${idx}`, name: `Producto ${idx}` },
      })),
    } as unknown as SaleComprobanteModel;

    const pdf = await buildSaleComprobantePdf(company, sarSale, {
      sar: {
        cai: "A1B2C3-D4E5F6-012345-6789AB-CDEF01-23",
        rangeStartLabel: "000-001-01-00000001",
        rangeEndLabel: "000-001-01-00005000",
        rangeValidUntil: "2026-12-31",
        footerSar: "La factura es beneficio de todos. ¡Exíjala!",
      },
    });
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(pdf.length).toBeGreaterThan(2000);
  });

  it("genera factura exonerada SAR con datos de orden, constancia y registro SAG", async () => {
    const exemptSale = {
      ...sale,
      subtotal: 200,
      tax: 0,
      total: 200,
      paid: 200,
      taxExempt: true,
      exemptOrderNumber: "OCE-2026-01",
      exemptConstancyNumber: "CRE-2026-55",
      exemptSagNumber: "SAG-778",
      lines: [
        {
          id: "l1",
          qty: 2,
          unitPrice: 100,
          discountPercent: 0,
          taxPercent: 0,
          lineTotal: 200,
          product: { sku: "SKU-EX", name: "Insumo agrícola" },
        },
      ],
    } as unknown as SaleComprobanteModel;
    const pdf = await buildSaleComprobantePdf(company, exemptSale, {});
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(pdf.length).toBeGreaterThan(1800);
  });

  it("genera PDF en formato media carta (8.5 × 5.5 in) y preimpreso", async () => {
    const half = await buildSaleComprobantePdf(company, sale, {
      comprobante: { paperFormat: "half_letter" },
    });
    expect(half.subarray(0, 5).toString()).toBe("%PDF-");
    // MediaBox [0 0 612 396] identifica media carta en PDFKit
    expect(half.toString("latin1")).toContain("612 396");

    const preprinted = await buildSaleComprobantePdf(company, sale, {}, "preprinted");
    expect(preprinted.subarray(0, 5).toString()).toBe("%PDF-");
    expect(preprinted.length).toBeGreaterThan(900);
  });
});
