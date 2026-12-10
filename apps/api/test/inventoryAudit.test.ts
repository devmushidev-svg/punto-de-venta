import { describe, expect, it } from "vitest";
import { summarizeInventoryAudit } from "../src/lib/inventoryAudit.js";
import { buildCashCloseReportHtml, type CashCloseDiaryShape } from "../src/lib/cashCloseReportHtml.js";

describe("summarizeInventoryAudit", () => {
  it("calcula faltantes, sobrantes, sin contar y valorización a costo", () => {
    const summary = summarizeInventoryAudit([
      { systemStock: 10, countedStock: 10, unitCost: 25 },
      { systemStock: 8, countedStock: 5, unitCost: 40 }, // faltante -3 => -120
      { systemStock: 4, countedStock: 6, unitCost: 30 }, // sobrante +2 => +60
      { systemStock: 12, countedStock: null, unitCost: 15 }, // sin contar
    ]);
    expect(summary.totalLines).toBe(4);
    expect(summary.countedLines).toBe(3);
    expect(summary.uncountedLines).toBe(1);
    expect(summary.exactLines).toBe(1);
    expect(summary.missingCount).toBe(1);
    expect(summary.missingUnits).toBe(3);
    expect(summary.missingValue).toBe(120);
    expect(summary.surplusCount).toBe(1);
    expect(summary.surplusUnits).toBe(2);
    expect(summary.surplusValue).toBe(60);
    expect(summary.netDiffValue).toBe(-60);
  });
});

describe("buildCashCloseReportHtml formato térmico 80mm", () => {
  it("genera ticket detallado 80mm con movimientos, ventas y firmas", () => {
    const diary: CashCloseDiaryShape = {
      session: {
        id: "s1",
        openedAt: new Date("2026-12-10T14:00:00Z"),
        closedAt: new Date("2026-12-10T22:00:00Z"),
        openingCash: 1000,
        closingCash: 1850,
        expectedCash: 1850,
      },
      saleCount: 2,
      contadoTotal: 1200,
      tarjetaTotal: 300,
      transferenciaTotal: 0,
      otrosNoEfectivoTotal: 0,
      efectivoVentasTotal: 900,
      creditoTotal: 0,
      creditoCobrado: 0,
      creditoPendiente: 0,
      ventasTotal: 1200,
      gastosSesion: 0,
      movementNet: -50,
      movements: [
        {
          id: "m1",
          category: "GASTO",
          amount: 50,
          hasVoucher: true,
          note: "Bolsas de empaque",
          createdAt: new Date("2026-12-10T16:30:00Z"),
        },
      ],
      efectivoCajaSugerido: 1850,
      cashDifference: 0,
      sales: [
        {
          id: "v1",
          total: 900,
          paid: 900,
          terms: "CONTADO",
          saleDate: new Date("2026-12-10T15:00:00Z"),
          invoiceNumber: "A-000001",
        },
        {
          id: "v2",
          total: 300,
          paid: 300,
          terms: "TARJETA",
          saleDate: new Date("2026-12-10T17:00:00Z"),
          invoiceNumber: "A-000002",
        },
      ],
    };

    const html = buildCashCloseReportHtml({
      orgName: "Ferretería Central",
      dateStr: "2026-12-10",
      userDisplay: "Ana Cajera",
      currencySymbol: "L",
      diary,
      autoPrint: true,
      format: "thermal",
    });
    expect(html).toContain("size: 80mm auto");
    expect(html).toContain("CIERRE DETALLADO DE CAJA");
    expect(html).toContain("Bolsas de empaque");
    expect(html).toContain("A-000001");
    expect(html).toContain("Firma del cajero");
  });
});
