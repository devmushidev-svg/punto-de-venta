import { afterEach, describe, expect, it, vi } from "vitest";
import { isChunkLoadError, reloadOnceForNewVersion } from "./errorMonitoring";

describe("versión nueva publicada con la pestaña abierta", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("reconoce los fallos al bajar una parte de la app", () => {
    expect(isChunkLoadError(new TypeError("Failed to fetch dynamically imported module: /assets/x.js"))).toBe(true);
    expect(isChunkLoadError(new TypeError("Importing a module script failed."))).toBe(true);
    expect(isChunkLoadError(new Error("Unable to preload CSS for /assets/a.css"))).toBe(true);
    expect(isChunkLoadError(new TypeError("Cannot read properties of undefined (reading 'total')"))).toBe(false);
  });

  it("recarga una sola vez por minuto, nunca en bucle", () => {
    const store = new Map<string, string>();
    vi.stubGlobal("sessionStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    });
    const reload = vi.fn();
    expect(reloadOnceForNewVersion(1_000_000, reload)).toBe(true);
    expect(reloadOnceForNewVersion(1_030_000, reload)).toBe(false);
    expect(reloadOnceForNewVersion(1_070_000, reload)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it("si el navegador no deja guardar, no recarga (muestra el aviso)", () => {
    vi.stubGlobal("sessionStorage", {
      getItem: () => {
        throw new Error("bloqueado");
      },
    });
    const reload = vi.fn();
    expect(reloadOnceForNewVersion(1, reload)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
});
