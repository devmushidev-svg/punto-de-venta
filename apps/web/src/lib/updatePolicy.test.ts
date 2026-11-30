import { describe, expect, it } from "vitest";
import { isBusyPath } from "./updatePolicy";

describe("cuándo aplicar una versión nueva", () => {
  it("no recarga en medio de una venta, caja, compra o edición", () => {
    for (const p of ["/venta", "/venta/tactil", "/venta/preventas/nueva", "/ventas/abc/editar", "/cotizaciones/nueva", "/caja", "/compras"]) {
      expect(isBusyPath(p), p).toBe(true);
    }
  });
  it("en el resto de pantallas se actualiza sola", () => {
    for (const p of ["/", "/ventas", "/productos", "/empresa", "/usuarios", "/ventas/abc/ticket", "/login"]) {
      expect(isBusyPath(p), p).toBe(false);
    }
  });
});
