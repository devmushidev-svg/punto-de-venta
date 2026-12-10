import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import {
  buildCustomersExcelBuffer,
  buildOrdersExcelBuffer,
  buildPayableReceiptPdfBuffer,
  buildPayablesExcelBuffer,
  buildPurchasePdfBuffer,
  buildPurchasesExcelBuffer,
  buildQuotePdfBuffer,
  buildQuotesExcelBuffer,
  buildReceivableReceiptPdfBuffer,
  buildReceivablesExcelBuffer,
  buildSupplierOrderPdfBuffer,
  buildSuppliersExcelBuffer,
} from "../src/lib/businessDocuments.js";

const SAMPLE_ORG = {
  name: "Distribuidora El Sol S. de R.L.",
  slogan: "Calidad y servicio",
  taxId: "08019020123456",
  taxIdType: "RTN",
  phone: "2234-5678",
  email: "ventas@elsol.hn",
  address: "Col. Palmira",
  city: "Tegucigalpa",
  currencySymbol: "L",
};

describe("documentos comerciales PDF y Excel (Cotizaciones, Pedidos y Compras)", () => {
  it("genera PDF formal de cotización con descuentos y nivel de precio", async () => {
    const buf = await buildQuotePdfBuffer(SAMPLE_ORG, {
      id: "q1",
      quoteNumber: "COT-00012",
      status: "PENDIENTE",
      createdAt: new Date("2026-10-05T15:00:00Z"),
      validUntil: new Date("2026-10-15T23:59:59Z"),
      subtotal: 180,
      tax: 27,
      total: 207,
      notes: "Entrega en bodega central",
      serviceLabel: null,
      customer: { name: "Comercial Centro", taxId: "08011999001122", phone: "9988-7766", address: "Centro" },
      lines: [
        {
          qty: 2,
          unitPrice: 100,
          discountPercent: 10,
          taxPercent: 15,
          lineTotal: 180,
          product: { sku: "SKU-01", name: "Taladro percutor 1/2\"", unit: "UND" },
        },
      ],
    });
    expect(buf.subarray(0, 5).toString("ascii")).toBe("%PDF-");
    expect(buf.length).toBeGreaterThan(1500);
  });

  it("genera PDF formal de pedido a proveedor", async () => {
    const buf = await buildSupplierOrderPdfBuffer(SAMPLE_ORG, {
      id: "o1",
      orderNumber: "PED-00004",
      status: "ENVIADO",
      createdAt: new Date("2026-10-05T15:00:00Z"),
      expectedDate: new Date("2026-10-10T12:00:00Z"),
      notes: "Confirmar existencia antes de despachar",
      supplier: { name: "Importadora Norte", taxId: "05019000112233", phone: "2550-1122", email: "pedidos@norte.hn" },
      lines: [
        { qty: 10, unitPrice: 45, notes: "Stock bajo", product: { sku: "A-100", name: "Cemento gris 42.5kg", unit: "BOL", cost: 44 } },
        { qty: 5, unitPrice: null, product: { sku: "A-200", name: "Varilla 3/8\"", unit: "VAR", cost: 80 } },
      ],
    });
    expect(buf.subarray(0, 5).toString("ascii")).toBe("%PDF-");
    expect(buf.length).toBeGreaterThan(1500);
  });

  it("genera PDF de compra recibida y sin recibir con saldo pendiente", async () => {
    const buf = await buildPurchasePdfBuffer(SAMPLE_ORG, {
      id: "p1",
      reference: "FAC-9981",
      status: "SIN_RECIBIR",
      terms: "CREDITO",
      purchaseDate: new Date("2026-10-05T15:00:00Z"),
      subtotal: 1000,
      tax: 150,
      total: 1150,
      paid: 200,
      notes: "Pendiente de conteo físico",
      supplier: { name: "Importadora Norte", taxId: "05019000112233" },
      lines: [
        { qty: 20, unitCost: 50, taxPercent: 15, lineTotal: 1150, product: { sku: "A-100", name: "Cemento gris", unit: "BOL" } },
      ],
    });
    expect(buf.subarray(0, 5).toString("ascii")).toBe("%PDF-");
    expect(buf.length).toBeGreaterThan(1500);
  });

  it("exporta listados de Cotizaciones, Pedidos y Compras a Excel válido (.xlsx)", async () => {
    const qBuf = await buildQuotesExcelBuffer(SAMPLE_ORG, [
      {
        quoteNumber: "COT-00001",
        createdAt: new Date("2026-10-05T15:00:00Z"),
        validUntil: null,
        status: "ABIERTA",
        serviceLabel: "Mesa 4",
        subtotal: 100,
        tax: 15,
        total: 115,
        customer: { name: "Cliente Demo" },
        notes: "Nota prueba",
      },
    ]);
    const oBuf = await buildOrdersExcelBuffer(SAMPLE_ORG, [
      {
        orderNumber: "PED-00001",
        createdAt: new Date("2026-10-05T15:00:00Z"),
        expectedDate: new Date("2026-10-12T12:00:00Z"),
        status: "PENDIENTE",
        supplier: { name: "Proveedor Demo" },
        notes: null,
        lines: [{ qty: 4, unitPrice: 25, product: { cost: 20 } }],
      },
    ]);
    const pBuf = await buildPurchasesExcelBuffer(SAMPLE_ORG, [
      {
        reference: "FAC-01",
        purchaseDate: new Date("2026-10-05T15:00:00Z"),
        status: "SIN_RECIBIR",
        terms: "CREDITO",
        subtotal: 500,
        tax: 75,
        total: 575,
        paid: 0,
        supplier: { name: "Proveedor Demo" },
        notes: "Borrador",
      },
    ]);

    for (const b of [qBuf, oBuf, pBuf]) {
      expect(b.subarray(0, 2).toString("ascii")).toBe("PK");
    }

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(pBuf as unknown as ArrayBuffer);
    const ws = wb.getWorksheet("Compras");
    expect(ws).toBeDefined();
    expect(ws?.getRow(4).getCell(4).value).toBe("SIN RECIBIR");
    expect(ws?.getRow(4).getCell(10).value).toBe(575);
  });

  it("genera recibos PDF de abono CxC y pago CxP con datos de cheque/banco", async () => {
    const recPdf = await buildReceivableReceiptPdfBuffer(SAMPLE_ORG, {
      receiptNumber: "REC-00014",
      paymentDate: new Date("2026-10-08T16:00:00Z"),
      paymentMethod: "CHEQUE",
      amount: 500,
      bankName: "BAC Credomatic",
      checkNumber: "004512",
      reference: "DEP-99",
      notes: "Abono parcial acordado",
      userDisplay: "María",
      invoiceNumber: "000-001-01-00000120",
      saleTotal: 1500,
      saleSurcharges: 50,
      salePaidAfter: 500,
      saleBalanceAfter: 1050,
      customer: { name: "Ferretería Central", taxId: "08011988001122" },
    });
    const payPdf = await buildPayableReceiptPdfBuffer(SAMPLE_ORG, {
      receiptNumber: "PAG-00007",
      paymentDate: new Date("2026-10-08T16:00:00Z"),
      paymentMethod: "TRANSFERENCIA",
      amount: 1200,
      reference: "TRF-88291",
      notes: "Pago factura vencida",
      userDisplay: "Admin",
      purchaseRef: "FAC-5501",
      purchaseTotal: 2400,
      purchaseSurcharges: 0,
      purchasePaidAfter: 1200,
      purchaseBalanceAfter: 1200,
      supplier: { name: "Importadora Norte", taxId: "05019000112233" },
    });
    expect(recPdf.subarray(0, 5).toString("ascii")).toBe("%PDF-");
    expect(payPdf.subarray(0, 5).toString("ascii")).toBe("%PDF-");
    expect(recPdf.length).toBeGreaterThan(1500);
    expect(payPdf.length).toBeGreaterThan(1500);
  });

  it("exporta CxC, CxP, Clientes y Proveedores a Excel (.xlsx)", async () => {
    const cxcBuf = await buildReceivablesExcelBuffer(SAMPLE_ORG, [
      {
        invoiceNumber: "F-100",
        saleDate: new Date("2026-10-01T12:00:00Z"),
        dueDate: new Date("2026-10-15T12:00:00Z"),
        customerName: "Cliente Crédito",
        total: 1000,
        surchargesTotal: 25,
        paid: 400,
        balance: 625,
      },
    ]);
    const cxpBuf = await buildPayablesExcelBuffer(SAMPLE_ORG, [
      {
        reference: "FAC-900",
        purchaseDate: new Date("2026-10-02T12:00:00Z"),
        supplierName: "Proveedor Crédito",
        total: 3000,
        surchargesTotal: 0,
        paid: 1000,
        balance: 2000,
      },
    ]);
    const custBuf = await buildCustomersExcelBuffer(SAMPLE_ORG, [
      {
        code: "C-01",
        name: "ONG Exonerada",
        taxId: "08019000123456",
        phone: "2233-4455",
        address: "Tegucigalpa",
        defaultPriceTier: 2,
        creditLimit: 15000,
        defaultTerms: "30 DIAS",
        taxExempt: true,
        active: true,
      },
    ]);
    const supBuf = await buildSuppliersExcelBuffer(SAMPLE_ORG, [
      {
        name: "Distribuidora Sur",
        taxId: "05019000998877",
        phone: "2555-0000",
        email: "ventas@sur.hn",
        address: "SPS",
        creditLimit: 50000,
        defaultTerms: "CREDITO",
        active: true,
      },
    ]);

    for (const b of [cxcBuf, cxpBuf, custBuf, supBuf]) {
      expect(b.subarray(0, 2).toString("ascii")).toBe("PK");
    }

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(custBuf as unknown as ArrayBuffer);
    const ws = wb.getWorksheet("Clientes");
    expect(ws?.getRow(4).getCell(7).value).toBe(15000);
    expect(ws?.getRow(4).getCell(9).value).toBe("Sí");
  });
});
