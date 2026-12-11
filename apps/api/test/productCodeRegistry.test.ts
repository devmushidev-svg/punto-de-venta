import { describe, expect, it } from "vitest";
import { createProductCodeRegistry } from "../src/lib/productLookup.js";

const catalog = [
  { sku: "CERV-1", name: "Cerveza", barcode: "7401000000017", quickCode: "C1" },
  { sku: "VIEJO", name: "Producto desactivado", barcode: "7400000000099", active: false },
];

describe("createProductCodeRegistry (importación de Excel)", () => {
  it("rechaza un código de barras que ya usa otro producto, sin importar mayúsculas", () => {
    const codes = createProductCodeRegistry(catalog);
    expect(codes.claim("7401000000017", "NUEVO-1", "Galleta")).toBe("Cerveza");
    expect(codes.claim("c1", "NUEVO-1", "Galleta")).toBe("Cerveza");
    expect(codes.claim("cerv-1", "NUEVO-1", "Galleta")).toBe("Cerveza");
  });
  it("deja que el mismo producto conserve sus códigos al actualizarse", () => {
    const codes = createProductCodeRegistry(catalog);
    expect(codes.claim("7401000000017", "CERV-1", "Cerveza")).toBeNull();
  });
  it("los productos desactivados no bloquean sus códigos", () => {
    const codes = createProductCodeRegistry(catalog);
    expect(codes.claim("7400000000099", "NUEVO-2", "Otro")).toBeNull();
  });
  it("dentro del mismo archivo, el primero que usa un código se lo queda", () => {
    const codes = createProductCodeRegistry(catalog);
    expect(codes.claim("7409999000001", "A", "Galleta 2")).toBeNull();
    expect(codes.claim("7409999000001", "B", "Galleta 3")).toBe("Galleta 2");
  });
  it("ignora códigos vacíos", () => {
    const codes = createProductCodeRegistry(catalog);
    expect(codes.claim("", "A", "x")).toBeNull();
    expect(codes.claim(null, "A", "x")).toBeNull();
  });
});
