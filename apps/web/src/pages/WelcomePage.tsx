import { ArrowLeft, ArrowRight, Building2, Check, Download, Plus, Trash2, Users } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { apiFetch } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { BrandLockup } from "../components/BrandLogo";
import { Button, Field, Input } from "../components/ui";
import { WINDOWS_APP_URL } from "../lib/companyAccess";
import { getDesktop } from "../lib/desktop";

type Cashier = { key: number; displayName: string; username: string; password: string };

const STEPS = [
  { title: "Su negocio", icon: Building2 },
  { title: "Usuarios", icon: Users },
  { title: "Descargar", icon: Download },
] as const;

/** La llave de un solo uso llega en el fragmento (#t=…): no viaja al servidor ni queda en registros. */
function takeSetupToken(): string {
  const params = new URLSearchParams(window.location.hash.replace(/^#/, ""));
  const t = params.get("t") ?? "";
  if (t) window.history.replaceState(null, "", window.location.pathname);
  return t;
}

/**
 * Bienvenida de una empresa recién creada: datos del negocio, usuarios (el administrador
 * por defecto y los cajeros) y la descarga del programa. Se llega directo desde el alta.
 */
export function WelcomePage() {
  const { token, user, organization, loading, loginWithSetupToken, logout, refreshMe } = useAuth();
  const navigate = useNavigate();
  const [setupToken] = useState(takeSetupToken);
  const [entering, setEntering] = useState(Boolean(setupToken));
  const [enterError, setEnterError] = useState("");
  const started = useRef(false);

  const [step, setStep] = useState(0);
  const [direction, setDirection] = useState<1 | -1>(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const [business, setBusiness] = useState({ name: "", taxId: "", phone: "", address: "", city: "" });
  const [adminName, setAdminName] = useState("");
  const [adminPassword, setAdminPassword] = useState("");
  const [cashiers, setCashiers] = useState<Cashier[]>([]);
  const nextKey = useRef(1);

  // Entrada directa: la llave se cambia por una sesión (aunque hubiera otra abierta en este equipo).
  useEffect(() => {
    if (!setupToken || started.current) return;
    started.current = true;
    if (token) logout();
    loginWithSetupToken(setupToken)
      .catch((e) => setEnterError(e instanceof Error ? e.message : "No se pudo entrar."))
      .finally(() => setEntering(false));
  }, [setupToken, token, logout, loginWithSetupToken]);

  useEffect(() => {
    if (!token || entering) return;
    apiFetch<{ name?: string; taxId?: string | null; phone?: string | null; address?: string | null; city?: string | null }>(
      "/api/organizations/current",
      { token },
    )
      .then((o) =>
        setBusiness({ name: o.name ?? "", taxId: o.taxId ?? "", phone: o.phone ?? "", address: o.address ?? "", city: o.city ?? "" }),
      )
      .catch(() => undefined);
  }, [token, entering]);

  useEffect(() => {
    if (user && !adminName) setAdminName(user.displayName === "Administrador" ? "" : user.displayName);
  }, [user, adminName]);

  if (enterError) {
    return (
      <Shell>
        <h1 className="text-2xl font-semibold">No se pudo entrar</h1>
        <p className="mt-2 text-sm text-pf-text-tertiary">{enterError}</p>
        <Button type="button" className="mt-6" onClick={() => navigate("/login", { replace: true })}>
          Ir a la entrada
        </Button>
      </Shell>
    );
  }
  if (loading || entering) {
    return (
      <Shell>
        <div className="flex items-center gap-3 text-sm text-pf-muted">
          <span className="pf-welcome-spinner" aria-hidden />
          Preparando su empresa…
        </div>
      </Shell>
    );
  }
  if (!token) return <Navigate to="/login" replace />;
  if (user && user.role !== "admin") return <Navigate to="/" replace />;

  function go(to: number) {
    setError("");
    setDirection(to > step ? 1 : -1);
    setStep(to);
  }

  async function saveBusiness() {
    if (!business.name.trim()) {
      setError("Escriba el nombre del negocio.");
      return;
    }
    setBusy(true);
    try {
      await apiFetch("/api/organizations/current", {
        method: "PATCH",
        token,
        body: JSON.stringify({
          name: business.name.trim(),
          taxId: business.taxId.trim(),
          phone: business.phone.trim(),
          address: business.address.trim(),
          city: business.city.trim(),
        }),
      });
      await refreshMe().catch(() => undefined);
      go(1);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudieron guardar los datos.");
    } finally {
      setBusy(false);
    }
  }

  async function saveUsers() {
    if (adminPassword && adminPassword.length < 6) {
      setError("La contraseña del administrador debe tener al menos 6 caracteres.");
      return;
    }
    const pending = cashiers.filter((c) => c.displayName.trim() || c.username.trim() || c.password);
    for (const c of pending) {
      if (!c.displayName.trim() || !c.username.trim() || c.password.length < 6) {
        setError("Cada cajero necesita nombre, usuario y una contraseña de al menos 6 caracteres.");
        return;
      }
    }
    setBusy(true);
    try {
      if (user && (adminPassword || (adminName.trim() && adminName.trim() !== user.displayName))) {
        await apiFetch(`/api/users/${user.id}`, {
          method: "PATCH",
          token,
          body: JSON.stringify({
            ...(adminName.trim() ? { displayName: adminName.trim() } : {}),
            ...(adminPassword ? { password: adminPassword } : {}),
          }),
        });
      }
      for (const c of pending) {
        await apiFetch("/api/users", {
          method: "POST",
          token,
          body: JSON.stringify({ displayName: c.displayName.trim(), username: c.username.trim(), password: c.password, role: "cajero" }),
        });
        setCashiers((list) => list.filter((x) => x.key !== c.key));
      }
      setAdminPassword("");
      await refreshMe().catch(() => undefined); // el nombre nuevo sale ya en la barra de arriba
      go(2);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudieron guardar los usuarios.");
    } finally {
      setBusy(false);
    }
  }

  async function finish() {
    setBusy(true);
    try {
      await apiFetch("/api/onboarding/complete", { method: "POST", token });
    } catch {
      /* Si falla, el asistente vuelve a salir la próxima vez; no bloquea el trabajo. */
    }
    navigate("/", { replace: true });
  }

  const inDesktop = Boolean(getDesktop());

  return (
    <Shell>
      <ol className="mb-7 flex items-center gap-2" aria-label="Pasos">
        {STEPS.map((s, i) => {
          const Icon = i < step ? Check : s.icon;
          return (
            <li key={s.title} className="flex flex-1 items-center gap-2">
              <span
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-all duration-500 ${
                  i <= step ? "bg-pf-primary text-[color:var(--pf-primary-foreground)] scale-100" : "bg-pf-surface text-pf-muted scale-90"
                }`}
                aria-current={i === step ? "step" : undefined}
              >
                <Icon className="h-4 w-4" strokeWidth={2} aria-hidden />
              </span>
              <span className={`hidden text-sm font-semibold sm:block ${i === step ? "text-pf-text" : "text-pf-muted"}`}>{s.title}</span>
              {i < STEPS.length - 1 ? (
                <span className="relative mx-1 h-1 flex-1 overflow-hidden rounded-full bg-pf-surface">
                  <span
                    className="absolute inset-y-0 left-0 rounded-full bg-pf-primary transition-[width] duration-700 ease-out"
                    style={{ width: i < step ? "100%" : "0%" }}
                  />
                </span>
              ) : null}
            </li>
          );
        })}
      </ol>

      <div key={step} className={direction === 1 ? "pf-welcome-step-next" : "pf-welcome-step-back"}>
        {step === 0 ? (
          <div className="space-y-4">
            <div>
              <h1 className="text-2xl font-semibold tracking-tight">¡Bienvenido a MultiPOS!</h1>
              <p className="mt-1 text-sm text-pf-text-tertiary">
                Empecemos con los datos de {organization?.name ?? "su negocio"}. Salen en las facturas y tickets.
              </p>
            </div>
            <Field label="Nombre del negocio">
              <Input autoFocus maxLength={100} value={business.name} onChange={(e) => setBusiness({ ...business, name: e.target.value })} />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="RTN (opcional)">
                <Input inputMode="numeric" maxLength={20} value={business.taxId} onChange={(e) => setBusiness({ ...business, taxId: e.target.value })} />
              </Field>
              <Field label="Teléfono (opcional)">
                <Input inputMode="tel" maxLength={30} value={business.phone} onChange={(e) => setBusiness({ ...business, phone: e.target.value })} />
              </Field>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Dirección (opcional)">
                <Input maxLength={200} value={business.address} onChange={(e) => setBusiness({ ...business, address: e.target.value })} />
              </Field>
              <Field label="Ciudad (opcional)">
                <Input maxLength={80} value={business.city} onChange={(e) => setBusiness({ ...business, city: e.target.value })} />
              </Field>
            </div>
          </div>
        ) : null}

        {step === 1 ? (
          <div className="space-y-4">
            <div>
              <h1 className="text-2xl font-semibold tracking-tight">¿Quién va a usar el sistema?</h1>
              <p className="mt-1 text-sm text-pf-text-tertiary">
                El administrador ya está creado. Agregue a sus cajeros: cada uno entra con su usuario y contraseña.
              </p>
            </div>
            <div className="rounded-xl border border-pf-border bg-pf-surface p-4">
              <p className="text-xs font-semibold uppercase text-pf-muted">Administrador</p>
              <p className="mt-1 font-mono text-sm font-semibold">Usuario: {user?.username}</p>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <Field label="Su nombre">
                  <Input autoFocus maxLength={100} value={adminName} onChange={(e) => setAdminName(e.target.value)} placeholder="Ej. María López" />
                </Field>
                <Field label="Contraseña del administrador">
                  <Input
                    type="password"
                    autoComplete="new-password"
                    value={adminPassword}
                    onChange={(e) => setAdminPassword(e.target.value)}
                    placeholder="Vacío = la misma del registro"
                  />
                </Field>
              </div>
            </div>
            {cashiers.map((c, idx) => (
              <div key={c.key} className="pf-welcome-pop rounded-xl border border-pf-border p-4">
                <div className="mb-2 flex items-center justify-between">
                  <p className="text-xs font-semibold uppercase text-pf-muted">Cajero {idx + 1}</p>
                  <button
                    type="button"
                    onClick={() => setCashiers((list) => list.filter((x) => x.key !== c.key))}
                    className="rounded-lg p-1.5 text-pf-muted hover:bg-pf-danger-soft hover:text-pf-danger"
                    aria-label={`Quitar cajero ${idx + 1}`}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden />
                  </button>
                </div>
                <div className="grid gap-3 sm:grid-cols-3">
                  <Field label="Nombre">
                    <Input maxLength={100} value={c.displayName} onChange={(e) => setCashiers((l) => l.map((x) => (x.key === c.key ? { ...x, displayName: e.target.value } : x)))} />
                  </Field>
                  <Field label="Usuario">
                    <Input autoCapitalize="none" spellCheck={false} maxLength={64} value={c.username} onChange={(e) => setCashiers((l) => l.map((x) => (x.key === c.key ? { ...x, username: e.target.value } : x)))} />
                  </Field>
                  <Field label="Contraseña">
                    <Input type="password" autoComplete="new-password" value={c.password} onChange={(e) => setCashiers((l) => l.map((x) => (x.key === c.key ? { ...x, password: e.target.value } : x)))} />
                  </Field>
                </div>
              </div>
            ))}
            <Button
              type="button"
              variant="secondary"
              onClick={() => setCashiers((l) => [...l, { key: nextKey.current++, displayName: "", username: "", password: "" }])}
            >
              <Plus className="h-4 w-4" aria-hidden />
              Agregar cajero
            </Button>
          </div>
        ) : null}

        {step === 2 ? (
          <div className="space-y-4 text-center">
            <span className="pf-welcome-pop mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-pf-success-soft text-pf-success">
              <Check className="h-8 w-8" strokeWidth={2.5} aria-hidden />
            </span>
            <h1 className="text-2xl font-semibold tracking-tight">¡Todo listo!</h1>
            {inDesktop ? (
              <p className="text-sm text-pf-text-tertiary">Ya está usando MultiPOS para Windows. Puede empezar a vender.</p>
            ) : (
              <>
                <p className="mx-auto max-w-md text-sm text-pf-text-tertiary">
                  Descargue MultiPOS para Windows en las computadoras de su negocio. Al abrirlo, entre con su correo (o usuario) y
                  contraseña: sus datos ya están en línea, no hay que copiar nada.
                </p>
                <a
                  href={WINDOWS_APP_URL}
                  download
                  className="mx-auto inline-flex min-h-11 items-center gap-2 rounded-[var(--radius-pf)] bg-pf-primary px-5 text-sm font-semibold text-[color:var(--pf-primary-foreground)] hover:bg-pf-primary-hover"
                >
                  <Download className="h-4 w-4" aria-hidden />
                  Descargar MultiPOS para Windows
                </a>
              </>
            )}
          </div>
        ) : null}
      </div>

      {error ? (
        <p role="alert" className="mt-4 rounded-xl border border-pf-danger/35 bg-pf-danger-soft px-3.5 py-2.5 text-sm font-medium text-pf-danger">
          {error}
        </p>
      ) : null}

      <div className="mt-7 flex items-center justify-between gap-3">
        {step > 0 ? (
          <Button type="button" variant="ghost" onClick={() => go(step - 1)} disabled={busy}>
            <ArrowLeft className="h-4 w-4" aria-hidden />
            Atrás
          </Button>
        ) : (
          <span />
        )}
        {step === 0 ? (
          <Button type="button" onClick={() => void saveBusiness()} disabled={busy}>
            {busy ? "Guardando…" : "Siguiente"}
            <ArrowRight className="h-4 w-4" aria-hidden />
          </Button>
        ) : step === 1 ? (
          <Button type="button" onClick={() => void saveUsers()} disabled={busy}>
            {busy ? "Guardando…" : "Siguiente"}
            <ArrowRight className="h-4 w-4" aria-hidden />
          </Button>
        ) : (
          <Button type="button" onClick={() => void finish()} disabled={busy}>
            Empezar a vender
            <ArrowRight className="h-4 w-4" aria-hidden />
          </Button>
        )}
      </div>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative flex min-h-dvh flex-col overflow-hidden bg-pf-surface text-pf-text">
      <div className="pf-dashboard-ambient" aria-hidden>
        <span className="pf-dashboard-ambient-orb pf-dashboard-ambient-orb-primary" />
        <span className="pf-dashboard-ambient-orb pf-dashboard-ambient-orb-mint" />
        <span className="pf-dashboard-ambient-orb pf-dashboard-ambient-orb-sky" />
      </div>
      <header className="relative z-10 border-b border-pf-border bg-pf-surface-elevated/80 pt-[env(safe-area-inset-top)] backdrop-blur">
        <div className="mx-auto flex h-14 w-full max-w-3xl items-center px-4 sm:px-6">
          <BrandLockup size={30} showTagline />
        </div>
      </header>
      <main className="relative z-10 flex flex-1 items-start justify-center px-4 py-8 sm:items-center">
        <section className="pf-welcome-card w-full max-w-2xl rounded-2xl border border-pf-border bg-pf-surface-elevated p-6 shadow-xl sm:p-8">
          {children}
        </section>
      </main>
    </div>
  );
}
