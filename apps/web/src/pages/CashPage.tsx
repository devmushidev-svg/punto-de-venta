import {
  ArrowDownUp,
  ArrowRight,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  DoorClosed,
  ExternalLink,
  Printer,
  Receipt,
  RefreshCw,
  UserCheck,
  Wallet,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { apiDownload, apiFetch } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { CashOpeningForm } from "../components/CashOpeningForm";
import { Button, Card, Field, Input, Modal, Select } from "../components/ui";
import { formatDate, formatMoney, formatTimeOnly } from "../lib/format";
import { cashSessionSince } from "../lib/cashSessionAge";
import { hasPermission, PERMISSION_KEYS } from "../lib/permissions";
import { saleTermsLabel } from "../lib/saleTerms";

type Session = {
  id: string;
  openedAt: string;
  closedAt: string | null;
  openingCash: number;
  closingCash: number | null;
  expectedCash: number | null;
};

type DiaryMovement = {
  id: string;
  category: string;
  amount: number;
  hasVoucher: boolean;
  note: string | null;
  linkedExpenseId?: string | null;
  linkedAdvanceId?: string | null;
  createdAt: string;
};

type ExpenseBookLite = {
  id: string;
  name: string;
  categories: { id: string; name: string }[];
};

type EmployeeLite = {
  id: string;
  name: string;
  employeeCode?: string | null;
  active: boolean;
};

type Diary = {
  session: Session | null;
  saleCount: number;
  contadoTotal: number;
  tarjetaTotal: number;
  /** Ventas pagadas por transferencia u otros medios no efectivo: no entran al cajón. */
  transferenciaTotal?: number;
  otrosNoEfectivoTotal?: number;
  efectivoVentasTotal: number;
  creditoTotal: number;
  creditoCobrado: number;
  creditoPendiente: number;
  ventasTotal: number;
  gastosSesion: number;
  movementNet: number;
  movements: DiaryMovement[];
  efectivoCajaSugerido: number;
  cashDifference: number | null;
  sales: {
    id: string;
    total: number;
    paid: number;
    terms: string;
    saleDate: string;
    invoiceNumber: string | null;
  }[];
};

type AdminSummary = {
  sessions: {
    sessionId: string;
    user: { id: string; displayName: string };
    openedAt: string;
    closedAt: string | null;
    ventasTotal: number;
    efectivoCajaSugerido: number;
  }[];
  totals: { ventasTotal: number; efectivoCajaSugerido: number };
};

const CATEGORIES = [
  { value: "GASTO", label: "Gasto" },
  { value: "INGRESO", label: "Ingreso" },
  { value: "PAGO_ABONO", label: "Pago / abono" },
  { value: "RETIRO", label: "Retiro" },
  { value: "AJUSTE_TARJETA", label: "Ajuste tarjeta" },
];

/** Categorías que crea el sistema (no se eligen a mano en "Nuevo movimiento"). */
const SYSTEM_CATEGORIES = [{ value: "DEVOLUCION", label: "Devolución a cliente" }];

const categoryLabel = (value: string) =>
  [...CATEGORIES, ...SYSTEM_CATEGORIES].find((c) => c.value === value)?.label ?? value;

function localDate(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function validMoney(value: string) {
  return value.trim() !== "" && Number.isFinite(Number(value)) && Number(value) >= 0;
}

function termBadgeClass(terms: string): string {
  const t = (terms ?? "").trim().toUpperCase();
  if (t === "TRANSFERENCIA" || t === "DEPOSITO" || t === "TARJETA") {
    return "bg-pf-info-soft text-pf-info";
  }
  if (t === "CREDITO" || /^\d+\s*DIAS?$/.test(t)) {
    return "bg-pf-warning-soft text-pf-warning";
  }
  return "bg-pf-success-soft text-pf-success";
}

function useCashResource<T>(
  url: string | null,
  revision: number,
): { data?: T; error?: string } {
  const { token } = useAuth();
  const [result, setResult] = useState<{
    key: string;
    data?: T;
    error?: string;
  }>();
  const key = `${url}:${revision}:${token}`;
  useEffect(() => {
    if (!url || !token) return;
    let active = true;
    apiFetch<T>(url, { token }).then(
      (data) => {
        if (active) setResult({ key, data });
      },
      (e) => {
        if (active) {
          setResult({
            key,
            error: e instanceof Error ? e.message : "No se pudo conectar con el sistema.",
          });
        }
      },
    );
    return () => {
      active = false;
    };
  }, [url, token, key]);
  return result?.key === key ? result : {};
}

function LoadState({ error, retry }: { error?: string; retry: () => void }) {
  return (
    <Card className="mx-auto max-w-md rounded-2xl p-8 text-center">
      <div className="space-y-3" role={error ? "alert" : "status"}>
        <h2 className="text-base font-semibold text-pf-text">
          {error ? "No pudimos consultar la caja" : "Consultando la caja…"}
        </h2>
        <p className="text-sm text-pf-text-tertiary">
          {error ?? "Estamos obteniendo el estado y los movimientos del turno."}
        </p>
        {error && (
          <Button variant="secondary" onClick={retry}>
            Volver a intentar
          </Button>
        )}
      </div>
    </Card>
  );
}

export function CashPage() {
  const { user } = useAuth();
  const [view, setView] = useState<"current" | "history">("current");
  const [revision, setRevision] = useState(0);
  const refresh = () => setRevision((v) => v + 1);

  const todayLabel = new Date().toLocaleDateString("es-HN", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });

  return (
    <div className="mx-auto max-w-[82rem] space-y-5 pf-safe-page">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-pf-text">Caja</h1>
          <p className="mt-1 text-sm text-pf-text-tertiary">
            {user?.displayName} <span aria-hidden>·</span> {todayLabel}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <nav
            className="inline-flex rounded-xl border border-pf-border bg-pf-surface-elevated p-1 shadow-[var(--pf-shadow-warm-sm)]"
            aria-label="Vistas de caja"
          >
            <button
              type="button"
              aria-current={view === "current" ? "page" : undefined}
              onClick={() => setView("current")}
              className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg px-3.5 text-sm font-semibold transition-all ${
                view === "current"
                  ? "bg-pf-primary text-[color:var(--pf-primary-foreground)] shadow-sm"
                  : "text-pf-text-secondary hover:bg-pf-surface hover:text-pf-text"
              }`}
            >
              <Wallet className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
              Mi caja
            </button>
            <button
              type="button"
              aria-current={view === "history" ? "page" : undefined}
              onClick={() => setView("history")}
              className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg px-3.5 text-sm font-semibold transition-all ${
                view === "history"
                  ? "bg-pf-primary text-[color:var(--pf-primary-foreground)] shadow-sm"
                  : "text-pf-text-secondary hover:bg-pf-surface hover:text-pf-text"
              }`}
            >
              <BookOpen className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
              Diario digital
            </button>
          </nav>

          <Button
            type="button"
            variant="secondary"
            aria-label="Actualizar caja"
            className="min-h-10 shrink-0"
            onClick={refresh}
          >
            <RefreshCw className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
            Actualizar
          </Button>
        </div>
      </div>

      {view === "current" ? (
        <CurrentCash
          revision={revision}
          refresh={refresh}
          showHistory={() => setView("history")}
        />
      ) : (
        <CashHistory revision={revision} refresh={refresh} />
      )}
    </div>
  );
}

function CurrentCash({
  revision,
  refresh,
  showHistory,
}: {
  revision: number;
  refresh: () => void;
  showHistory: () => void;
}) {
  const { token, organization, user } = useAuth();
  const { data: diary, error } = useCashResource<Diary>(
    "/api/cash-sessions/current/diary",
    revision,
  );
  const sym = organization?.currencySymbol ?? "L";
  const [modalTask, setModalTask] = useState<"none" | "movement" | "close">("none");
  const [closing, setClosing] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [notice, setNotice] = useState("");
  const session = diary?.session;

  async function closeSession() {
    if (!token || !session || busy) return;
    if (!validMoney(closing)) {
      setErr("Ingrese un monto válido, igual o mayor que cero.");
      return;
    }
    setBusy(true);
    setErr("");
    setNotice("");
    try {
      await apiFetch(`/api/cash-sessions/${session.id}/close`, {
        method: "POST",
        token,
        body: JSON.stringify({
          closingCash: Number(closing),
          notes: notes.trim() || undefined,
        }),
      });
      setNotice("Caja cerrada. El resumen quedó disponible en el diario digital.");
      setClosing("");
      setNotes("");
      setModalTask("none");
      refresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "No se pudo guardar. Intente de nuevo.");
    } finally {
      setBusy(false);
    }
  }

  function openTask(next: "movement" | "close") {
    setErr("");
    setNotice("");
    if (next === "close") {
      setClosing("");
      setNotes("");
    }
    setModalTask(next);
  }

  if (!diary) return <LoadState error={error} retry={refresh} />;

  const nonCashTotal =
    diary.tarjetaTotal + (diary.transferenciaTotal ?? 0) + (diary.otrosNoEfectivoTotal ?? 0);

  const difference = validMoney(closing)
    ? Math.round((Number(closing) - diary.efectivoCajaSugerido) * 100) / 100
    : null;

  const canCxc = hasPermission(user, PERMISSION_KEYS.ACCOUNTS_RECEIVABLE);
  const canCxp = hasPermission(user, PERMISSION_KEYS.ACCOUNTS_PAYABLE);
  const canExpenses = user?.role === "admin" || hasPermission(user, PERMISSION_KEYS.EXPENSES_VIEW);

  return (
    <>
      {notice && (
        <div
          role="status"
          className="flex items-center gap-2.5 rounded-2xl border border-pf-success-soft bg-pf-success-soft px-4 py-3 text-sm font-medium text-pf-success"
        >
          <Check className="h-4 w-4 shrink-0" strokeWidth={2.5} aria-hidden />
          {notice}
        </div>
      )}

      {!session ? (
        <div className="space-y-4">
          <Card className="overflow-hidden rounded-2xl p-0">
            <div className="grid lg:grid-cols-[1.05fr_1fr]">
              <div className="flex flex-col justify-center bg-pf-surface/65 p-7 sm:p-10">
                <span className="inline-flex w-fit items-center gap-2 rounded-full border border-pf-border-strong bg-pf-surface-elevated px-3 py-1 text-xs font-semibold text-pf-text-secondary">
                  <span className="h-2 w-2 rounded-full bg-pf-muted" aria-hidden />
                  Caja cerrada
                </span>
                <h2 className="mt-5 text-3xl font-bold tracking-tight text-pf-text">
                  Abra su caja para empezar
                </h2>
                <p className="mt-3 max-w-[38ch] text-sm leading-relaxed text-pf-text-secondary">
                  Cuente el efectivo que tiene en el cajón. Ese será su fondo inicial para dar cambio.
                </p>
                <p className="mt-5 text-xs text-pf-text-tertiary">
                  Las ventas, abonos y movimientos se irán sumando automáticamente a su turno.
                </p>
              </div>
              <div className="flex flex-col justify-center bg-pf-surface-elevated p-7 sm:p-10">
                {token && (
                  <CashOpeningForm
                    token={token}
                    symbol={sym}
                    className="space-y-4"
                    onOpened={() => {
                      setNotice("Caja abierta. Ya puede empezar a vender.");
                      refresh();
                    }}
                  />
                )}
              </div>
            </div>
          </Card>

          <Card className="flex flex-wrap items-center justify-between gap-4 rounded-2xl px-6 py-4">
            <div>
              <h3 className="text-sm font-semibold text-pf-text">¿Busca un cierre anterior?</h3>
              <p className="mt-0.5 text-xs text-pf-text-tertiary">
                Consulte ventas, movimientos y arqueos de días previos sin abrir caja.
              </p>
            </div>
            <Button variant="secondary" onClick={showHistory}>
              Ver diario digital
              <ArrowRight className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
            </Button>
          </Card>
        </div>
      ) : (
        <>
          <section className="grid gap-3 sm:grid-cols-3" aria-label="Resumen de su turno">
            <Card className="rounded-2xl border-pf-primary/25 bg-pf-primary-soft/30 p-5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold uppercase tracking-[0.06em] text-pf-primary-hover">
                  Efectivo esperado en caja
                </p>
                <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-pf-success-soft px-2.5 py-0.5 text-[11px] font-semibold text-pf-success">
                  <span className="h-1.5 w-1.5 rounded-full bg-pf-success" aria-hidden />
                  Caja abierta
                </span>
              </div>
              <p className="mt-2 text-3xl font-bold tabular-nums tracking-tight text-pf-text">
                {formatMoney(sym, diary.efectivoCajaSugerido)}
              </p>
              <p className="mt-1 text-xs text-pf-text-secondary">
                Fondo inicial {formatMoney(sym, session.openingCash)} · {cashSessionSince(session.openedAt).label}
              </p>
              {cashSessionSince(session.openedAt).warning ? (
                <p className="mt-2 rounded-lg bg-pf-warning-soft px-2.5 py-1.5 text-xs font-medium text-pf-warning" role="status">
                  {cashSessionSince(session.openedAt).warning}
                </p>
              ) : null}
            </Card>

            <Card className="rounded-2xl p-5">
              <p className="text-xs font-semibold uppercase tracking-[0.06em] text-pf-text-tertiary">
                Ventas del turno
              </p>
              <p className="mt-2 text-3xl font-bold tabular-nums tracking-tight text-pf-text">
                {formatMoney(sym, diary.ventasTotal)}
              </p>
              <p className="mt-1 text-xs text-pf-muted">
                {diary.saleCount} {diary.saleCount === 1 ? "venta registrada" : "ventas registradas"}
                {diary.creditoTotal > 0 ? ` · Crédito ${formatMoney(sym, diary.creditoTotal)}` : ""}
              </p>
            </Card>

            <Card className="rounded-2xl p-5">
              <p className="text-xs font-semibold uppercase tracking-[0.06em] text-pf-text-tertiary">
                Tarjeta, transf. y otros
              </p>
              <p className="mt-2 text-3xl font-bold tabular-nums tracking-tight text-pf-text">
                {formatMoney(sym, nonCashTotal)}
              </p>
              <p className="mt-1 text-xs text-pf-muted">
                {diary.transferenciaTotal
                  ? `Tarjeta ${formatMoney(sym, diary.tarjetaTotal)} · Transf. ${formatMoney(sym, diary.transferenciaTotal)} · No entran al cajón`
                  : "No entran en efectivo al cajón"}
              </p>
            </Card>
          </section>

          <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_370px]">
            <Activity diary={diary} sym={sym} refresh={refresh} />

            <aside className="space-y-4 lg:sticky lg:top-[7rem] lg:h-fit">
              <Card className="space-y-4 rounded-2xl p-5">
                <div className="space-y-2.5">
                  <Link
                    to="/venta"
                    className="pf-btn-primary-gradient inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-base font-semibold transition-all focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--pf-primary)]"
                  >
                    Nueva venta
                    <ArrowRight className="h-4 w-4 shrink-0" strokeWidth={2.2} aria-hidden />
                  </Link>
                  <div className="grid grid-cols-2 gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      className="min-h-10 rounded-xl text-xs sm:text-sm"
                      onClick={() => openTask("movement")}
                    >
                      <ArrowDownUp className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                      Movimiento
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      className="min-h-10 rounded-xl text-xs sm:text-sm"
                      onClick={() => openTask("close")}
                    >
                      <DoorClosed className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                      Cerrar caja
                    </Button>
                  </div>
                </div>

                <div className="border-t border-[var(--pf-border-soft)] pt-4">
                  <p className="mb-2.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-pf-text-tertiary">
                    Desglose del efectivo
                  </p>
                  <CashBreakdown diary={diary} sym={sym} />
                </div>

                {(canCxc || canCxp || canExpenses) && (
                  <nav
                    className="flex flex-wrap items-center gap-1.5 border-t border-[var(--pf-border-soft)] pt-3.5"
                    aria-label="Otras operaciones"
                  >
                    <span className="mr-1 text-[11px] font-semibold uppercase tracking-[0.05em] text-pf-muted">
                      Accesos:
                    </span>
                    {canCxc && (
                      <Link
                        to="/cxc"
                        className="rounded-lg bg-pf-surface px-2.5 py-1 text-xs font-semibold text-pf-text-secondary transition hover:bg-pf-primary-soft hover:text-pf-primary-hover"
                      >
                        CxC
                      </Link>
                    )}
                    {canCxp && (
                      <Link
                        to="/cxp"
                        className="rounded-lg bg-pf-surface px-2.5 py-1 text-xs font-semibold text-pf-text-secondary transition hover:bg-pf-primary-soft hover:text-pf-primary-hover"
                      >
                        CxP
                      </Link>
                    )}
                    {canExpenses && (
                      <Link
                        to="/gastos"
                        className="rounded-lg bg-pf-surface px-2.5 py-1 text-xs font-semibold text-pf-text-secondary transition hover:bg-pf-primary-soft hover:text-pf-primary-hover"
                      >
                        Gastos
                      </Link>
                    )}
                  </nav>
                )}
              </Card>
            </aside>
          </div>

          <Modal
            open={modalTask === "movement"}
            title="Registrar movimiento de caja"
            onClose={() => setModalTask("none")}
            maxWidthClass="sm:max-w-lg"
          >
            <MovementForm
              sessionId={session.id}
              onCancel={() => setModalTask("none")}
              onSaved={() => {
                setModalTask("none");
                setNotice("Movimiento registrado. El efectivo esperado se actualizó.");
                refresh();
              }}
            />
          </Modal>

          <Modal
            open={modalTask === "close"}
            title="Preparar cierre de caja"
            onClose={() => {
              if (!busy) setModalTask("none");
            }}
            wide
            maxWidthClass="sm:max-w-xl"
          >
            <div className="space-y-4">
              <div className="rounded-xl border border-pf-border bg-pf-surface/65 p-4">
                <p className="mb-2 text-xs font-semibold uppercase tracking-[0.05em] text-pf-text-tertiary">
                  Cuadre del turno
                </p>
                <CashBreakdown diary={diary} sym={sym} />
              </div>

              <form
                className="space-y-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  void closeSession();
                }}
              >
                <Field label={`Efectivo contado en cajón (${sym}) *`}>
                  <Input
                    autoFocus
                    type="number"
                    min="0"
                    step="0.01"
                    inputMode="decimal"
                    value={closing}
                    onChange={(e) => setClosing(e.target.value)}
                    required
                    placeholder="0.00"
                    className="!min-h-12 text-right text-xl font-bold tabular-nums"
                  />
                </Field>

                <div
                  className={`flex items-center justify-between gap-3 rounded-xl px-4 py-3 text-sm font-medium ${
                    difference === 0
                      ? "bg-pf-success-soft text-pf-success"
                      : difference !== null
                        ? "bg-pf-warning-soft text-pf-warning"
                        : "bg-pf-surface text-pf-text-secondary"
                  }`}
                  role="status"
                >
                  <span>
                    {difference === null
                      ? "Ingrese el monto contado para comprobar el cuadre"
                      : difference === 0
                        ? "Su caja cuadra exactamente"
                        : difference > 0
                          ? "Sobrante en caja"
                          : "Faltante en caja"}
                  </span>
                  <strong className="shrink-0 text-base font-bold tabular-nums">
                    {difference === null ? "—" : formatMoney(sym, Math.abs(difference))}
                  </strong>
                </div>

                <Field label="Observaciones (opcional)">
                  <Input
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Anote cualquier diferencia o detalle del turno"
                  />
                </Field>

                {err && (
                  <p className="rounded-xl border border-pf-danger-soft bg-pf-danger-soft px-3 py-2 text-sm font-medium text-pf-danger" role="alert">
                    {err}
                  </p>
                )}

                <div className="flex justify-end gap-2 border-t border-pf-border pt-4">
                  <Button type="button" variant="secondary" disabled={busy} onClick={() => setModalTask("none")}>
                    Cancelar
                  </Button>
                  <Button type="submit" disabled={busy || !validMoney(closing)}>
                    <DoorClosed className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                    {busy ? "Cerrando…" : "Confirmar cierre"}
                  </Button>
                </div>
              </form>
            </div>
          </Modal>
        </>
      )}
    </>
  );
}

function CashBreakdown({ diary: d, sym }: { diary: Diary; sym: string }) {
  const creditCash =
    d.efectivoCajaSugerido -
    (d.session?.openingCash ?? 0) -
    d.efectivoVentasTotal +
    d.gastosSesion -
    d.movementNet;

  const rows: [string, number][] = [
    ["Fondo inicial", d.session?.openingCash ?? 0],
    ["Ventas en efectivo", d.efectivoVentasTotal],
    ["Abonos en efectivo", creditCash],
    ["Gastos del turno", -d.gastosSesion],
    ["Movimientos manuales", d.movementNet],
  ];

  return (
    <dl className="space-y-1.5 text-sm">
      {rows.map(([label, amount]) => {
        const rounded = Math.round(amount * 100) / 100 || 0;
        return (
          <div key={label} className="flex items-baseline justify-between gap-4 py-0.5">
            <dt className="text-pf-text-tertiary">{label}</dt>
            <dd className={`shrink-0 font-medium tabular-nums ${rounded < 0 ? "text-pf-danger" : "text-pf-text-secondary"}`}>
              {formatMoney(sym, rounded)}
            </dd>
          </div>
        );
      })}
      <div className="mt-2.5 flex items-baseline justify-between gap-4 border-t border-dashed border-pf-border-strong pt-2.5">
        <dt className="font-bold text-pf-text">Efectivo esperado</dt>
        <dd className="shrink-0 text-lg font-bold tabular-nums text-pf-text">
          {formatMoney(sym, d.efectivoCajaSugerido)}
        </dd>
      </div>
    </dl>
  );
}

function MovementForm({
  sessionId,
  onCancel,
  onSaved,
}: {
  sessionId: string;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const { token, organization } = useAuth();
  const [category, setCategory] = useState("GASTO");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [voucher, setVoucher] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function save() {
    if (!token || busy || !validMoney(amount) || Number(amount) <= 0) return;
    setBusy(true);
    setErr("");
    try {
      await apiFetch("/api/cash-movements", {
        method: "POST",
        token,
        body: JSON.stringify({
          sessionId,
          category,
          amount: Number(amount),
          hasVoucher: voucher,
          note: note.trim() || undefined,
        }),
      });
      onSaved();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "No se pudo registrar el movimiento.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <p className="text-xs text-pf-text-tertiary">
        Registre una entrada o salida de dinero que no sea una venta. No repita un gasto ya registrado en Gastos.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Tipo de movimiento">
          <Select value={category} onChange={(e) => setCategory(e.target.value)}>
            {CATEGORIES.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={`Monto (${organization?.currencySymbol ?? "L"}) *`}>
          <Input
            autoFocus
            type="number"
            inputMode="decimal"
            min="0.01"
            step="0.01"
            required
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="0.00"
            className="text-right font-semibold tabular-nums"
          />
        </Field>
        <Field label="Descripción (opcional)" className="sm:col-span-2">
          <Input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Ej. Retiro para depósito bancario"
          />
        </Field>
      </div>

      <label className="flex cursor-pointer items-center gap-2.5 text-sm font-medium text-pf-text-secondary">
        <input
          type="checkbox"
          className="h-4 w-4 rounded border-pf-border accent-[color:var(--pf-primary)]"
          checked={voucher}
          onChange={(e) => setVoucher(e.target.checked)}
        />
        Tengo comprobante de respaldo
      </label>

      {err && (
        <p className="rounded-xl border border-pf-danger-soft bg-pf-danger-soft px-3 py-2 text-sm font-medium text-pf-danger" role="alert">
          {err}
        </p>
      )}

      <div className="flex justify-end gap-2 border-t border-pf-border pt-4">
        <Button type="button" variant="secondary" onClick={onCancel} disabled={busy}>
          Cancelar
        </Button>
        <Button type="button" onClick={() => void save()} disabled={busy || !validMoney(amount) || Number(amount) <= 0}>
          {busy ? "Guardando…" : "Guardar movimiento"}
        </Button>
      </div>
    </form>
  );
}

function CashHistory({
  revision,
  refresh,
}: {
  revision: number;
  refresh: () => void;
}) {
  const { token, user, organization } = useAuth();
  const sym = organization?.currencySymbol ?? "L";
  const admin = user?.role === "admin";
  const [date, setDate] = useState(localDate);
  const [userId, setUserId] = useState("");
  const [printError, setPrintError] = useState("");
  const [printing, setPrinting] = useState(false);
  const query = new URLSearchParams({
    date,
    ...(userId ? { userId } : {}),
  }).toString();

  const { data: diary, error } = useCashResource<Diary>(`/api/cash-diary?${query}`, revision);
  const { data: users, error: usersError } = useCashResource<{ id: string; displayName: string }[]>(
    admin ? "/api/users" : null,
    revision,
  );
  const { data: summary, error: summaryError } = useCashResource<AdminSummary>(
    admin ? `/api/cash-diary/admin-summary?date=${date}` : null,
    revision,
  );

  function shift(delta: number) {
    const day = new Date(`${date}T12:00:00`);
    day.setDate(day.getDate() + delta);
    setDate(localDate(day));
  }

  async function print(format: "letter" | "thermal" = "letter") {
    if (!token || printing) return;
    setPrinting(true);
    setPrintError("");
    try {
      const suffix = format === "thermal" ? "&format=thermal" : "";
      const blob = await apiDownload(`/api/cash-diary/close-report.html?${query}&print=1${suffix}`, token);
      const url = URL.createObjectURL(blob);
      window.open(url, "_blank", "noopener,noreferrer");
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e) {
      setPrintError(e instanceof Error ? e.message : "No se pudo generar el reporte.");
    } finally {
      setPrinting(false);
    }
  }

  return (
    <div className="space-y-5">
      <Card className="flex flex-wrap items-end justify-between gap-3 rounded-2xl p-4">
        <div className="flex flex-wrap items-end gap-2">
          <Button type="button" variant="secondary" aria-label="Día anterior" className="min-h-10 px-2.5" onClick={() => shift(-1)}>
            <ChevronLeft className="h-4 w-4" strokeWidth={2} aria-hidden />
          </Button>
          <label className="flex flex-col text-[11px] font-semibold uppercase tracking-[0.04em] text-pf-text-tertiary">
            Fecha
            <Input
              type="date"
              className="mt-1 !h-10 !min-h-10"
              value={date}
              onChange={(e) => {
                if (e.target.value) setDate(e.target.value);
              }}
            />
          </label>
          <Button type="button" variant="secondary" aria-label="Día siguiente" className="min-h-10 px-2.5" onClick={() => shift(1)}>
            <ChevronRight className="h-4 w-4" strokeWidth={2} aria-hidden />
          </Button>
          <Button type="button" variant="ghost" className="min-h-10" onClick={() => setDate(localDate())}>
            Hoy
          </Button>
          {admin && (
            <label className="flex min-w-[200px] flex-col text-[11px] font-semibold uppercase tracking-[0.04em] text-pf-text-tertiary">
              Cajero
              <Select className="mt-1 !h-10 !min-h-10" value={userId} onChange={(e) => setUserId(e.target.value)}>
                <option value="">Mi diario · {user?.displayName}</option>
                {users
                  ?.filter((u) => u.id !== user?.id)
                  .map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.displayName}
                    </option>
                  ))}
              </Select>
            </label>
          )}
        </div>

        {diary?.session && (
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="secondary" className="min-h-10 shrink-0" disabled={printing} onClick={() => void print("letter")}>
              <Printer className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
              {printing ? "Preparando…" : "Imprimir resumen"}
            </Button>
            <Button type="button" variant="secondary" className="min-h-10 shrink-0" disabled={printing} onClick={() => void print("thermal")}>
              <Receipt className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
              Imprimir detalles (80mm)
            </Button>
          </div>
        )}
      </Card>

      {usersError && (
        <p className="rounded-xl border border-pf-danger-soft bg-pf-danger-soft px-4 py-2.5 text-sm font-medium text-pf-danger" role="alert">
          No se pudo cargar la lista de cajeros. Use Actualizar para reintentar.
        </p>
      )}
      {printError && (
        <p className="rounded-xl border border-pf-danger-soft bg-pf-danger-soft px-4 py-2.5 text-sm font-medium text-pf-danger" role="alert">
          {printError}
        </p>
      )}

      {!diary ? (
        <LoadState error={error} retry={refresh} />
      ) : !diary.session ? (
        <Card className="flex flex-col items-center justify-center gap-2 rounded-2xl px-6 py-14 text-center">
          <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-pf-surface text-pf-muted">
            <BookOpen className="h-5 w-5" strokeWidth={1.8} aria-hidden />
          </span>
          <h3 className="text-base font-semibold text-pf-text">No hay turno para esta consulta</h3>
          <p className="max-w-md text-sm text-pf-text-tertiary">
            Pruebe con otra fecha{admin ? " o elija otro cajero" : ""}. Esta consulta no modifica su caja actual.
          </p>
        </Card>
      ) : (
        <>
          <Card className="flex flex-wrap items-center justify-between gap-3 rounded-2xl px-5 py-3.5">
            <div>
              <h3 className="text-base font-semibold text-pf-text">
                {userId
                  ? (users?.find((u) => u.id === userId)?.displayName ?? "Cajero seleccionado")
                  : user?.displayName}
              </h3>
              <p className="text-xs text-pf-text-tertiary">
                Abrió {formatDate(diary.session.openedAt)}
                {diary.session.closedAt ? ` · Cerró ${formatDate(diary.session.closedAt)}` : " · Turno todavía abierto"}
              </p>
            </div>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${
                diary.session.closedAt ? "bg-pf-surface text-pf-text-secondary" : "bg-pf-success-soft text-pf-success"
              }`}
            >
              {diary.session.closedAt ? "Turno cerrado" : "Turno abierto"}
            </span>
          </Card>

          <div className="grid gap-5 md:grid-cols-2">
            <Card className="space-y-3 rounded-2xl p-5">
              <h2 className="text-base font-semibold text-pf-text">Efectivo del turno</h2>
              <CashBreakdown diary={diary} sym={sym} />
              {diary.session.closedAt && (
                <dl className="space-y-1.5 border-t border-[var(--pf-border-soft)] pt-3 text-sm">
                  <div className="flex justify-between gap-4">
                    <dt className="text-pf-text-tertiary">Efectivo contado al cierre</dt>
                    <dd className="font-semibold tabular-nums text-pf-text">
                      {diary.session.closingCash === null ? "No registrado" : formatMoney(sym, diary.session.closingCash)}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-4">
                    <dt className="text-pf-text-tertiary">Diferencia registrada</dt>
                    <dd
                      className={`font-semibold tabular-nums ${
                        diary.cashDifference === 0
                          ? "text-pf-success"
                          : diary.cashDifference !== null
                            ? "text-pf-warning"
                            : "text-pf-muted"
                      }`}
                    >
                      {diary.cashDifference === null ? "No registrada" : formatMoney(sym, diary.cashDifference)}
                    </dd>
                  </div>
                </dl>
              )}
            </Card>

            <Card className="space-y-3 rounded-2xl p-5">
              <h2 className="text-base font-semibold text-pf-text">Ventas del turno</h2>
              <dl className="space-y-1.5 text-sm">
                <div className="flex justify-between gap-4 py-0.5">
                  <dt className="text-pf-text-tertiary">Ventas registradas</dt>
                  <dd className="font-medium tabular-nums text-pf-text-secondary">{diary.saleCount}</dd>
                </div>
                <div className="flex justify-between gap-4 py-0.5">
                  <dt className="text-pf-text-tertiary">Venta inmediata</dt>
                  <dd className="font-medium tabular-nums text-pf-text-secondary">{formatMoney(sym, diary.contadoTotal)}</dd>
                </div>
                <div className="flex justify-between gap-4 py-0.5">
                  <dt className="text-pf-text-tertiary">Con tarjeta</dt>
                  <dd className="font-medium tabular-nums text-pf-text-secondary">{formatMoney(sym, diary.tarjetaTotal)}</dd>
                </div>
                <div className="flex justify-between gap-4 py-0.5">
                  <dt className="text-pf-text-tertiary">Por transferencia</dt>
                  <dd className="font-medium tabular-nums text-pf-text-secondary">{formatMoney(sym, diary.transferenciaTotal ?? 0)}</dd>
                </div>
                {(diary.otrosNoEfectivoTotal ?? 0) > 0 && (
                  <div className="flex justify-between gap-4 py-0.5">
                    <dt className="text-pf-text-tertiary">Depósito / cheque</dt>
                    <dd className="font-medium tabular-nums text-pf-text-secondary">{formatMoney(sym, diary.otrosNoEfectivoTotal ?? 0)}</dd>
                  </div>
                )}
                <div className="flex justify-between gap-4 py-0.5">
                  <dt className="text-pf-text-tertiary">Crédito facturado</dt>
                  <dd className="font-medium tabular-nums text-pf-text-secondary">{formatMoney(sym, diary.creditoTotal)}</dd>
                </div>
                <div className="flex justify-between gap-4 py-0.5">
                  <dt className="text-pf-text-tertiary">Pendiente a crédito</dt>
                  <dd className="font-medium tabular-nums text-pf-text-secondary">{formatMoney(sym, diary.creditoPendiente)}</dd>
                </div>
                <div className="mt-2.5 flex items-baseline justify-between gap-4 border-t border-dashed border-pf-border-strong pt-2.5">
                  <dt className="font-bold text-pf-text">Facturación total</dt>
                  <dd className="text-lg font-bold tabular-nums text-pf-text">{formatMoney(sym, diary.ventasTotal)}</dd>
                </div>
              </dl>
            </Card>
          </div>

          <Activity diary={diary} sym={sym} refresh={refresh} />
        </>
      )}

      {admin && (
        <Card className="overflow-hidden rounded-2xl p-0">
          <details className="group">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-4 text-sm font-semibold text-pf-text transition hover:bg-pf-surface/60">
              <span>Todas las cajas de la empresa en esta fecha</span>
              <span className="text-xs font-medium text-pf-primary-hover">
                {summary ? `${summary.sessions.length} ${summary.sessions.length === 1 ? "turno" : "turnos"}` : "Ver resumen"}
              </span>
            </summary>
            <div className="border-t border-pf-border px-5 py-4">
              {summaryError ? (
                <p className="text-sm text-pf-danger">No se pudo cargar el resumen general. Use Actualizar para reintentar.</p>
              ) : !summary ? (
                <p role="status" className="text-sm text-pf-muted">Cargando turnos…</p>
              ) : !summary.sessions.length ? (
                <p className="text-sm text-pf-muted">No se abrieron turnos en esta fecha.</p>
              ) : (
                <div className="space-y-3">
                  <p className="text-xs font-medium text-pf-text-secondary">
                    Ventas de todos los turnos:{" "}
                    <strong className="tabular-nums text-pf-text">{formatMoney(sym, summary.totals.ventasTotal)}</strong> ·
                    Efectivo esperado:{" "}
                    <strong className="tabular-nums text-pf-text">{formatMoney(sym, summary.totals.efectivoCajaSugerido)}</strong>
                  </p>
                  <div className="overflow-x-auto rounded-xl border border-pf-border">
                    <table className="w-full min-w-[560px] text-sm">
                      <thead>
                        <tr className="border-b border-pf-border bg-pf-surface/60 text-left text-[11px] font-semibold uppercase tracking-[0.04em] text-pf-muted">
                          <th className="px-4 py-2.5">Cajero</th>
                          <th className="px-4 py-2.5">Apertura</th>
                          <th className="px-4 py-2.5">Cierre</th>
                          <th className="px-4 py-2.5 text-right">Ventas</th>
                          <th className="px-4 py-2.5 text-right">Efectivo esperado</th>
                        </tr>
                      </thead>
                      <tbody>
                        {summary.sessions.map((s) => (
                          <tr key={s.sessionId} className="border-b border-pf-border last:border-0 hover:bg-pf-surface/50">
                            <td className="px-4 py-2.5 font-medium text-pf-text">{s.user.displayName}</td>
                            <td className="px-4 py-2.5 text-pf-text-secondary">{formatTimeOnly(s.openedAt)}</td>
                            <td className="px-4 py-2.5 text-pf-text-secondary">
                              {s.closedAt ? formatTimeOnly(s.closedAt) : "Abierto"}
                            </td>
                            <td className="px-4 py-2.5 text-right font-semibold tabular-nums text-pf-text">
                              {formatMoney(sym, s.ventasTotal)}
                            </td>
                            <td className="px-4 py-2.5 text-right font-semibold tabular-nums text-pf-text">
                              {formatMoney(sym, s.efectivoCajaSugerido)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          </details>
        </Card>
      )}
    </div>
  );
}

function Activity({
  diary,
  sym,
  refresh,
}: {
  diary: Diary;
  sym: string;
  refresh: () => void;
}) {
  const { token, user } = useAuth();
  const isAdmin = user?.role === "admin";
  const [view, setView] = useState<"sales" | "movements">("sales");
  const [editing, setEditing] = useState(false);

  // Organización de movimientos del Diario Digital -> Gastos o Adelanto a empleado
  const [expenseTarget, setExpenseTarget] = useState<DiaryMovement | null>(null);
  const [advanceTarget, setAdvanceTarget] = useState<DiaryMovement | null>(null);
  const [books, setBooks] = useState<ExpenseBookLite[]>([]);
  const [employees, setEmployees] = useState<EmployeeLite[]>([]);
  const [expBookId, setExpBookId] = useState("");
  const [expCategoryId, setExpCategoryId] = useState("");
  const [expCategoryText, setExpCategoryText] = useState("Gasto de caja");
  const [expNotes, setExpNotes] = useState("");
  const [advEmployeeId, setAdvEmployeeId] = useState("");
  const [advNotes, setAdvNotes] = useState("");
  const [orgBusy, setOrgBusy] = useState(false);
  const [orgErr, setOrgErr] = useState("");

  async function openToExpense(m: DiaryMovement) {
    setOrgErr("");
    setExpenseTarget(m);
    setExpNotes(m.note ?? "");
    setExpCategoryText("Gasto de caja");
    setExpBookId("");
    setExpCategoryId("");
    if (token && books.length === 0) {
      try {
        const list = await apiFetch<ExpenseBookLite[]>("/api/expense-books", { token });
        setBooks(list);
        if (list[0]) {
          setExpBookId(list[0].id);
          if (list[0].categories[0]) {
            setExpCategoryId(list[0].categories[0].id);
            setExpCategoryText(list[0].categories[0].name);
          }
        }
      } catch {
        setBooks([]);
      }
    } else if (books[0]) {
      setExpBookId(books[0].id);
      if (books[0].categories[0]) {
        setExpCategoryId(books[0].categories[0].id);
        setExpCategoryText(books[0].categories[0].name);
      }
    }
  }

  async function openToAdvance(m: DiaryMovement) {
    setOrgErr("");
    setAdvanceTarget(m);
    setAdvNotes(m.note ?? "");
    setAdvEmployeeId("");
    if (token && employees.length === 0) {
      try {
        const list = await apiFetch<EmployeeLite[]>("/api/employees", { token });
        const active = list.filter((e) => e.active);
        setEmployees(active);
        if (active[0]) setAdvEmployeeId(active[0].id);
      } catch {
        setEmployees([]);
      }
    } else if (employees[0]) {
      setAdvEmployeeId(employees[0].id);
    }
  }

  async function submitToExpense() {
    if (!token || !expenseTarget || orgBusy) return;
    setOrgBusy(true);
    setOrgErr("");
    try {
      await apiFetch(`/api/cash-movements/${expenseTarget.id}/to-expense`, {
        method: "POST",
        token,
        body: JSON.stringify({
          bookId: expBookId || null,
          categoryId: expCategoryId || null,
          category: expCategoryText.trim() || "Gasto de caja",
          notes: expNotes.trim() || null,
        }),
      });
      setExpenseTarget(null);
      refresh();
    } catch (e) {
      setOrgErr(e instanceof Error ? e.message : "No se pudo enviar a Gastos.");
    } finally {
      setOrgBusy(false);
    }
  }

  async function submitToAdvance() {
    if (!token || !advanceTarget || !advEmployeeId || orgBusy) return;
    setOrgBusy(true);
    setOrgErr("");
    try {
      await apiFetch("/api/employee-advances", {
        method: "POST",
        token,
        body: JSON.stringify({
          employeeId: advEmployeeId,
          cashMovementId: advanceTarget.id,
          notes: advNotes.trim() || null,
        }),
      });
      setAdvanceTarget(null);
      refresh();
    } catch (e) {
      setOrgErr(e instanceof Error ? e.message : "No se pudo registrar el adelanto.");
    } finally {
      setOrgBusy(false);
    }
  }

  const selectedBook = books.find((b) => b.id === expBookId);

  return (
    <Card className="overflow-hidden rounded-2xl p-0">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-pf-border bg-pf-surface/45 px-5 py-3.5">
        <h2 className="text-base font-semibold text-pf-text">Actividad del turno</h2>
        <div
          className="inline-flex rounded-xl bg-pf-surface p-1"
          role="group"
          aria-label="Tipo de actividad"
        >
          <button
            type="button"
            aria-pressed={view === "sales"}
            onClick={() => setView("sales")}
            className={`min-h-8 rounded-lg px-3 text-xs font-semibold transition-all ${
              view === "sales"
                ? "bg-pf-surface-elevated text-pf-primary-hover shadow-[var(--pf-shadow-warm-sm)]"
                : "text-pf-text-tertiary hover:text-pf-text"
            }`}
          >
            Ventas ({diary.sales.length})
          </button>
          <button
            type="button"
            aria-pressed={view === "movements"}
            onClick={() => setView("movements")}
            className={`min-h-8 rounded-lg px-3 text-xs font-semibold transition-all ${
              view === "movements"
                ? "bg-pf-surface-elevated text-pf-primary-hover shadow-[var(--pf-shadow-warm-sm)]"
                : "text-pf-text-tertiary hover:text-pf-text"
            }`}
          >
            Movimientos ({diary.movements.length})
          </button>
        </div>
      </div>

      {view === "sales" ? (
        !diary.sales.length ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm font-semibold text-pf-text">
              {diary.session?.closedAt ? "No se registraron ventas en este turno" : "Todavía no hay ventas en este turno"}
            </p>
            {!diary.session?.closedAt && (
              <p className="mt-1 text-xs text-pf-muted">Las ventas que registre aparecerán aquí al instante.</p>
            )}
          </div>
        ) : (
          <div className="max-h-[520px] overflow-auto">
            <table className="w-full min-w-[460px] text-sm">
              <thead className="sticky top-0 z-[1] bg-pf-surface-elevated">
                <tr className="border-b border-pf-border text-left text-[11px] font-semibold uppercase tracking-[0.04em] text-pf-muted">
                  <th className="px-5 py-2.5">Hora</th>
                  <th className="px-4 py-2.5">Documento</th>
                  <th className="px-4 py-2.5">Términos</th>
                  <th className="px-5 py-2.5 text-right">Total</th>
                </tr>
              </thead>
              <tbody>
                {diary.sales.map((s) => (
                  <tr key={s.id} className="border-b border-pf-border/70 last:border-0 transition-colors hover:bg-pf-surface/55">
                    <td className="whitespace-nowrap px-5 py-3 text-pf-text-secondary">
                      {formatTimeOnly(s.saleDate)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 font-mono text-xs font-medium text-pf-text">
                      <Link
                        to={`/ventas/${s.id}/ticket`}
                        className="inline-flex items-center gap-1 hover:text-pf-primary-hover hover:underline underline-offset-2"
                        title="Ver ticket"
                      >
                        {s.invoiceNumber ?? s.id.slice(0, 6)}
                        <ExternalLink className="h-3 w-3 opacity-50" strokeWidth={2} aria-hidden />
                      </Link>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      <span className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${termBadgeClass(s.terms)}`}>
                        {saleTermsLabel(s.terms)}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-5 py-3 text-right font-semibold tabular-nums text-pf-text">
                      {formatMoney(sym, s.total)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : !diary.movements.length ? (
        <div className="px-6 py-12 text-center">
          <p className="text-sm font-semibold text-pf-text">No hay movimientos manuales en este turno</p>
          <p className="mt-1 text-xs text-pf-muted">
            Aquí se muestran los ingresos, retiros y ajustes registrados manualmente en caja.
          </p>
        </div>
      ) : (
        <>
          {user?.role === "admin" && (
            <div className="flex justify-end border-b border-pf-border bg-pf-surface/35 px-4 py-2">
              <Button type="button" variant="ghost" className="min-h-8 text-xs" onClick={() => setEditing(!editing)}>
                {editing ? "Terminar correcciones" : "Corregir categoría o nota"}
              </Button>
            </div>
          )}
          <div className="overflow-x-auto">
            <table className="w-full min-w-[540px] text-sm">
              <thead>
                <tr className="border-b border-pf-border bg-pf-surface/50 text-left text-[11px] font-semibold uppercase tracking-[0.04em] text-pf-muted">
                  <th className="px-5 py-2.5">Hora</th>
                  <th className="px-4 py-2.5">Tipo</th>
                  <th className="px-4 py-2.5 text-right">Monto</th>
                  <th className="px-5 py-2.5">Nota</th>
                  {isAdmin && <th className="px-4 py-2.5 text-right">{editing ? "Corrección" : "Organizar"}</th>}
                </tr>
              </thead>
              <tbody>
                {diary.movements.map((m) => (
                  <MovementRow
                    key={m.id}
                    movement={m}
                    sym={sym}
                    token={token}
                    isAdmin={isAdmin}
                    editing={editing && isAdmin}
                    onToExpense={() => void openToExpense(m)}
                    onToAdvance={() => void openToAdvance(m)}
                    refresh={refresh}
                  />
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <Modal
        open={Boolean(expenseTarget)}
        title="Organizar movimiento en Gastos"
        onClose={() => !orgBusy && setExpenseTarget(null)}
        maxWidthClass="sm:max-w-lg"
      >
        {expenseTarget && (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              void submitToExpense();
            }}
          >
            <p className="rounded-xl border border-pf-border bg-pf-surface/60 px-3 py-2 text-xs text-pf-text-secondary">
              Monto: <strong className="text-pf-text">{formatMoney(sym, expenseTarget.amount)}</strong> · No altera el efectivo esperado de caja porque este retiro ya estaba descontado del turno.
            </p>
            {books.length > 0 ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Libro de gastos">
                  <Select
                    value={expBookId}
                    onChange={(e) => {
                      const id = e.target.value;
                      setExpBookId(id);
                      const b = books.find((x) => x.id === id);
                      if (b?.categories[0]) {
                        setExpCategoryId(b.categories[0].id);
                        setExpCategoryText(b.categories[0].name);
                      } else {
                        setExpCategoryId("");
                      }
                    }}
                  >
                    <option value="">— Sin libro —</option>
                    {books.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Categoría">
                  {selectedBook && selectedBook.categories.length > 0 ? (
                    <Select
                      value={expCategoryId}
                      onChange={(e) => {
                        setExpCategoryId(e.target.value);
                        const cat = selectedBook.categories.find((c) => c.id === e.target.value);
                        if (cat) setExpCategoryText(cat.name);
                      }}
                    >
                      {selectedBook.categories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </Select>
                  ) : (
                    <Input value={expCategoryText} onChange={(e) => setExpCategoryText(e.target.value)} placeholder="Ej. Insumos, transporte…" />
                  )}
                </Field>
              </div>
            ) : (
              <Field label="Categoría del gasto">
                <Input autoFocus value={expCategoryText} onChange={(e) => setExpCategoryText(e.target.value)} placeholder="Ej. Servicios, transporte…" />
              </Field>
            )}
            <Field label="Descripción / notas">
              <Input value={expNotes} onChange={(e) => setExpNotes(e.target.value)} placeholder="Detalle del gasto" />
            </Field>
            {orgErr && (
              <p role="alert" className="rounded-xl border border-pf-danger-soft bg-pf-danger-soft px-3 py-2 text-sm font-medium text-pf-danger">
                {orgErr}
              </p>
            )}
            <div className="flex justify-end gap-2 border-t border-pf-border pt-4">
              <Button type="button" variant="secondary" disabled={orgBusy} onClick={() => setExpenseTarget(null)}>
                Cancelar
              </Button>
              <Button type="submit" disabled={orgBusy}>
                {orgBusy ? "Guardando…" : "Enviar a Gastos"}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      <Modal
        open={Boolean(advanceTarget)}
        title="Registrar como adelanto de empleado"
        onClose={() => !orgBusy && setAdvanceTarget(null)}
        maxWidthClass="sm:max-w-lg"
      >
        {advanceTarget && (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              void submitToAdvance();
            }}
          >
            <p className="rounded-xl border border-pf-border bg-pf-surface/60 px-3 py-2 text-xs text-pf-text-secondary">
              Monto: <strong className="text-pf-text">{formatMoney(sym, advanceTarget.amount)}</strong> · Quedará como adelanto pendiente para descontar automáticamente en la próxima planilla.
            </p>
            {employees.length === 0 ? (
              <p className="rounded-xl border border-pf-warning-soft bg-pf-warning-soft px-3 py-2 text-xs font-medium text-pf-warning">
                No hay empleados activos registrados. Cree primero al empleado en el módulo Empleados.
              </p>
            ) : (
              <Field label="Empleado *">
                <Select value={advEmployeeId} onChange={(e) => setAdvEmployeeId(e.target.value)}>
                  {employees.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.employeeCode ? `${e.employeeCode} · ` : ""}
                      {e.name}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            <Field label="Notas (opcional)">
              <Input value={advNotes} onChange={(e) => setAdvNotes(e.target.value)} placeholder="Motivo del adelanto…" />
            </Field>
            {orgErr && (
              <p role="alert" className="rounded-xl border border-pf-danger-soft bg-pf-danger-soft px-3 py-2 text-sm font-medium text-pf-danger">
                {orgErr}
              </p>
            )}
            <div className="flex justify-end gap-2 border-t border-pf-border pt-4">
              <Button type="button" variant="secondary" disabled={orgBusy} onClick={() => setAdvanceTarget(null)}>
                Cancelar
              </Button>
              <Button type="submit" disabled={orgBusy || !advEmployeeId}>
                {orgBusy ? "Guardando…" : "Registrar adelanto"}
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </Card>
  );
}

function MovementRow({
  movement: m,
  sym,
  token,
  isAdmin,
  editing,
  onToExpense,
  onToAdvance,
  refresh,
}: {
  movement: DiaryMovement;
  sym: string;
  token: string | null;
  isAdmin: boolean;
  editing: boolean;
  onToExpense: () => void;
  onToAdvance: () => void;
  refresh: () => void;
}) {
  const [category, setCategory] = useState(m.category);
  const [note, setNote] = useState(m.note ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    setCategory(m.category);
    setNote(m.note ?? "");
  }, [m.category, m.note, editing]);

  const dirty = category !== m.category || note.trim() !== (m.note ?? "").trim();

  async function save() {
    if (!token || busy || !dirty) return;
    setBusy(true);
    setErr("");
    try {
      await apiFetch(`/api/cash-movements/${m.id}`, {
        method: "PATCH",
        token,
        body: JSON.stringify({ category, note: note.trim() || null }),
      });
      refresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "No se pudo corregir el movimiento.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <tr className="border-b border-pf-border/70 last:border-0 hover:bg-pf-surface/55">
      <td className="whitespace-nowrap px-5 py-3 text-pf-text-secondary">{formatTimeOnly(m.createdAt)}</td>
      <td className="px-4 py-3">
        {editing ? (
          <Select aria-label="Corregir categoría" className="!min-h-9 min-w-[145px] text-xs" value={category} onChange={(e) => setCategory(e.target.value)}>
            {CATEGORIES.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </Select>
        ) : (
          <span className="font-medium text-pf-text">{categoryLabel(m.category)}</span>
        )}
      </td>
      <td className="whitespace-nowrap px-4 py-3 text-right font-semibold tabular-nums text-pf-text">
        {formatMoney(sym, m.amount)}
      </td>
      <td className="px-5 py-3 text-pf-text-secondary">
        {editing ? (
          <Input aria-label="Corregir nota" className="!min-h-9" value={note} onChange={(e) => setNote(e.target.value)} />
        ) : (
          <span>{m.note || "—"}</span>
        )}
        {m.hasVoucher && (
          <span className="mt-0.5 block text-[11px] font-medium text-pf-success">Con comprobante</span>
        )}
      </td>
      {isAdmin && (
        <td className="whitespace-nowrap px-4 py-3 text-right">
          {editing ? (
            <>
              <Button type="button" variant="secondary" className="min-h-9" disabled={busy || !dirty} onClick={() => void save()}>
                {busy ? "Guardando…" : "Guardar"}
              </Button>
              {err && (
                <p className="mt-1 text-xs font-medium text-pf-danger" role="alert">
                  {err}
                </p>
              )}
            </>
          ) : m.linkedExpenseId ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-pf-success-soft px-2.5 py-0.5 text-[11px] font-semibold text-pf-success">
              <Check className="h-3 w-3" strokeWidth={2.5} aria-hidden />
              En Gastos
            </span>
          ) : m.linkedAdvanceId ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-pf-info-soft px-2.5 py-0.5 text-[11px] font-semibold text-pf-info">
              <UserCheck className="h-3 w-3" strokeWidth={2.2} aria-hidden />
              Adelanto planilla
            </span>
          ) : m.category === "GASTO" || m.category === "RETIRO" ? (
            <div className="inline-flex items-center justify-end gap-1.5">
              <Button type="button" variant="secondary" className="min-h-8 px-2.5 text-xs" onClick={onToExpense}>
                A Gastos
              </Button>
              <Button type="button" variant="ghost" className="min-h-8 px-2.5 text-xs" onClick={onToAdvance}>
                Adelanto
              </Button>
            </div>
          ) : (
            <span className="text-xs text-pf-muted">—</span>
          )}
        </td>
      )}
    </tr>
  );
}
