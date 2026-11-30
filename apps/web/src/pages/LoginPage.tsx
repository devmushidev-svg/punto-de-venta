import { LogIn } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { apiFetch } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { BrandLogo } from "../components/BrandLogo";
import { Button, Card, Field, Input } from "../components/ui";

type OrgRow = { id: string; slug: string; name: string };

export function LoginPage() {
  const { login, token, loading } = useAuth();
  const navigate = useNavigate();
  const [orgs, setOrgs] = useState<OrgRow[]>([]);
  const [orgsLoading, setOrgsLoading] = useState(true);
  const [orgsError, setOrgsError] = useState("");
  const [orgId, setOrgId] = useState("");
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

  useEffect(() => {
    let active = true;
    apiFetch<OrgRow[]>("/auth/organizations")
      .then((list) => {
        if (!active) return;
        setOrgs(list);
        // La landing envía ?empresa=<slug> al terminar el alta de prueba.
        const wanted = new URLSearchParams(window.location.search).get("empresa");
        const preset = list.length === 1 ? list[0] : list.find((o) => o.slug === wanted);
        if (preset) setOrgId(preset.id);
        if (list.length === 0) setOrgsError("El sistema todavía no tiene empresas configuradas.");
      })
      .catch(() => {
        if (active) setOrgsError("No se pudo conectar con el servidor. Compruebe la conexión e inténtelo de nuevo.");
      })
      .finally(() => {
        if (active) setOrgsLoading(false);
      });
    return () => { active = false; };
  }, []);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!orgId) {
      setError(orgsError || "Seleccione una empresa para continuar.");
      return;
    }
    setError("");
    setBusy(true);
    try {
      await login({
        organizationId: orgId,
        username: username.trim(),
        password,
      });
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
    <div className="min-h-screen min-h-dvh bg-pf-surface px-4 py-8 pb-[max(2rem,env(safe-area-inset-bottom))] pt-[max(1.5rem,env(safe-area-inset-top))]">
      <header className="mx-auto flex w-full max-w-5xl items-center justify-between">
        <BrandLogo size={36} title="MultiPOS" />
        <Link to="/ayuda-publica" className="text-sm font-medium text-pf-text-secondary hover:text-pf-primary-hover">Ayuda</Link>
      </header>
      <main className="mx-auto flex min-h-[calc(100dvh-6rem)] w-full max-w-5xl items-center justify-center py-8">
      <div className="w-full max-w-md">
        <div className="mb-6">
          <h1 className="text-2xl font-semibold tracking-tight text-pf-text">Iniciar sesión</h1>
          <p className="mt-1 text-sm leading-6 text-pf-text-tertiary">Acceda a su empresa para continuar con ventas, inventario y caja.</p>
        </div>
      <Card className="pf-login-card p-6 sm:p-7">
        <form onSubmit={onSubmit} className="space-y-4">
          <Field label="Empresa">
            <select
              className="w-full min-h-11 rounded-[var(--radius-pf)] border border-pf-border bg-white px-3 py-2 text-pf-text focus:border-pf-primary focus:ring-2 focus:ring-pf-primary/25 focus:outline-none disabled:cursor-not-allowed disabled:bg-pf-surface-muted"
              value={orgId}
              onChange={(e) => setOrgId(e.target.value)}
              required
              disabled={orgsLoading || orgs.length === 0}
            >
              {orgs.length === 0 ? (
                <option value="">{orgsLoading ? "Cargando empresas…" : orgsError ? "Empresas no disponibles" : "Sin empresas configuradas"}</option>
              ) : (
                <>
                  <option value="">Seleccione empresa…</option>
                  {orgs.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </>
              )}
            </select>
          </Field>
          {orgsError ? <p className="rounded-lg border border-pf-warning/30 bg-pf-warning-soft px-3 py-2 text-sm text-pf-text-secondary" role="status">{orgsError}</p> : null}
          <Field label="Usuario">
            <Input
              autoComplete="username"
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
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md px-2 py-1 text-xs font-medium text-pf-primary-hover hover:bg-pf-primary-soft"
                onClick={() => setShowPw((v) => !v)}
              >
                {showPw ? "Ocultar" : "Mostrar"}
              </button>
            </div>
          </Field>
          {error ? <p className="text-sm text-pf-danger">{error}</p> : null}
          <Button type="submit" className="w-full" disabled={busy || orgsLoading || !orgId}>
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
