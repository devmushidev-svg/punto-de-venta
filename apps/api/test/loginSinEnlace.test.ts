import { describe, expect, it, vi } from "vitest";

process.env.VERCEL = "1";
process.env.LOGIN_RATE_STORE = "memory";

// Tres empresas: "admin" con clave "clave1" en A, y con "doble" en B y C.
const users = vi.hoisted(() => ({ list: [] as { organizationId: string; username: string; passwordHash: string }[] }));
const findFirst = vi.hoisted(() => vi.fn(async (_args: unknown) => null));
vi.mock("../src/lib/prisma.js", () => {
  const user = { findMany: vi.fn(async () => users.list), findFirst };
  const organization = { count: vi.fn(async () => 3), findUnique: vi.fn(async () => null) };
  return { prisma: new Proxy({ organization, user } as Record<string, unknown>, { get: (t, k) => t[k as string] ?? {} }) };
});

const { app } = await import("../src/index.js");
const { hashPassword } = await import("../src/lib/auth.js");
users.list = [
  { organizationId: "org_a", username: "admin", passwordHash: await hashPassword("clave1") },
  { organizationId: "org_b", username: "admin", passwordHash: await hashPassword("doble") },
  { organizationId: "org_c", username: "admin", passwordHash: await hashPassword("doble") },
];

function login(password: string, ip = "203.0.113.20") {
  return app.request("/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": ip },
    body: JSON.stringify({ username: "admin", password }),
  });
}

describe("entrar sin el enlace de la empresa", () => {
  it("si usuario y clave coinciden en una sola empresa, entra a esa", async () => {
    await login("clave1");
    expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ organizationId: "org_a" }) }));
  });

  it("si coinciden en varias, pide el enlace sin decir cuáles", async () => {
    const res = await login("doble", "203.0.113.21");
    expect(res.status).toBe(409);
    const body = (await res.json()) as { code: string; error: string };
    expect(body.code).toBe("ORGANIZATION_REQUIRED");
    expect(body.error).not.toMatch(/org_/);
  });

  it("una clave mala da el error de siempre", async () => {
    const res = await login("mala", "203.0.113.22");
    expect(res.status).toBe(401);
  });
});
