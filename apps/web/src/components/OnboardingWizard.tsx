import { ArrowLeft, ArrowRight, Check, Download, KeyRound, Monitor, Plus, Trash2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { apiFetch } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import {
  isOnboardingPending,
  ONBOARDING_VERSION,
  openOnboarding,
  OPEN_ONBOARDING_EVENT,
  parseOnboarding,
  shouldAutoOpenOnboarding,
} from "../lib/onboarding";
import { parsePosBehavior, type PosBehavior } from "../lib/posBehavior";
import { WINDOWS_APP_URL } from "../lib/companyAccess";
import { getDesktop } from "../lib/desktop";

/** Cajero nuevo en el paso de usuarios (se crea al pulsar Siguiente). */
type NewCashier = { key: number; displayName: string; username: string; password: string };

type Draft = {
  name: string;
  taxId: string;
  phone: string;
  address: string;
  barcodeFast: boolean;
  allowNegative: boolean;
  showStock: boolean;
  terms: string[];
};

type Loaded = {
  general: Record<string, unknown>;
  posBehavior: PosBehavior;
  org: { name: string; taxId: string; phone: string; address: string };
};

const STEP_IDS = ["bienvenida", "cuenta", "negocio", "vender", "inventario", "cobro", "usuarios", "descargar", "listo"] as const;
type StepId = (typeof STEP_IDS)[number];
/** Pasos con progreso (sin la bienvenida ni el cierre). */
const PROGRESS_STEPS = STEP_IDS.slice(1, -1);

const PAYMENT_OPTIONS = [
  { value: "TARJETA", label: "Tarjeta" },
  { value: "TRANSFERENCIA", label: "Transferencia" },
  { value: "DEPOSITO", label: "Depósito" },
  { value: "CHEQUE", label: "Cheque" },
  { value: "CREDITO", label: "Crédito (paga después)" },
] as const;

const SKIP_ROUTES = /\/(ticket|comprobante)$/;

/** Producto de ejemplo para las demostraciones (el precio ya incluye ISV, como en la caja). */
const DEMO_PRODUCT = { name: "Café molido 1 lb", price: 120 };

function draftFrom(loaded: Loaded): Draft {
  const pb = loaded.posBehavior;
  return {
    ...loaded.org,
    barcodeFast: pb.barcodeAddsLineDirectly && pb.barcodeFocusAfterAdd === "quickAdd",
    allowNegative: pb.warnOutOfStock,
    showStock: pb.showStockWhileSelling,
    terms: pb.allowedSaleTerms.filter((t) => PAYMENT_OPTIONS.some((o) => o.value === t)),
  };
}

/**
 * Asistente de configuración inicial. Se abre solo la primera vez que entra un administrador;
 * si lo deja para después, Inicio muestra una tarjeta para retomarlo y Configuración un botón para abrirlo.
 */
export function OnboardingWizard() {
  const { token, user, organization, refreshMe, login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const isAdmin = user?.role === "admin";

  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [stepIndex, setStepIndex] = useState(0);
  const [direction, setDirection] = useState<"forward" | "back">("forward");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const headingRef = useRef<HTMLHeadingElement>(null);
  const autoChecked = useRef(false);
  const [adminName, setAdminName] = useState("");
  const [account, setAccount] = useState<AccountDraft>({ username: "", password: "", confirm: "", noted: false });
  const [cashiers, setCashiers] = useState<NewCashier[]>([]);
  const cashierKey = useRef(1);

  const load = useCallback(async (): Promise<Loaded | null> => {
    if (!token) return null;
    const [settings, org] = await Promise.all([
      apiFetch<{ general?: Record<string, unknown> }>("/api/settings", { token }),
      apiFetch<{ name?: string; taxId?: string | null; phone?: string | null; address?: string | null }>(
        "/api/organizations/current",
        { token },
      ),
    ]);
    const general = settings.general ?? {};
    const next: Loaded = {
      general,
      posBehavior: parsePosBehavior(general.posBehavior),
      org: { name: org.name ?? "", taxId: org.taxId ?? "", phone: org.phone ?? "", address: org.address ?? "" },
    };
    setLoaded(next);
    setDraft(draftFrom(next));
    setAccount((a) => ({ ...a, password: "", confirm: "", noted: false }));
    setCashiers([]);
    return next;
  }, [token]);

  useEffect(() => {
    if (!user) return;
    setAdminName(user.displayName === "Administrador" ? "" : user.displayName);
    setAccount((a) => (a.username ? a : { ...a, username: user.username.toLowerCase() }));
  }, [user]);

  const start = useCallback(async () => {
    setError("");
    setStepIndex(0);
    setDirection("forward");
    try {
      const next = await load();
      if (next) setOpen(true);
    } catch {
      /* sin conexión: se podrá abrir más tarde desde Inicio o Configuración */
    }
  }, [load]);

  // Apertura automática: solo la primera vez y nunca sobre un ticket o comprobante.
  useEffect(() => {
    if (!isAdmin || !token || autoChecked.current || SKIP_ROUTES.test(location.pathname)) return;
    // Sin cancelación: en desarrollo React repite el efecto y la segunda vuelta ya no entra aquí.
    autoChecked.current = true;
    load()
      .then((next) => {
        if (next && shouldAutoOpenOnboarding(next.general.onboarding)) {
          setStepIndex(0);
          setOpen(true);
        }
      })
      .catch(() => {
        autoChecked.current = false;
      });
  }, [isAdmin, token, load, location.pathname]);

  useEffect(() => {
    if (!isAdmin) return;
    const onOpen = () => void start();
    window.addEventListener(OPEN_ONBOARDING_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_ONBOARDING_EVENT, onOpen);
  }, [isAdmin, start]);

  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open]);

  useEffect(() => {
    if (open) headingRef.current?.focus();
  }, [open, stepIndex]);

  const step: StepId = STEP_IDS[stepIndex];
  /** Primera configuración: el administrador debe dejar su usuario y contraseña antes de poder salir. */
  const accountRequired = !parseOnboarding(loaded?.general.onboarding)?.completedAt;
  const mustStay = accountRequired && (step === "bienvenida" || step === "cuenta");

  const skip = useCallback(async () => {
    setOpen(false);
    const current = parseOnboarding(loaded?.general.onboarding);
    if (!token || current?.completedAt) return;
    try {
      await apiFetch("/api/settings", {
        method: "PATCH",
        token,
        body: JSON.stringify({
          general: { onboarding: { version: ONBOARDING_VERSION, skippedAt: new Date().toISOString() } },
        }),
      });
      window.dispatchEvent(new Event("pf-settings-saved"));
    } catch {
      /* si falla, volverá a abrirse en la próxima entrada */
    }
  }, [loaded, token]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        if (mustStay) return;
        void (step === "listo" ? setOpen(false) : skip());
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, step, skip, mustStay]);

  if (!open || !draft || !loaded || !isAdmin) return null;

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft({ ...draft, [key]: value });

  const go = (delta: number) => {
    setError("");
    setDirection(delta > 0 ? "forward" : "back");
    setStepIndex((i) => Math.min(STEP_IDS.length - 1, Math.max(0, i + delta)));
  };

  async function finish() {
    if (!token || !draft || !loaded) return;
    if (!draft.name.trim()) {
      setError("Falta el nombre del negocio.");
      setDirection("back");
      setStepIndex(STEP_IDS.indexOf("negocio"));
      return;
    }
    setBusy(true);
    setError("");
    try {
      const posBehavior: PosBehavior = {
        ...loaded.posBehavior,
        barcodeAddsLineDirectly: draft.barcodeFast,
        barcodeFocusAfterAdd: draft.barcodeFast ? "quickAdd" : "qty",
        warnOutOfStock: draft.allowNegative,
        showStockWhileSelling: draft.showStock,
        allowedSaleTerms: ["CONTADO", "EFECTIVO", ...draft.terms],
        allowedSaleTermsV2: true,
      };
      const orgPatch: Record<string, string> = {};
      (["name", "taxId", "phone", "address"] as const).forEach((key) => {
        if (draft[key].trim() !== loaded.org[key]) orgPatch[key] = draft[key].trim();
      });
      if (Object.keys(orgPatch).length) {
        await apiFetch("/api/organizations/current", { method: "PATCH", token, body: JSON.stringify(orgPatch) });
      }
      await apiFetch("/api/settings", {
        method: "PATCH",
        token,
        body: JSON.stringify({
          general: {
            posBehavior,
            onboarding: { version: ONBOARDING_VERSION, completedAt: new Date().toISOString() },
          },
        }),
      });
      window.dispatchEvent(new Event("pf-settings-saved"));
      if (orgPatch.name) void refreshMe();
      setLoaded({
        ...loaded,
        general: { ...loaded.general, onboarding: { version: ONBOARDING_VERSION, completedAt: new Date().toISOString() } },
      });
      setDirection("forward");
      setStepIndex(STEP_IDS.indexOf("usuarios"));
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo guardar. Revisa tu conexión e inténtalo de nuevo.");
    } finally {
      setBusy(false);
    }
  }

  /**
   * Usuario del administrador: lo elige el dueño y escribe su contraseña dos veces. Se guarda y se
   * vuelve a entrar con esos mismos datos, así queda comprobado que funcionan antes de seguir.
   */
  async function saveAccount() {
    if (!token || !user || !organization) return;
    const username = account.username.trim();
    const name = adminName.trim();
    const usernameChanged = username.toUpperCase() !== user.username.toUpperCase();
    if (!/^[A-Za-z0-9._-]{1,64}$/.test(username)) {
      setError("El usuario solo puede tener letras, números, punto o guion, sin espacios.");
      return;
    }
    // Contraseña opcional: vacía = sigue la que puso al crear la empresa.
    const needsPassword = Boolean(account.password || account.confirm);
    if (needsPassword) {
      if (account.password.length < 6) {
        setError("La contraseña nueva debe tener al menos 6 caracteres.");
        return;
      }
      if (account.password !== account.confirm) {
        setError("Las dos contraseñas no son iguales.");
        return;
      }
    }
    if (accountRequired && !account.noted) {
      setError("Marca la casilla cuando hayas anotado tu usuario y contraseña.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const body: Record<string, string> = {};
      if (usernameChanged) body.username = username;
      if (name && name !== user.displayName) body.displayName = name;
      if (needsPassword) body.password = account.password;
      if (Object.keys(body).length) {
        await apiFetch(`/api/users/${user.id}`, { method: "PATCH", token, body: JSON.stringify(body) });
      }
      if (needsPassword) {
        // Entra de nuevo con los datos nuevos: la sesión anterior deja de valer al cambiar la clave.
        await login({ organizationSlug: organization.slug, username, password: account.password });
      } else if (Object.keys(body).length) {
        await refreshMe();
      }
      setAccount((a) => ({ ...a, username, password: "", confirm: "" }));
      go(1);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo guardar tu usuario.");
    } finally {
      setBusy(false);
    }
  }

  /** Cajeros que van a usar la caja (el administrador ya se configuró en el paso «cuenta»). */
  async function saveUsers() {
    if (!token || !user) return;
    const pending = cashiers.filter((c) => c.displayName.trim() || c.username.trim() || c.password);
    if (pending.some((c) => !c.displayName.trim() || !c.username.trim() || c.password.length < 6)) {
      setError("Cada cajero necesita nombre, usuario y una contraseña de al menos 6 caracteres.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      for (const c of pending) {
        await apiFetch("/api/users", {
          method: "POST",
          token,
          body: JSON.stringify({ displayName: c.displayName.trim(), username: c.username.trim(), password: c.password, role: "cajero" }),
        });
        // Ya creado: si otro falla y se reintenta, no se duplica.
        setCashiers((list) => list.filter((x) => x.key !== c.key));
      }
      go(1);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudieron guardar los usuarios.");
    } finally {
      setBusy(false);
    }
  }

  const goTo = (path: string) => {
    setOpen(false);
    navigate(path);
  };

  const progressIndex = PROGRESS_STEPS.indexOf(step as (typeof PROGRESS_STEPS)[number]);
  const businessName = draft.name.trim() || organization?.name || "Tu negocio";
  const symbol = organization?.currencySymbol || "L";

  return (
    <div className="pf-ob-backdrop fixed inset-0 z-[70] flex items-end justify-center bg-black/45 sm:items-center sm:p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="pf-ob-title"
        className="pf-ob-panel relative flex h-[100dvh] w-full max-w-4xl flex-col overflow-hidden bg-pf-surface-elevated shadow-2xl sm:h-auto sm:max-h-[min(44rem,calc(100dvh-2rem))] sm:rounded-2xl md:grid md:min-h-[min(30rem,calc(100dvh-2rem))] md:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]"
      >
        <div className="relative h-60 shrink-0 overflow-hidden bg-pf-primary-soft sm:h-64 md:h-auto">
          <div key={step} className="pf-ob-art absolute inset-0 flex items-center justify-center p-5">
            <Illustration step={step} draft={draft} symbol={symbol} businessName={businessName} loginName={account.username.trim().toLowerCase() || (user?.username ?? "admin").toLowerCase()} />
          </div>
        </div>

        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex items-center gap-3 px-5 pt-4 sm:px-7 sm:pt-6">
            {progressIndex >= 0 ? (
              <div className="flex flex-1 items-center gap-1.5" aria-hidden>
                {PROGRESS_STEPS.map((id, i) => (
                  <span
                    key={id}
                    className={`h-1.5 flex-1 rounded-full transition-colors duration-300 ${i <= progressIndex ? "bg-pf-primary" : "bg-pf-border"}`}
                  />
                ))}
              </div>
            ) : (
              <span className="flex-1" />
            )}
            {step !== "listo" && !mustStay ? (
              <button
                type="button"
                onClick={() => void skip()}
                className="inline-flex min-h-9 items-center rounded-lg px-2 text-sm font-medium text-pf-text-tertiary hover:bg-pf-surface-muted hover:text-pf-text"
              >
                Hacerlo después
              </button>
            ) : null}
          </div>

          <form
            className="flex min-h-0 flex-1 flex-col"
            onSubmit={(e) => {
              e.preventDefault();
              if (busy) return;
              if (step === "cuenta") void saveAccount();
              else if (step === "cobro") void finish();
              else if (step === "usuarios") void saveUsers();
              else if (step !== "listo") go(1);
            }}
          >
            <div key={step} className={`pf-ob-step min-h-0 flex-1 overflow-y-auto px-5 pb-4 pt-4 sm:px-7 ${direction === "back" ? "pf-ob-back" : ""}`}>
              {progressIndex >= 0 ? (
                <p className="text-xs font-semibold text-pf-primary-hover">Paso {progressIndex + 1} de {PROGRESS_STEPS.length}</p>
              ) : null}
              {step === "cuenta" ? (
                <AccountStep
                  headingRef={headingRef}
                  required={accountRequired}
                  account={account}
                  setAccount={setAccount}
                  adminName={adminName}
                  setAdminName={setAdminName}
                />
              ) : step === "usuarios" ? (
                <UsersStep
                  headingRef={headingRef}
                  cashiers={cashiers}
                  setCashiers={setCashiers}
                  addCashier={() => setCashiers((l) => [...l, { key: cashierKey.current++, displayName: "", username: "", password: "" }])}
                />
              ) : step === "descargar" ? (
                <DownloadStep headingRef={headingRef} />
              ) : (
                <StepBody step={step} draft={draft} set={set} headingRef={headingRef} goTo={goTo} loginName={(user?.username ?? "admin").toLowerCase()} />
              )}
              {error ? (
                <p role="alert" className="mt-4 rounded-lg border border-pf-danger/35 bg-pf-danger-soft px-3 py-2 text-sm font-medium text-pf-danger">
                  {error}
                </p>
              ) : null}
            </div>

            <div className="flex items-center justify-between gap-3 border-t border-pf-border-soft px-5 py-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] sm:px-7">
              {stepIndex > 0 && step !== "listo" ? (
                <button
                  type="button"
                  onClick={() => go(-1)}
                  disabled={busy}
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-lg px-3 text-sm font-semibold text-pf-text-secondary hover:bg-pf-surface-muted"
                >
                  <ArrowLeft className="size-4" aria-hidden /> Atrás
                </button>
              ) : (
                <span />
              )}
              {step === "listo" ? (
                <button
                  type="button"
                  onClick={() => goTo("/productos")}
                  className="pf-btn-primary-gradient inline-flex min-h-11 items-center gap-2 rounded-lg px-5 text-sm font-semibold"
                >
                  Agregar mis productos <ArrowRight className="size-4" aria-hidden />
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={busy}
                  className="pf-btn-primary-gradient inline-flex min-h-11 items-center gap-2 rounded-lg px-5 text-sm font-semibold disabled:opacity-60"
                >
                  {step === "bienvenida" ? "Empezar" : busy ? "Guardando…" : step === "descargar" ? "Terminar" : "Siguiente"}
                  <ArrowRight className="size-4" aria-hidden />
                </button>
              )}
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}

/* ───────────────────────── Contenido de cada paso ───────────────────────── */

const inputClass =
  "mt-1.5 block min-h-11 w-full rounded-lg border border-pf-border bg-pf-surface px-3 py-2 text-base text-pf-text focus:border-pf-primary focus:outline-2 focus:outline-pf-primary/30";

function StepBody({
  step,
  draft,
  set,
  headingRef,
  goTo,
  loginName,
}: {
  step: StepId;
  draft: Draft;
  set: <K extends keyof Draft>(key: K, value: Draft[K]) => void;
  headingRef: RefObject<HTMLHeadingElement | null>;
  goTo: (path: string) => void;
  loginName: string;
}) {
  const heading = (text: string) => (
    <h2 id="pf-ob-title" ref={headingRef} tabIndex={-1} className="mt-1 text-2xl font-semibold tracking-tight text-pf-text outline-none">
      {text}
    </h2>
  );
  const lead = (text: string) => <p className="mt-2 text-sm leading-6 text-pf-text-tertiary">{text}</p>;

  switch (step) {
    case "bienvenida":
      return (
        <>
          {heading("Configuremos tu caja")}
          {lead("Primero eliges tu usuario y contraseña para entrar. Luego unas preguntas para que la caja funcione como trabaja tu negocio, creas a tus cajeros y descargas el programa. Toma unos 3 minutos.")}
          <p className="mt-4 text-sm leading-6 text-pf-text-tertiary">En cada pregunta verás en la imagen cómo se comporta la caja con lo que elijas.</p>
          <p className="mt-4 text-xs text-pf-muted">Todo se puede cambiar después en Configuración.</p>
        </>
      );

    case "negocio":
      return (
        <>
          {heading("Confirma los datos de tu negocio")}
          {lead("Ya pusimos el nombre que escribiste al crear la empresa. Revísalo y, si quieres que salgan en el ticket, agrega el RTN, el teléfono y la dirección.")}
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <label className="text-sm font-medium text-pf-text sm:col-span-2">
              Nombre del negocio
              <input className={inputClass} value={draft.name} onChange={(e) => set("name", e.target.value)} maxLength={100} required autoComplete="organization" />
            </label>
            <label className="text-sm font-medium text-pf-text">
              RTN <span className="font-normal text-pf-muted">(opcional)</span>
              <input className={inputClass} value={draft.taxId} onChange={(e) => set("taxId", e.target.value)} maxLength={20} inputMode="numeric" />
            </label>
            <label className="text-sm font-medium text-pf-text">
              Teléfono <span className="font-normal text-pf-muted">(opcional)</span>
              <input className={inputClass} value={draft.phone} onChange={(e) => set("phone", e.target.value)} maxLength={30} type="tel" autoComplete="tel" />
            </label>
            <label className="text-sm font-medium text-pf-text sm:col-span-2">
              Dirección <span className="font-normal text-pf-muted">(opcional)</span>
              <input className={inputClass} value={draft.address} onChange={(e) => set("address", e.target.value)} maxLength={160} autoComplete="street-address" />
            </label>
          </div>
        </>
      );

    case "vender":
      return (
        <>
          {heading("¿Vas a vender con lector de código de barras?")}
          {lead("El lector es el aparato que lee el código de barras impreso en el producto.")}
          <div className="mt-4 grid gap-2.5" role="radiogroup" aria-label="Lector de código de barras">
            <Choice
              selected={draft.barcodeFast}
              onSelect={() => set("barcodeFast", true)}
              title="Sí, tengo lector"
              text="Pasas el producto por el lector y se agrega solo a la venta. Puedes pasar el siguiente de inmediato."
            />
            <Choice
              selected={!draft.barcodeFast}
              onSelect={() => set("barcodeFast", false)}
              title="No, voy a buscar los productos"
              text="Escribes el nombre del producto, lo eliges de la lista y pones la cantidad."
            />
          </div>
        </>
      );

    case "inventario":
      return (
        <>
          {heading("Cuando un producto se agota, ¿la caja lo deja vender?")}
          {lead("Cada venta resta del inventario. Esto decide qué pasa cuando la existencia llega a 0.")}
          <div className="mt-4 grid gap-2.5" role="radiogroup" aria-label="Producto agotado">
            <Choice
              selected={!draft.allowNegative}
              onSelect={() => set("allowNegative", false)}
              title="No, bloquear la venta"
              badge="Recomendado"
              text="Si ya no hay, la caja avisa y no lo cobra. Así el inventario siempre coincide con lo que tienes."
            />
            <Choice
              selected={draft.allowNegative}
              onSelect={() => set("allowNegative", true)}
              title="Sí, venderlo igual"
              text="La caja lo cobra y la existencia queda en negativo (por ejemplo −1) hasta que registres la compra."
            />
          </div>
          <div className="mt-5 border-t border-pf-border-soft pt-4">
            <Switch
              checked={draft.showStock}
              onChange={(v) => set("showStock", v)}
              label="Mostrar cuántas quedan al vender"
              hint="Al buscar un producto en la caja aparece su existencia."
            />
          </div>
        </>
      );

    case "cobro":
      return (
        <>
          {heading("¿Cómo te pagan tus clientes?")}
          {lead("Marca las formas de pago que aceptas. Al cobrar solo aparecerán esas. El efectivo siempre está.")}
          <div className="mt-4 flex flex-wrap gap-2">
            <span className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-pf-primary bg-pf-primary-soft px-3.5 text-sm font-semibold text-pf-text">
              <Check className="size-4 text-pf-primary-hover" aria-hidden /> Efectivo
            </span>
            {PAYMENT_OPTIONS.map(({ value, label }) => {
              const on = draft.terms.includes(value);
              return (
                <button
                  key={value}
                  type="button"
                  role="checkbox"
                  aria-checked={on}
                  onClick={() => set("terms", on ? draft.terms.filter((t) => t !== value) : [...draft.terms, value])}
                  className={`inline-flex min-h-10 items-center gap-1.5 rounded-full border px-3.5 text-sm font-semibold transition-colors ${
                    on ? "border-pf-primary bg-pf-primary-soft text-pf-text" : "border-pf-border bg-pf-surface text-pf-text-secondary hover:border-pf-border-strong"
                  }`}
                >
                  {on ? <Check className="size-4 text-pf-primary-hover" aria-hidden /> : null}
                  {label}
                </button>
              );
            })}
          </div>
        </>
      );

    case "cuenta":
    case "usuarios":
    case "descargar":
      return null;

    case "listo":
      return (
        <>
          {heading("Tu caja ya está configurada")}
          <p className="mt-3 flex items-center gap-2 rounded-lg border border-pf-primary/40 bg-pf-primary-soft/60 px-3.5 py-2.5 text-sm text-pf-text">
            <KeyRound className="size-4 shrink-0 text-pf-primary-hover" aria-hidden />
            <span>Para entrar: usuario <strong className="font-mono">{loginName}</strong> (o tu correo) y tu contraseña.</span>
          </p>
          {lead("Para empezar a vender te falta esto:")}
          <ol className="mt-4 grid gap-2.5">
            <NextAction n={1} title="Agrega tus productos" text="Uno por uno o subiendo tu lista de Excel." onClick={() => goTo("/productos")} />
            <NextAction n={2} title="Abre la caja" text="Cuenta el efectivo con el que empiezas el día." onClick={() => goTo("/caja")} />
            <NextAction n={3} title="Carga tu CAI, si facturas con el SAR" text="Para que tus facturas lleven la numeración autorizada." onClick={() => goTo("/configuracion?seccion=ticket")} />
          </ol>
        </>
      );
  }
}

function Choice({
  selected,
  onSelect,
  title,
  text,
  badge,
}: {
  selected: boolean;
  onSelect: () => void;
  title: string;
  text: string;
  badge?: string;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      className={`flex w-full items-start gap-3 rounded-xl border px-4 py-3.5 text-left transition-[border-color,background-color,transform] duration-200 active:scale-[0.99] ${
        selected ? "border-pf-primary bg-pf-primary-soft" : "border-pf-border bg-pf-surface hover:border-pf-border-strong"
      }`}
    >
      <span
        className={`mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border-2 transition-colors ${selected ? "border-pf-primary bg-pf-primary" : "border-pf-border-strong"}`}
        aria-hidden
      >
        {selected ? <span className="size-2 rounded-full bg-white" /> : null}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-2 text-sm font-semibold text-pf-text">
          {title}
          {badge ? <span className="rounded-full bg-pf-success/12 px-2 py-0.5 text-[11px] font-semibold text-pf-success">{badge}</span> : null}
        </span>
        <span className="mt-1 block text-sm leading-5 text-pf-text-tertiary">{text}</span>
      </span>
    </button>
  );
}

function Switch({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <div className="flex items-start gap-3">
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        onClick={() => onChange(!checked)}
        className={`relative mt-0.5 inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors ${
          checked ? "border-pf-primary bg-pf-primary" : "border-pf-border-strong bg-pf-surface-muted"
        }`}
      >
        <span className={`inline-block size-4 rounded-full bg-white shadow-sm transition-transform ${checked ? "translate-x-[1.375rem]" : "translate-x-1"}`} />
      </button>
      <span>
        <span className="block text-sm font-semibold text-pf-text">{label}</span>
        {hint ? <span className="mt-0.5 block text-sm text-pf-text-tertiary">{hint}</span> : null}
      </span>
    </div>
  );
}

function NextAction({ n, title, text, onClick }: { n: number; title: string; text: string; onClick: () => void }) {
  return (
    <li>
      <button
        type="button"
        onClick={onClick}
        className="group flex w-full items-center gap-3 rounded-xl border border-pf-border bg-pf-surface px-4 py-3 text-left transition-colors hover:border-pf-primary"
      >
        <span className="grid size-7 shrink-0 place-items-center rounded-full bg-pf-primary-soft text-sm font-bold tabular-nums text-pf-primary-hover">{n}</span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-pf-text">{title}</span>
          <span className="mt-0.5 block text-sm text-pf-text-tertiary">{text}</span>
        </span>
        <ArrowRight className="size-4 shrink-0 text-pf-muted transition-transform group-hover:translate-x-0.5" aria-hidden />
      </button>
    </li>
  );
}

/* ─────────────── Demostraciones: cómo se comporta la caja con cada opción ───────────────
   Cada demo es una pantalla de caja en miniatura que se repite en 3 tiempos (clases pf-ob-p1/p2/p3).
   Con movimiento reducido se queda quieta mostrando el resultado final. */

function money(symbol: string, n: number) {
  return `${symbol} ${n.toFixed(2)}`;
}

function Illustration({ step, draft, symbol, businessName, loginName }: { step: StepId; draft: Draft; symbol: string; businessName: string; loginName: string }) {
  switch (step) {
    case "bienvenida":
      return <WelcomeArt />;
    case "negocio":
      return <TicketPreview draft={draft} businessName={businessName} symbol={symbol} />;
    case "vender":
      return draft.barcodeFast ? <ScanDemo symbol={symbol} /> : <SearchDemo symbol={symbol} />;
    case "inventario":
      return <StockDemo allowNegative={draft.allowNegative} key={String(draft.allowNegative)} />;
    case "cobro":
      return <CheckoutPreview draft={draft} symbol={symbol} />;
    case "cuenta":
      return <AccountArt username={loginName} />;
    case "usuarios":
      return <UsersArt />;
    case "descargar":
      return <DownloadArt />;
    case "listo":
      return <DoneArt />;
  }
}

/** Marco de pantalla con título y la explicación de lo que pasa debajo. */
function Stage({ title, children, captions }: { title: string; children: ReactNode; captions: { cls: string; text: string }[] }) {
  return (
    <div className="flex w-full max-w-[17rem] flex-col items-stretch" aria-hidden>
      <p className="mb-2 text-center text-[11px] font-semibold uppercase tracking-wide text-pf-primary-hover">{title}</p>
      <div className="rounded-2xl border border-pf-border bg-pf-surface-elevated p-3 shadow-[var(--pf-shadow-card)]">{children}</div>
      <div className="relative mt-3 h-10">
        {captions.map(({ cls, text }) => (
          <p key={text} className={`absolute inset-0 text-center text-sm font-semibold leading-5 text-pf-text ${cls}`}>
            {text}
          </p>
        ))}
      </div>
    </div>
  );
}

function SaleTotal({ before, after, afterCls, beforeCls }: { before: string; after: string; beforeCls: string; afterCls: string }) {
  return (
    <div className="mt-2 flex items-center justify-between border-t border-pf-border-soft pt-2 text-xs font-semibold text-pf-text">
      <span>Total</span>
      <span className="relative h-4 w-20 text-right tabular-nums">
        <span className={`absolute inset-0 ${beforeCls}`}>{before}</span>
        <span className={`absolute inset-0 ${afterCls}`}>{after}</span>
      </span>
    </div>
  );
}

function SaleLine({ symbol, cls }: { symbol: string; cls: string }) {
  return (
    <div className={`absolute inset-x-0 top-0 rounded-md bg-pf-primary-soft px-2 py-1 text-[11px] leading-4 text-pf-text ${cls}`}>
      <p className="truncate font-semibold">{DEMO_PRODUCT.name}</p>
      <p className="tabular-nums text-pf-text-tertiary">1 × {money(symbol, DEMO_PRODUCT.price)}</p>
    </div>
  );
}

function ScanDemo({ symbol }: { symbol: string }) {
  return (
    <Stage
      title="Así vendes con lector"
      captions={[
        { cls: "pf-ob-p1", text: "Pasas el producto por el lector…" },
        { cls: "pf-ob-p23", text: "…y se agrega solo a la venta" },
      ]}
    >
      <div className="flex items-center gap-2.5">
        <div className="relative w-[5.5rem] shrink-0 overflow-hidden rounded-lg border border-pf-border bg-white px-2 py-2">
          <div className="flex h-10 items-end gap-[2px]">
            {[3, 1, 2, 1, 3, 2, 1, 1, 3, 1, 2, 3, 1, 2].map((w, i) => (
              <span key={i} className="h-full bg-neutral-900" style={{ width: `${w}px` }} />
            ))}
          </div>
          <p className="mt-1 text-center font-mono text-[8px] tracking-widest text-neutral-600">7401234567</p>
          <span className="pf-ob-beam absolute inset-x-1 top-2 h-0.5 rounded-full bg-red-600 shadow-[0_0_8px_2px_rgba(220,38,38,0.5)]" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-semibold text-pf-text-secondary">Venta</p>
          <div className="relative mt-1 h-10">
            <p className="pf-ob-p1 absolute inset-0 pt-1.5 text-[11px] text-pf-muted">Sin productos</p>
            <SaleLine symbol={symbol} cls="pf-ob-p23" />
          </div>
        </div>
      </div>
      <SaleTotal before={money(symbol, 0)} after={money(symbol, DEMO_PRODUCT.price)} beforeCls="pf-ob-p1" afterCls="pf-ob-p23" />
    </Stage>
  );
}

function SearchDemo({ symbol }: { symbol: string }) {
  const typed = "café";
  return (
    <Stage
      title="Así vendes sin lector"
      captions={[
        { cls: "pf-ob-p1", text: "1. Escribes el nombre" },
        { cls: "pf-ob-p2", text: "2. Eliges el producto" },
        { cls: "pf-ob-p3", text: "3. Queda agregado a la venta" },
      ]}
    >
      <div className="flex h-8 items-center rounded-md border border-pf-border bg-pf-surface px-2 text-xs text-pf-text">
        <span className="mr-1.5 text-pf-muted">Buscar:</span>
        {typed.split("").map((ch, i) => (
          <span key={i} className={`pf-ob-t${i + 1}`}>
            {ch}
          </span>
        ))}
        <span className="pf-ob-caret ml-px h-3.5 w-px bg-pf-text" />
      </div>
      <div className="relative mt-1.5 h-8">
        <div className="pf-ob-p2 absolute inset-0 flex items-center justify-between rounded-md border border-pf-primary bg-pf-surface px-2 text-[11px] text-pf-text">
          <span className="font-semibold">{DEMO_PRODUCT.name}</span>
          <span className="tabular-nums text-pf-text-tertiary">{money(symbol, DEMO_PRODUCT.price)}</span>
          <span className="pf-ob-tap pointer-events-none absolute left-12 top-1/2 size-5 -translate-y-1/2 rounded-full bg-pf-primary/30" />
        </div>
      </div>
      <p className="mt-1.5 text-[11px] font-semibold text-pf-text-secondary">Venta</p>
      <div className="relative mt-1 h-10">
        <p className="pf-ob-p12 absolute inset-0 pt-1.5 text-[11px] text-pf-muted">Sin productos</p>
        <SaleLine symbol={symbol} cls="pf-ob-p3" />
      </div>
      <SaleTotal before={money(symbol, 0)} after={money(symbol, DEMO_PRODUCT.price)} beforeCls="pf-ob-p12" afterCls="pf-ob-p3" />
    </Stage>
  );
}

function StockDemo({ allowNegative }: { allowNegative: boolean }) {
  return (
    <Stage
      title="Así responde la caja"
      captions={[
        { cls: "pf-ob-p1", text: "Queda 1 en existencia" },
        { cls: "pf-ob-p2", text: "Se vende: ahora quedan 0" },
        {
          cls: "pf-ob-p3",
          text: allowNegative ? "Venden otro: se cobra y queda en −1" : "Intentan vender otro: la caja no lo deja",
        },
      ]}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-pf-text">{DEMO_PRODUCT.name}</p>
          <p className="mt-0.5 text-[11px] text-pf-text-tertiary">Existencia</p>
        </div>
        <div className="relative h-9 w-12 text-right text-2xl font-bold tabular-nums">
          <span className="pf-ob-p1 absolute inset-0 text-pf-text">1</span>
          <span className={`absolute inset-0 text-pf-text ${allowNegative ? "pf-ob-p2" : "pf-ob-p23"}`}>0</span>
          {allowNegative ? <span className="pf-ob-p3 absolute inset-0 text-pf-warning">−1</span> : null}
        </div>
      </div>
      <div className="relative mt-2 flex h-8 items-center justify-center rounded-md bg-pf-primary text-xs font-semibold text-[color:var(--pf-primary-foreground)]">
        Cobrar 1
        <span className="pf-ob-tap2 pointer-events-none absolute inset-0 rounded-md bg-white/35" />
      </div>
      <div className="relative mt-2 h-9">
        <p className="pf-ob-p2 absolute inset-0 flex items-center justify-center rounded-md bg-pf-success/12 text-[11px] font-semibold text-pf-success">
          Vendido
        </p>
        {allowNegative ? (
          <p className="pf-ob-p3 absolute inset-0 flex items-center justify-center rounded-md bg-pf-warning-soft px-2 text-center text-[11px] font-semibold text-pf-text">
            Vendido. La existencia quedó en −1
          </p>
        ) : (
          <p className="pf-ob-p3 pf-ob-shake absolute inset-0 flex items-center justify-center rounded-md bg-pf-danger-soft px-2 text-center text-[11px] font-semibold text-pf-danger">
            No hay existencia. No se puede vender
          </p>
        )}
      </div>
    </Stage>
  );
}

function CheckoutPreview({ draft, symbol }: { draft: Draft; symbol: string }) {
  const total = DEMO_PRODUCT.price;
  const methods = ["Efectivo", ...PAYMENT_OPTIONS.filter((o) => draft.terms.includes(o.value)).map((o) => o.label)];
  return (
    <Stage title="Así se ve al cobrar" captions={[{ cls: "", text: "Solo aparecen las formas de pago que marques" }]}>
      <div className="flex items-baseline justify-between">
        <span className="text-xs font-semibold text-pf-text-secondary">Total a cobrar</span>
        <span className="text-xl font-bold tabular-nums text-pf-text">{money(symbol, total)}</span>
      </div>
      <p className="mt-3 text-[11px] font-semibold text-pf-text-secondary">¿Cómo paga el cliente?</p>
      <div className="mt-1.5 grid grid-cols-2 gap-1.5">
        {methods.map((label) => (
          <span
            key={label}
            className="pf-ob-pop flex min-h-8 items-center justify-center rounded-md border border-pf-border bg-pf-surface px-1.5 text-center text-[11px] font-semibold leading-tight text-pf-text"
          >
            {label}
          </span>
        ))}
      </div>
    </Stage>
  );
}

function TicketPreview({ draft, businessName, symbol }: { draft: Draft; businessName: string; symbol: string }) {
  return (
    <div className="flex w-full max-w-[15rem] flex-col items-stretch" aria-hidden>
      <p className="mb-2 text-center text-[11px] font-semibold uppercase tracking-wide text-pf-primary-hover">Así sale en tu ticket</p>
      <div className="pf-ob-rise rounded-md bg-white px-4 py-4 font-mono text-[11px] leading-5 text-neutral-900 shadow-[var(--pf-shadow-card)]">
        <p className="text-center text-sm font-bold uppercase leading-5 break-words">{businessName}</p>
        <p className={`text-center ${draft.taxId.trim() ? "" : "text-neutral-400"}`}>RTN {draft.taxId.trim() || "—"}</p>
        <p className={`text-center ${draft.phone.trim() ? "" : "text-neutral-400"}`}>Tel. {draft.phone.trim() || "—"}</p>
        {draft.address.trim() ? <p className="text-center break-words">{draft.address.trim()}</p> : null}
        <p className="my-2 border-t border-dashed border-neutral-400" />
        <p className="flex justify-between"><span>{DEMO_PRODUCT.name}</span><span>{DEMO_PRODUCT.price.toFixed(2)}</span></p>
        <p className="flex justify-between font-bold"><span>TOTAL</span><span>{money(symbol, DEMO_PRODUCT.price)}</span></p>
      </div>
    </div>
  );
}

function WelcomeArt() {
  const items = ["Tu usuario y contraseña", "Datos del ticket", "Lector de código de barras", "Producto agotado", "Formas de pago", "Usuarios", "Programa para Windows"];
  return (
    <div className="w-full max-w-[22rem] md:max-w-[16rem]" aria-hidden>
      <p className="mb-2.5 text-[11px] font-semibold uppercase tracking-wide text-pf-primary-hover">Vas a configurar</p>
      <ol className="grid grid-cols-2 gap-1.5 md:grid-cols-1">
        {items.map((text, i) => (
          <li
            key={text}
            className="pf-ob-rise flex min-w-0 items-center gap-2 rounded-lg border border-pf-border bg-pf-surface-elevated px-2.5 py-1.5 text-xs font-semibold leading-tight text-pf-text shadow-sm md:gap-2.5 md:px-3 md:text-[13px]"
            style={{ animationDelay: `${120 + i * 110}ms` }}
          >
            <span className="grid size-5 shrink-0 place-items-center rounded-full bg-pf-primary text-[11px] font-bold text-[color:var(--pf-primary-foreground)]">{i + 1}</span>
            {text}
          </li>
        ))}
      </ol>
    </div>
  );
}

function DoneArt() {
  return (
    <div className="flex flex-col items-center" aria-hidden>
      <svg viewBox="0 0 96 96" className="pf-ob-pop size-28 md:size-32">
        <circle cx="48" cy="48" r="44" className="fill-pf-success" />
        <path d="M28 49 L42 63 L68 35" fill="none" stroke="white" strokeWidth="8" strokeLinecap="round" strokeLinejoin="round" className="pf-ob-check" />
      </svg>
      <p className="mt-3 text-sm font-semibold text-pf-text">Configuración guardada</p>
    </div>
  );
}

type AccountDraft = { username: string; password: string; confirm: string; noted: boolean };

function AccountStep({
  headingRef,
  required,
  account,
  setAccount,
  adminName,
  setAdminName,
}: {
  headingRef: RefObject<HTMLHeadingElement | null>;
  required: boolean;
  account: AccountDraft;
  setAccount: (fn: (a: AccountDraft) => AccountDraft) => void;
  adminName: string;
  setAdminName: (v: string) => void;
}) {
  const field = (key: "username" | "password" | "confirm") => (e: React.ChangeEvent<HTMLInputElement>) =>
    setAccount((a) => ({ ...a, [key]: e.target.value }));
  const shown = account.username.trim().toLowerCase() || "…";
  return (
    <>
      <h2 id="pf-ob-title" ref={headingRef} tabIndex={-1} className="mt-1 text-2xl font-semibold tracking-tight text-pf-text outline-none">
        Tu usuario para entrar
      </h2>
      <p className="mt-2 text-sm leading-6 text-pf-text-tertiary">
        Tú eres el <strong className="text-pf-text">administrador</strong>: el dueño de esta caja. Con este usuario y contraseña entras a MultiPOS en
        cualquier computadora, también en el programa de Windows.
      </p>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className="text-sm font-medium text-pf-text">
          Usuario
          <input
            className={`${inputClass} font-mono`}
            value={account.username}
            onChange={field("username")}
            maxLength={64}
            autoCapitalize="none"
            autoComplete="username"
            spellCheck={false}
            required
          />
        </label>
        <label className="text-sm font-medium text-pf-text">
          Tu nombre
          <input className={inputClass} value={adminName} onChange={(e) => setAdminName(e.target.value)} maxLength={100} placeholder="Ej. María López" autoComplete="name" />
        </label>
        <label className="text-sm font-medium text-pf-text">
          Contraseña nueva <span className="font-normal text-pf-muted">(opcional)</span>
          <input className={inputClass} type="password" value={account.password} onChange={field("password")} autoComplete="new-password" />
        </label>
        <label className="text-sm font-medium text-pf-text">
          Repite la contraseña
          <input className={inputClass} type="password" value={account.confirm} onChange={field("confirm")} autoComplete="new-password" />
        </label>
      </div>
      <p className="mt-2 text-xs text-pf-muted">Si la dejas vacía, sigues entrando con la contraseña que pusiste al crear la empresa. Si escribes una nueva: mínimo 6 caracteres.</p>
      <div className="mt-4 rounded-xl border border-pf-primary/40 bg-pf-primary-soft/60 p-3.5 text-sm text-pf-text">
        <p>
          Para entrar escribirás: usuario <strong className="font-mono">{shown}</strong> (o tu correo) y {account.password ? "esta contraseña nueva" : "la contraseña con la que creaste la empresa"}.
        </p>
        {required ? (
          <label className="mt-2.5 flex items-start gap-2.5 font-medium">
            <input
              type="checkbox"
              className="mt-0.5 size-4 accent-[color:var(--pf-primary)]"
              checked={account.noted}
              onChange={(e) => setAccount((a) => ({ ...a, noted: e.target.checked }))}
            />
            Ya anoté mi usuario y contraseña en un lugar seguro.
          </label>
        ) : null}
      </div>
      {account.password ? <p className="mt-3 text-xs text-pf-muted">Al seguir, entramos de nuevo con la contraseña nueva para comprobar que funciona.</p> : null}
    </>
  );
}

function AccountArt({ username }: { username: string }) {
  return (
    <div className="w-full max-w-[16rem]" aria-hidden>
      <div className="pf-ob-pop rounded-2xl border border-pf-border bg-pf-surface-elevated p-4 shadow-[var(--pf-shadow-card)]">
        <div className="flex items-center gap-3">
          <span className="grid size-10 place-items-center rounded-full bg-pf-primary text-[color:var(--pf-primary-foreground)]">
            <KeyRound className="size-5" />
          </span>
          <span>
            <span className="block text-sm font-semibold text-pf-text">Administrador</span>
            <span className="block text-xs text-pf-text-tertiary">El dueño de la caja</span>
          </span>
        </div>
        <div className="pf-ob-rise mt-4 rounded-lg border border-pf-border bg-pf-surface px-3 py-2 text-xs text-pf-text-tertiary" style={{ animationDelay: "160ms" }}>
          Usuario <span className="ml-1 font-mono text-sm text-pf-text">{username}</span>
        </div>
        <div className="pf-ob-rise mt-2 rounded-lg border border-pf-border bg-pf-surface px-3 py-2 text-xs text-pf-text-tertiary" style={{ animationDelay: "300ms" }}>
          Contraseña <span className="ml-1 tracking-widest text-pf-text">••••••</span>
        </div>
      </div>
    </div>
  );
}

function UsersStep({
  headingRef,
  cashiers,
  setCashiers,
  addCashier,
}: {
  headingRef: RefObject<HTMLHeadingElement | null>;
  cashiers: NewCashier[];
  setCashiers: (fn: (list: NewCashier[]) => NewCashier[]) => void;
  addCashier: () => void;
}) {
  const patch = (key: number, field: keyof Omit<NewCashier, "key">, value: string) =>
    setCashiers((list) => list.map((c) => (c.key === key ? { ...c, [field]: value } : c)));
  return (
    <>
      <h2 id="pf-ob-title" ref={headingRef} tabIndex={-1} className="mt-1 text-2xl font-semibold tracking-tight text-pf-text outline-none">
        ¿Quién más va a usar la caja?
      </h2>
      <p className="mt-2 text-sm leading-6 text-pf-text-tertiary">
        Agrega a tus cajeros: cada uno entra con su propio usuario y contraseña, y las ventas quedan a su nombre. Si trabajas solo, sigue sin agregar a nadie.
      </p>
      {cashiers.map((c, i) => (
        <div key={c.key} className="pf-ob-rise mt-3 rounded-xl border border-pf-border bg-pf-surface p-3.5">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold text-pf-text-secondary">Cajero {i + 1}</p>
            <button
              type="button"
              onClick={() => setCashiers((list) => list.filter((x) => x.key !== c.key))}
              className="rounded-lg p-1.5 text-pf-muted hover:bg-pf-danger-soft hover:text-pf-danger"
              aria-label={`Quitar cajero ${i + 1}`}
            >
              <Trash2 className="size-4" aria-hidden />
            </button>
          </div>
          <div className="mt-1 grid gap-3 sm:grid-cols-3">
            <label className="text-sm font-medium text-pf-text">
              Nombre
              <input className={inputClass} value={c.displayName} onChange={(e) => patch(c.key, "displayName", e.target.value)} maxLength={100} />
            </label>
            <label className="text-sm font-medium text-pf-text">
              Usuario
              <input className={inputClass} value={c.username} onChange={(e) => patch(c.key, "username", e.target.value)} maxLength={64} autoCapitalize="none" spellCheck={false} />
            </label>
            <label className="text-sm font-medium text-pf-text">
              Contraseña
              <input className={inputClass} type="password" value={c.password} onChange={(e) => patch(c.key, "password", e.target.value)} autoComplete="new-password" />
            </label>
          </div>
        </div>
      ))}
      <button
        type="button"
        onClick={addCashier}
        className="mt-3 inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-dashed border-pf-border-strong px-3.5 text-sm font-semibold text-pf-text-secondary hover:border-pf-primary hover:text-pf-text"
      >
        <Plus className="size-4" aria-hidden /> Agregar cajero
      </button>
      <p className="mt-3 text-xs text-pf-muted">Puedes agregar más después en Usuarios.</p>
    </>
  );
}

function DownloadStep({ headingRef }: { headingRef: RefObject<HTMLHeadingElement | null> }) {
  const inDesktop = Boolean(getDesktop());
  return (
    <>
      <h2 id="pf-ob-title" ref={headingRef} tabIndex={-1} className="mt-1 text-2xl font-semibold tracking-tight text-pf-text outline-none">
        {inDesktop ? "Ya tienes MultiPOS para Windows" : "Descarga MultiPOS para Windows"}
      </h2>
      {inDesktop ? (
        <p className="mt-2 text-sm leading-6 text-pf-text-tertiary">Estás usando el programa: imprime tickets directo, sin ventanas de impresión.</p>
      ) : (
        <>
          <p className="mt-2 text-sm leading-6 text-pf-text-tertiary">
            Instálalo en las computadoras de tu negocio: imprime los tickets directo, sin ventanas de impresión.
          </p>
          <a
            href={WINDOWS_APP_URL}
            download
            className="pf-btn-primary-gradient mt-4 inline-flex min-h-11 items-center gap-2 rounded-lg px-5 text-sm font-semibold"
          >
            <Download className="size-4" aria-hidden /> Descargar MultiPOS
          </a>
          <ol className="mt-5 space-y-2 text-sm text-pf-text-secondary">
            <li>1. Abre el archivo descargado e instálalo.</li>
            <li>2. Entra con tu correo (o usuario) y contraseña.</li>
            <li>3. Esa computadora queda en tu empresa, con todos tus datos.</li>
          </ol>
        </>
      )}
    </>
  );
}

function UsersArt() {
  const people = [
    { initials: "AD", name: "Administrador", role: "Todo el sistema" },
    { initials: "C1", name: "Cajero", role: "Vende y cobra" },
    { initials: "C2", name: "Cajero", role: "Vende y cobra" },
  ];
  return (
    <div className="w-full max-w-[16rem]" aria-hidden>
      <p className="mb-3 text-[11px] font-semibold uppercase tracking-wide text-pf-primary-hover">Cada quien con su usuario</p>
      <ul className="space-y-2">
        {people.map((p, i) => (
          <li
            key={p.initials}
            className="pf-ob-rise flex items-center gap-3 rounded-xl border border-pf-border bg-pf-surface-elevated px-3 py-2.5 shadow-sm"
            style={{ animationDelay: `${120 + i * 140}ms` }}
          >
            <span className={`grid size-8 shrink-0 place-items-center rounded-full text-xs font-bold ${i === 0 ? "bg-pf-primary text-[color:var(--pf-primary-foreground)]" : "bg-pf-primary-soft text-pf-primary-hover"}`}>
              {p.initials}
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-semibold text-pf-text">{p.name}</span>
              <span className="block text-xs text-pf-text-tertiary">{p.role}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function DownloadArt() {
  return (
    <div className="flex flex-col items-center" aria-hidden>
      <div className="pf-ob-pop relative grid size-28 place-items-center rounded-3xl border border-pf-border bg-pf-surface-elevated shadow-[var(--pf-shadow-card)] md:size-32">
        <Monitor className="size-14 text-pf-primary" strokeWidth={1.5} />
        <span className="pf-ob-rise absolute -bottom-3 -right-3 grid size-11 place-items-center rounded-full bg-pf-primary text-[color:var(--pf-primary-foreground)] shadow-lg" style={{ animationDelay: "260ms" }}>
          <Download className="size-5" />
        </span>
      </div>
      <p className="mt-5 text-sm font-semibold text-pf-text">MultiPOS para Windows</p>
    </div>
  );
}

/** Tarjeta de Inicio: sigue visible hasta que el administrador termina el asistente. */
export function OnboardingReminder({ className = "" }: { className?: string }) {
  const { token, user } = useAuth();
  const [pending, setPending] = useState(false);
  const isAdmin = user?.role === "admin";

  useEffect(() => {
    if (!isAdmin || !token) return;
    let cancelled = false;
    const check = () =>
      apiFetch<{ general?: Record<string, unknown> }>("/api/settings", { token })
        .then((s) => {
          if (!cancelled) setPending(isOnboardingPending(s.general?.onboarding));
        })
        .catch(() => undefined);
    void check();
    window.addEventListener("pf-settings-saved", check);
    return () => {
      cancelled = true;
      window.removeEventListener("pf-settings-saved", check);
    };
  }, [isAdmin, token]);

  if (!isAdmin || !pending) return null;
  return (
    <section
      aria-label="Configuración inicial pendiente"
      className={`pf-ob-rise flex flex-col gap-3 rounded-[var(--radius-pf)] border border-pf-primary/40 bg-pf-primary-soft p-4 sm:flex-row sm:items-center sm:justify-between ${className}`}
    >
      <div>
        <p className="text-sm font-semibold text-pf-text">Tu caja todavía no está configurada</p>
        <p className="mt-0.5 text-sm text-pf-text-tertiary">Elige tu usuario y contraseña y responde unas preguntas (unos 3 minutos) para que funcione como tu negocio.</p>
      </div>
      <button
        type="button"
        onClick={openOnboarding}
        className="pf-btn-primary-gradient inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold"
      >
        Configurar ahora <ArrowRight className="size-4" aria-hidden />
      </button>
    </section>
  );
}
