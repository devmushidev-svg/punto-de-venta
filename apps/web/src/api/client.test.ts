import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiFetch, getApiBase, getSessionToken, saveSessionToken, setApiBase } from "./client";

describe("sesión del servidor de la tienda", () => {
  beforeEach(() => {
    const items = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => items.set(key, value),
      removeItem: (key: string) => items.delete(key),
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it("no adjunta una sesión anterior si cambia la URL de la API", async () => {
    setApiBase("https://qa-a.example");
    saveSessionToken("token-tienda-a", getApiBase());
    const send = vi.fn(async (_url: string, _options: RequestInit) =>
      Response.json({ ok: true })
    );
    vi.stubGlobal("fetch", send);

    await apiFetch("/api/settings", { token: "token-tienda-a" });
    expect(new Headers(send.mock.calls[0][1].headers).get("Authorization")).toBe("Bearer token-tienda-a");

    setApiBase("https://qa-b.example");
    expect(getSessionToken()).toBeNull();
    await expect(apiFetch("/api/settings", { token: "token-tienda-a" })).rejects.toMatchObject({ status: 401 });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("permite solicitudes explícitamente anónimas con una sesión abierta", async () => {
    saveSessionToken("token-tienda", getApiBase());
    const send = vi.fn(async (_url: string, _options: RequestInit) =>
      Response.json({ ok: true })
    );
    vi.stubGlobal("fetch", send);

    await apiFetch("/auth/login", { token: null });
    expect(new Headers(send.mock.calls[0][1].headers).has("Authorization")).toBe(false);
  });

  it("un archivo que Vercel rechaza por tamaño muestra un mensaje en español", async () => {
    saveSessionToken("token-tienda", getApiBase());
    vi.stubGlobal("fetch", vi.fn(async () => new Response("Request Entity Too Large\n\nFUNCTION_PAYLOAD_TOO_LARGE", { status: 413 })));
    await expect(apiFetch("/api/backup/import", { method: "POST", token: "token-tienda", body: "{}" })).rejects.toMatchObject({
      status: 413,
      message: expect.stringContaining("demasiado grande"),
    });
  });
});
