import { RefreshCw } from "lucide-react";
import { useEffect, useRef } from "react";
import { useLocation } from "react-router-dom";
import { useRegisterSW } from "virtual:pwa-register/react";
import { isBusyPath } from "../lib/updatePolicy";

/** Cada cuánto se busca una versión nueva con la app abierta (la de Windows queda abierta todo el día). */
const CHECK_EVERY_MS = Number(import.meta.env.VITE_SW_CHECK_MS) || 15 * 60 * 1000;

/**
 * Aplica las versiones nuevas de la app. Antes la copia sin conexión seguía mostrando
 * la versión vieja hasta cerrar y abrir la app (en Windows podían pasar días).
 */
export function AppUpdater() {
  const { pathname } = useLocation();
  const registration = useRef<ServiceWorkerRegistration | null>(null);
  const {
    needRefresh: [needRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_url, reg) {
      registration.current = reg ?? null;
    },
  });

  // Buscar versión nueva cada 15 minutos y al volver a la ventana.
  useEffect(() => {
    const check = () => {
      if (navigator.onLine) void registration.current?.update().catch(() => undefined);
    };
    const timer = window.setInterval(check, CHECK_EVERY_MS);
    const onVisible = () => document.visibilityState === "visible" && check();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  // Fuera de una venta o caja: se actualiza sola, sin preguntar.
  useEffect(() => {
    if (needRefresh && !isBusyPath(pathname)) void updateServiceWorker(true);
  }, [needRefresh, pathname, updateServiceWorker]);

  if (!needRefresh || !isBusyPath(pathname)) return null;
  return (
    <div
      role="status"
      className="fixed bottom-4 left-1/2 z-50 flex -translate-x-1/2 items-center gap-3 rounded-full border border-pf-border bg-pf-surface-elevated px-4 py-2 text-sm text-pf-text shadow-lg print:hidden"
    >
      <span>Hay una versión nueva de MultiPOS. Se aplicará al salir de esta pantalla.</span>
      <button
        type="button"
        onClick={() => void updateServiceWorker(true)}
        className="inline-flex items-center gap-1.5 rounded-full bg-pf-primary px-3 py-1 font-semibold text-white hover:bg-pf-primary-hover"
      >
        <RefreshCw className="size-3.5" aria-hidden />
        Actualizar ahora
      </button>
    </div>
  );
}
