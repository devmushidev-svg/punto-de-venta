import { describe, expect, it } from "vitest";
import { maxBodyBytesFor } from "../src/lib/requestGuards.js";

const MB = 1024 * 1024;

describe("maxBodyBytesFor", () => {
  it("la API normal acepta hasta 1 MB", () => {
    expect(maxBodyBytesFor("/api/customers")).toBe(MB);
    expect(maxBodyBytesFor("/api/sales")).toBe(MB);
    expect(maxBodyBytesFor("/api/org/logo")).toBe(MB);
  });
  it("respaldos, Excel y sincronización tienen más espacio", () => {
    expect(maxBodyBytesFor("/api/backup/import")).toBeGreaterThan(20 * MB);
    expect(maxBodyBytesFor("/api/import/smart")).toBeGreaterThan(10 * MB);
    expect(maxBodyBytesFor("/api/sync/push")).toBe(8 * MB);
  });
});
