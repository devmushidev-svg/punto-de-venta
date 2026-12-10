import { describe, expect, it } from "vitest";
import { backupAgeDays, summarizeBackup } from "./backupPreview";

describe("summarizeBackup", () => {
  it("lee empresa, fecha y conteos", () => {
    const p = summarizeBackup({
      exportedAt: "2026-12-01T10:00:00.000Z",
      organization: { id: "org1", name: "Mi Empresa" },
      sales: [{}, {}],
      products: [{}],
      users: [],
    });
    expect(p?.organizationId).toBe("org1");
    expect(p?.organizationName).toBe("Mi Empresa");
    expect(p?.counts).toEqual([
      { label: "Ventas", value: 2 },
      { label: "Productos", value: 1 },
      { label: "Usuarios", value: 0 },
    ]);
    expect(backupAgeDays(p!, new Date("2026-12-10T10:00:00.000Z"))).toBe(9);
  });

  it("rechaza archivos que no son respaldo", () => {
    expect(summarizeBackup(null)).toBeNull();
    expect(summarizeBackup([1, 2])).toBeNull();
    expect(summarizeBackup({ sales: [] })).toBeNull();
  });
});
