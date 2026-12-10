/**
 * Monitoreo de errores del navegador con Sentry.
 *
 * Solo se activa si existe VITE_SENTRY_DSN (variable de entorno de Vercel). Sin ella no
 * se descarga nada: el paquete se carga con import() dinámico, así no pesa en la app.
 * No se envían grabaciones de pantalla ni datos personales (el SDK no los incluye por defecto).
 * Los avisos van por la API (POST /diag), que los pasa a Sentry: los bloqueadores de anuncios
 * frenan *.sentry.io y sin el túnel se perderían los errores de quien use uno.
 */
import { getApiBase } from "../api/client";

type SentryApi = typeof import("@sentry/react");

let sentry: SentryApi | null = null;
/** Errores que llegaron antes de que Sentry terminara de cargar: se envían al cargar. */
let pending: { error: unknown; context?: Record<string, string> }[] = [];

export function startErrorMonitoring(): void {
  const dsn = import.meta.env.VITE_SENTRY_DSN as string | undefined;
  if (!dsn) return;
  void import("@sentry/react")
    .then((Sentry) => {
      Sentry.init({
        dsn,
        tunnel: getApiBase() ? `${getApiBase()}/diag` : undefined,
        environment: import.meta.env.MODE,
        tracesSampleRate: 0,
      });
      sentry = Sentry;
      for (const p of pending) capture(Sentry, p.error, p.context);
      pending = [];
    })
    .catch(() => {
      pending = [];
      /* Sin monitoreo no se rompe la app. */
    });
}

function capture(Sentry: SentryApi, error: unknown, context?: Record<string, string>) {
  Sentry.captureException(error, context ? { tags: context } : undefined);
}

/**
 * Envía a Sentry un error que la app atrapó (los no atrapados ya los envía el SDK solo).
 * Sin VITE_SENTRY_DSN no hace nada.
 */
export function reportToMonitoring(error: unknown, context?: Record<string, string>): void {
  if (!import.meta.env.VITE_SENTRY_DSN) return;
  if (sentry) capture(sentry, error, context);
  else if (pending.length < 20) pending.push({ error, context });
}

/** Fallo al bajar una parte de la app: pasa cuando se publicó una versión nueva con la pestaña abierta. */
export function isChunkLoadError(error: unknown): boolean {
  const msg = error instanceof Error ? `${error.name} ${error.message}` : String(error);
  return /dynamically imported module|Importing a module script failed|ChunkLoadError|Loading chunk \S+ failed|Unable to preload CSS/i.test(
    msg,
  );
}

const RELOAD_KEY = "pf_chunk_reload_at";

/**
 * Recarga una sola vez para traer la versión nueva. Si ya se recargó hace menos de un
 * minuto devuelve false (el problema es otro y hay que mostrarlo, no recargar en bucle).
 */
export function reloadOnceForNewVersion(now = Date.now(), reload: () => void = () => window.location.reload()): boolean {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_KEY) ?? 0);
    if (now - last < 60_000) return false;
    sessionStorage.setItem(RELOAD_KEY, String(now));
  } catch {
    return false;
  }
  reload();
  return true;
}
