import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const frontend = "https://caja.example.test";
let app: typeof import("../src/index.js").app;

beforeAll(async () => {
  vi.stubEnv("VERCEL", "1");
  vi.stubEnv("CORS_ORIGINS", `${frontend},*`);
  ({ app } = await import("../src/index.js"));
});

afterAll(() => vi.unstubAllEnvs());

describe("cabeceras del catálogo privado", () => {
  it("devuelve 401 sin sesión y marca la respuesta como privada", async () => {
    const response = await app.request("/api/products", { headers: { Origin: frontend } });

    expect(response.status).toBe(401);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(response.headers.get("Vary")).toContain("Authorization");
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe(frontend);
  });

  it("limita los orígenes a los dominios configurados sin comodines", async () => {
    const response = await app.request("/api/products", { headers: { Origin: "https://otra-caja.example.test" } });

    expect(response.status).toBe(401);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });
});
