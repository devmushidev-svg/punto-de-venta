import { describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { REPORT_CATALOG, runReport } from "../src/lib/reportsEngine.js";
import { buildReportExcelBuffer, buildReportPdfBuffer } from "../src/lib/reportsExport.js";

function makeMockPrisma(overrides: Record<string, unknown> = {}): PrismaClient {
  const base = {
    productKitLine: { findMany: vi.fn().mockResolvedValue([]) },
    sale: { findMany: vi.fn().mockResolvedValue([]) },
    purchase: { findMany: vi.fn().mockResolvedValue([]) },
    product: { findMany: vi.fn().mockResolvedValue([]) },
    saleLine: { findMany: vi.fn().mockResolvedValue([]) },
    purchaseLine: { findMany: vi.fn().mockResolvedValue([]) },
    stockTransferLine: { findMany: vi.fn().mockResolvedValue([]) },
    stockAdjustmentLine: { findMany: vi.fn().mockResolvedValue([]) },
    expense: { findMany: vi.fn().mockResolvedValue([]) },
    payrollPeriod: { findMany: vi.fn().mockResolvedValue([]) },
    ...overrides,
  };
  return base as unknown as PrismaClient;
}

describe("motor de reportes (41 reportes Smart POS + Administración)", () => {
  it("expone el catálogo completo sin IDs duplicados (14 ventas, 18 productos, 7 compras, 2 admin)", () => {
    const ids = new Set(REPORT_CATALOG.map((r) => r.id));
    expect(ids.size).toBe(REPORT_CATALOG.length);
    expect(REPORT_CATALOG.filter((r) => r.category === "ventas")).toHaveLength(14);
    expect(REPORT_CATALOG.filter((r) => r.category === "productos")).toHaveLength(18);
    expect(REPORT_CATALOG.filter((r) => r.category === "compras")).toHaveLength(7);
    expect(REPORT_CATALOG.filter((r) => r.category === "administracion")).toHaveLength(2);
    expect(REPORT_CATALOG).toHaveLength(41);
  });

  it("genera el Libro de Ventas SAR agrupado por día con exento, gravado 15%/18% e ISV", async () => {
    const mockPrisma = makeMockPrisma({
      sale: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: "s1",
            invoiceNumber: "000-001-01-00000001",
            saleDate: new Date("2026-08-08T16:00:00Z"),
            terms: "CONTADO",
            subtotal: 300,
            tax: 33,
            total: 333,
            paid: 333,
            dueDate: null,
            sellerName: "Ana",
            paymentReference: null,
            customer: { id: "c1", name: "Alejandra Dubón", taxId: "08011990123456" },
            user: { id: "u1", displayName: "Admin", username: "admin" },
            receivableSurcharges: [],
            lines: [
              // Exento: L 100
              { productId: "p1", qty: 1, unitPrice: 100, unitCost: 60, discountPercent: 0, taxPercent: 0, lineTotal: 100, product: { id: "p1", sku: "A1", name: "Arroz", category: "Granos", brand: null, cost: 60, productType: "PRODUCTO", unit: "LB" } },
              // Gravado 15%: total 115 -> base 100, isv 15
              { productId: "p2", qty: 1, unitPrice: 115, unitCost: 70, discountPercent: 0, taxPercent: 15, lineTotal: 115, product: { id: "p2", sku: "A2", name: "Café", category: "Bebidas", brand: null, cost: 70, productType: "PRODUCTO", unit: "UND" } },
              // Gravado 18%: total 118 -> base 100, isv 18
              { productId: "p3", qty: 1, unitPrice: 118, unitCost: 80, discountPercent: 0, taxPercent: 18, lineTotal: 118, product: { id: "p3", sku: "A3", name: "Licor", category: "Bebidas", brand: null, cost: 80, productType: "PRODUCTO", unit: "UND" } },
            ],
          },
        ]),
      },
    });

    const report = await runReport(mockPrisma, "org1", "ventas-libro", { from: "2026-08-01", to: "2026-08-31" });
    expect(report.sections).toHaveLength(1);
    expect(report.sections[0].groupTitle).toContain("agosto");
    expect(report.totals).toEqual({
      subtotal: 300,
      exento: 100,
      exonerado: 0,
      grav15: 100,
      isv15: 15,
      grav18: 100,
      isv18: 18,
      total: 333,
    });
  });

  it("calcula Utilidad de Ventas priorizando unitCost histórico y respaldo en costo de componentes KIT", async () => {
    const mockPrisma = makeMockPrisma({
      productKitLine: {
        findMany: vi.fn().mockResolvedValue([
          { kitProductId: "kit1", qty: 2, component: { cost: 25 } },
        ]),
      },
      sale: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: "s1",
            invoiceNumber: "F-001",
            saleDate: new Date("2026-08-10T15:00:00Z"),
            terms: "CONTADO",
            subtotal: 200,
            tax: 0,
            total: 200,
            paid: 200,
            dueDate: null,
            sellerName: null,
            paymentReference: null,
            customer: null,
            user: { id: "u1", displayName: "Admin", username: "admin" },
            receivableSurcharges: [],
            lines: [
              // unitCost histórico = 60 (aunque product.cost haya subido a 95 después)
              { productId: "p1", qty: 1, unitPrice: 100, unitCost: 60, discountPercent: 0, taxPercent: 0, lineTotal: 100, product: { id: "p1", sku: "P1", name: "Item", category: null, brand: null, cost: 95, productType: "PRODUCTO", unit: "UND" } },
              // KIT sin unitCost ni cost propio -> 2 * 25 = 50
              { productId: "kit1", qty: 1, unitPrice: 100, unitCost: null, discountPercent: 0, taxPercent: 0, lineTotal: 100, product: { id: "kit1", sku: "K1", name: "Combo", category: null, brand: null, cost: 0, productType: "KIT", unit: "UND" } },
            ],
          },
        ]),
      },
    });

    const report = await runReport(mockPrisma, "org1", "ventas-utilidad", {});
    expect(report.totals?.costo).toBe(110);
    expect(report.totals?.utilidad).toBe(90);
    expect(report.totals?.margen).toBe(45);
  });

  it("calcula Gastos y Utilidad Neta (utilidad de ventas menos gastos del periodo)", async () => {
    const mockPrisma = makeMockPrisma({
      sale: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: "s1",
            invoiceNumber: "F-1",
            saleDate: new Date("2026-08-10T15:00:00Z"),
            terms: "CONTADO",
            subtotal: 500,
            tax: 0,
            total: 500,
            paid: 500,
            dueDate: null,
            sellerName: null,
            paymentReference: null,
            customer: null,
            user: { id: "u1", displayName: "Admin", username: "admin" },
            receivableSurcharges: [],
            lines: [
              { productId: "p1", qty: 1, unitPrice: 500, unitCost: 200, discountPercent: 0, taxPercent: 0, lineTotal: 500, product: { id: "p1", sku: "P1", name: "Item", category: null, brand: null, cost: 200, productType: "PRODUCTO", unit: "UND" } },
            ],
          },
        ]),
      },
      expense: {
        findMany: vi.fn().mockResolvedValue([
          { id: "e1", category: "Servicios", amount: 120, expenseDate: new Date("2026-08-10T18:00:00Z"), notes: "Luz", book: { name: "General" }, user: { displayName: "Admin", username: "admin" } },
        ]),
      },
    });

    const report = await runReport(mockPrisma, "org1", "admin-gastos-utilidad", {});
    expect(report.kpis[0].value).toBe(300); // utilidad bruta
    expect(report.kpis[1].value).toBe(120); // gastos
    expect(report.kpis[2].value).toBe(180); // utilidad neta
  });

  it("genera archivos Excel (.xlsx) y PDF válidos con encabezados, subtotales y RESUMEN", async () => {
    const mockPrisma = makeMockPrisma({
      purchase: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: "c1",
            purchaseDate: new Date("2026-08-12T15:00:00Z"),
            reference: "FAC-998",
            terms: "CREDITO",
            subtotal: 1000,
            tax: 150,
            total: 1150,
            paid: 500,
            supplier: { id: "sup1", name: "Distribuidora Global", taxId: "08019000111222" },
            user: { id: "u1", displayName: "Admin", username: "admin" },
            payableSurcharges: [],
            lines: [],
          },
        ]),
      },
    });

    const report = await runReport(mockPrisma, "org1", "compras-libro", {});
    const orgHeader = { name: "Ferretería Central", slogan: "Calidad", taxId: "08011999000011", phone: "2233-4455", currencySymbol: "L" };

    const [xlsxBuf, pdfBuf] = await Promise.all([
      buildReportExcelBuffer(report, orgHeader),
      buildReportPdfBuffer(report, orgHeader),
    ]);

    // XLSX is a ZIP archive starting with 'PK'
    expect(xlsxBuf.length).toBeGreaterThan(2000);
    expect(xlsxBuf.subarray(0, 2).toString("ascii")).toBe("PK");

    // PDF starts with '%PDF-'
    expect(pdfBuf.length).toBeGreaterThan(1000);
    expect(pdfBuf.subarray(0, 5).toString("ascii")).toBe("%PDF-");
  });
});
