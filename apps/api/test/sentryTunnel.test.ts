import { afterEach, describe, expect, it, vi } from "vitest";

// Sin servidor (como en Vercel); la ruta del túnel no toca la base.
process.env.VERCEL = "1";
process.env.SENTRY_DSN = "https://apikey@o42.ingest.us.sentry.io/1001";

vi.mock("../src/lib/prisma.js", () => ({
  prisma: new Proxy({} as Record<string, unknown>, { get: () => ({}) }),
}));

const { app } = await import("../src/index.js");

const realFetch = globalThis.fetch;
const envelopeFor = (dsn: string) => `${JSON.stringify({ event_id: "1", dsn })}\n{"type":"event"}\n{"message":"x"}`;
const send = (body: string) =>
  app.request("/diag", { method: "POST", headers: { "Content-Type": "text/plain;charset=UTF-8" }, body });

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("POST /diag (errores de la web hacia Sentry)", () => {
  it("pasa el aviso tal cual a la organización de Sentry de la API", async () => {
    const calls: { url: string; body: string }[] = [];
    globalThis.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), body: String(init?.body) });
      return new Response("{}", { status: 200 });
    }) as typeof fetch;
    const body = envelopeFor("https://webkey@o42.ingest.us.sentry.io/2002");
    const res = await send(body);
    expect(res.status).toBe(200);
    expect(calls).toEqual([{ url: "https://o42.ingest.us.sentry.io/api/2002/envelope/", body }]);
  });

  it("rechaza avisos para otra organización sin reenviar nada", async () => {
    globalThis.fetch = vi.fn() as unknown as typeof fetch;
    const res = await send(envelopeFor("https://k@o99.ingest.us.sentry.io/1"));
    expect(res.status).toBe(400);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("rechaza avisos demasiado grandes", async () => {
    globalThis.fetch = vi.fn() as unknown as typeof fetch;
    const res = await send(envelopeFor("https://webkey@o42.ingest.us.sentry.io/2002") + "x".repeat(250_000));
    expect(res.status).toBe(413);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("si Sentry no responde, contesta 502 sin romper nada", async () => {
    globalThis.fetch = vi.fn(async () => {
      throw new Error("sin red");
    }) as unknown as typeof fetch;
    expect((await send(envelopeFor("https://webkey@o42.ingest.us.sentry.io/2002"))).status).toBe(502);
  });
});
