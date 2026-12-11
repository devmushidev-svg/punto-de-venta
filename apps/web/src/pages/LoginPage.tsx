import { ArrowRight, Cloud, Eye, EyeOff, HardDrive, HelpCircle, Keyboard, UserRound, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { ApiError, getConnectionMode } from "../api/client";
import { RecoveryDialog, type RecoveryKind } from "../components/RecoveryDialog";
import { useAuth } from "../auth/AuthContext";
import { BrandLockup } from "../components/BrandLogo";
import { Button, Field, Input } from "../components/ui";
import {
  companyLogoSrc,
  fetchPublicCompany,
  forgetCompany,
  parseCompanyInput,
  rememberCompany,
  rememberedCompany,
  type PublicCompany,
} from "../lib/companyAccess";
import {
  operatorInitials,
  readRecentOperators,
  removeRecentOperator,
  roleDisplayLabel,
  type RecentOperator,
} from "../lib/recentOperators";

function formatStationDate(now: Date): string {
  const raw = now.toLocaleDateString("es-HN", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

function formatStationTime(now: Date): string {
  return now.toLocaleTimeString("es-HN", { hour: "2-digit", minute: "2-digit" });
}

export function LoginPage() {
  const { login, token, loading } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [operators, setOperators] = useState<RecentOperator[]>(() => readRecentOperators());
  // La landing envía ?empresa=<código> al terminar el alta; luego se recuerda en el equipo.
  const [orgCode, setOrgCode] = useState(
    () =>
      new URLSearchParams(window.location.search).get("empresa") ||
      rememberedCompany() ||
      readRecentOperators().find((op) => op.orgSlug)?.orgSlug ||
      "",
  );
  // Empresa reconocida: se muestra con su nombre y logo y la casilla del código se oculta.
  const [company, setCompany] = useState<PublicCompany | null>(null);
  const [checkingCompany, setCheckingCompany] = useState(false);
  // El enlace de la empresa ya no hace falta: la empresa sale del usuario y la contraseña.
  // La casilla solo aparece si la persona la pide o si su usuario está en varias empresas.
  const [askCompany, setAskCompany] = useState(() => Boolean(new URLSearchParams(window.location.search).get("empresa")));
  const [recovery, setRecovery] = useState<RecoveryKind | null>(null);
  const [username, setUsername] = useState(
    () => (location.state as { username?: string } | null)?.username ?? "",
  );
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [error, setError] = useState(() => {
    // Aviso que deja el cliente al cerrar la sesión de una empresa vencida.
    const notice = sessionStorage.getItem("pf_login_notice") ?? "";
    sessionStorage.removeItem("pf_login_notice");
    return notice;
  });
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const [online, setOnline] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine));

  const orgInputRef = useRef<HTMLInputElement>(null);
  const userInputRef = useRef<HTMLInputElement>(null);
  const pwInputRef = useRef<HTMLInputElement>(null);
  const connectionMode = getConnectionMode();

  useEffect(() => {
    if (!loading && token && !busy) navigate("/", { replace: true });
  }, [loading, token, busy, navigate]);

  // Al abrir la pantalla, si el equipo ya recuerda una empresa, se busca su nombre y logo.
  useEffect(() => {
    const slug = parseCompanyInput(orgCode);
    if (slug) void resolveCompany(slug, { quiet: true });
    // Solo al montar: después se resuelve al confirmar la casilla (Enter o al salir de ella).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 15_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  async function resolveCompany(slug: string, opts: { quiet?: boolean } = {}): Promise<PublicCompany | null> {
    setCheckingCompany(true);
    try {
      const found = await fetchPublicCompany(slug);
      setCompany(found);
      setOrgCode(found.slug);
      rememberCompany(found.slug);
      window.requestAnimationFrame(() => (username.trim() ? pwInputRef : userInputRef).current?.focus());
      return found;
    } catch (err) {
      setCompany(null);
      if (!opts.quiet) {
        setError(
          (err as { status?: number })?.status === 404
            ? "No encontramos esa empresa. Revise el enlace o pídaselo a su administrador."
            : "No se pudo comprobar la empresa. Revise su conexión.",
        );
      }
      return null;
    } finally {
      setCheckingCompany(false);
    }
  }

  function commitCompanyInput() {
    const slug = parseCompanyInput(orgCode);
    if (!orgCode.trim()) return;
    if (!slug) {
      setError("Ese enlace no es de MultiPOS. Pegue el enlace que le dio su administrador o escriba el código.");
      return;
    }
    if (company?.slug !== slug) void resolveCompany(slug);
  }

  function changeCompany() {
    setCompany(null);
    setOrgCode("");
    forgetCompany();
    window.requestAnimationFrame(() => orgInputRef.current?.focus());
  }

  const normalizedCode = parseCompanyInput(orgCode);
  const normalizedUser = username.trim().toLowerCase();

  function isOperatorSelected(op: RecentOperator): boolean {
    if (op.username.trim().toLowerCase() !== normalizedUser) return false;
    if (!op.orgSlug || !normalizedCode) return true;
    return op.orgSlug.toLowerCase() === normalizedCode;
  }

  function pickOperator(op: RecentOperator) {
    setError("");
    if (op.orgSlug && op.orgSlug !== company?.slug) {
      setOrgCode(op.orgSlug);
      void resolveCompany(op.orgSlug, { quiet: true });
    }
    setUsername(op.username);
    setPassword("");
    window.requestAnimationFrame(() => {
      if (!op.orgSlug && !orgCode.trim()) orgInputRef.current?.focus();
      else pwInputRef.current?.focus();
    });
  }

  function handleRemoveOperator(e: React.MouseEvent, op: RecentOperator) {
    e.stopPropagation();
    const wasSelected = isOperatorSelected(op);
    const next = removeRecentOperator(op.orgId, op.username);
    setOperators(next);
    if (wasSelected) {
      setUsername("");
      setPassword("");
      userInputRef.current?.focus();
    }
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    const code = parseCompanyInput(orgCode);
    if (orgCode.trim() && !code) {
      setError("Ese enlace no es de MultiPOS. Pegue el enlace que le dio su administrador o déjelo vacío.");
      orgInputRef.current?.focus();
      return;
    }
    if (!username.trim()) {
      userInputRef.current?.focus();
      return;
    }
    if (!password) {
      pwInputRef.current?.focus();
      return;
    }
    setError("");
    setBusy(true);
    try {
      const org = await login({
        organizationSlug: code || undefined,
        username: username.trim(),
        password,
      });
      rememberCompany(org.slug);
      navigate(org.onboardingPending ? "/bienvenida" : "/", { replace: true });
    } catch (err) {
      if (err instanceof ApiError && err.code === "ORGANIZATION_REQUIRED") {
        setAskCompany(true);
        window.requestAnimationFrame(() => orgInputRef.current?.focus());
      }
      setError(err instanceof Error ? err.message : "Error al iniciar sesión");
      pwInputRef.current?.focus();
      pwInputRef.current?.select();
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-pf-surface text-sm text-pf-muted">
        Cargando…
      </div>
    );
  }

  return (
    <div className="flex min-h-screen min-h-dvh flex-col bg-pf-surface text-pf-text">
      {/* Barra superior de estación */}
      <header className="border-b border-pf-border bg-pf-surface-elevated pt-[env(safe-area-inset-top)]">
        <div className="mx-auto flex h-14 w-full max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
          <BrandLockup size={30} showTagline />
          <div className="flex items-center gap-4 text-xs text-pf-muted">
            <span
              className="hidden items-center gap-1.5 font-medium text-pf-text-secondary sm:inline-flex"
              title={connectionMode === "cloud" ? "Conectado a servidor en la nube" : "Conectado a estación local"}
            >
              <span
                className={`h-2 w-2 rounded-full ${!online && connectionMode === "cloud" ? "bg-pf-warning" : "bg-pf-success"}`}
                aria-hidden
              />
              {connectionMode === "cloud" ? (
                <Cloud className="h-3.5 w-3.5 text-pf-muted" strokeWidth={1.75} aria-hidden />
              ) : (
                <HardDrive className="h-3.5 w-3.5 text-pf-muted" strokeWidth={1.75} aria-hidden />
              )}
              <span>
                {!online && connectionMode === "cloud"
                  ? "Sin internet"
                  : connectionMode === "cloud"
                    ? "Nube lista"
                    : "Estación local"}
              </span>
            </span>

            <span className="hidden text-pf-border-strong md:inline" aria-hidden>
              ·
            </span>
            <span className="hidden md:inline">{formatStationDate(now)}</span>
            <span className="font-mono font-semibold tabular-nums text-pf-text">{formatStationTime(now)}</span>

            <Link
              to="/ayuda-publica"
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-pf-text-secondary transition-colors hover:bg-pf-surface hover:text-pf-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--pf-primary)]"
            >
              <HelpCircle className="h-4 w-4 shrink-0 text-pf-muted" strokeWidth={1.75} aria-hidden />
              <span>Ayuda</span>
            </Link>
          </div>
        </div>
      </header>

      {/* Terminal de acceso */}
      <main className="flex flex-1 items-center justify-center px-4 py-6 pb-[max(2rem,env(safe-area-inset-bottom))] sm:px-6 sm:py-10">
        <div className="grid w-full max-w-4xl overflow-hidden rounded-2xl border border-pf-border bg-pf-surface-elevated shadow-[var(--pf-shadow-warm-xl)] md:grid-cols-[0.95fr_1.05fr]">
          {/* Panel izquierdo: Operadores recientes / Cambio rápido de turno */}
          <section
            aria-label="Cambio rápido de turno"
            className="flex flex-col justify-between gap-6 border-b border-pf-border-soft bg-pf-surface-soft p-6 sm:p-8 md:border-b-0 md:border-r"
          >
            <div>
              <p className="text-xs font-semibold text-pf-primary">Cambio rápido de turno</p>
              <h2 className="mt-1 text-lg font-semibold tracking-tight text-pf-text">Operadores recientes</h2>
              <p className="mt-1 text-xs leading-relaxed text-pf-muted">
                Elija un perfil guardado en este equipo para rellenar empresa y usuario y escribir solo su contraseña.
              </p>

              {operators.length > 0 ? (
                <ul className="mt-5 space-y-2.5" role="list">
                  {operators.map((op) => {
                    const key = `${op.orgId}::${op.username.trim().toLowerCase()}`;
                    const selected = isOperatorSelected(op);
                    return (
                      <li key={key} className="group relative">
                        <button
                          type="button"
                          onClick={() => pickOperator(op)}
                          className={`flex w-full items-center gap-3 rounded-xl border p-3 pr-10 text-left transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--pf-primary)] ${
                            selected
                              ? "border-pf-primary bg-pf-primary-soft/45"
                              : "border-pf-border-soft bg-pf-surface-elevated hover:border-pf-border-strong hover:bg-pf-surface"
                          }`}
                        >
                          <span
                            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-xs font-semibold ${
                              selected
                                ? "bg-pf-primary text-[color:var(--pf-primary-foreground)]"
                                : "bg-pf-primary-soft text-pf-primary-hover"
                            }`}
                          >
                            {operatorInitials(op.displayName, op.username)}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-semibold text-pf-text">{op.displayName}</span>
                            <span className="mt-0.5 block truncate font-mono text-xs text-pf-muted">
                              @{op.username} · {roleDisplayLabel(op.role)}
                              {op.orgName ? ` · ${op.orgName}` : ""}
                            </span>
                          </span>
                          <ArrowRight
                            className={`h-4 w-4 shrink-0 transition-colors ${
                              selected ? "text-pf-primary" : "text-pf-muted group-hover:text-pf-text"
                            }`}
                            strokeWidth={1.75}
                            aria-hidden
                          />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => handleRemoveOperator(e, op)}
                          title={`Quitar a ${op.displayName} de este equipo`}
                          aria-label={`Quitar operador ${op.displayName}`}
                          className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-lg text-pf-muted opacity-70 transition-colors hover:bg-pf-danger-soft hover:text-pf-danger hover:opacity-100 focus-visible:opacity-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[color:var(--pf-primary)]"
                        >
                          <X className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <div className="mt-5 space-y-3 rounded-xl border border-pf-border-soft bg-pf-surface-elevated p-4">
                  <div className="flex items-start gap-3">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-pf-surface text-pf-muted">
                      <UserRound className="h-4 w-4" strokeWidth={1.75} aria-hidden />
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-pf-text">Sin perfiles guardados todavía</p>
                      <p className="mt-1 text-xs leading-relaxed text-pf-muted">
                        Al iniciar sesión, su usuario quedará disponible aquí para cambiar de cajero en un toque.
                      </p>
                    </div>
                  </div>
                  <div className="border-t border-pf-border-soft pt-3">
                    <div className="flex items-center gap-2 text-xs text-pf-muted">
                      <Keyboard className="h-4 w-4 shrink-0 text-pf-muted" strokeWidth={1.75} aria-hidden />
                      <span>
                        Pulse{" "}
                        <kbd className="rounded border border-pf-border bg-pf-surface px-1.5 py-0.5 font-mono text-xs text-pf-text">
                          Enter
                        </kbd>{" "}
                        en Usuario para pasar a Contraseña y abrir el turno.
                      </span>
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="rounded-xl border border-pf-border-soft bg-pf-surface-elevated px-3.5 py-3 text-xs leading-relaxed text-pf-muted">
              Los perfiles recientes se guardan solo en este navegador. Nunca se almacena ninguna contraseña.
            </div>
          </section>

          {/* Panel derecho: Formulario de acceso */}
          <section aria-label="Formulario de inicio de sesión" className="flex flex-col justify-center p-6 sm:p-9">
            <div>
              <h1 className="text-2xl font-semibold tracking-tight text-pf-text">Abrir jornada</h1>
              <p className="mt-1 text-sm text-pf-text-tertiary">
                Escriba su usuario y contraseña para continuar
              </p>
            </div>

            <form onSubmit={onSubmit} className="mt-6 space-y-4">
              {company ? (
                <div className="flex items-center gap-3 rounded-xl border border-pf-border bg-pf-surface px-3 py-2.5">
                  {company.logoUrl ? (
                    <img src={companyLogoSrc(company.logoUrl)} alt="" className="h-10 w-10 shrink-0 rounded-lg object-contain" />
                  ) : (
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-pf-primary-soft text-base font-bold text-pf-primary">
                      {company.name.charAt(0).toUpperCase()}
                    </span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block text-xs text-pf-text-tertiary">Empresa</span>
                    <span className="block truncate text-sm font-semibold text-pf-text">{company.name}</span>
                  </span>
                  <button
                    type="button"
                    onClick={changeCompany}
                    className="shrink-0 rounded-lg px-2 py-1 text-xs font-semibold text-pf-primary-hover hover:bg-pf-primary-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-[color:var(--pf-primary)]"
                  >
                    Cambiar
                  </button>
                </div>
              ) : askCompany ? (
                <Field label="Enlace o código de su empresa (opcional)">
                  <Input
                    ref={orgInputRef}
                    autoComplete="organization"
                    autoCapitalize="none"
                    spellCheck={false}
                    autoFocus={!orgCode.trim()}
                    value={orgCode}
                    onChange={(e) => {
                      setOrgCode(e.target.value);
                      setError("");
                    }}
                    onBlur={commitCompanyInput}
                    onPaste={(e) => {
                      const pasted = e.clipboardData.getData("text");
                      const slug = parseCompanyInput(pasted);
                      if (slug) {
                        e.preventDefault();
                        setOrgCode(slug);
                        setError("");
                        void resolveCompany(slug);
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && orgCode.trim()) {
                        e.preventDefault();
                        commitCompanyInput();
                      }
                    }}
                    placeholder="Pegue aquí el enlace que le dio su administrador"
                  />
                  {checkingCompany ? <span className="mt-1 block text-xs text-pf-muted">Buscando la empresa…</span> : null}
                </Field>
              ) : null}

              <Field label="Usuario o correo">
                <Input
                  ref={userInputRef}
                  autoComplete="username"
                  autoFocus={!askCompany && !username}
                  value={username}
                  onChange={(e) => {
                    setUsername(e.target.value);
                    setError("");
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && username.trim() && !password) {
                      e.preventDefault();
                      pwInputRef.current?.focus();
                    } else if (e.key === "Escape" && username) {
                      e.preventDefault();
                      setUsername("");
                    }
                  }}
                  placeholder="Ej. admin o correo@negocio.com"
                  required
                />
              </Field>

              <Field label="Contraseña">
                <div className="relative">
                  <Input
                    ref={pwInputRef}
                    type={showPw ? "text" : "password"}
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      setError("");
                    }}
                    placeholder="Ingrese su contraseña"
                    className="pr-24"
                    required
                  />
                  <button
                    type="button"
                    aria-pressed={showPw}
                    className="absolute right-2 top-1/2 inline-flex -translate-y-1/2 items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-pf-primary-hover transition-colors hover:bg-pf-primary-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-[color:var(--pf-primary)]"
                    onClick={() => setShowPw((v) => !v)}
                  >
                    {showPw ? (
                      <EyeOff className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden />
                    ) : (
                      <Eye className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden />
                    )}
                    <span>{showPw ? "Ocultar" : "Mostrar"}</span>
                  </button>
                </div>
              </Field>

              {error ? (
                <p
                  role="alert"
                  className="rounded-xl border border-pf-danger/35 bg-pf-danger-soft px-3.5 py-2.5 text-sm font-medium text-pf-danger"
                >
                  {error}
                </p>
              ) : null}

              <Button type="submit" className="mt-2 min-h-11 w-full" disabled={busy}>
                <span>{busy ? "Entrando…" : "Abrir jornada"}</span>
                <ArrowRight className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden />
              </Button>

              <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 text-sm">
                {!company && !askCompany ? (
                  <button type="button" onClick={() => setAskCompany(true)} className="font-medium text-pf-primary-hover hover:underline">
                    Entrar con el enlace de la empresa
                  </button>
                ) : !company ? (
                  <button type="button" onClick={() => setRecovery("enlace")} className="font-medium text-pf-primary-hover hover:underline">
                    ¿No tiene el enlace de su empresa?
                  </button>
                ) : (
                  <span />
                )}
                <button type="button" onClick={() => setRecovery("clave")} className="font-medium text-pf-primary-hover hover:underline">
                  ¿Olvidó su contraseña?
                </button>
              </div>
            </form>
            <div className="mt-5 rounded-xl border border-pf-border-soft bg-pf-surface-elevated px-4 py-3 text-sm">
              <span className="text-pf-text-tertiary">¿Primera vez en MultiPOS? </span>
              <Link to="/crear-empresa" className="font-semibold text-pf-primary-hover hover:underline">
                Crear mi empresa
              </Link>
            </div>
            <RecoveryDialog kind={recovery} onClose={() => setRecovery(null)} onKindChange={setRecovery} />

            <div className="mt-5 flex items-center justify-between border-t border-pf-border-soft pt-4 text-xs text-pf-muted">
              <span>
                <kbd className="rounded border border-pf-border bg-pf-surface px-1.5 py-0.5 font-mono text-xs text-pf-text">
                  Enter
                </kbd>{" "}
                avanza y entra
              </span>
              <span className="font-mono">MultiPOS</span>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
