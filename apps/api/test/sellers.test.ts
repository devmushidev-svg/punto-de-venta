import { describe, expect, it } from "vitest";
import { SellerError, activeSellers, addSeller, readSellers, removeSeller, renameSeller, summarizeBySeller, writeSellers } from "../src/lib/sellers.js";

describe("vendedores", () => {
  it("agrega, no duplica (sin importar mayúsculas ni tildes) y reactiva el quitado", () => {
    let { list } = addSeller([], "  María   López ", "a");
    expect(list).toEqual([{ id: "a", name: "María López", active: true }]);
    expect(() => addSeller(list, "maria lopez", "b")).toThrow(SellerError);
    list = removeSeller(list, "a").list;
    const back = addSeller(list, "María López", "c");
    expect(back.seller.id).toBe("a");
    expect(activeSellers(back.list)).toHaveLength(1);
  });

  it("renombrar devuelve el nombre viejo para corregir las ventas pasadas", () => {
    const { list } = addSeller([], "Maria", "a");
    const r = renameSeller(list, "a", "María");
    expect(r.oldName).toBe("Maria");
    expect(r.seller.name).toBe("María");
  });

  it("quitar no borra: el historial conserva el vendedor", () => {
    const { list } = addSeller([], "Pedro", "p");
    const r = removeSeller(list, "p");
    expect(r.list).toEqual([{ id: "p", name: "Pedro", active: false }]);
    expect(activeSellers(r.list)).toEqual([]);
  });

  it("se guarda dentro de la configuración sin pisar lo demás", () => {
    const json = writeSellers(JSON.stringify({ posBehavior: { requireSeller: true } }), [{ id: "a", name: "Ana", active: true }]);
    expect(JSON.parse(json).posBehavior).toEqual({ requireSeller: true });
    expect(readSellers(json)).toEqual([{ id: "a", name: "Ana", active: true }]);
    expect(readSellers("no es json")).toEqual([]);
  });

  it("reporte: junta vacíos como Sin vendedor, al final, y ordena por total", () => {
    const rows = summarizeBySeller([
      { sellerName: null, count: 2, total: 50 },
      { sellerName: "", count: 1, total: 10 },
      { sellerName: "Ana", count: 3, total: 300 },
      { sellerName: "Pedro", count: 5, total: 900.555 },
    ]);
    expect(rows).toEqual([
      { seller: "Pedro", count: 5, total: 900.56 },
      { seller: "Ana", count: 3, total: 300 },
      { seller: "Sin vendedor", count: 3, total: 60 },
    ]);
  });
});
