import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

let mod: typeof import("../src/index.js");

beforeAll(async () => {
  vi.stubEnv("BOOTSTRAP_SECRET", "s".repeat(40));
  mod = await import("../src/index.js");
});

afterAll(() => vi.unstubAllEnvs());

const json = (body: unknown, headers: Record<string, string> = {}) => ({
  method: "POST",
  headers: { "Content-Type": "application/json", ...headers },
  body: JSON.stringify(body),
});

describe("vencimiento de prueba o plan", () => {
  it("solo vence una empresa con prueba cuya fecha ya pasó", () => {
    expect(mod.subscriptionExpired(null)).toBe(false);
    expect(mod.subscriptionExpired({ expiresAt: new Date(Date.now() - 1000) })).toBe(true);
    expect(mod.subscriptionExpired({ expiresAt: new Date(Date.now() + 86400000) })).toBe(false);
  });
});

describe("POST /auth/trials", () => {
  it("rechaza datos incompletos sin tocar la base", async () => {
    const res = await mod.app.request("/auth/trials", json({ businessName: "Pulpería" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/Revisa|Completa|correo/);
  });
});

describe("POST /admin/subscriptions", () => {
  it("exige el secreto de administración", async () => {
    const res = await mod.app.request("/admin/subscriptions", json({ slug: "x", paidUntil: "2027-01-31" }, { "X-Bootstrap-Secret": "otro" }));
    expect(res.status).toBe(401);
  });

  it("valida slug y fecha AAAA-MM-DD", async () => {
    const res = await mod.app.request("/admin/subscriptions", json({ slug: "x", paidUntil: "31/01/2027" }, { "X-Bootstrap-Secret": "s".repeat(40) }));
    expect(res.status).toBe(400);
  });
});

describe("planes", () => {
  it("una caja permite menos que varias cajas", () => {
    expect(mod.PLAN_LIMITS.una_caja).toEqual({ cajas: 1, usuarios: 3 });
    expect(mod.PLAN_LIMITS.varias_cajas).toEqual({ cajas: 3, usuarios: 8 });
  });

  it("rechaza un plan desconocido al registrar un pago", async () => {
    const res = await mod.app.request("/admin/subscriptions", json({ slug: "x", paidUntil: "2027-01-31", plan: "gratis" }, { "X-Bootstrap-Secret": "s".repeat(40) }));
    expect(res.status).toBe(400);
  });
});
