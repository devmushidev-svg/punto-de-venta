/**
 * Envía los errores no controlados de la API a Sentry.
 *
 * Solo actúa si existe SENTRY_DSN (variable de entorno de Vercel). Habla directo con
 * la API pública de Sentry (un POST "envelope") en lugar de usar su SDK: no agrega
 * dependencias y funciona igual en Vercel (serverless), Railway y local.
 *
 * No se envía el cuerpo de la petición ni datos del usuario: solo el error, el método
 * y la ruta, para no sacar datos de clientes o ventas fuera del sistema.
 */
import { randomUUID } from "node:crypto";

type ParsedDsn = { endpoint: string; publicKey: string; dsn: string };

export function parseSentryDsn(dsn: string | undefined): ParsedDsn | null {
  if (!dsn) return null;
  try {
    const url = new URL(dsn);
    const projectId = url.pathname.replace(/^\/+|\/+$/g, "");
    if (!url.username || !projectId) return null;
    return {
      endpoint: `${url.protocol}//${url.host}/api/${projectId}/envelope/`,
      publicKey: url.username,
      dsn,
    };
  } catch {
    return null;
  }
}

export function buildSentryEnvelope(
  err: unknown,
  ctx: { method: string; path: string },
  dsn: string,
  now = new Date(),
): string {
  const error = err instanceof Error ? err : new Error(String(err));
  const eventId = randomUUID().replace(/-/g, "");
  const event = {
    event_id: eventId,
    timestamp: now.getTime() / 1000,
    platform: "node",
    level: "error",
    environment: process.env.VERCEL_ENV ?? process.env.NODE_ENV ?? "development",
    release: process.env.VERCEL_GIT_COMMIT_SHA,
    transaction: `${ctx.method} ${ctx.path}`,
    tags: { method: ctx.method, path: ctx.path },
    exception: { values: [{ type: error.name, value: error.message }] },
    extra: { stack: error.stack?.split("\n").slice(0, 25).join("\n") },
  };
  return [
    JSON.stringify({ event_id: eventId, sent_at: now.toISOString(), dsn }),
    JSON.stringify({ type: "event" }),
    JSON.stringify(event),
  ].join("\n");
}

/** Nunca lanza ni tarda más de ~2 s: un fallo de Sentry no puede empeorar la respuesta. */
export async function reportError(err: unknown, ctx: { method: string; path: string }): Promise<void> {
  const parsed = parseSentryDsn(process.env.SENTRY_DSN);
  if (!parsed) return;
  try {
    await fetch(parsed.endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-sentry-envelope",
        "X-Sentry-Auth": `Sentry sentry_version=7, sentry_key=${parsed.publicKey}, sentry_client=punto-flow-api/1.0`,
      },
      body: buildSentryEnvelope(err, ctx, parsed.dsn),
      signal: AbortSignal.timeout(2000),
    });
  } catch {
    /* Sin red o Sentry caído: el error ya quedó en el log del servidor. */
  }
}
