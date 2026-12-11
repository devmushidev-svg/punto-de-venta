import { describe, expect, it } from "vitest";
import { isGenericTaxId, isValidEmail, taxIdKey } from "../src/lib/requestGuards.js";

describe("correo", () => {
  it("acepta correos normales", () => {
    for (const ok of ["tienda@gmail.com", "ventas.norte@proveedor.com.hn", "a+b@x.io"]) expect(isValidEmail(ok)).toBe(true);
  });
  it("rechaza lo que no es correo", () => {
    for (const bad of ["tienda", "tienda@", "@gmail.com", "tienda@gmail", "tien da@gmail.com", "a@b.c", "x@y.com<script>", "a,b@c.com"]) {
      expect(isValidEmail(bad)).toBe(false);
    }
  });
});

describe("RTN", () => {
  it("con guiones o espacios es el mismo RTN", () => {
    expect(taxIdKey("0801-1999-123456")).toBe(taxIdKey("08011999123456"));
    expect(taxIdKey(" 0801 1999 123456 ")).toBe("08011999123456");
  });
  it("los RTN genéricos (ceros, nueves o vacío) no cuentan como duplicado", () => {
    expect(isGenericTaxId(taxIdKey("00000000000000"))).toBe(true);
    expect(isGenericTaxId(taxIdKey("9999-9999-999999"))).toBe(true);
    expect(isGenericTaxId("")).toBe(true);
    expect(isGenericTaxId(taxIdKey("08011999123456"))).toBe(false);
  });
});
