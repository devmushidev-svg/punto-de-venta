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

/** Tope del aviso que la web manda por el túnel (sin grabaciones, un error pesa unos pocos KB). */
export const SENTRY_TUNNEL_MAX_BYTES = 200_000;

/**
 * Túnel para los errores de la web: el navegador manda el aviso a la API y la API lo pasa
 * a Sentry, así los bloqueadores de anuncios (que frenan *.sentry.io) no lo pierden.
 * Solo reenvía a la misma organización de Sentry que SENTRY_DSN: el túnel no sirve para
 * mandar cosas a otros sitios. Devuelve la dirección de envío, o null si no corresponde.
 */
export function sentryTunnelTarget(envelope: string, apiDsn: string | undefined): string | null {
  const own = parseSentryDsn(apiDsn);
  if (!own) return null;
  const firstLine = envelope.slice(0, envelope.indexOf("\n") === -1 ? envelope.length : envelope.indexOf("\n"));
  let dsn: unknown;
  try {
    dsn = (JSON.parse(firstLine) as { dsn?: unknown }).dsn;
  } catch {
    return null;
  }
  const target = parseSentryDsn(typeof dsn === "string" ? dsn : undefined);
  if (!target || new URL(target.endpoint).host !== new URL(own.endpoint).host) return null;
  if (!/^https:\/\/[^/]+\/api\/\d+\/envelope\/$/.test(target.endpoint)) return null;
  return target.endpoint;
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
