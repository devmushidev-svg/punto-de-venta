import { LogIn } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../auth/AuthContext";
import { AppAmbient } from "../components/AppAmbient";
import { BrandLogo } from "../components/BrandLogo";
import { Button, Card, Field, Input } from "../components/ui";

const ORG_CODE_KEY = "pf_org_code";

export function LoginPage() {
  const { login, token, loading } = useAuth();
  const navigate = useNavigate();
  // La landing envía ?empresa=<código> al terminar el alta; luego se recuerda en el equipo.
  const [orgCode, setOrgCode] = useState(
    () => new URLSearchParams(window.location.search).get("empresa") ?? localStorage.getItem(ORG_CODE_KEY) ?? "",
  );
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [error, setError] = useState(() => {
    // Aviso que deja el cliente al cerrar la sesión de una empresa vencida.
    const notice = sessionStorage.getItem("pf_login_notice") ?? "";
    sessionStorage.removeItem("pf_login_notice");
    return notice;
  });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!loading && token) navigate("/", { replace: true });
  }, [loading, token, navigate]);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    const code = orgCode.trim().toLowerCase();
    if (!code) {
      setError("Escriba el código de su empresa para continuar.");
      return;
    }
    setError("");
    setBusy(true);
    try {
      await login({
        organizationSlug: code,
        username: username.trim(),
        password,
      });
      localStorage.setItem(ORG_CODE_KEY, code);
      navigate("/", { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error al iniciar sesión");
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-pf-surface text-pf-muted">
        Cargando…
      </div>
    );
  }

  return (
    <div className="relative isolate overflow-hidden min-h-screen min-h-dvh bg-pf-surface px-4 py-8 pb-[max(2rem,env(safe-area-inset-bottom))] pt-[max(1.5rem,env(safe-area-inset-top))]">
      <AppAmbient className="opacity-70" />
      <header className="relative z-10 mx-auto flex w-full max-w-5xl items-center justify-between">
        <BrandLogo size={36} title="MultiPOS" />
        <Link to="/ayuda-publica" className="text-sm font-medium text-pf-text-secondary hover:text-pf-primary-hover">Ayuda</Link>
      </header>
      <main className="relative z-10 mx-auto flex min-h-[calc(100dvh-6rem)] w-full max-w-5xl items-center justify-center py-8">
      <div className="w-full max-w-md">
        <div className="mb-6">
          <h1 className="text-2xl font-semibold tracking-tight text-pf-text">Iniciar sesión</h1>
          <p className="mt-1 text-sm leading-6 text-pf-text-tertiary">Acceda a su empresa para continuar con ventas, inventario y caja.</p>
        </div>
      <Card className="pf-login-card p-6 sm:p-7">
        <form onSubmit={onSubmit} className="space-y-4">
          <Field label="Código de empresa">
            <Input
              autoComplete="organization"
              autoCapitalize="none"
              spellCheck={false}
              value={orgCode}
              onChange={(e) => setOrgCode(e.target.value)}
              placeholder="Ej. mi-negocio"
              required
            />
          </Field>
          <Field label="Usuario">
            <Input
              autoComplete="username"
              autoFocus
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="Ej. ADMIN"
              required
            />
          </Field>
          <Field label="Contraseña">
            <div className="relative">
              <Input
                type={showPw ? "text" : "password"}
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="pr-24"
                required
              />
              <button
                type="button"
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md px-2.5 py-1 text-xs font-semibold text-pf-primary-hover hover:bg-pf-primary-soft"
                onClick={() => setShowPw((v) => !v)}
              >
                {showPw ? "Ocultar" : "Mostrar"}
              </button>
            </div>
          </Field>
          {error ? (
            <p role="alert" className="rounded-lg border border-pf-danger/35 bg-pf-danger-soft px-3 py-2 text-sm font-medium text-pf-danger">
              {error}
            </p>
          ) : null}
          <Button type="submit" className="w-full" disabled={busy || !orgCode.trim()}>
            <LogIn className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
            {busy ? "Entrando…" : "Iniciar sesión"}
          </Button>
        </form>
      </Card>
      </div>
      </main>
    </div>
  );
}
