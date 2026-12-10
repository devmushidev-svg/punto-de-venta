import { describe, expect, it } from "vitest";
import { filterExactPosProductMatches, matchesExactProductCode } from "../src/lib/productLookup.js";

describe("búsqueda exacta por código rápido / SKU / barras", () => {
  const catalog = [
    { id: "1", name: "Artículo prueba 5", sku: "5", barcode: "9990000000005", quickCode: "5", active: true, productType: "PRODUCTO" },
    { id: "2", name: "Artículo prueba 15", sku: "15", barcode: "9990000000015", quickCode: "15", active: true, productType: "PRODUCTO" },
    { id: "3", name: "Bolsa empaque", sku: "BOL-5", barcode: null, quickCode: null, active: true, productType: "INSUMO" },
    { id: "4", name: "Descontinuado", sku: "99", barcode: null, quickCode: "99", active: false, productType: "PRODUCTO" },
    { id: "5", name: "Refresco", sku: "REF-01", barcode: "7401001000005", quickCode: "r5", active: true, productType: "PRODUCTO" },
  ];

  it("coincide exactamente con quickCode, sku o barcode sin importar mayúsculas", () => {
    expect(matchesExactProductCode(catalog[0], "5")).toBe(true);
    expect(matchesExactProductCode(catalog[4], "R5")).toBe(true);
    expect(matchesExactProductCode(catalog[4], "ref-01")).toBe(true);
    expect(matchesExactProductCode(catalog[4], "7401001000005")).toBe(true);
  });

  it("no confunde código corto '5' con '15' ni con nombre", () => {
    const hits = filterExactPosProductMatches(catalog, "5");
    expect(hits.map((p) => p.id)).toEqual(["1"]);
  });

  it("excluye insumos e inactivos en búsqueda POS", () => {
    expect(filterExactPosProductMatches(catalog, "BOL-5")).toEqual([]);
    expect(filterExactPosProductMatches(catalog, "99")).toEqual([]);
  });
});
