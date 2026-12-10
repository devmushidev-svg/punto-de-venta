import { describe, expect, it } from "vitest";
import { parseCompanyInput } from "./companyAccess";

describe("enlace o código de la empresa en la pantalla de entrada", () => {
  it("acepta el enlace propio /e/código", () => {
    expect(parseCompanyInput("https://pos-system-with-supabase.vercel.app/e/Multiplanet")).toBe("multiplanet");
    expect(parseCompanyInput("  pos.ejemplo.com/e/mi-negocio?x=1 ")).toBe("mi-negocio");
  });

  it("acepta el enlace viejo ?empresa=código", () => {
    expect(parseCompanyInput("https://pos.ejemplo.com/login?empresa=tienda-1")).toBe("tienda-1");
  });

  it("acepta el código solo", () => {
    expect(parseCompanyInput("Mi-Negocio")).toBe("mi-negocio");
  });

  it("rechaza un enlace que no es de una empresa", () => {
    expect(parseCompanyInput("https://google.com")).toBe("");
    expect(parseCompanyInput("")).toBe("");
  });
});
