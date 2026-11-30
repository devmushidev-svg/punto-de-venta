import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { analyzeExcel, extractRecords, loadGrid, parseNumber } from "../src/lib/smartImport.js";

async function xlsx(build: (ws: ExcelJS.Worksheet) => void): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  build(wb.addWorksheet("Hoja"));
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

describe("importación inteligente", () => {
  it("entiende el formato del VALOR DEL INVENTARIO: títulos arriba, encabezado en la fila 15 y columnas de totales", async () => {
    const buf = await xlsx((ws) => {
      ws.getCell("E1").value = "MULTIPLANET";
      ws.getCell("E5").value = "RTN: 02091986010469";
      ws.getCell("E12").value = "VALOR DEL INVENTARIO";
      ws.getRow(15).values = ["CÓDIGO", "DESCRIPCIÓN", null, null, null, "UNIDAD", "ALMACÉN", "COSTO", "PRECIO", "COSTO TOTAL", null, null, "PRECIO TOTAL"];
      ws.mergeCells("B15:E15");
      ws.getRow(16).values = [1003, "ALFILER PQT 100 UD DIAMANTE", null, null, null, "UNIDAD", 24, 57.39, 100, 1377.36, null, null, 2400];
      ws.getRow(17).values = [285, "ALIMENTO FLORAL", null, null, null, "UNIDAD", 99, 4.34, 15, 429.66, null, null, 1485];
      ws.getRow(19).values = [null, "TOTAL", null, null, null, null, null, null, null, 1807.02, null, null, 3885];
    });
    const a = await analyzeExcel(buf, "products");
    expect(a.headerRow).toBe(15);
    expect(a.mapping).toMatchObject({ code: 0, name: 1, unit: 5, stock: 6, cost: 7, price: 8 });
    expect(a.count).toBe(2);
    expect(a.skipped).toBe(1); // la fila TOTAL
    const { rows } = await loadGrid(buf);
    const { records } = extractRecords(rows, a.headerRow - 1, a.mapping, "products");
    expect(records[0]).toMatchObject({ code: "1003", name: "ALFILER PQT 100 UD DIAMANTE", stock: 24, cost: 57.39, price: 100, unit: "UNIDAD" });
  });

  it("la plantilla de MultiPOS sigue funcionando", async () => {
    const buf = await xlsx((ws) => {
      ws.addRow(["sku", "name", "price", "cost", "stock", "minStock", "barcode", "category", "productType", "taxPercent"]);
      ws.addRow(["A1", "Café", 50, 30, 10, 2, "7400001", "Bebidas", "PRODUCTO", 15]);
    });
    const a = await analyzeExcel(buf, "products");
    expect(a.headerRow).toBe(1);
    expect(a.mapping).toMatchObject({ code: 0, name: 1, price: 2, cost: 3, stock: 4, minStock: 5, barcode: 6, category: 7, productType: 8, taxPercent: 9 });
  });

  it("columnas con otros nombres y en otro orden; no confunde código con código de barras", async () => {
    const buf = await xlsx((ws) => {
      ws.addRow(["Producto", "Precio de venta", "Cant.", "Código de barras", "Código", "Categoría"]);
      ws.addRow(["Rosa roja", "L 25.00", "1,250", "7409", "R-01", "Flores"]);
      ws.addRow([]);
      ws.addRow(["Girasol", "L 1,200.50", "", "", "", "Flores"]);
    });
    const a = await analyzeExcel(buf, "products");
    expect(a.mapping).toMatchObject({ name: 0, price: 1, stock: 2, barcode: 3, code: 4, category: 5 });
    const { rows } = await loadGrid(buf);
    const { records } = extractRecords(rows, 0, a.mapping, "products");
    expect(records).toHaveLength(2); // la fila vacía no cuenta
    expect(records[0]).toMatchObject({ price: 25, stock: 1250, code: "R-01", barcode: "7409" });
    expect(records[1]).toMatchObject({ price: 1200.5, stock: null, code: null });
  });

  it("clientes con nombres de columna distintos", async () => {
    const buf = await xlsx((ws) => {
      ws.addRow(["LISTA DE CLIENTES"]);
      ws.addRow(["Nombre del cliente", "Tel", "RTN", "Dirección"]);
      ws.addRow(["Floristería Ana", "9999-0000", "08011990123456", "Tocoa"]);
    });
    const a = await analyzeExcel(buf, "customers");
    expect(a.headerRow).toBe(2);
    expect(a.mapping).toMatchObject({ name: 0, phone: 1, taxId: 2, address: 3, code: null });
  });

  it("limpia números en los formatos comunes", () => {
    expect(parseNumber("L 1,250.00")).toBe(1250);
    expect(parseNumber("Lps. 99")).toBe(99);
    expect(parseNumber("1.250,50")).toBe(1250.5);
    expect(parseNumber("12,5")).toBe(12.5);
    expect(parseNumber("15%")).toBe(15);
    expect(parseNumber(" ")).toBeNull();
    expect(parseNumber("sin precio")).toBeNull();
    expect(parseNumber(42)).toBe(42);
  });
});
