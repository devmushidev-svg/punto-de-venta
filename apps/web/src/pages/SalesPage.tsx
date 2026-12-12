import { Columns3, Eye, FileText, FilterX, History, Inbox, Pencil, Plus, Printer, RefreshCw, Trash2, Undo2 } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { apiFetch } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { useSaleDocumentToolbarSetter } from "../layouts/SaleDocumentToolbarContext";
import { SaleReturnModal } from "../components/SaleReturnModal";
import { Button, Card, EmptyState, Input, Modal, PaginationBar, Select, Textarea } from "../components/ui";
import { formatDateOnly, formatMoney, formatTimeOnly } from "../lib/format";
import { hasPermission, PERMISSION_KEYS } from "../lib/permissions";
import { isCreditSaleTerm, isNonCashImmediateSaleTerm, saleTermsLabel } from "../lib/saleTerms";
import { printSaleComprobanteInHiddenFrame, printSaleTicketInHiddenFrame } from "../lib/ticketPrint";
import type { Customer, PaginatedResponse, Sale } from "../types";

/** Fila de la bitacora de ventas eliminadas (GET /api/sales/eliminadas). */
type DeletedSale = {
  id: string;
  invoiceNumber: string | null;
  total: number;
  saleDate: string;
  deletedAt: string;
  deletedReason: string | null;
  customer: { name: string } | null;
  user: { displayName: string };
  deletedBy: { displayName: string } | null;
};

function saleStatus(s: Sale): string {
  if (s.status === "DEVOLUCION") return "DEVOLUCIÓN";
  const balance = s.total - s.paid;
  if (balance > 0.009) {
    return isCreditSaleTerm(s.terms) ? "CRÉDITO" : "PENDIENTE";
  }
  return "PAGADA";
}

type SalesColKey = "date" | "invoice" | "customer" | "terms" | "total" | "paid" | "balance" | "time" | "status" | "seller";

const SALES_LIST_COL_DEFAULT: Record<SalesColKey, boolean> = {
  date: true,
  invoice: true,
  customer: true,
  terms: true,
  total: true,
  paid: true,
  balance: true,
  time: true,
  status: true,
  seller: false,
};


export function SalesPage() {
  const setSaleToolbar = useSaleDocumentToolbarSetter();
  const { token, organization, user } = useAuth();
  const canEditSales = user?.role === "admin";
  const canDeleteSales = hasPermission(user, PERMISSION_KEYS.SALES_DELETE);
  const canConfigColumns = user?.role === "admin";
  const sym = organization?.currencySymbol ?? "L";
  const navigate = useNavigate();
  const [list, setList] = useState<Sale[]>([]);
  const [page, setPage] = useState(1);
  const [pageSize] = useState(50);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [searchQ, setSearchQ] = useState("");
  const [debouncedQ, setDebouncedQ] = useState("");
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [customerId, setCustomerId] = useState("");
  const [termsFilter, setTermsFilter] = useState("");
  const [sellerFilter, setSellerFilter] = useState("");
  const [sellers, setSellers] = useState<{ id: string; name: string }[]>([]);
  const [selectedSaleId, setSelectedSaleId] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);

  const selectedSale = list.find((s) => s.id === selectedSaleId) ?? null;
  const selectedIsReturn = selectedSale?.status === "DEVOLUCION";
  const [auditOpen, setAuditOpen] = useState(false);
  const [audit, setAudit] = useState<DeletedSale[] | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteReason, setDeleteReason] = useState("");
  const [adminPassword, setAdminPassword] = useState("");
  const [deleteErr, setDeleteErr] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [returnOpen, setReturnOpen] = useState(false);

  const [colVis, setColVis] = useState<Record<SalesColKey, boolean>>(SALES_LIST_COL_DEFAULT);
  const [colsOpen, setColsOpen] = useState(false);
  const [printToast, setPrintToast] = useState("");
  const hasFilters = Boolean(dateFrom || dateTo || debouncedQ.trim() || customerId || termsFilter || sellerFilter);

  const triggerDirectPrint = useCallback((saleId: string, kind: "ticket" | "comprobante") => {
    if (kind === "ticket") {
      printSaleTicketInHiddenFrame(saleId);
      setPrintToast("Enviando ticket a impresión…");
    } else {
      printSaleComprobanteInHiddenFrame(saleId);
      setPrintToast("Enviando factura tamaño carta a impresión…");
    }
    window.setTimeout(() => setPrintToast(""), 3200);
  }, []);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQ(searchQ), 400);
    return () => clearTimeout(t);
  }, [searchQ]);

  const load = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (dateFrom) params.set("from", dateFrom);
      if (dateTo) params.set("to", dateTo);
      if (debouncedQ.trim()) params.set("q", debouncedQ.trim());
      if (customerId) params.set("customerId", customerId);
      if (sellerFilter) params.set("seller", sellerFilter);
      if (termsFilter === "__credit__") params.set("termsGroup", "credit");
      else if (termsFilter === "__immediate__") params.set("termsGroup", "cash");
      else if (termsFilter) params.set("terms", termsFilter);
      params.set("paginated", "1");
      params.set("page", String(page));
      params.set("pageSize", String(pageSize));
      const qs = params.toString();
      const data = await apiFetch<PaginatedResponse<Sale>>(`/api/sales${qs ? `?${qs}` : ""}`, { token });
      setList(data.items);
      setTotal(data.total);
    } catch {
      setList([]);
      setTotal(0);
    } finally {
      setLoading(false);
    }
  }, [token, dateFrom, dateTo, debouncedQ, customerId, termsFilter, sellerFilter, page, pageSize]);

  useEffect(() => {
    setPage(1);
  }, [dateFrom, dateTo, debouncedQ, customerId, termsFilter, sellerFilter]);

  useEffect(() => {
    if (!token) return;
    apiFetch<Customer[]>("/api/customers", { token }).then(setCustomers).catch(() => setCustomers([]));
    apiFetch<{ sellers: { id: string; name: string }[] }>("/api/sellers", { token })
      .then((r) => setSellers(r.sellers))
      .catch(() => setSellers([]));
  }, [token]);

  useEffect(() => {
    if (!token) return;
    apiFetch<{ general: Record<string, unknown> }>("/api/settings", { token })
      .then((s) => {
        const raw = s.general?.salesList as { columns?: Partial<Record<SalesColKey, boolean>> } | undefined;
        const c = raw?.columns;
        if (c && typeof c === "object") {
          setColVis({ ...SALES_LIST_COL_DEFAULT, ...c });
        }
      })
      .catch(() => {});
  }, [token]);

  function persistColumns(next: Record<SalesColKey, boolean>) {
    setColVis(next);
    if (!token || !canConfigColumns) return;
    void apiFetch("/api/settings", {
      method: "PATCH",
      body: JSON.stringify({ general: { salesList: { columns: next } } }),
      token,
    }).catch(() => {});
  }

  useEffect(() => {
    load();
  }, [load]);

  function clearFilters() {
    setDateFrom("");
    setDateTo("");
    setSearchQ("");
    setDebouncedQ("");
    setCustomerId("");
    setTermsFilter("");
    setSellerFilter("");
  }

  function openSale(saleId: string) {
    // Una devolución no se edita: se abre su comprobante.
    const editable = canEditSales && list.find((x) => x.id === saleId)?.status !== "DEVOLUCION";
    navigate(editable ? `/ventas/${saleId}/editar` : `/ventas/${saleId}/ticket`);
  }

  useLayoutEffect(() => {
    setSaleToolbar?.(null);
    return () => setSaleToolbar?.(null);
  }, [setSaleToolbar]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "F5") {
        e.preventDefault();
        void load();
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey || !selectedSaleId) return;
      const t = e.target as HTMLElement | null;
      if (t && t.closest("input, textarea, select, [contenteditable=true]")) return;
      if (e.key === "v" || e.key === "V") {
        e.preventDefault();
        navigate(`/ventas/${selectedSaleId}/ticket`);
      } else if (e.key === "p" || e.key === "P") {
        e.preventDefault();
        triggerDirectPrint(selectedSaleId, "ticket");
      } else if ((e.key === "e" || e.key === "E") && canEditSales && !selectedIsReturn) {
        e.preventDefault();
        navigate(`/ventas/${selectedSaleId}/editar`);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [canEditSales, load, navigate, selectedIsReturn, selectedSaleId, triggerDirectPrint]);

  return (
    <div className="flex min-h-0 flex-col gap-4 pf-safe-page">
      {printToast ? (
        <div
          role="status"
          aria-live="polite"
          className="fixed left-1/2 top-4 z-[100] flex -translate-x-1/2 items-center gap-2 rounded-xl border border-pf-info-soft bg-pf-info-soft px-4 py-2.5 text-sm font-semibold text-pf-info shadow-[var(--pf-shadow-warm-md)]"
        >
          <Printer className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
          {printToast}
        </div>
      ) : null}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-pf-text">Ventas</h1>
          <p className="mt-1 text-sm text-pf-text-tertiary">
            {total} {total === 1 ? "documento registrado" : "documentos registrados"}<span className="pf-keyboard-hint"> · Seleccione una fila o use ↑ ↓ y Enter</span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="secondary" className="min-h-10 shrink-0" onClick={() => void load()} title="Recargar (F5)">
            <RefreshCw className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
            Actualizar
            <kbd className="hidden rounded border border-pf-border bg-pf-surface px-1.5 py-0.5 text-[10px] font-semibold text-pf-text-tertiary sm:inline">
              F5
            </kbd>
          </Button>
          {canEditSales ? (
            <Button
              type="button"
              variant="secondary"
              className="min-h-10 shrink-0"
              onClick={() => {
                setAuditOpen(true);
                setAudit(null);
                apiFetch<DeletedSale[]>("/api/sales/eliminadas", { token: token! })
                  .then(setAudit)
                  .catch(() => setAudit([]));
              }}
            >
              <History className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
              Eliminadas
            </Button>
          ) : null}
          <Button type="button" className="min-h-10 shrink-0" onClick={() => navigate("/venta")}>
            <Plus className="h-4 w-4 shrink-0" strokeWidth={2.2} aria-hidden />
            Nueva venta
          </Button>
        </div>
      </div>

      <Card className="space-y-3 rounded-2xl p-3 sm:p-4">
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-[180px] flex-1">
            <label
              htmlFor="sales-search"
              className="mb-1 block text-xs font-semibold text-pf-text-secondary"
            >
              Buscar
            </label>
            <Input
              id="sales-search"
              ref={searchRef}
              value={searchQ}
              onChange={(e) => setSearchQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || list.length === 0) return;
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  const curIdx = list.findIndex((s) => s.id === selectedSaleId);
                  const nextIdx = curIdx < 0 ? 0 : Math.min(curIdx + 1, list.length - 1);
                  const nextId = list[nextIdx]?.id;
                  if (nextId) {
                    setSelectedSaleId(nextId);
                    const row = document.querySelector<HTMLElement>(`[data-sale-row-id="${nextId}"]`);
                    row?.scrollIntoView({ block: "nearest" });
                  }
                  return;
                }
                if (e.key === "ArrowUp") {
                  e.preventDefault();
                  const curIdx = list.findIndex((s) => s.id === selectedSaleId);
                  const prevIdx = curIdx <= 0 ? 0 : curIdx - 1;
                  const prevId = list[prevIdx]?.id;
                  if (prevId) {
                    setSelectedSaleId(prevId);
                    const row = document.querySelector<HTMLElement>(`[data-sale-row-id="${prevId}"]`);
                    row?.scrollIntoView({ block: "nearest" });
                  }
                  return;
                }
                if (e.key === "Enter") {
                  e.preventDefault();
                  const targetId = selectedSaleId && list.some((s) => s.id === selectedSaleId)
                    ? selectedSaleId
                    : list[0]?.id;
                  if (targetId) openSale(targetId);
                }
              }}
              placeholder="Cliente, RTN o N° de factura…"
              title="Escriba para buscar; use ↓ ↑ y Enter para abrir"
              autoComplete="off"
              autoFocus
            />
          </div>
          <label className="block min-w-[150px] shrink-0 text-xs font-semibold text-pf-text-secondary">
            Cliente
            <Select className="mt-1 min-h-10" value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
              <option value="">Todos</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </label>
          <label className="block min-w-[140px] shrink-0 text-xs font-semibold text-pf-text-secondary">
            Vendedor
            <Select className="mt-1 min-h-10" value={sellerFilter} onChange={(e) => setSellerFilter(e.target.value)}>
              <option value="">Todos</option>
              {sellers.map((s) => (
                <option key={s.id} value={s.name}>
                  {s.name}
                </option>
              ))}
              <option value="__none__">Sin vendedor</option>
            </Select>
          </label>
          <label className="block min-w-[130px] shrink-0 text-xs font-semibold text-pf-text-secondary">
            Términos
            <Select className="mt-1 min-h-10" value={termsFilter} onChange={(e) => setTermsFilter(e.target.value)}>
              <option value="">Todos</option>
              <option value="__immediate__">Contado / tarjeta / transferencia / efectivo</option>
              <option value="__credit__">Todos los créditos</option>
              <option value="CONTADO">Solo contado</option>
              <option value="TARJETA">Solo tarjeta</option>
              <option value="TRANSFERENCIA">Solo transferencia</option>
              <option value="EFECTIVO">Solo efectivo</option>
              <option value="DEPOSITO">Solo depósito</option>
              <option value="CHEQUE">Solo cheque</option>
              <option value="CREDITO">Crédito</option>
              <option value="15 DIAS">15 días</option>
              <option value="30 DIAS">30 días</option>
              <option value="45 DIAS">45 días</option>
              <option value="60 DIAS">60 días</option>
            </Select>
          </label>
          <label className="flex flex-col shrink-0 text-xs font-semibold text-pf-text-secondary">
            Desde
            <Input
              type="date"
              className="mt-1 min-h-10 w-[144px] cursor-pointer"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              onClick={(e) => (e.target as HTMLInputElement).showPicker?.()}
            />
          </label>
          <label className="flex flex-col shrink-0 text-xs font-semibold text-pf-text-secondary">
            Hasta
            <Input
              type="date"
              className="mt-1 min-h-10 w-[144px] cursor-pointer"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              onClick={(e) => (e.target as HTMLInputElement).showPicker?.()}
            />
          </label>
          {hasFilters ? (
            <Button type="button" variant="ghost" className="min-h-10 shrink-0" onClick={clearFilters}>
              <FilterX className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
              Limpiar
            </Button>
          ) : null}
          {canConfigColumns ? (
            <Button
              type="button"
              variant="secondary"
              className="!hidden min-h-10 shrink-0 sm:!inline-flex"
              aria-expanded={colsOpen}
              onClick={() => setColsOpen((v) => !v)}
            >
              <Columns3 className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
              Columnas
            </Button>
          ) : null}
        </div>

        {canConfigColumns && colsOpen ? (
          <div className="hidden flex-wrap gap-x-4 gap-y-2 border-t border-pf-border pt-3 text-xs sm:flex">
            {(
              [
                ["date", "Fecha"],
                ["invoice", "N° factura"],
                ["customer", "Cliente"],
                ["terms", "Términos"],
                ["total", "Total"],
                ["paid", "Pago"],
                ["balance", "Saldo"],
                ["time", "Hora"],
                ["status", "Estado"],
                ["seller", "Vendedor"],
              ] as [SalesColKey, string][]
            ).map(([key, label]) => (
              <label key={key} className="flex min-h-8 cursor-pointer items-center gap-1.5 font-medium text-pf-text-secondary">
                <input
                  type="checkbox"
                  className="h-4 w-4 rounded border-pf-border accent-[color:var(--pf-primary)]"
                  checked={colVis[key]}
                  onChange={(e) => persistColumns({ ...colVis, [key]: e.target.checked })}
                />
                {label}
              </label>
            ))}
          </div>
        ) : null}
      </Card>

      <Card className="pf-table-shell min-h-0 flex-1 overflow-hidden rounded-2xl p-0">
        {list.length > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-pf-border bg-pf-surface/50 px-4 py-2.5">
            <div className="min-w-0 text-xs text-pf-text-secondary">
              {selectedSale ? (
                <span>
                  Seleccionada:{" "}
                  <strong className="font-mono text-pf-text">
                    {selectedSale.invoiceNumber ?? selectedSale.id.slice(0, 8)}
                  </strong>{" "}
                  · {selectedSale.customer?.name ?? "Consumidor final"} ({formatMoney(sym, selectedSale.total)})
                </span>
              ) : (
                <span className="text-pf-muted">Haga clic en una venta para ver, editar o imprimir su comprobante.</span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                type="button"
                variant="secondary"
                className="min-h-8 px-2.5 text-xs"
                disabled={!selectedSaleId}
                onClick={() => selectedSaleId && navigate(`/ventas/${selectedSaleId}/ticket`)}
                title="Ver ticket (V)"
              >
                <Eye className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
                Ver
              </Button>
              {canEditSales ? (
                <Button
                  type="button"
                  variant="secondary"
                  className="min-h-8 px-2.5 text-xs"
                  disabled={!selectedSaleId || selectedIsReturn}
                  onClick={() => selectedSaleId && navigate(`/ventas/${selectedSaleId}/editar`)}
                  title="Editar venta (E)"
                >
                  <Pencil className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
                  Editar
                </Button>
              ) : null}
              <Button
                type="button"
                variant="secondary"
                className="min-h-8 px-2.5 text-xs"
                disabled={!selectedSaleId}
                onClick={() => selectedSaleId && triggerDirectPrint(selectedSaleId, "ticket")}
                title="Imprimir ticket directo sin salir de Ventas (P)"
              >
                <Printer className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
                Imprimir
              </Button>
              <Button
                type="button"
                variant="secondary"
                className="min-h-8 px-2.5 text-xs"
                disabled={!selectedSaleId}
                onClick={() => selectedSaleId && navigate(`/ventas/${selectedSaleId}/comprobante`)}
                title="Ver o descargar PDF tamaño carta"
              >
                <FileText className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
                Comprobante
              </Button>
              {canDeleteSales ? (
                <Button
                  type="button"
                  variant="secondary"
                  className="min-h-8 px-2.5 text-xs"
                  disabled={!selectedSaleId || selectedIsReturn}
                  onClick={() => selectedSaleId && setReturnOpen(true)}
                  title="Devolver algunos productos de esta venta"
                >
                  <Undo2 className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
                  Devolver
                </Button>
              ) : null}
              {canDeleteSales ? (
                <Button
                  type="button"
                  variant="ghost"
                  className="min-h-8 px-2.5 text-xs !text-pf-danger hover:bg-pf-danger-soft"
                  disabled={!selectedSaleId}
                  onClick={() => {
                    if (!selectedSaleId) return;
                    setDeleteReason("");
                    setDeleteErr("");
                    setDeleteOpen(true);
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
                  Eliminar
                </Button>
              ) : null}
            </div>
          </div>
        ) : null}
        {loading ? (
          <p className="p-4 text-center font-medium text-pf-muted">Cargando…</p>
        ) : list.length === 0 ? (
          <EmptyState
            icon={<Inbox className="h-5 w-5" strokeWidth={2} aria-hidden />}
            title={hasFilters ? "No hay ventas con esos filtros" : "Todavia no hay ventas registradas"}
            description={
              hasFilters
                ? "Cambie el rango, cliente, termino o busqueda para ampliar los resultados."
                : "Cuando registre ventas, apareceran aqui para consulta, impresion y seguimiento."
            }
            action={
              hasFilters ? (
                <Button type="button" variant="secondary" onClick={clearFilters}>
                  <FilterX className="h-4 w-4" strokeWidth={2} aria-hidden />
                  Limpiar filtros
                </Button>
              ) : (
                <Button type="button" onClick={() => navigate("/venta")}>
                  <Plus className="h-4 w-4" strokeWidth={2} aria-hidden />
                  Nueva venta
                </Button>
              )
            }
          />
        ) : (
          <>
          <div className="divide-y divide-pf-border-soft sm:hidden" role="list" aria-label="Ventas">
            {list.map((s) => {
              const balance = s.total - s.paid;
              const selected = selectedSaleId === s.id;
              const status = saleStatus(s);
              const invoice = s.status === "DEVOLUCION" ? "Devolución" : (s.invoiceNumber ?? "Venta sin factura");
              const editable = canEditSales && s.status !== "DEVOLUCION";
              const ActionIcon = editable ? Pencil : Eye;
              const actionLabel = editable ? "Editar" : "Ver ticket";

              return (
                <article
                  key={s.id}
                  role="listitem"
                  className={`p-3 transition-colors ${
                    selected ? "bg-pf-primary-soft shadow-[inset_3px_0_0_0_var(--pf-primary-mid)]" : "bg-pf-surface-elevated"
                  }`}
                  aria-current={selected ? "true" : undefined}
                >
                  <button
                    type="button"
                    className="flex w-full touch-manipulation items-start justify-between gap-3 rounded-lg text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--pf-primary-mid)]"
                    aria-pressed={selected}
                    aria-label={`Seleccionar ${invoice}`}
                    onClick={() => setSelectedSaleId(s.id)}
                  >
                    <span className="min-w-0">
                      <span className="block truncate font-mono text-xs font-semibold text-pf-text">{invoice}</span>
                      <span className="mt-1 block truncate text-sm font-semibold text-pf-text">
                        {s.customer?.name ?? "Consumidor final"}
                      </span>
                      <span className="mt-1 block text-xs text-pf-muted">
                        {formatDateOnly(s.saleDate)} · {formatTimeOnly(s.saleDate)}
                      </span>
                    </span>
                    <span className="shrink-0 text-right">
                      <span className="block text-base font-semibold tabular-nums text-pf-text">
                        {formatMoney(sym, s.total)}
                      </span>
                      {balance > 0.009 ? (
                        <span className="mt-1 block text-xs font-medium tabular-nums text-pf-warning">
                          Saldo {formatMoney(sym, balance)}
                        </span>
                      ) : null}
                    </span>
                  </button>

                  <div className="mt-3 flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2 text-xs">
                      <span className="truncate rounded-md bg-pf-surface px-2 py-1 font-medium text-pf-text-secondary">
                        {s.terms}
                      </span>
                      <span
                        className={
                          status === "PAGADA"
                            ? "font-semibold text-pf-success"
                            : status === "CRÉDITO"
                              ? "font-semibold text-pf-warning"
                              : "font-semibold text-pf-text-soft"
                        }
                      >
                        {status}
                      </span>
                    </div>
                    <Button
                      type="button"
                      variant={canEditSales ? "secondary" : "ghost"}
                      className="min-h-11 shrink-0 px-3 text-xs"
                      aria-label={`${actionLabel}: ${invoice}`}
                      onClick={() => {
                        setSelectedSaleId(s.id);
                        openSale(s.id);
                      }}
                    >
                      <ActionIcon className="h-4 w-4" strokeWidth={2} aria-hidden />
                      {actionLabel}
                    </Button>
                  </div>
                </article>
              );
            })}
          </div>

          <div className="hidden overflow-x-auto sm:block">
            <table className="w-full min-w-[900px] border-collapse text-sm">
              <thead className="sticky top-0 z-[1]">
                <tr className="pf-table-thead text-left">
                  {colVis.date ? <th className="p-2">Fecha</th> : null}
                  {colVis.invoice ? <th className="p-2">N° Factura</th> : null}
                  {colVis.customer ? <th className="p-2">Cliente</th> : null}
                  {colVis.terms ? <th className="p-2">Términos</th> : null}
                  {colVis.total ? <th className="p-2 text-right">Total</th> : null}
                  {colVis.paid ? <th className="p-2 text-right">Pago</th> : null}
                  {colVis.balance ? <th className="p-2 text-right">Saldo</th> : null}
                  {colVis.time ? <th className="p-2">Hora</th> : null}
                  {colVis.status ? <th className="p-2">Estado</th> : null}
                  {colVis.seller ? <th className="p-2">Vendedor</th> : null}
                  <th className="w-[104px] p-2 text-right">
                    <span className="sr-only">Acciones</span>
                  </th>
                </tr>
              </thead>
              <tbody className="pf-table-body">
                {list.map((s) => {
                  const balance = s.total - s.paid;
                  const selected = selectedSaleId === s.id;
                  return (
                    <tr
                      key={s.id}
                      data-sale-row-id={s.id}
                      aria-selected={selected}
                      className={`pf-table-row cursor-pointer transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[color:var(--pf-primary)] ${
                        selected
                          ? "bg-pf-primary-soft shadow-[inset_4px_0_0_0_var(--pf-primary)] ring-1 ring-inset ring-pf-primary/60"
                          : "hover:bg-pf-surface"
                      }`}
                      onClick={() => setSelectedSaleId(s.id)}
                      onDoubleClick={() => {
                        openSale(s.id);
                      }}
                      tabIndex={0}
                      onKeyDown={(e) => {
                        const idx = list.findIndex((item) => item.id === s.id);
                        if (e.key === "ArrowDown") {
                          e.preventDefault();
                          const next = list[Math.min(idx + 1, list.length - 1)];
                          if (next) {
                            setSelectedSaleId(next.id);
                            document.querySelector<HTMLElement>(`[data-sale-row-id="${next.id}"]`)?.focus();
                          }
                          return;
                        }
                        if (e.key === "ArrowUp") {
                          e.preventDefault();
                          if (idx <= 0) {
                            searchRef.current?.focus();
                            return;
                          }
                          const prev = list[idx - 1];
                          if (prev) {
                            setSelectedSaleId(prev.id);
                            document.querySelector<HTMLElement>(`[data-sale-row-id="${prev.id}"]`)?.focus();
                          }
                          return;
                        }
                        if (e.key === "Escape") {
                          e.preventDefault();
                          searchRef.current?.focus();
                          return;
                        }
                        if (e.key === "Enter") {
                          e.preventDefault();
                          openSale(s.id);
                        }
                      }}
                    >
                      {colVis.date ? <td className="p-2 whitespace-nowrap">{formatDateOnly(s.saleDate)}</td> : null}
                      {colVis.invoice ? (
                        <td className="p-2 font-mono text-xs">{s.status === "DEVOLUCION" ? "Devolución" : (s.invoiceNumber ?? "—")}</td>
                      ) : null}
                      {colVis.customer ? (
                        <td className="p-2 truncate max-w-[180px]">{s.customer?.name ?? "Consumidor final"}</td>
                      ) : null}
                      {colVis.terms ? (
                        <td className="p-2 whitespace-nowrap">
                          <span
                            className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                              isCreditSaleTerm(s.terms)
                                ? "bg-pf-warning-soft text-pf-warning"
                                : isNonCashImmediateSaleTerm(s.terms)
                                  ? "bg-pf-info-soft text-pf-info"
                                  : "bg-pf-surface text-pf-text-secondary"
                            }`}
                          >
                            {saleTermsLabel(s.terms)}
                          </span>
                        </td>
                      ) : null}
                      {colVis.total ? (
                        <td className="p-2 text-right font-medium whitespace-nowrap tabular-nums">{formatMoney(sym, s.total)}</td>
                      ) : null}
                      {colVis.paid ? (
                        <td className="p-2 text-right whitespace-nowrap tabular-nums">{formatMoney(sym, s.paid)}</td>
                      ) : null}
                      {colVis.balance ? (
                        <td className="p-2 text-right whitespace-nowrap tabular-nums">{formatMoney(sym, balance)}</td>
                      ) : null}
                      {colVis.time ? <td className="p-2 whitespace-nowrap">{formatTimeOnly(s.saleDate)}</td> : null}
                      {colVis.status ? (
                        <td className="p-2 whitespace-nowrap">
                          <span
                            className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                              saleStatus(s) === "PAGADA"
                                ? "bg-pf-success-soft text-pf-success"
                                : saleStatus(s) === "DEVOLUCIÓN"
                                  ? "bg-pf-danger-soft text-pf-danger"
                                  : saleStatus(s) === "CRÉDITO"
                                  ? "bg-pf-warning-soft text-pf-warning"
                                  : "bg-pf-surface text-pf-text-soft"
                            }`}
                          >
                            {saleStatus(s)}
                          </span>
                        </td>
                      ) : null}
                      {colVis.seller ? <td className="p-2 truncate max-w-[120px]">{s.user?.displayName ?? "—"}</td> : null}
                      <td className="whitespace-nowrap p-2 text-right" onClick={(e) => e.stopPropagation()}>
                        <div className="inline-flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedSaleId(s.id);
                              triggerDirectPrint(s.id, "ticket");
                            }}
                            title="Imprimir ticket directo"
                            aria-label={`Imprimir ticket ${s.invoiceNumber ?? ""}`}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-pf-text-secondary transition hover:bg-pf-primary-soft hover:text-pf-primary-hover"
                          >
                            <Printer className="h-4 w-4" strokeWidth={2} aria-hidden />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedSaleId(s.id);
                              triggerDirectPrint(s.id, "comprobante");
                            }}
                            title="Imprimir factura carta directo"
                            aria-label={`Imprimir carta ${s.invoiceNumber ?? ""}`}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-pf-text-secondary transition hover:bg-pf-primary-soft hover:text-pf-primary-hover"
                          >
                            <FileText className="h-4 w-4" strokeWidth={2} aria-hidden />
                          </button>
                          {canEditSales && s.status !== "DEVOLUCION" ? (
                            <button
                              type="button"
                              onClick={() => navigate(`/ventas/${s.id}/editar`)}
                              title="Editar venta"
                              aria-label={`Editar ${s.invoiceNumber ?? ""}`}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-pf-text-secondary transition hover:bg-pf-primary-soft hover:text-pf-primary-hover"
                            >
                              <Pencil className="h-4 w-4" strokeWidth={2} aria-hidden />
                            </button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <PaginationBar page={page} pageSize={pageSize} total={total} itemLabel="ventas" onPageChange={setPage} />
          </>
        )}
      </Card>

      <Modal
        open={deleteOpen}
        title="Eliminar venta"
        onClose={() => (deleting ? undefined : setDeleteOpen(false))}
      >
        <div className="space-y-3">
          <p className="text-sm text-pf-text">
            Va a eliminar la venta{" "}
            <strong>{selectedSale?.invoiceNumber ?? "sin número"}</strong>
            {selectedSale ? ` por ${formatMoney(sym, selectedSale.total)}` : ""}.
          </p>
          <div className="rounded-[var(--radius-pf)] border border-pf-border bg-pf-surface p-3 text-xs text-pf-text-tertiary">
            <p>La venta deja de contar en los listados, en los reportes y en la caja.</p>
            <p className="mt-1">El inventario de sus productos vuelve a existencias.</p>
            <p className="mt-1">
              Queda registrada con su nombre, la fecha y el motivo. Un administrador puede consultarla después.
            </p>
          </div>
          <label className="block">
            <span className="mb-1 block text-xs font-semibold text-pf-muted">
              Motivo de la eliminación
            </span>
            <Textarea
              autoFocus
              value={deleteReason}
              onChange={(e) => setDeleteReason(e.target.value)}
              placeholder="Ej.: factura duplicada por error del cajero"
              className="min-h-[80px]"
              maxLength={300}
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-semibold text-pf-muted">
              Contraseña de administrador
            </span>
            <Input
              type="password"
              value={adminPassword}
              onChange={(e) => setAdminPassword(e.target.value)}
              placeholder="Ingrese la contraseña para autorizar"
              autoComplete="current-password"
            />
          </label>
          {deleteErr ? <p className="text-sm text-pf-danger">{deleteErr}</p> : null}
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="secondary" type="button" onClick={() => setDeleteOpen(false)} disabled={deleting}>
            Cancelar
          </Button>
          <Button
            type="button"
            variant="danger"
            disabled={deleteReason.trim().length < 4 || adminPassword.length === 0 || deleting || !selectedSaleId}
            onClick={async () => {
              if (!selectedSaleId || !token) return;
              setDeleting(true);
              setDeleteErr("");
              try {
                await apiFetch(`/api/sales/${selectedSaleId}`, {
                  method: "DELETE",
                  body: JSON.stringify({ reason: deleteReason.trim(), adminPassword }),
                  token,
                });
                setDeleteOpen(false);
                setSelectedSaleId(null);
                setAdminPassword("");
                void load();
              } catch (e) {
                setDeleteErr(e instanceof Error ? e.message : "No se pudo eliminar la venta.");
              } finally {
                setDeleting(false);
              }
            }}
          >
            {deleting ? "Eliminando…" : "Eliminar venta"}
          </Button>
        </div>
      </Modal>

      <SaleReturnModal
        open={returnOpen}
        saleId={selectedSaleId}
        token={token}
        sym={sym}
        onClose={() => setReturnOpen(false)}
        onDone={() => void load()}
      />

      <Modal open={auditOpen} title="Ventas eliminadas" onClose={() => setAuditOpen(false)} wide>
        {audit === null ? (
          <p className="py-8 text-center text-sm text-pf-muted">Cargando…</p>
        ) : audit.length === 0 ? (
          <div className="py-8 text-center">
            <p className="text-sm font-medium text-pf-text">No se ha eliminado ninguna venta.</p>
            <p className="mt-1 text-sm text-pf-text-tertiary">
              Cuando alguien elimine una, aparecerá aquí con el motivo y su nombre.
            </p>
          </div>
        ) : (
          <div className="max-h-[60vh] overflow-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-pf-surface-elevated">
                <tr className="border-b border-pf-border text-left text-[11px] font-semibold text-pf-muted">
                  <th scope="col" className="py-2 pr-3 font-semibold">Documento</th>
                  <th scope="col" className="py-2 pr-3 text-right font-semibold">Total</th>
                  <th scope="col" className="py-2 pr-3 font-semibold">Eliminó</th>
                  <th scope="col" className="py-2 pr-3 font-semibold">Cuándo</th>
                  <th scope="col" className="py-2 font-semibold">Motivo</th>
                </tr>
              </thead>
              <tbody>
                {audit.map((d) => (
                  <tr key={d.id} className="border-b border-pf-border last:border-0 align-top">
                    <td className="py-2.5 pr-3">
                      <span className="block font-medium text-pf-text">{d.invoiceNumber ?? "Sin número"}</span>
                      <span className="block text-xs text-pf-text-tertiary">
                        {d.customer?.name ?? "Consumidor final"} · vendió {d.user.displayName}
                      </span>
                    </td>
                    <td className="whitespace-nowrap py-2.5 pr-3 text-right font-semibold tabular-nums text-pf-text">
                      {formatMoney(sym, d.total)}
                    </td>
                    <td className="py-2.5 pr-3 text-pf-text-secondary">{d.deletedBy?.displayName ?? "Usuario eliminado"}</td>
                    <td className="whitespace-nowrap py-2.5 pr-3 tabular-nums text-pf-text-tertiary">
                      {formatDateOnly(d.deletedAt)} {formatTimeOnly(d.deletedAt)}
                    </td>
                    <td className="py-2.5 text-pf-text-tertiary">{d.deletedReason ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Modal>
    </div>
  );
}
