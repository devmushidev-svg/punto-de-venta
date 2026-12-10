import { describe, expect, it, vi } from "vitest";

const queryRaw = vi.fn();
vi.mock("../src/lib/prisma.js", () => ({ prisma: { $queryRaw: queryRaw } }));

const { checkSchema, expectedColumns } = await import("../src/lib/schemaCheck.js");

describe("comprobación de esquema para /health", () => {
  it("espera columnas reales del modelo (Sale.taxExempt) y omite las tablas que la API crea sola", () => {
    const keys = expectedColumns().map((c) => `${c.table}.${c.column}`);
    expect(keys).toContain("Sale.taxExempt");
    expect(keys.some((k) => k.startsWith("AuditLog."))).toBe(false);
  });

  it("detecta una columna que falta en la base", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const all = expectedColumns().map((c) => ({ table_name: c.table, column_name: c.column }));
    queryRaw.mockResolvedValueOnce(all.filter((r) => !(r.table_name === "Sale" && r.column_name === "taxExempt")));
    const status = await checkSchema();
    expect(status).toEqual({ ok: false, missing: ["Sale.taxExempt"] });
  });
});
