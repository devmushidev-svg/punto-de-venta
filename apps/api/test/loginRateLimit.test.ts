import { beforeEach, describe, expect, it, vi } from "vitest";

// La base "no responde": cada consulta falla. El límite debe seguir funcionando en memoria.
const failingQuery = vi.fn(async () => {
  throw new Error("sin conexión");
});
vi.mock("../src/lib/prisma.js", () => ({
  prisma: { $executeRawUnsafe: failingQuery, $executeRaw: failingQuery, $queryRaw: failingQuery },
}));

const limiter = await import("../src/lib/loginRateLimit.js");

describe("límite de intentos de inicio de sesión", () => {
  beforeEach(() => {
    delete process.env.LOGIN_RATE_STORE;
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  it("si la base falla, bloquea igual a los 12 intentos (respaldo en memoria)", async () => {
    const ip = "203.0.113.10";
    for (let i = 1; i < 12; i++) expect(await limiter.registerLoginFailure(ip)).toBe(false);
    expect(await limiter.registerLoginFailure(ip)).toBe(true);
    expect(await limiter.isLoginBlocked(ip)).toBe(true);
    expect(failingQuery).toHaveBeenCalled();
  });

  it("un inicio de sesión correcto limpia el contador", async () => {
    const ip = "203.0.113.11";
    for (let i = 0; i < 12; i++) await limiter.registerLoginFailure(ip);
    expect(await limiter.isLoginBlocked(ip)).toBe(true);
    await limiter.clearLoginFailures(ip);
    expect(await limiter.isLoginBlocked(ip)).toBe(false);
  });

  it("el límite por cuenta es 3 veces el de IP", async () => {
    process.env.LOGIN_RATE_STORE = "memory";
    const key = "account:org1:cajero";
    for (let i = 1; i < limiter.accountLoginLimit(); i++) {
      expect(await limiter.registerLoginKeyFailure(key, limiter.accountLoginLimit())).toBe(false);
    }
    expect(await limiter.registerLoginKeyFailure(key, limiter.accountLoginLimit())).toBe(true);
  });
});
