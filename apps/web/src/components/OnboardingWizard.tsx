import {
  ArrowLeft,
  ArrowRight,
  Banknote,
  Boxes,
  Check,
  ClipboardList,
  CreditCard,
  FileText,
  Landmark,
  Package,
  Receipt,
  ScanBarcode,
  ShoppingCart,
  Store,
  Wallet,
  X,
} from "lucide-react";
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


type Draft = {
  name: string;
  taxId: string;
  phone: string;
  address: string;
  barcodeFast: boolean;
  allowNegative: boolean;
  showStock: boolean;
  terms: string[];
  tax: number;
  roundTotals: boolean;
};

type Loaded = {
  general: Record<string, unknown>;
  posBehavior: PosBehavior;
  org: { name: string; taxId: string; phone: string; address: string };
};

const STEP_IDS = ["bienvenida", "negocio", "vender", "inventario", "cobro", "listo"] as const;
type StepId = (typeof STEP_IDS)[number];
/** Pasos con progreso (sin la bienvenida ni el cierre). */
const PROGRESS_STEPS = STEP_IDS.slice(1, -1);

const PAYMENT_OPTIONS = [
  { value: "TARJETA", label: "Tarjeta", icon: CreditCard },
  { value: "TRANSFERENCIA", label: "Transferencia", icon: Landmark },
  { value: "DEPOSITO", label: "Depósito", icon: Landmark },
  { value: "CHEQUE", label: "Cheque", icon: FileText },
  { value: "CREDITO", label: "Crédito a clientes", icon: ClipboardList },
] as const;

const SKIP_ROUTES = /\/(ticket|comprobante)$/;

function draftFrom(loaded: Loaded): Draft {
  const pb = loaded.posBehavior;
  return {
    ...loaded.org,
    barcodeFast: pb.barcodeAddsLineDirectly && pb.barcodeFocusAfterAdd === "quickAdd",
    allowNegative: pb.warnOutOfStock,
    showStock: pb.showStockWhileSelling,
    terms: pb.allowedSaleTerms.filter((t) => PAYMENT_OPTIONS.some((o) => o.value === t)),
    tax: pb.defaultTaxPercent,
    roundTotals: pb.roundTotals,
  };
}

/**
 * Asistente de configuración inicial. Se abre solo la primera vez que entra un administrador;
 * si lo salta, Inicio muestra una tarjeta para retomarlo y Configuración un botón para volver a abrirlo.
 */
export function OnboardingWizard() {
  const { token, user, organization, refreshMe } = useAuth();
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
    return next;
  }, [token]);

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
        void (step === "listo" ? setOpen(false) : skip());
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, step, skip]);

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
      setError("Escribe el nombre de tu negocio.");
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
        defaultTaxPercent: draft.tax,
        roundTotals: draft.roundTotals,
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
      setStepIndex(STEP_IDS.indexOf("listo"));
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo guardar. Revisa tu conexión e inténtalo de nuevo.");
    } finally {
      setBusy(false);
    }
  }

  const goTo = (path: string) => {
    setOpen(false);
    navigate(path);
  };

  const progressIndex = PROGRESS_STEPS.indexOf(step as (typeof PROGRESS_STEPS)[number]);
  const firstName = (user?.displayName || "").split(" ")[0];
  const businessName = draft.name.trim() || organization?.name || "tu negocio";
  const symbol = organization?.currencySymbol || "L";

  return (
    <div className="pf-ob-backdrop fixed inset-0 z-[70] flex items-end justify-center bg-black/45 sm:items-center sm:p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="pf-ob-title"
        className="pf-ob-panel relative flex h-[100dvh] w-full max-w-4xl flex-col overflow-hidden bg-pf-surface-elevated shadow-2xl sm:h-auto sm:max-h-[min(44rem,calc(100dvh-2rem))] sm:rounded-2xl md:grid md:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]"
      >
        <div className="relative h-44 shrink-0 overflow-hidden bg-pf-primary-soft sm:h-52 md:h-auto">
          <div key={step} className="pf-ob-art absolute inset-0 flex items-center justify-center">
            <Illustration step={step} draft={draft} symbol={symbol} businessName={businessName} />
          </div>
        </div>

        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex items-center gap-3 px-5 pt-4 sm:px-7 sm:pt-6">
            {progressIndex >= 0 ? (
              <div className="flex flex-1 items-center gap-1.5" aria-label={`Paso ${progressIndex + 1} de ${PROGRESS_STEPS.length}`}>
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
            {step !== "listo" ? (
              <button
                type="button"
                onClick={() => void skip()}
                className="inline-flex min-h-9 items-center gap-1 rounded-lg px-2 text-sm font-medium text-pf-text-tertiary hover:bg-pf-surface-muted hover:text-pf-text"
              >
                Saltar por ahora <X className="size-4" aria-hidden />
              </button>
            ) : null}
          </div>

          <form
            className="flex min-h-0 flex-1 flex-col"
            onSubmit={(e) => {
              e.preventDefault();
              if (busy) return;
              if (step === "cobro") void finish();
              else if (step !== "listo") go(1);
            }}
          >
            <div key={step} className={`pf-ob-step min-h-0 flex-1 overflow-y-auto px-5 pb-4 pt-4 sm:px-7 ${direction === "back" ? "pf-ob-back" : ""}`}>
              {progressIndex >= 0 ? (
                <p className="text-xs font-semibold text-pf-primary-hover">Paso {progressIndex + 1} de {PROGRESS_STEPS.length}</p>
              ) : null}
              <StepBody
                step={step}
                draft={draft}
                set={set}
                firstName={firstName}
                businessName={businessName}
                headingRef={headingRef}
                goTo={goTo}
              />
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
                  onClick={() => goTo("/venta")}
                  className="pf-btn-primary-gradient inline-flex min-h-11 items-center gap-2 rounded-lg px-5 text-sm font-semibold"
                >
                  Empezar a vender <ArrowRight className="size-4" aria-hidden />
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={busy}
                  className="pf-btn-primary-gradient inline-flex min-h-11 items-center gap-2 rounded-lg px-5 text-sm font-semibold disabled:opacity-60"
                >
                  {step === "bienvenida" ? "Empezar" : step === "cobro" ? (busy ? "Guardando…" : "Guardar y terminar") : "Siguiente"}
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
  firstName,
  businessName,
  headingRef,
  goTo,
}: {
  step: StepId;
  draft: Draft;
  set: <K extends keyof Draft>(key: K, value: Draft[K]) => void;
  firstName: string;
  businessName: string;
  headingRef: RefObject<HTMLHeadingElement | null>;
  goTo: (path: string) => void;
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
          {heading(firstName ? `Hola, ${firstName}. Dejemos listo ${businessName}` : `Dejemos listo ${businessName}`)}
          {lead("Son 4 pasos rápidos: tus datos, el lector de códigos, el inventario y las formas de pago.")}
          <ul className="mt-5 space-y-3 text-sm text-pf-text-secondary">
            {[
              { icon: ScanBarcode, text: "Vender rápido con lector de código de barras" },
              { icon: Boxes, text: "Qué hacer cuando se acaba un producto" },
              { icon: Wallet, text: "Formas de pago e impuesto" },
            ].map(({ icon: Icon, text }, i) => (
              <li key={text} className="pf-ob-rise flex items-center gap-3" style={{ animationDelay: `${120 + i * 70}ms` }}>
                <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-pf-primary-soft text-pf-primary-hover">
                  <Icon className="size-[18px]" aria-hidden />
                </span>
                {text}
              </li>
            ))}
          </ul>
          <p className="mt-5 text-xs text-pf-muted">Todo se puede cambiar después en Configuración.</p>
        </>
      );

    case "negocio":
      return (
        <>
          {heading("Tu negocio")}
          {lead("Así aparece en tus tickets y comprobantes.")}
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <label className="text-sm font-medium text-pf-text sm:col-span-2">
              Nombre del negocio
              <input className={inputClass} value={draft.name} onChange={(e) => set("name", e.target.value)} maxLength={100} required autoComplete="organization" />
            </label>
            <label className="text-sm font-medium text-pf-text">
              RTN (opcional)
              <input className={inputClass} value={draft.taxId} onChange={(e) => set("taxId", e.target.value)} maxLength={20} inputMode="numeric" />
            </label>
            <label className="text-sm font-medium text-pf-text">
              Teléfono (opcional)
              <input className={inputClass} value={draft.phone} onChange={(e) => set("phone", e.target.value)} maxLength={30} type="tel" autoComplete="tel" />
            </label>
            <label className="text-sm font-medium text-pf-text sm:col-span-2">
              Dirección (opcional)
              <input className={inputClass} value={draft.address} onChange={(e) => set("address", e.target.value)} maxLength={160} autoComplete="street-address" />
            </label>
          </div>
        </>
      );

    case "vender":
      return (
        <>
          {heading("¿Usas lector de código de barras?")}
          {lead("La pistola que lee el código del producto. Si no tienes, igual puedes buscar por nombre.")}
          <div className="mt-4 grid gap-2.5" role="radiogroup" aria-label="Lector de código de barras">
            <Choice
              selected={draft.barcodeFast}
              onSelect={() => set("barcodeFast", true)}
              icon={ScanBarcode}
              title="Sí, vendo escaneando"
              text="Al escanear, el producto entra solo a la venta y el lector queda listo para el siguiente."
            />
            <Choice
              selected={!draft.barcodeFast}
              onSelect={() => set("barcodeFast", false)}
              icon={ShoppingCart}
              title="No, busco los productos"
              text="Escribes el nombre o código y eliges la cantidad antes de agregarlo."
            />
          </div>
        </>
      );

    case "inventario":
      return (
        <>
          {heading("¿Qué pasa si se acaba un producto?")}
          {lead("Cada venta descuenta del inventario. Elige qué hace la caja cuando ya no quedan unidades.")}
          <div className="mt-4 grid gap-2.5" role="radiogroup" aria-label="Producto sin existencia">
            <Choice
              selected={!draft.allowNegative}
              onSelect={() => set("allowNegative", false)}
              icon={Package}
              title="Bloquear la venta (recomendado)"
              text="La caja no deja vender un producto sin existencia. Así tu inventario siempre cuadra."
            />
            <Choice
              selected={draft.allowNegative}
              onSelect={() => set("allowNegative", true)}
              icon={Boxes}
              title="Permitir vender sin existencia"
              text="La venta se hace igual y la existencia queda en negativo hasta que registres la compra."
            />
          </div>
          <div className="mt-5 border-t border-pf-border-soft pt-4">
            <Switch
              checked={draft.showStock}
              onChange={(v) => set("showStock", v)}
              label="Mostrar la existencia al vender"
              hint="Al buscar un producto ves cuántas unidades quedan."
            />
          </div>
        </>
      );

    case "cobro":
      return (
        <>
          {heading("¿Cómo te pagan?")}
          {lead("Efectivo siempre está activo. Marca las demás formas que aceptas.")}
          <div className="mt-4 flex flex-wrap gap-2">
            <span className="inline-flex min-h-10 items-center gap-2 rounded-full border border-pf-primary bg-pf-primary-soft px-3.5 text-sm font-semibold text-pf-text">
              <Banknote className="size-4 text-pf-primary-hover" aria-hidden /> Efectivo
            </span>
            {PAYMENT_OPTIONS.map(({ value, label, icon: Icon }) => {
              const on = draft.terms.includes(value);
              return (
                <button
                  key={value}
                  type="button"
                  role="checkbox"
                  aria-checked={on}
                  onClick={() => set("terms", on ? draft.terms.filter((t) => t !== value) : [...draft.terms, value])}
                  className={`inline-flex min-h-10 items-center gap-2 rounded-full border px-3.5 text-sm font-semibold transition-colors ${
                    on ? "border-pf-primary bg-pf-primary-soft text-pf-text" : "border-pf-border bg-pf-surface text-pf-text-secondary hover:border-pf-border-strong"
                  }`}
                >
                  {on ? <Check className="size-4 text-pf-primary-hover" aria-hidden /> : <Icon className="size-4" aria-hidden />}
                  {label}
                </button>
              );
            })}
          </div>
          <div className="mt-5 border-t border-pf-border-soft pt-4">
            <p className="text-sm font-medium text-pf-text">Impuesto sobre ventas (ISV) por defecto</p>
            <div className="mt-2 flex flex-wrap items-center gap-2" role="radiogroup" aria-label="Impuesto por defecto">
              {[15, 18, 0].map((value) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={draft.tax === value}
                  onClick={() => set("tax", value)}
                  className={`min-h-10 rounded-lg border px-3.5 text-sm font-semibold tabular-nums transition-colors ${
                    draft.tax === value ? "border-pf-primary bg-pf-primary-soft text-pf-text" : "border-pf-border bg-pf-surface text-pf-text-secondary"
                  }`}
                >
                  {value === 0 ? "Exento" : `${value} %`}
                </button>
              ))}
            </div>
            <div className="mt-4">
              <Switch
                checked={draft.roundTotals}
                onChange={(v) => set("roundTotals", v)}
                label="Redondear el total a lempiras enteros"
                hint="Útil si no manejas centavos en efectivo."
              />
            </div>
          </div>
        </>
      );

    case "listo":
      return (
        <>
          {heading(`${businessName} está listo para vender`)}
          {lead("Guardamos tu configuración. Esto es lo que sigue:")}
          <div className="mt-4 grid gap-2.5">
            <NextAction icon={Package} title="Agrega tus productos" text="Uno por uno o importando tu Excel." onClick={() => goTo("/productos")} />
            <NextAction icon={Wallet} title="Abre la caja" text="Indica con cuánto efectivo empiezas el turno." onClick={() => goTo("/caja")} />
            <NextAction icon={FileText} title="Carga tu CAI del SAR" text="Para numerar facturas con tu rango autorizado." onClick={() => goTo("/configuracion?seccion=ticket")} />
          </div>
        </>
      );
  }
}

function Choice({
  selected,
  onSelect,
  icon: Icon,
  title,
  text,
}: {
  selected: boolean;
  onSelect: () => void;
  icon: typeof Store;
  title: string;
  text: string;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      className={`flex w-full items-center gap-3 rounded-xl border px-3.5 py-3 text-left transition-[border-color,background-color,transform] duration-200 active:scale-[0.99] ${
        selected ? "border-pf-primary bg-pf-primary-soft" : "border-pf-border bg-pf-surface hover:border-pf-border-strong"
      }`}
    >
      <span className={`grid size-10 shrink-0 place-items-center rounded-lg ${selected ? "bg-pf-primary text-[color:var(--pf-primary-foreground)]" : "bg-pf-surface-muted text-pf-text-secondary"}`}>
        <Icon className="size-5" aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold text-pf-text">{title}</span>
        <span className="mt-0.5 block text-sm text-pf-text-tertiary">{text}</span>
      </span>
      <span className={`grid size-5 shrink-0 place-items-center rounded-full border-2 ${selected ? "border-pf-primary bg-pf-primary" : "border-pf-border-strong"}`} aria-hidden>
        {selected ? <Check className="size-3 text-white" strokeWidth={3} /> : null}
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

function NextAction({ icon: Icon, title, text, onClick }: { icon: typeof Store; title: string; text: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="group flex w-full items-center gap-3 rounded-xl border border-pf-border bg-pf-surface px-3.5 py-3 text-left transition-colors hover:border-pf-primary"
    >
      <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-pf-primary-soft text-pf-primary-hover">
        <Icon className="size-5" aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold text-pf-text">{title}</span>
        <span className="mt-0.5 block text-sm text-pf-text-tertiary">{text}</span>
      </span>
      <ArrowRight className="size-4 shrink-0 text-pf-muted transition-transform group-hover:translate-x-0.5" aria-hidden />
    </button>
  );
}

/* ───────────────────────── Ilustraciones animadas ───────────────────────── */

function Illustration({ step, draft, symbol, businessName }: { step: StepId; draft: Draft; symbol: string; businessName: string }) {
  switch (step) {
    case "bienvenida":
      return <WelcomeArt />;
    case "negocio":
      return <TicketHeaderArt draft={draft} businessName={businessName} />;
    case "vender":
      return <ScannerArt fast={draft.barcodeFast} symbol={symbol} />;
    case "inventario":
      return <StockArt allowNegative={draft.allowNegative} />;
    case "cobro":
      return <PaymentArt draft={draft} symbol={symbol} />;
    case "listo":
      return <DoneArt />;
  }
}

function ArtCard({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-2xl border border-pf-border bg-pf-surface-elevated shadow-[var(--pf-shadow-card)] ${className}`}>{children}</div>;
}

function WelcomeArt() {
  const orbit = [ScanBarcode, Package, Receipt, Wallet];
  return (
    <div className="relative size-48 md:size-64" aria-hidden>
      <div className="pf-ob-pop absolute inset-0 m-auto grid size-24 place-items-center rounded-3xl bg-pf-primary text-[color:var(--pf-primary-foreground)] shadow-lg md:size-28">
        <Store className="size-11 md:size-12" strokeWidth={1.6} />
      </div>
      {orbit.map((Icon, i) => (
        <span
          key={i}
          className="pf-ob-float absolute grid size-11 place-items-center rounded-xl border border-pf-border bg-pf-surface-elevated text-pf-primary-hover shadow-sm"
          style={{
            top: ["2%", "18%", "68%", "74%"][i],
            left: ["14%", "76%", "80%", "4%"][i],
            animationDelay: `${i * 0.6}s`,
          }}
        >
          <Icon className="size-5" />
        </span>
      ))}
    </div>
  );
}

function TicketHeaderArt({ draft, businessName }: { draft: Draft; businessName: string }) {
  return (
    <ArtCard className="pf-ob-rise w-56 px-5 py-5 font-mono text-[11px] leading-5 text-pf-text md:w-64">
      <p className="text-center text-sm font-bold uppercase leading-5 break-words">{businessName}</p>
      {draft.taxId.trim() ? <p className="text-center">RTN {draft.taxId.trim()}</p> : <p className="text-center text-pf-muted">RTN —</p>}
      {draft.phone.trim() ? <p className="text-center">Tel. {draft.phone.trim()}</p> : null}
      {draft.address.trim() ? <p className="text-center break-words">{draft.address.trim()}</p> : null}
      <p className="my-2 border-t border-dashed border-pf-border-strong" />
      <p className="flex justify-between"><span>Producto</span><span>L 0.00</span></p>
      <p className="flex justify-between font-bold"><span>TOTAL</span><span>L 0.00</span></p>
      <p className="mt-2 text-center text-pf-muted">¡Gracias por su compra!</p>
    </ArtCard>
  );
}

function ScannerArt({ fast, symbol }: { fast: boolean; symbol: string }) {
  return (
    <div className="relative flex items-center gap-4" aria-hidden>
      <ArtCard className="relative w-32 overflow-hidden px-3 py-3 md:w-36">
        <div className="flex h-14 items-end gap-[3px]">
          {[3, 1, 2, 1, 3, 2, 1, 1, 3, 1, 2, 3, 1, 2, 1, 3].map((w, i) => (
            <span key={i} className="h-full bg-pf-text" style={{ width: `${w}px` }} />
          ))}
        </div>
        <p className="mt-1.5 font-mono text-[10px] tracking-widest text-pf-text-secondary">7 401234 56789</p>
        <span className="pf-ob-scan absolute inset-x-1 top-3 h-0.5 rounded-full bg-pf-danger shadow-[0_0_10px_2px_rgba(220,38,38,0.45)]" />
      </ArtCard>
      <ArrowRight className="size-5 text-pf-primary-hover" />
      <ArtCard className="w-36 px-3 py-3 md:w-40">
        <div className="flex items-center justify-between text-xs font-semibold text-pf-text">
          <span className="inline-flex items-center gap-1"><ShoppingCart className="size-3.5" /> Venta</span>
          <span className="pf-ob-bump grid size-5 place-items-center rounded-full bg-pf-primary text-[10px] text-white">+1</span>
        </div>
        <div className="pf-ob-line mt-2 rounded-lg bg-pf-primary-soft px-2 py-1.5 text-[11px] text-pf-text">
          <p className="font-semibold">Café molido 1 lb</p>
          <p className="text-pf-text-tertiary">{symbol} 120.00</p>
        </div>
        <p className="mt-2 text-[10px] text-pf-text-tertiary">{fast ? "Entra solo, sin clics" : "Abre el catálogo para confirmar"}</p>
      </ArtCard>
    </div>
  );
}

function StockArt({ allowNegative }: { allowNegative: boolean }) {
  return (
    <div className="flex items-center gap-5" aria-hidden>
      <ArtCard className="w-40 px-4 py-4 text-center md:w-44">
        <Package className="mx-auto size-9 text-pf-primary-hover" strokeWidth={1.6} />
        <p className="mt-2 text-xs font-semibold text-pf-text-secondary">Existencia</p>
        <div className="relative mx-auto mt-1 h-10 w-16 overflow-hidden text-3xl font-bold tabular-nums text-pf-text">
          <span className="pf-ob-count-out absolute inset-0">3</span>
          <span className="pf-ob-count-in absolute inset-0">2</span>
        </div>
        <p className={`mt-2 rounded-md px-2 py-1 text-[11px] font-semibold ${allowNegative ? "bg-pf-warning-soft text-pf-text" : "bg-pf-success/10 text-pf-success"}`}>
          {allowNegative ? "En 0: se vende igual" : "En 0: venta bloqueada"}
        </p>
      </ArtCard>
      <div className="relative h-24 w-14">
        <span className="pf-ob-ship absolute left-0 top-6 grid size-9 place-items-center rounded-lg bg-pf-primary text-white shadow">
          <Package className="size-4" />
        </span>
        <ShoppingCart className="absolute bottom-0 right-0 size-9 text-pf-text-secondary" strokeWidth={1.6} />
      </div>
    </div>
  );
}

function PaymentArt({ draft, symbol }: { draft: Draft; symbol: string }) {
  const subtotal = 100;
  const total = subtotal * (1 + draft.tax / 100);
  const shown = draft.roundTotals ? Math.round(total) : total;
  const chips = ["Efectivo", ...PAYMENT_OPTIONS.filter((o) => draft.terms.includes(o.value)).map((o) => o.label)];
  return (
    <ArtCard className="pf-ob-rise w-56 px-5 py-4 md:w-64" >
      <div aria-hidden>
        <div className="flex justify-between text-xs text-pf-text-tertiary"><span>Subtotal</span><span className="tabular-nums">{symbol} {subtotal.toFixed(2)}</span></div>
        <div className="mt-1 flex justify-between text-xs text-pf-text-tertiary"><span>{draft.tax ? `ISV ${draft.tax} %` : "Exento"}</span><span className="tabular-nums">{symbol} {(total - subtotal).toFixed(2)}</span></div>
        <div className="mt-2 flex items-baseline justify-between border-t border-pf-border-soft pt-2">
          <span className="text-sm font-semibold text-pf-text">Total</span>
          <span key={shown} className="pf-ob-pop text-2xl font-bold tabular-nums text-pf-text">{symbol} {shown.toFixed(2)}</span>
        </div>
        <div className="mt-3 flex flex-wrap gap-1.5">
          {chips.map((label, i) => (
            <span key={label} className="pf-ob-rise rounded-full bg-pf-primary-soft px-2.5 py-1 text-[11px] font-semibold text-pf-text" style={{ animationDelay: `${i * 60}ms` }}>
              {label}
            </span>
          ))}
        </div>
      </div>
    </ArtCard>
  );
}

function DoneArt() {
  return (
    <div className="relative grid size-48 place-items-center md:size-56" aria-hidden>
      {Array.from({ length: 10 }, (_, i) => (
        <span
          key={i}
          className="pf-ob-spark absolute size-2 rounded-full"
          style={{
            background: i % 3 === 0 ? "var(--pf-primary)" : i % 3 === 1 ? "var(--pf-success)" : "var(--pf-warning)",
            transform: `rotate(${i * 36}deg) translateY(-5.5rem)`,
            animationDelay: `${150 + (i % 5) * 40}ms`,
          }}
        />
      ))}
      <svg viewBox="0 0 96 96" className="size-28 md:size-32">
        <circle cx="48" cy="48" r="44" className="fill-pf-success" />
        <path d="M28 49 L42 63 L68 35" fill="none" stroke="white" strokeWidth="8" strokeLinecap="round" strokeLinejoin="round" className="pf-ob-check" />
      </svg>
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
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-pf-primary text-[color:var(--pf-primary-foreground)]">
          <Store className="size-5" aria-hidden />
        </span>
        <div>
          <p className="text-sm font-semibold text-pf-text">Termina de configurar tu negocio</p>
          <p className="mt-0.5 text-sm text-pf-text-tertiary">4 pasos rápidos: datos del negocio, lector de códigos, inventario y formas de pago.</p>
        </div>
      </div>
      <button
        type="button"
        onClick={openOnboarding}
        className="pf-btn-primary-gradient inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold"
      >
        Continuar <ArrowRight className="size-4" aria-hidden />
      </button>
    </section>
  );
}
