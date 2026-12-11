import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { parseGzipJsonBody } from "../src/lib/requestGuards.js";

const MB = 1024 * 1024;
const gz = (value: unknown) => new Uint8Array(gzipSync(Buffer.from(typeof value === "string" ? value : JSON.stringify(value))));

describe("respaldo comprimido (gzip)", () => {
  it("descomprime y devuelve el objeto", () => {
    const r = parseGzipJsonBody(gz({ confirm: "MERGE_MASTER", payload: { products: [{ id: "p1", name: "Jabón" }] } }), 20 * MB);
    expect(r).toMatchObject({ ok: true, value: { confirm: "MERGE_MASTER" } });
  });

  it("un archivo pequeño que se infla más del tope se rechaza sin descomprimirlo entero", () => {
    const bomb = new Uint8Array(gzipSync(Buffer.alloc(30 * MB, 32)));
    expect(bomb.length).toBeLessThan(100 * 1024);
    expect(parseGzipJsonBody(bomb, 20 * MB)).toMatchObject({ ok: false, status: 413 });
  });

  it("rechaza bytes que no son gzip, JSON inválido, arreglos e ids como objeto", () => {
    expect(parseGzipJsonBody(new TextEncoder().encode("{}"), MB)).toMatchObject({ ok: false, status: 400 });
    expect(parseGzipJsonBody(gz("{no es json"), MB)).toMatchObject({ ok: false, status: 400 });
    expect(parseGzipJsonBody(gz([1, 2]), MB)).toMatchObject({ ok: false, status: 400 });
    expect(parseGzipJsonBody(gz({ payload: { organizationId: { not: "x" } } }), MB)).toMatchObject({ ok: false, status: 400 });
  });
});
