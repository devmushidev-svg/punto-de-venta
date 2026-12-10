import { afterEach, describe, expect, it, vi } from "vitest";
import { buildSentryEnvelope, parseSentryDsn, reportError, sentryTunnelTarget } from "../src/lib/errorReport.js";

const DSN = "https://abc123@o42.ingest.us.sentry.io/7788";

describe("túnel de errores de la web", () => {
  const envelopeFor = (dsn: string) => `${JSON.stringify({ event_id: "1", dsn })}\n{"type":"event"}\n{}`;

  it("reenvía a otro proyecto de la misma organización de Sentry", () => {
    expect(sentryTunnelTarget(envelopeFor("https://webkey@o42.ingest.us.sentry.io/9911"), DSN)).toBe(
      "https://o42.ingest.us.sentry.io/api/9911/envelope/",
    );
  });

  it("no reenvía a otra organización ni a otro sitio", () => {
    expect(sentryTunnelTarget(envelopeFor("https://k@o99.ingest.us.sentry.io/1"), DSN)).toBeNull();
    expect(sentryTunnelTarget(envelopeFor("https://k@evil.example.com/1"), DSN)).toBeNull();
    expect(sentryTunnelTarget(envelopeFor("https://k@o42.ingest.us.sentry.io/1/../../x"), DSN)).toBeNull();
  });

  it("sin SENTRY_DSN en la API, o con un cuerpo que no es un envelope, no reenvía", () => {
    expect(sentryTunnelTarget(envelopeFor("https://webkey@o42.ingest.us.sentry.io/9911"), undefined)).toBeNull();
    expect(sentryTunnelTarget("hola", DSN)).toBeNull();
    expect(sentryTunnelTarget("", DSN)).toBeNull();
  });
});

describe("envío de errores a Sentry", () => {
  afterEach(() => {
    delete process.env.SENTRY_DSN;
    vi.unstubAllGlobals();
  });

  it("arma la dirección de envío a partir del DSN", () => {
    expect(parseSentryDsn(DSN)).toEqual({
      endpoint: "https://o42.ingest.us.sentry.io/api/7788/envelope/",
      publicKey: "abc123",
      dsn: DSN,
    });
    expect(parseSentryDsn("no-es-un-dsn")).toBeNull();
    expect(parseSentryDsn(undefined)).toBeNull();
  });

  it("el envelope lleva el error, el método y la ruta, y nada del cuerpo de la petición", () => {
    const [header, type, event] = buildSentryEnvelope(new TypeError("x is undefined"), { method: "POST", path: "/api/sales" }, DSN)
      .split("\n")
      .map((l) => JSON.parse(l));
    expect(header.dsn).toBe(DSN);
    expect(type).toEqual({ type: "event" });
    expect(event.exception.values[0]).toEqual({ type: "TypeError", value: "x is undefined" });
    expect(event.tags).toEqual({ method: "POST", path: "/api/sales" });
    expect(event).not.toHaveProperty("request");
  });

  it("sin SENTRY_DSN no hace nada", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await reportError(new Error("x"), { method: "GET", path: "/" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("con SENTRY_DSN envía, y si Sentry falla no lanza", async () => {
    process.env.SENTRY_DSN = DSN;
    const fetchMock = vi.fn().mockRejectedValue(new Error("sin red"));
    vi.stubGlobal("fetch", fetchMock);
    await expect(reportError(new Error("x"), { method: "GET", path: "/" })).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledWith("https://o42.ingest.us.sentry.io/api/7788/envelope/", expect.objectContaining({ method: "POST" }));
  });
});
