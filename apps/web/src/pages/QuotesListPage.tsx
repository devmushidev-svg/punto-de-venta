import { ArrowRightLeft, CheckCircle2, Copy, FilePlus, FileSpreadsheet, FileText, LayoutGrid, PackageSearch, Pencil, Printer, Search, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { VentasSectionNav } from "../layouts/SalesHubLayout";
import { ApiError, apiDownload, apiFetch } from "../api/client";
import { SaleCashOpening } from "../components/CashOpeningForm";
import { useAuth } from "../auth/AuthContext";
import { Button, Card, Field, Input, Modal, Select } from "../components/ui";
import { formatDate, formatMoney } from "../lib/format";
import { isCreditSaleTerm, isNonCashImmediateSaleTerm, SALE_TERMS_OPTIONS } from "../lib/saleTerms";
import { printSaleTicketInHiddenFrame } from "../lib/ticketPrint";
import type { Customer, Product } from "../types";

type QuoteLine = {
  id: string;
  qty: number;
  unitPrice: number;
  lineTotal: number;
  product: Product;
};

export type QuoteRow = {
  id: string;
  quoteNumber: string | null;
  status: string;
  subtotal: number;
  tax: number;
  total: number;
  notes: string | null;
  serviceLabel?: string | null;
  createdAt: string;
  customer: Customer | null;
  lines: QuoteLine[];
};

const DAY_MS = 86_400_000;

function ageLabel(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const days = Math.floor((Date.now() - d.getTime()) / DAY_MS);
  if (days <= 0) return "hoy";
  if (days === 1) return "ayer";
  if (days < 30) return `hace ${days} días`;
  const months = Math.floor(days / 30);
  return `hace ${months} ${months === 1 ? "mes" : "meses"}`;
}

/** Que contiene la cotizacion, en palabras. Un conteo de lineas no dice nada. */
function contentSummary(lines: QuoteLine[]): string {
  if (!lines?.length) return "Sin productos";
  const names = lines.map((l) => l.product?.name).filter(Boolean) as string[];
  const shown = names.slice(0, 2).join(", ");
  const rest = names.length - 2;
  return rest > 0 ? `${shown} y ${rest} más` : shown;
}

function statusLabel(status: string): { text: string; tone: "done" | "open" | "neutral" } {
  const s = (status ?? "").toUpperCase();
  if (s === "CONVERTIDA") return { text: "Convertida en venta", tone: "done" };
  if (s === "BORRADOR" || s === "ABIERTA" || s === "PENDIENTE") return { text: "Pendiente", tone: "open" };
  if (s === "ANULADA" || s === "CANCELADA") return { text: "Anulada", tone: "neutral" };
  return { text: status || "—", tone: "neutral" };
}

export function QuotesListPage({ variant }: { variant: "preventas" | "full" }) {
  const { token, organization } = useAuth();
  const sym = organization?.currencySymbol ?? "L";
  const isPreventas = variant === "preventas";
  const noun = isPreventas ? "PreVenta" : "cotización";

  const [list, setList] = useState<QuoteRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [converting, setConverting] = useState<string | null>(null);
  const [convertId, setConvertId] = useState<string | null>(null);
  const [convTerms, setConvTerms] = useState("CONTADO");
  const [convPaid, setConvPaid] = useState("");
  const [convReceived, setConvReceived] = useState("");
  const [convReference, setConvReference] = useState("");
  const [convCustomerId, setConvCustomerId] = useState("");
  const [rowBusyId, setRowBusyId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<QuoteRow | null>(null);
  const [excelBusy, setExcelBusy] = useState(false);
  const [cashState, setCashState] = useState<"loading" | "closed" | "open" | "error">("loading");
  const [cashError, setCashError] = useState("");
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [err, setErr] = useState("");
  const [toast, setToast] = useState("");
  const [q, setQ] = useState("");

  const newPath = isPreventas ? "/ventas/preventas/nueva" : "/cotizaciones/nueva";
  const editPath = (id: string) => (isPreventas ? `/ventas/preventas/${id}/editar` : `/cotizaciones/${id}/editar`);

  const load = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      const data = await apiFetch<QuoteRow[]>("/api/quotes", { token });
      setList(data);
    } catch {
      setList([]);
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!token) return;
    apiFetch<Customer[]>("/api/customers", { token }).then(setCustomers).catch(() => setCustomers([]));
  }, [token]);

  async function verifyCash() {
    if (!token) return;
    setCashState("loading");
    try {
      const session = await apiFetch<{ id: string } | null>("/api/cash-sessions/current", { token });
      setCashState(session ? "open" : "closed");
    } catch (error) {
      setCashState("error");
      setCashError(error instanceof Error ? error.message : "Vuelva a verificar la caja.");
    }
  }

  function openConvert(id: string) {
    const row = list.find((x) => x.id === id);
    setConvertId(id);
    setConvTerms("CONTADO");
    setConvPaid("");
    setConvReceived(row ? row.total.toFixed(2) : "");
    setConvReference("");
    setConvCustomerId(row?.customer?.id ?? "");
    setErr("");
    void verifyCash();
  }

  function showToast(msg: string) {
    setToast(msg);
    window.setTimeout(() => setToast(""), 3500);
  }

  async function downloadQuotePdf(row: QuoteRow) {
    if (!token) return;
    setRowBusyId(row.id);
    setErr("");
    try {
      const blob = await apiDownload(`/api/quotes/${row.id}/pdf`, token);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `cotizacion-${(row.quoteNumber ?? row.id.slice(0, 8)).replace(/[^\w.-]+/g, "_")}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "No se pudo generar el PDF.");
    } finally {
      setRowBusyId(null);
    }
  }

  async function duplicateQuote(row: QuoteRow) {
    if (!token) return;
    setRowBusyId(row.id);
    setErr("");
    try {
      const dup = await apiFetch<QuoteRow>(`/api/quotes/${row.id}/duplicate`, { method: "POST", token });
      showToast(`Duplicada como ${dup.quoteNumber ?? "nueva cotización"}.`);
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "No se pudo duplicar.");
    } finally {
      setRowBusyId(null);
    }
  }

  async function confirmDeleteQuote() {
    if (!token || !deleteTarget) return;
    setRowBusyId(deleteTarget.id);
    setErr("");
    try {
      await apiFetch(`/api/quotes/${deleteTarget.id}`, { method: "DELETE", token });
      setDeleteTarget(null);
      showToast("Cotización eliminada.");
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "No se pudo eliminar.");
    } finally {
      setRowBusyId(null);
    }
  }

  async function exportQuotesExcel() {
    if (!token) return;
    setExcelBusy(true);
    setErr("");
    try {
      const blob = await apiDownload("/api/quotes/export.xlsx", token);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = isPreventas ? "preventas.xlsx" : "cotizaciones.xlsx";
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "No se pudo exportar Excel.");
    } finally {
      setExcelBusy(false);
    }
  }

  async function confirmConvert(autoPrint: boolean) {
    if (!token || !convertId || cashState !== "open") return;
    setErr("");
    const quoteRow = list.find((x) => x.id === convertId);
    const resolvedCust = convCustomerId.trim() || quoteRow?.customer?.id || "";
    if (isCreditSaleTerm(convTerms) && !resolvedCust) {
      setErr("Las ventas a crédito requieren un cliente. Asígnelo aquí antes de convertir.");
      return;
    }
    if (convTerms === "TRANSFERENCIA" && !convReference.trim()) {
      setErr("Escriba el número de la transferencia.");
      return;
    }
    const isCashPayment = !isCreditSaleTerm(convTerms) && !isNonCashImmediateSaleTerm(convTerms);
    if (isCashPayment && quoteRow && convReceived.trim() !== "") {
      const rec = Number(convReceived);
      if (!Number.isFinite(rec) || rec < quoteRow.total - 0.005) {
        setErr(`El monto recibido es menor al total (${formatMoney(sym, quoteRow.total)}).`);
        return;
      }
    }
    setConverting(convertId);
    try {
      const body: { terms: string; paid?: number; customerId?: string; paymentReference?: string; amountTendered?: number } = { terms: convTerms };
      if (isCreditSaleTerm(convTerms)) {
        body.paid = Number(convPaid) || 0;
        body.customerId = resolvedCust;
      } else if (convTerms === "TRANSFERENCIA") {
        body.paymentReference = convReference.trim();
      } else if (isCashPayment && convReceived.trim() !== "") {
        body.amountTendered = Number(convReceived);
      }
      const sale = await apiFetch<{ id: string }>(`/api/quotes/${convertId}/convert-to-sale`, {
        method: "POST",
        body: JSON.stringify(body),
        token,
      });
      setConvertId(null);
      if (autoPrint) {
        printSaleTicketInHiddenFrame(sale.id);
        showToast("Venta registrada. Enviando ticket a impresión…");
      } else {
        showToast("Venta registrada correctamente.");
      }
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "No se pudo convertir");
      if (e instanceof ApiError && e.code === "CASH_SESSION_REQUIRED") void verifyCash();
    } finally {
      setConverting(null);
    }
  }

  /** Busca por cliente, numero y referencia; antes solo filtraba por mesa. */
  const filtered = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (!t) return list;
    return list.filter(
      (x) =>
        (x.customer?.name ?? "").toLowerCase().includes(t) ||
        (x.quoteNumber ?? "").toLowerCase().includes(t) ||
        (x.serviceLabel ?? "").toLowerCase().includes(t) ||
        x.lines?.some((l) => (l.product?.name ?? "").toLowerCase().includes(t)),
    );
  }, [list, q]);

  const pending = useMemo(() => list.filter((x) => statusLabel(x.status).tone === "open"), [list]);
  const pendingValue = useMemo(() => pending.reduce((sum, x) => sum + x.total, 0), [pending]);

  const convertRow = convertId ? list.find((x) => x.id === convertId) ?? null : null;

  return (
    <div className="mx-auto max-w-[76rem] space-y-5 pf-safe-page">
      {toast ? (
        <div
          role="status"
          aria-live="polite"
          className="fixed left-1/2 top-4 z-[100] flex -translate-x-1/2 items-center gap-2 rounded-xl border border-pf-success-soft bg-pf-success-soft px-4 py-2.5 text-sm font-semibold text-pf-success shadow-[var(--pf-shadow-warm-md)]"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
          {toast}
        </div>
      ) : null}
      {variant === "full" ? <VentasSectionNav /> : null}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-pf-text">
            {isPreventas ? "PreVentas" : "Cotizaciones"}
          </h1>
          <p className="mt-1 text-sm text-pf-text-tertiary">
            Presupuestos guardados sin descontar inventario, listos para editar o convertir en venta.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            type="button"
            className="min-h-10"
            onClick={() => void exportQuotesExcel()}
            disabled={excelBusy || list.length === 0}
          >
            <FileSpreadsheet className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
            {excelBusy ? "Excel…" : "Excel"}
          </Button>
          <Link to={isPreventas ? "/venta/tactil" : "/pedidos-proveedor"}>
            <Button variant="secondary" type="button" className="min-h-10">
              {isPreventas ? (
                <LayoutGrid className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
              ) : (
                <PackageSearch className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
              )}
              {isPreventas ? "Venta táctil" : "Pedidos a proveedor"}
            </Button>
          </Link>
          <Link to={newPath}>
            <Button type="button" className="min-h-10">
              <FilePlus className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
              Nueva {noun}
            </Button>
          </Link>
        </div>
      </div>

      {/* Lo pendiente es lo unico accionable: cuantas esperan y cuanto valen. */}
      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Card className="rounded-2xl p-5">
          <p className="text-xs font-semibold uppercase tracking-[0.06em] text-pf-text-tertiary">
            Pendientes de convertir
          </p>
          <p className="mt-2 text-3xl font-bold tabular-nums tracking-tight text-pf-text">
            {formatMoney(sym, pendingValue)}
          </p>
          <p className="mt-1 text-xs text-pf-muted">
            {pending.length === 0
              ? `Ninguna ${noun} esperando`
              : `${pending.length} ${pending.length === 1 ? noun : isPreventas ? "PreVentas" : "cotizaciones"} sin cobrar`}
          </p>
        </Card>
        <Card className="rounded-2xl p-5">
          <p className="text-xs font-semibold uppercase tracking-[0.06em] text-pf-text-tertiary">
            Total en historial
          </p>
          <p className="mt-2 text-3xl font-bold tabular-nums tracking-tight text-pf-text">{list.length}</p>
          <p className="mt-1 text-xs text-pf-muted">
            {list.length - pending.length} {list.length - pending.length === 1 ? "convertida o cerrada" : "convertidas o cerradas"}
          </p>
        </Card>
      </section>

      {err && convertId == null ? (
        <p className="rounded-xl border border-pf-danger-soft bg-pf-danger-soft px-3 py-2 text-sm font-medium text-pf-danger">
          {err}
        </p>
      ) : null}

      <Card className="rounded-2xl p-3 sm:p-4">
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-pf-muted"
            strokeWidth={2}
            aria-hidden
          />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Buscar por cliente, número, producto o referencia…"
            aria-label={`Buscar ${noun}`}
            className="!pl-10"
            autoFocus
          />
        </div>
      </Card>

      <Card className="overflow-hidden rounded-2xl p-0">
        {loading ? (
          <p className="p-8 text-center text-sm text-pf-muted">Cargando…</p>
        ) : filtered.length === 0 ? (
          <div className="px-5 py-12 text-center">
            <p className="text-sm font-medium text-pf-text">
              {list.length === 0 ? `Todavía no hay ${isPreventas ? "PreVentas" : "cotizaciones"}` : "Ninguna coincide"}
            </p>
            <p className="mt-1 text-sm text-pf-text-tertiary">
              {list.length === 0
                ? `Cree una ${noun} para guardar un presupuesto sin afectar el inventario.`
                : "Pruebe con otro cliente, número o producto."}
            </p>
            {list.length === 0 ? (
              <Link to={newPath} className="mt-4 inline-block">
                <Button type="button">
                  <FilePlus className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                  Nueva {noun}
                </Button>
              </Link>
            ) : null}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-sm">
              <caption className="sr-only">Listado de {isPreventas ? "PreVentas" : "cotizaciones"}</caption>
              <thead>
                <tr className="border-b border-pf-border text-left text-[11px] font-semibold text-pf-muted">
                  <th scope="col" className="px-4 py-2.5 font-semibold">N°</th>
                  <th scope="col" className="px-4 py-2.5 font-semibold">Cliente</th>
                  <th scope="col" className="px-4 py-2.5 font-semibold">Contiene</th>
                  <th scope="col" className="px-4 py-2.5 font-semibold">Creada</th>
                  <th scope="col" className="px-4 py-2.5 text-right font-semibold">Total</th>
                  <th scope="col" className="px-4 py-2.5 text-right font-semibold">
                    <span className="sr-only">Acciones</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((row) => {
                  const st = statusLabel(row.status);
                  const ref = row.serviceLabel?.trim();
                  return (
                    <tr key={row.id} className="border-b border-pf-border last:border-0 hover:bg-pf-surface">
                      <td className="whitespace-nowrap px-4 py-3 font-mono text-xs text-pf-text-tertiary">
                        {row.quoteNumber ?? row.id.slice(0, 8)}
                      </td>
                      <td className="min-w-[170px] max-w-[240px] px-4 py-3">
                        <span className="block truncate font-medium text-pf-text" title={row.customer?.name ?? "Sin cliente"}>
                          {row.customer?.name ?? "Sin cliente"}
                        </span>
                        {ref ? <span className="block truncate text-xs text-pf-text-tertiary">{ref}</span> : null}
                      </td>
                      <td className="min-w-[200px] max-w-[300px] truncate px-4 py-3 text-pf-text-tertiary" title={contentSummary(row.lines)}>
                        {contentSummary(row.lines)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <span className="block text-pf-text-secondary">{ageLabel(row.createdAt)}</span>
                        <span className="block text-xs text-pf-muted">{formatDate(row.createdAt)}</span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right font-semibold tabular-nums text-pf-text">
                        {formatMoney(sym, row.total)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right">
                        <div className="flex items-center justify-end gap-1">
                          <Button
                            type="button"
                            variant="ghost"
                            className="min-h-9 px-2"
                            title="Descargar PDF de la cotización"
                            disabled={rowBusyId === row.id}
                            onClick={() => void downloadQuotePdf(row)}
                          >
                            <FileText className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
                            <span className="hidden xl:inline">PDF</span>
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            className="min-h-9 px-2"
                            title="Duplicar como borrador"
                            disabled={rowBusyId === row.id}
                            onClick={() => void duplicateQuote(row)}
                          >
                            <Copy className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
                          </Button>
                          {st.tone === "done" ? (
                            <span className="ml-1 rounded-full bg-pf-success-soft px-2.5 py-1 text-xs font-semibold text-pf-success">
                              {st.text}
                            </span>
                          ) : st.tone === "neutral" ? (
                            <span className="ml-1 text-xs font-medium text-pf-muted">{st.text}</span>
                          ) : (
                            <>
                              <Link to={editPath(row.id)}>
                                <Button type="button" variant="ghost" className="min-h-9 px-2" title="Editar">
                                  <Pencil className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
                                  <span className="hidden xl:inline">Editar</span>
                                </Button>
                              </Link>
                              <Button
                                type="button"
                                variant="ghost"
                                className="min-h-9 px-2 text-pf-danger hover:bg-pf-danger-soft"
                                title="Eliminar"
                                disabled={rowBusyId === row.id}
                                onClick={() => setDeleteTarget(row)}
                              >
                                <Trash2 className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
                              </Button>
                              <Button
                                type="button"
                                variant="secondary"
                                className="min-h-9"
                                disabled={converting === row.id}
                                onClick={() => openConvert(row.id)}
                              >
                                <ArrowRightLeft className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
                                {converting === row.id ? "…" : "Cobrar"}
                              </Button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal
        open={convertId != null}
        title="Convertir en venta"
        onClose={() => {
          if (!converting) setConvertId(null);
        }}
        maxWidthClass="sm:max-w-md"
      >
        <div className="space-y-4">
          {convertRow ? (
            <div className="rounded-[var(--radius-pf)] border border-pf-border bg-pf-surface p-3 text-sm">
              <p className="font-medium text-pf-text">{convertRow.customer?.name ?? "Sin cliente"}</p>
              <p className="mt-0.5 text-xs text-pf-text-tertiary">{contentSummary(convertRow.lines)}</p>
              <div className="mt-2 flex items-baseline justify-between border-t border-pf-border pt-2">
                <span className="text-[11px] font-semibold text-pf-muted">Total</span>
                <span className="text-xl font-semibold tabular-nums text-pf-text">
                  {formatMoney(sym, convertRow.total)}
                </span>
              </div>
            </div>
          ) : null}

          <p className="text-xs text-pf-text-tertiary">
            Al convertir se genera la factura y se descuenta el inventario.
          </p>

          {cashState === "loading" && <p role="status" className="text-sm text-pf-muted">Verificando caja…</p>}
          {token && (cashState === "closed" || cashState === "error") && (
            <SaleCashOpening
              token={token}
              symbol={sym}
              error={cashState === "error" ? cashError : ""}
              retry={verifyCash}
              onOpened={() => void verifyCash()}
            />
          )}

          <Field label="¿Cómo paga?">
            <Select value={convTerms} onChange={(e) => setConvTerms(e.target.value)}>
              {SALE_TERMS_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </Select>
          </Field>

          {convTerms === "TRANSFERENCIA" ? (
            <Field label="Número de transferencia">
              <Input
                value={convReference}
                onChange={(e) => setConvReference(e.target.value)}
                placeholder="Ej. 123456789"
                maxLength={60}
              />
            </Field>
          ) : null}

          {!isCreditSaleTerm(convTerms) && !isNonCashImmediateSaleTerm(convTerms) && convertRow ? (
            <div className="space-y-2">
              <Field label={`¿Con cuánto paga? (${sym})`}>
                <Input
                  type="number"
                  step="any"
                  min={0}
                  value={convReceived}
                  onChange={(e) => setConvReceived(e.target.value)}
                  className="text-right text-lg font-bold tabular-nums"
                />
              </Field>
              {(() => {
                const rec = Number(convReceived) || 0;
                const change = Math.max(0, rec - convertRow.total);
                return (
                  <div className="flex items-center justify-between rounded-xl bg-pf-surface px-3.5 py-2 text-sm">
                    <span className="text-pf-text-tertiary">Cambio a devolver</span>
                    <strong className="text-base font-bold tabular-nums text-pf-success">
                      {formatMoney(sym, change)}
                    </strong>
                  </div>
                );
              })()}
            </div>
          ) : null}

          {isCreditSaleTerm(convTerms) ? (
            <>
              <Field label="Cliente (obligatorio a crédito)">
                <Select value={convCustomerId} onChange={(e) => setConvCustomerId(e.target.value)}>
                  <option value="">Seleccione cliente…</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Abono inicial (opcional)">
                <Input type="number" step="any" min={0} value={convPaid} onChange={(e) => setConvPaid(e.target.value)} />
              </Field>
            </>
          ) : null}

          {err ? (
            <p className="rounded-[var(--radius-pf)] border border-pf-danger-soft bg-pf-danger-soft px-3 py-2 text-sm font-medium text-pf-danger">
              {err}
            </p>
          ) : null}

          <div className="flex flex-wrap justify-end gap-2 border-t border-pf-border pt-3">
            <Button type="button" variant="ghost" disabled={converting != null} onClick={() => setConvertId(null)}>
              Cancelar
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={converting != null || cashState !== "open"}
              onClick={() => void confirmConvert(false)}
            >
              <ArrowRightLeft className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
              Solo cobrar
            </Button>
            <Button
              type="button"
              disabled={converting != null || cashState !== "open"}
              onClick={() => void confirmConvert(true)}
            >
              <Printer className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
              {converting ? "Cobrando…" : "Cobrar e imprimir"}
            </Button>
          </div>
        </div>
      </Modal>
      <Modal
        open={deleteTarget != null}
        title={`Eliminar ${noun}`}
        onClose={() => setDeleteTarget(null)}
        maxWidthClass="sm:max-w-sm"
      >
        <div className="space-y-4">
          <p className="text-sm text-pf-text-secondary">
            ¿Eliminar definitivamente{" "}
            <strong className="text-pf-text">{deleteTarget?.quoteNumber ?? "este documento"}</strong>? Esta acción no se puede deshacer.
          </p>
          <div className="flex justify-end gap-2 border-t border-pf-border pt-3">
            <Button type="button" variant="ghost" onClick={() => setDeleteTarget(null)}>
              Cancelar
            </Button>
            <Button
              type="button"
              variant="danger"
              disabled={rowBusyId != null}
              onClick={() => void confirmDeleteQuote()}
            >
              <Trash2 className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
              Eliminar
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
