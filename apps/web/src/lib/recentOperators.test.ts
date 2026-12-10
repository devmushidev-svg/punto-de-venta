import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  operatorInitials,
  readRecentOperators,
  removeRecentOperator,
  roleDisplayLabel,
  saveRecentOperator,
} from "./recentOperators";

describe("recentOperators", () => {
  beforeEach(() => {
    const items = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => items.set(key, value),
      removeItem: (key: string) => items.delete(key),
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it("guarda operadores recientes con orgSlug sin duplicar y los ordena por uso reciente", () => {
    saveRecentOperator({ orgId: "org1", orgSlug: "demo", orgName: "Demo", username: "admin", displayName: "Admin", role: "admin" });
    saveRecentOperator({ orgId: "org1", orgSlug: "demo", orgName: "Demo", username: "cajero1", displayName: "Carlos Mendoza", role: "cajero" });
    saveRecentOperator({ orgId: "org1", orgSlug: "DEMO", orgName: "Demo", username: "ADMIN", displayName: "Administrador", role: "admin" });

    const list = readRecentOperators();
    expect(list).toHaveLength(2);
    expect(list[0].username).toBe("ADMIN");
    expect(list[0].orgSlug).toBe("demo");
    expect(list[0].displayName).toBe("Administrador");
    expect(list[1].username).toBe("cajero1");
  });

  it("elimina un operador guardado y calcula iniciales/roles correctamente", () => {
    saveRecentOperator({ orgId: "org1", orgSlug: "demo", orgName: "Demo", username: "ana", displayName: "Ana López", role: "vendedor" });
    expect(readRecentOperators()).toHaveLength(1);
    removeRecentOperator("org1", "ANA");
    expect(readRecentOperators()).toHaveLength(0);

    expect(operatorInitials("Carlos Mendoza", "cajero1")).toBe("CM");
    expect(operatorInitials("Admin", "admin")).toBe("AD");
    expect(roleDisplayLabel("admin")).toBe("Administrador");
    expect(roleDisplayLabel("cajero")).toBe("Cajero");
  });
});
