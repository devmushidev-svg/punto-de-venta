import { describe, expect, it, vi } from "vitest";

// Sin servidor (como en Vercel) y con el límite de intentos en memoria.
process.env.VERCEL = "1";
process.env.LOGIN_RATE_STORE = "memory";

// Base simulada: la empresa existe, el usuario no (toda contraseña falla, como un ataque).
vi.mock("../src/lib/prisma.js", () => {
  const organization = { findUnique: vi.fn(async () => ({ id: "org_tienda", slug: "tienda" })) };
  const user = { findFirst: vi.fn(async () => null) };
  return { prisma: new Proxy({ organization, user } as Record<string, unknown>, { get: (t, k) => t[k as string] ?? {} }) };
});

const { app } = await import("../src/index.js");
const { signTrustedDevice, verifyToken } = await import("../src/lib/auth.js");

function login(ip: string, body: Record<string, unknown>) {
  return app.request("/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": ip },
    body: JSON.stringify({ organizationSlug: "tienda", username: "admin", password: "mala", ...body }),
  });
}

describe("las computadoras de la tienda no quedan bloqueadas", () => {
  it("un equipo desconocido sí se bloquea después de 12 intentos", async () => {
    const codes: number[] = [];
    for (let i = 0; i < 13; i++) codes.push((await login("203.0.113.9", {})).status);
    expect(codes.slice(0, 11).every((s) => s === 401)).toBe(true);
    expect(codes.at(-1)).toBe(429);
  });

  it("un equipo de la tienda en esa misma conexión bloqueada sigue pudiendo intentar", async () => {
    const trustedDevice = signTrustedDevice("org_tienda", "caja-1");
    const res = await login("203.0.113.9", { trustedDevice });
    expect(res.status).toBe(401); // contraseña mala, pero no bloqueado
    expect(await res.json()).not.toMatchObject({ error: expect.stringContaining("Demasiados") });
  });

  it("aunque alguien bloquee la cuenta desde muchas conexiones, la caja de la tienda entra", async () => {
    for (let i = 0; i < 40; i++) await login(`198.51.100.${i}`, {});
    expect((await login("198.51.100.200", {})).status).toBe(429); // cuenta bloqueada para desconocidos
    expect((await login("192.0.2.50", { trustedDevice: signTrustedDevice("org_tienda", "caja-2") })).status).toBe(401);
  });

  it("una marca de otra empresa no sirve aquí", async () => {
    const otra = signTrustedDevice("org_otra", "caja-x");
    expect((await login("203.0.113.9", { trustedDevice: otra })).status).toBe(429);
  });

  it("la marca no sirve como sesión", () => {
    expect(() => verifyToken(signTrustedDevice("org_tienda", "caja-1"))).toThrow();
  });
});
