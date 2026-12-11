import { useEffect, useRef, useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { useAuth } from "../auth/AuthContext";
import { BrandLockup } from "../components/BrandLogo";
import { Button } from "../components/ui";
import { rememberCompany } from "../lib/companyAccess";

/** La llave de un solo uso llega en el fragmento (#t=…): no viaja al servidor ni queda en registros. */
function takeSetupToken(): string {
  const params = new URLSearchParams(window.location.hash.replace(/^#/, ""));
  const t = params.get("t") ?? "";
  if (t) window.history.replaceState(null, "", window.location.pathname);
  return t;
}

/**
 * Llegada desde el alta en la página de ventas: cambia la llave de un solo uso por la sesión y
 * abre el sistema, donde el asistente de inicio aparece solo (negocio, caja, usuarios y descarga).
 */
export function WelcomePage() {
  const { token, loading, loginWithSetupToken, logout } = useAuth();
  const navigate = useNavigate();
  const [setupToken] = useState(takeSetupToken);
  const [error, setError] = useState("");
  const started = useRef(false);

  useEffect(() => {
    if (!setupToken || started.current) return;
    started.current = true;
    // Aunque hubiera otra sesión abierta en este equipo, entra la empresa recién creada.
    if (token) logout();
    loginWithSetupToken(setupToken)
      .then((org) => {
        rememberCompany(org.slug);
        navigate("/", { replace: true });
      })
      .catch((e) => setError(e instanceof Error ? e.message : "No se pudo entrar."));
  }, [setupToken, token, logout, loginWithSetupToken, navigate]);

  if (!setupToken && !loading) return <Navigate to={token ? "/" : "/login"} replace />;

  return (
    <div className="relative flex min-h-dvh flex-col overflow-hidden bg-pf-surface text-pf-text">
      <div className="pf-dashboard-ambient" aria-hidden>
        <span className="pf-dashboard-ambient-orb pf-dashboard-ambient-orb-primary" />
        <span className="pf-dashboard-ambient-orb pf-dashboard-ambient-orb-mint" />
        <span className="pf-dashboard-ambient-orb pf-dashboard-ambient-orb-sky" />
      </div>
      <main className="relative z-10 flex flex-1 flex-col items-center justify-center gap-5 px-4">
        <BrandLockup size={44} showTagline />
        {error ? (
          <div className="pf-welcome-card max-w-sm rounded-2xl border border-pf-border bg-pf-surface-elevated p-6 text-center shadow-xl">
            <p className="text-sm text-pf-text">{error}</p>
            <Button type="button" className="mt-4" onClick={() => navigate("/login", { replace: true })}>
              Ir a la entrada
            </Button>
          </div>
        ) : (
          <p className="flex items-center gap-3 text-sm text-pf-muted">
            <span className="pf-welcome-spinner" aria-hidden />
            Preparando su empresa…
          </p>
        )}
      </main>
    </div>
  );
}
