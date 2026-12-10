import { Component, type ErrorInfo, type ReactNode } from "react";
import { isChunkLoadError, reloadOnceForNewVersion, reportToMonitoring } from "../lib/errorMonitoring";

type Props = { children: ReactNode };
type State = { error: Error | null };

/**
 * Red de seguridad: si una pantalla falla al dibujarse, en vez de dejar la app en blanco
 * muestra un aviso con salida, y manda el error a Sentry (sin esto, React lo atrapa y
 * Sentry nunca se entera).
 * Si lo que falló es bajar una parte de la app porque se publicó una versión nueva,
 * recarga sola una vez.
 */
export class AppErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    if (isChunkLoadError(error) && reloadOnceForNewVersion()) return;
    reportToMonitoring(error, { origen: "pantalla", ruta: window.location.pathname });
    console.error("[app] error al mostrar la pantalla", error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    const newVersion = isChunkLoadError(this.state.error);
    return (
      <div className="flex min-h-dvh items-center justify-center bg-pf-surface px-4 text-pf-text">
        <div role="alert" className="w-full max-w-md rounded-2xl border border-pf-border bg-pf-surface-elevated p-6">
          <h1 className="text-xl font-semibold">
            {newVersion ? "Hay una versión nueva de la app" : "Algo salió mal en esta pantalla"}
          </h1>
          <p className="mt-2 text-sm text-pf-text-secondary">
            {newVersion
              ? "Recargue la página para usarla. No se pierde nada de lo que ya se guardó."
              : "Lo que ya se guardó no se perdió. El error se envió para corregirlo. Recargue la página o vuelva al inicio."}
          </p>
          <div className="mt-5 flex flex-wrap gap-3">
            <button
              type="button"
              className="min-h-11 rounded-xl bg-pf-primary px-4 text-sm font-semibold text-white hover:opacity-90"
              onClick={() => window.location.reload()}
            >
              Recargar página
            </button>
            <button
              type="button"
              className="min-h-11 rounded-xl border border-pf-border px-4 text-sm font-semibold hover:bg-pf-surface"
              onClick={() => window.location.assign("/")}
            >
              Ir al inicio
            </button>
          </div>
        </div>
      </div>
    );
  }
}
