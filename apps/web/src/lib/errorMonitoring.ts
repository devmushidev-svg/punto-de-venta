/**
 * Monitoreo de errores del navegador con Sentry.
 *
 * Solo se activa si existe VITE_SENTRY_DSN (variable de entorno de Vercel). Sin ella no
 * se descarga nada: el paquete se carga con import() dinámico, así no pesa en la app.
 * No se envían grabaciones de pantalla ni datos personales (el SDK no los incluye por defecto).
 */
export function startErrorMonitoring(): void {
  const dsn = import.meta.env.VITE_SENTRY_DSN as string | undefined;
  if (!dsn) return;
  void import("@sentry/react")
    .then((Sentry) => {
      Sentry.init({
        dsn,
        environment: import.meta.env.MODE,
        tracesSampleRate: 0,
      });
    })
    .catch(() => {
      /* Sin monitoreo no se rompe la app. */
    });
}
