import { describe, expect, it } from "vitest";
import { productionConfigErrors } from "../src/lib/productionConfig.js";

const valid = {
  NODE_ENV: "production",
  DATABASE_URL: "postgresql://user:password@db.example.com:5432/pos",
  CORS_ORIGINS: "https://pos.example.com",
  API_PUBLIC_URL: "https://api.example.com",
  JWT_SECRET: "x".repeat(48),
  SEED_DEMO: "false",
  AUTO_SEED_DEMO_ON_EMPTY: "false",
};

describe("productionConfigErrors", () => {
  it("acepta una configuración pública segura", () => {
    expect(productionConfigErrors(valid)).toEqual([]);
  });

  it("permite HTTP únicamente para Docker local", () => {
    expect(
      productionConfigErrors({
        ...valid,
        CORS_ORIGINS: "http://localhost:4173,http://127.0.0.1:4173",
        API_PUBLIC_URL: "http://localhost:3001",
      })
    ).toEqual([]);
  });

  it("rechaza base incorrecta, comodín CORS y URL pública sin HTTPS", () => {
    const errors = productionConfigErrors({
      ...valid,
      DATABASE_URL: "file:./local.db",
      CORS_ORIGINS: "*",
      API_PUBLIC_URL: "http://api.example.com",
    });
    expect(errors).toHaveLength(3);
  });

  it("rechaza semillas y contraseñas de demostración", () => {
    const errors = productionConfigErrors({
      ...valid,
      SEED_DEMO: "true",
      DEMO_ADMIN_PASSWORD: "admin",
    });
    expect(errors.some((error) => error.includes("SEED_DEMO"))).toBe(true);
    expect(errors.some((error) => error.includes("DEMO_ADMIN_PASSWORD"))).toBe(true);
  });

  it("rechaza secretos temporales cortos y saltos de proxy inválidos", () => {
    const errors = productionConfigErrors({ ...valid, BOOTSTRAP_SECRET: "corto", TRUST_PROXY_HOPS: "0" });
    expect(errors).toHaveLength(2);
  });

  it("no bloquea el entorno de desarrollo", () => {
    expect(productionConfigErrors({ NODE_ENV: "development" })).toEqual([]);
  });
});
