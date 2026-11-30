import { useCallback, useEffect, useMemo, useState } from "react";
import { RefreshCw, WifiOff } from "lucide-react";
import {
  OUTBOX_EVENT,
  drainOutbox,
  outboxStatus,
  startOfflineSync,
} from "../lib/offlineSales";
import { useAuth } from "../auth/AuthContext";

/** Indicador de estado offline: muestra sin-conexión, ventas pendientes y rechazadas. Arranca el reenvío automático. */
export function OfflineBadge() {
  const { token, user, organization } = useAuth();
  const userId = user?.id;
  const organizationId = organization?.id;
  const session = useMemo(
    () => token && userId && organizationId ? { token, userId, organizationId } : null,
    [token, userId, organizationId],
  );
  const [online, setOnline] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine));
  const [{ pending, failed, unassigned }, setStatus] = useState({ pending: 0, failed: 0, unassigned: 0 });

  const refresh = useCallback(() => {
    if (session) void outboxStatus(session).then(setStatus).catch(() => {});
  }, [session]);

  useEffect(() => {
    if (!session) return;
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    window.addEventListener(OUTBOX_EVENT, refresh);
    refresh();
    const stop = startOfflineSync(session);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener(OUTBOX_EVENT, refresh);
      stop();
    };
  }, [refresh, session]);

  if (!session || (online && pending === 0 && failed === 0 && unassigned === 0)) return null;

  const tone = failed || unassigned
    ? "border-pf-danger-soft bg-pf-danger-soft text-pf-danger"
    : !online
      ? "border-pf-warning-soft bg-pf-warning-soft text-pf-warning"
      : "border-pf-info-soft bg-pf-info-soft text-pf-info";

  const label = !online ? "Sin conexión" : failed ? `${failed} rechazada(s)` :
    pending ? `Enviando ${pending}…` : `${unassigned} venta(s) por revisar`;
  const title = failed
    ? `${failed} venta(s) offline rechazadas por el servidor; requieren revisión`
    : !online
      ? "Sin conexión: las ventas se guardan y se enviarán al reconectar"
      : pending ? `${pending} venta(s) pendientes de enviar`
        : "Hay ventas de una versión anterior sin un vendedor identificado. Requieren revisión manual.";

  return (
    <span className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-xs font-semibold ${tone}`} title={title}>
      <WifiOff className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
      <span>{label}</span>
      {!online && pending > 0 ? <span className="opacity-80">· {pending}</span> : null}
      {online && pending > 0 ? (
        <button
          type="button"
          onClick={() => drainOutbox(session).then(refresh).catch(() => {})}
          title="Reintentar envío ahora"
          className="ml-0.5 inline-flex"
        >
          <RefreshCw className="h-3 w-3" strokeWidth={2} aria-hidden />
        </button>
      ) : null}
    </span>
  );
}
