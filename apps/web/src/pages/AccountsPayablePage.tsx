import {
  ArrowRight,
  Building2,
  CheckCircle2,
  FileSpreadsheet,
  FileText,
  History,
  Pencil,
  PlusCircle,
  Search,
  Trash2,
  Wallet,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { apiDownload, apiFetch } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { SaleCashOpening } from "../components/CashOpeningForm";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Button, Field, Input, Modal, Select } from "../components/ui";
import { formatDate, formatMoney } from "../lib/format";
import { hasPermission, PERMISSION_KEYS } from "../lib/permissions";
import type { Supplier } from "../types";
import "./admin-workspace.css";

type Row = {
  purchaseId: string;
  reference: string | null;
  supplier: Supplier | null;
  total: number;
  surchargesTotal: number;
  paid: number;
  balance: number;
  purchaseDate: string;
  paymentsCount?: number;
};

type PaymentRow = {
  id: string;
  receiptNumber: string | null;
  amount: number;
  paymentMethod: string;
  reference: string | null;
  bankName: string | null;
  checkNumber: string | null;
  notes: string | null;
  paymentDate: string;
  user?: { id: string; displayName: string; username: string } | null;
};

const PAYMENT_METHODS = [
  { value: "EFECTIVO", label: "Efectivo (sale de caja)" },
  { value: "TRANSFERENCIA", label: "Transferencia bancaria" },
  { value: "TARJETA", label: "Tarjeta" },
  { value: "DEPOSITO", label: "Depósito bancario" },
  { value: "CHEQUE", label: "Cheque" },
] as const;

function methodLabel(m: string): string {
  switch ((m ?? "EFECTIVO").toUpperCase()) {
    case "TRANSFERENCIA":
      return "Transferencia";
    case "TARJETA":
      return "Tarjeta";
    case "DEPOSITO":
      return "Depósito";
    case "CHEQUE":
      return "Cheque";
    default:
      return "Efectivo";
  }
}

export function AccountsPayablePage() {
  const { token, user, organization } = useAuth();
  const sym = organization?.currencySymbol ?? "L";
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const [excelBusy, setExcelBusy] = useState(false);
  const [err, setErr] = useState("");
  const [modalErr, setModalErr] = useState("");
  const [toast, setToast] = useState("");
  const [toastReceipt, setToastReceipt] = useState<{ id: string; number: string } | null>(null);

  const [cashState, setCashState] = useState<"loading" | "closed" | "open" | "error">("loading");
  const [cashError, setCashError] = useState("");

  const [query, setQuery] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [viewMode, setViewMode] = useState<"purchases" | "suppliers">("purchases");

  // Modal pago
  const [payRow, setPayRow] = useState<Row | null>(null);
  const [payAmount, setPayAmount] = useState("");
  const [payMethod, setPayMethod] = useState("EFECTIVO");
  const [payRef, setPayRef] = useState("");
  const [payBank, setPayBank] = useState("");
  const [payCheck, setPayCheck] = useState("");
  const [payNotes, setPayNotes] = useState("");

  // Modal recargo
  const [surRow, setSurRow] = useState<Row | null>(null);
  const [surAmount, setSurAmount] = useState("");
  const [surNote, setSurNote] = useState("");

  // Modal historial de pagos
  const [historyRow, setHistoryRow] = useState<Row | null>(null);
  const [historyList, setHistoryList] = useState<PaymentRow[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyErr, setHistoryErr] = useState("");
  const [editPay, setEditPay] = useState<PaymentRow | null>(null);
  const [editAmount, setEditAmount] = useState("");
  const [editMethod, setEditMethod] = useState("EFECTIVO");
  const [editRef, setEditRef] = useState("");
  const [editBank, setEditBank] = useState("");
  const [editCheck, setEditCheck] = useState("");
  const [editNotes, setEditNotes] = useState("");
  const [deletePayTarget, setDeletePayTarget] = useState<PaymentRow | null>(null);

  function showToast(msg: string, receipt: { id: string; number: string } | null = null) {
    setToast(msg);
    setToastReceipt(receipt);
    window.setTimeout(() => {
      setToast("");
      setToastReceipt(null);
    }, 6500);
  }

  const load = useCallback(async () => {
    if (!token) return;
    try {
      const data = await apiFetch<Row[]>("/api/accounts/payable", { token });
      setRows(data);
    } catch {
      setRows([]);
    }
  }, [token]);

  const refreshCashSession = useCallback(async () => {
    if (!token) return;
    setCashState("loading");
    setCashError("");
    try {
      const session = await apiFetch<{ id: string } | null>("/api/cash-sessions/current", { token });
      setCashState(session ? "open" : "closed");
    } catch (e) {
      setCashState("error");
      setCashError(e instanceof Error ? e.message : "No se pudo verificar la caja.");
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    void refreshCashSession();
  }, [refreshCashSession]);

  const filteredRows = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    const fromMs = dateFrom ? new Date(dateFrom + "T00:00:00").getTime() : null;
    const toMs = dateTo ? new Date(dateTo + "T23:59:59").getTime() : null;
    return rows.filter((r) => {
      if (
        q &&
        ![r.reference, r.purchaseId, r.supplier?.name]
          .filter(Boolean)
          .some((v) => String(v).toLocaleLowerCase().includes(q))
      ) {
        return false;
      }
      const ms = new Date(r.purchaseDate).getTime();
      if (fromMs !== null && ms < fromMs) return false;
      if (toMs !== null && ms > toMs) return false;
      return true;
    });
  }, [rows, query, dateFrom, dateTo]);

  const supplierSummary = useMemo(() => {
    const map = new Map<string, { key: string; name: string; phone: string | null; count: number; total: number; paid: number; balance: number }>();
    for (const r of filteredRows) {
      const key = r.supplier?.id ?? "__none__";
      const cur = map.get(key) ?? {
        key,
        name: r.supplier?.name ?? "Proveedor sin nombre",
        phone: r.supplier?.phone ?? null,
        count: 0,
        total: 0,
        paid: 0,
        balance: 0,
      };
      cur.count += 1;
      cur.total += r.total + (r.surchargesTotal ?? 0);
      cur.paid += r.paid;
      cur.balance += r.balance;
      map.set(key, cur);
    }
    return [...map.values()].sort((a, b) => b.balance - a.balance);
  }, [filteredRows]);

  const openCount = rows.filter((r) => r.balance > 0).length;
  const balanceTotal = rows.reduce((sum, r) => sum + r.balance, 0);
  const totalSurcharges = rows.reduce((sum, r) => sum + (r.surchargesTotal ?? 0), 0);

  function openPayModal(row: Row) {
    setModalErr("");
    setPayAmount(row.balance > 0 ? row.balance.toFixed(2) : "");
    setPayMethod("EFECTIVO");
    setPayRef("");
    setPayBank("");
    setPayCheck("");
    setPayNotes("");
    setPayRow(row);
    void refreshCashSession();
  }

  function openSurModal(row: Row) {
    setModalErr("");
    setSurAmount("");
    setSurNote("");
    setSurRow(row);
  }

  async function exportExcel() {
    if (!token) return;
    setExcelBusy(true);
    try {
      const blob = await apiDownload("/api/accounts/payable/export.xlsx", token);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "cuentas-por-pagar.xlsx";
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "No se pudo exportar Excel.");
    } finally {
      setExcelBusy(false);
    }
  }

  async function downloadReceiptPdf(paymentId: string, receiptNumber?: string | null) {
    if (!token) return;
    try {
      const blob = await apiDownload(`/api/accounts/payable/payments/${paymentId}/pdf`, token);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `pago-${(receiptNumber ?? paymentId.slice(0, 8)).replace(/[^\w.-]+/g, "_")}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "No se pudo descargar el comprobante PDF.");
    }
  }

  const payNeedsCash = payMethod === "EFECTIVO";

  async function submitPay() {
    if (!token || !payRow) return;
    if (payNeedsCash && cashState !== "open") {
      setModalErr("Abra una caja antes de registrar pagos en efectivo (o cambie la forma de pago).");
      return;
    }
    const amount = Number(payAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      setModalErr("Indique un monto válido mayor a cero.");
      return;
    }
    setModalErr("");
    setErr("");
    setBusy(true);
    try {
      const res = await apiFetch<{ payment?: PaymentRow }>(`/api/accounts/payable/${payRow.purchaseId}/pay`, {
        method: "POST",
        body: JSON.stringify({
          amount,
          paymentMethod: payMethod,
          reference: payRef.trim() || undefined,
          bankName: payMethod === "CHEQUE" ? payBank.trim() || undefined : undefined,
          checkNumber: payMethod === "CHEQUE" ? payCheck.trim() || undefined : undefined,
          notes: payNotes.trim() || undefined,
        }),
        token,
      });
      setPayRow(null);
      setPayAmount("");
      await load();
      showToast(
        `Pago de ${formatMoney(sym, amount)} (${methodLabel(payMethod)}) registrado.`,
        res.payment
          ? { id: res.payment.id, number: res.payment.receiptNumber ?? res.payment.id.slice(0, 8) }
          : null,
      );
    } catch (e) {
      setModalErr(e instanceof Error ? e.message : "No se pudo registrar el pago.");
    } finally {
      setBusy(false);
    }
  }

  async function submitSurcharge() {
    if (!token || !surRow) return;
    const amount = Number(surAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      setModalErr("Indique un monto de recargo válido.");
      return;
    }
    setModalErr("");
    setErr("");
    setBusy(true);
    try {
      await apiFetch(`/api/accounts/payable/${surRow.purchaseId}/surcharge`, {
        method: "POST",
        body: JSON.stringify({ amount, note: surNote.trim() || undefined }),
        token,
      });
      setSurRow(null);
      setSurAmount("");
      setSurNote("");
      await load();
      showToast("Recargo registrado.");
    } catch (e) {
      setModalErr(e instanceof Error ? e.message : "No se pudo agregar el recargo.");
    } finally {
      setBusy(false);
    }
  }

  async function openHistory(row: Row) {
    if (!token) return;
    setHistoryRow(row);
    setEditPay(null);
    setHistoryErr("");
    setHistoryLoading(true);
    try {
      const data = await apiFetch<PaymentRow[]>(`/api/accounts/payable/${row.purchaseId}/payments`, { token });
      setHistoryList(data);
    } catch (e) {
      setHistoryList([]);
      setHistoryErr(e instanceof Error ? e.message : "No se pudo cargar el historial.");
    } finally {
      setHistoryLoading(false);
    }
  }

  function startEditPayment(p: PaymentRow) {
    setEditPay(p);
    setEditAmount(String(p.amount));
    setEditMethod(p.paymentMethod || "EFECTIVO");
    setEditRef(p.reference ?? "");
    setEditBank(p.bankName ?? "");
    setEditCheck(p.checkNumber ?? "");
    setEditNotes(p.notes ?? "");
    setHistoryErr("");
  }

  async function saveEditPayment() {
    if (!token || !editPay || !historyRow) return;
    const amt = Number(editAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setHistoryErr("Indique un monto válido.");
      return;
    }
    setBusy(true);
    setHistoryErr("");
    try {
      await apiFetch(`/api/accounts/payable/payments/${editPay.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          amount: amt,
          paymentMethod: editMethod,
          reference: editRef.trim() || null,
          bankName: editMethod === "CHEQUE" ? editBank.trim() || null : null,
          checkNumber: editMethod === "CHEQUE" ? editCheck.trim() || null : null,
          notes: editNotes.trim() || null,
        }),
        token,
      });
      setEditPay(null);
      await Promise.all([openHistory(historyRow), load()]);
      showToast("Pago actualizado.");
    } catch (e) {
      setHistoryErr(e instanceof Error ? e.message : "No se pudo actualizar el pago.");
    } finally {
      setBusy(false);
    }
  }

  async function deletePayment(p: PaymentRow) {
    if (!token || !historyRow) return;
    setBusy(true);
    setHistoryErr("");
    try {
      await apiFetch(`/api/accounts/payable/payments/${p.id}`, { method: "DELETE", token });
      setEditPay(null);
      await Promise.all([openHistory(historyRow), load()]);
      showToast("Pago eliminado y saldo revertido.");
    } catch (e) {
      setHistoryErr(e instanceof Error ? e.message : "No se pudo eliminar el pago.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="pf-admin-page space-y-5 pf-safe-page">
      <div className="pf-admin-heading">
        <div>
          <h1>Cuentas por pagar</h1>
          <p>Saldos con proveedores, pagos por efectivo/banco/cheque, comprobantes PDF y resumen por proveedor.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            className="min-h-10 shrink-0"
            disabled={excelBusy || rows.length === 0}
            onClick={() => void exportExcel()}
          >
            <FileSpreadsheet className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
            {excelBusy ? "Exportando…" : "Excel"}
          </Button>
          {hasPermission(user, PERMISSION_KEYS.ACCOUNTS_RECEIVABLE) ? (
            <Link
              to="/cxc"
              className="inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-xl border border-pf-border-strong bg-pf-surface-elevated px-3.5 text-sm font-semibold text-pf-text shadow-[var(--pf-shadow-xs)] transition hover:bg-pf-surface"
            >
              <span>Cuentas por cobrar</span>
              <ArrowRight className="h-4 w-4 text-pf-primary-hover" strokeWidth={2} aria-hidden />
            </Link>
          ) : null}
        </div>
      </div>

      {toast ? (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-pf-success/40 bg-pf-success-soft px-4 py-2.5 text-sm font-medium text-pf-success"
        >
          <span className="inline-flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
            {toast}
          </span>
          {toastReceipt ? (
            <Button
              type="button"
              variant="secondary"
              className="min-h-8 px-3 py-1 text-xs"
              onClick={() => void downloadReceiptPdf(toastReceipt.id, toastReceipt.number)}
            >
              <FileText className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
              Descargar comprobante {toastReceipt.number}
            </Button>
          ) : null}
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border border-pf-border bg-pf-surface-elevated p-4 shadow-[var(--pf-shadow-card)]">
          <span className="text-xs font-bold uppercase tracking-wide text-pf-text-tertiary">Debe a proveedores</span>
          <p className="mt-1.5 text-3xl font-bold tabular-nums tracking-tight text-pf-text">
            {formatMoney(sym, balanceTotal)}
          </p>
          <p className="mt-1 text-xs text-pf-text-tertiary">
            {openCount === 1 ? "1 compra con saldo abierto" : `${openCount} compras con saldo abierto`}
          </p>
        </div>
        <div className="rounded-2xl border border-pf-border bg-pf-surface-elevated p-4 shadow-[var(--pf-shadow-card)]">
          <span className="text-xs font-bold uppercase tracking-wide text-pf-text-tertiary">Documentos pendientes</span>
          <p className="mt-1.5 text-3xl font-bold tabular-nums tracking-tight text-pf-text">{openCount}</p>
          <p className="mt-1 text-xs text-pf-text-tertiary">Compras a crédito registradas</p>
        </div>
        <div className="rounded-2xl border border-pf-border bg-pf-surface-elevated p-4 shadow-[var(--pf-shadow-card)]">
          <span className="text-xs font-bold uppercase tracking-wide text-pf-text-tertiary">Recargos acumulados</span>
          <p className="mt-1.5 text-3xl font-bold tabular-nums tracking-tight text-pf-text">
            {formatMoney(sym, totalSurcharges)}
          </p>
          <p className="mt-1 text-xs text-pf-text-tertiary">Intereses o cargos adicionales</p>
        </div>
      </div>

      {err ? (
        <p role="alert" className="rounded-xl border border-pf-danger/35 bg-pf-danger-soft px-4 py-2.5 text-sm font-semibold text-pf-danger">
          {err}
        </p>
      ) : null}

      <section className="overflow-hidden rounded-2xl border border-pf-border bg-pf-surface-elevated shadow-[var(--pf-shadow-card)]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-pf-border px-4 py-3.5 sm:px-5">
          <div>
            <h2 className="text-base font-bold text-pf-text">
              {viewMode === "suppliers" ? "Resumen por proveedor" : "Compras por pagar"}
            </h2>
            <p className="text-xs text-pf-text-tertiary">
              {filteredRows.length === rows.length
                ? `${rows.length} ${rows.length === 1 ? "compra" : "compras"}`
                : `${filteredRows.length} de ${rows.length} compras`}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[200px]">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-pf-text-tertiary"
                strokeWidth={2}
                aria-hidden
              />
              <Input
                aria-label="Buscar cuentas por pagar"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Proveedor o referencia…"
                className="!min-h-10 pl-9 text-sm"
              />
            </div>
            <Input
              type="date"
              aria-label="Desde"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="!min-h-10 w-[138px] px-2.5 text-xs"
            />
            <Input
              type="date"
              aria-label="Hasta"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="!min-h-10 w-[138px] px-2.5 text-xs"
            />
            <Button
              type="button"
              variant={viewMode === "suppliers" ? "primary" : "secondary"}
              className="!min-h-10 px-3 text-xs"
              onClick={() => setViewMode((m) => (m === "purchases" ? "suppliers" : "purchases"))}
            >
              <Building2 className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
              {viewMode === "suppliers" ? "Ver por compra" : "Por proveedor"}
            </Button>
          </div>
        </div>

        {viewMode === "suppliers" ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr className="border-b border-pf-border bg-pf-surface-soft text-left text-xs font-bold uppercase tracking-wide text-pf-text-tertiary">
                  <th className="px-4 py-3">Proveedor</th>
                  <th className="px-4 py-3">Teléfono</th>
                  <th className="px-4 py-3 text-right">Compras</th>
                  <th className="px-4 py-3 text-right">Pagado</th>
                  <th className="px-4 py-3 text-right">Saldo por pagar</th>
                  <th className="px-4 py-3 text-right">Acción</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-pf-border-soft">
                {supplierSummary.map((ss) => (
                  <tr key={ss.key} className="hover:bg-pf-surface-soft">
                    <td className="px-4 py-3 font-semibold text-pf-text">{ss.name}</td>
                    <td className="px-4 py-3 text-pf-text-tertiary">{ss.phone ?? "—"}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-pf-text-secondary">{ss.count}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-pf-text-secondary">{formatMoney(sym, ss.paid)}</td>
                    <td className="px-4 py-3 text-right font-bold tabular-nums text-pf-warning">
                      {formatMoney(sym, ss.balance)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Button
                        type="button"
                        variant="secondary"
                        className="!min-h-8 px-2.5 text-xs"
                        onClick={() => {
                          setQuery(ss.name === "Proveedor sin nombre" ? "" : ss.name);
                          setViewMode("purchases");
                        }}
                      >
                        Ver compras
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <>
            <div className="divide-y divide-pf-border sm:hidden" role="list" aria-label="Compras por pagar">
              {filteredRows.map((r) => {
                const reference = r.reference ?? r.purchaseId.slice(0, 8);
                const supplier = r.supplier?.name ?? "Proveedor sin nombre";
                return (
                  <article key={r.purchaseId} className="space-y-3 p-4" role="listitem">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-bold text-pf-text">{supplier}</p>
                        <p className="mt-0.5 font-mono text-xs text-pf-text-tertiary">
                          {reference} · {formatDate(r.purchaseDate)}
                        </p>
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="text-xs font-semibold text-pf-text-tertiary">Saldo</p>
                        <p className="text-base font-bold tabular-nums text-pf-warning">{formatMoney(sym, r.balance)}</p>
                      </div>
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      <Button type="button" className="min-h-10 text-xs" onClick={() => openPayModal(r)}>
                        <Wallet className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
                        Pagar
                      </Button>
                      <Button type="button" variant="secondary" className="min-h-10 text-xs" onClick={() => void openHistory(r)}>
                        <History className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
                        Pagos{r.paymentsCount ? ` (${r.paymentsCount})` : ""}
                      </Button>
                      <Button type="button" variant="secondary" className="min-h-10 text-xs" onClick={() => openSurModal(r)}>
                        <PlusCircle className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
                        Recargo
                      </Button>
                    </div>
                  </article>
                );
              })}
            </div>

            <div className="hidden overflow-x-auto sm:block">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-pf-border bg-pf-surface-soft text-left text-xs font-bold uppercase tracking-wide text-pf-text-tertiary">
                    <th className="px-4 py-3">Ref.</th>
                    <th className="px-4 py-3">Proveedor</th>
                    <th className="px-4 py-3">Fecha</th>
                    <th className="px-4 py-3 text-right">Total</th>
                    <th className="px-4 py-3 text-right">Pagado</th>
                    <th className="px-4 py-3 text-right">Saldo</th>
                    <th className="px-4 py-3 text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-pf-border-soft">
                  {filteredRows.map((r) => (
                    <tr key={r.purchaseId} className="transition-colors hover:bg-pf-surface-soft">
                      <td className="whitespace-nowrap px-4 py-3.5 font-mono text-xs font-medium text-pf-text-secondary">
                        {r.reference ?? r.purchaseId.slice(0, 8)}
                      </td>
                      <td className="px-4 py-3.5">
                        <span className="block font-semibold text-pf-text">{r.supplier?.name ?? "Proveedor sin nombre"}</span>
                        {(r.surchargesTotal ?? 0) > 0 ? (
                          <span className="mt-0.5 block text-xs text-pf-text-tertiary">
                            Incluye recargos: {formatMoney(sym, r.surchargesTotal)}
                          </span>
                        ) : null}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5 text-pf-text-secondary">{formatDate(r.purchaseDate)}</td>
                      <td className="whitespace-nowrap px-4 py-3.5 text-right tabular-nums text-pf-text-secondary">
                        {formatMoney(sym, r.total)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5 text-right tabular-nums text-pf-text-secondary">
                        {formatMoney(sym, r.paid)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5 text-right font-bold tabular-nums text-pf-warning">
                        {formatMoney(sym, r.balance)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <Button
                            type="button"
                            variant="secondary"
                            className="!min-h-9 px-2.5 text-xs"
                            onClick={() => void openHistory(r)}
                          >
                            <History className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
                            Pagos{r.paymentsCount ? ` (${r.paymentsCount})` : ""}
                          </Button>
                          <Button type="button" className="!min-h-9 px-3 text-xs font-bold" onClick={() => openPayModal(r)}>
                            <Wallet className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
                            Pagar
                          </Button>
                          <Button type="button" variant="ghost" className="!min-h-9 px-2 text-xs font-semibold" onClick={() => openSurModal(r)}>
                            + Recargo
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}

        {filteredRows.length === 0 ? (
          <div className="pf-admin-empty">
            <strong>{rows.length === 0 ? "No hay saldos por pagar" : "No encontramos esa compra"}</strong>
            <span>
              {rows.length === 0
                ? "Las compras a crédito aparecerán aquí cuando tengan saldo."
                : "Pruebe con otro proveedor, referencia o rango de fechas."}
            </span>
          </div>
        ) : null}
      </section>

      {/* Modal: Registrar pago a proveedor */}
      <Modal
        open={payRow !== null}
        title="Registrar pago a proveedor"
        onClose={() => {
          if (busy) return;
          setPayRow(null);
          setModalErr("");
        }}
        maxWidthClass="sm:max-w-lg"
      >
        {payRow ? (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              void submitPay();
            }}
          >
            <div className="rounded-xl border border-pf-border bg-pf-surface-soft px-4 py-3 text-sm">
              <p className="font-bold text-pf-text">{payRow.supplier?.name ?? "Proveedor"}</p>
              <p className="mt-0.5 font-mono text-xs text-pf-text-tertiary">
                Ref. {payRow.reference ?? payRow.purchaseId.slice(0, 8)} · {formatDate(payRow.purchaseDate)}
              </p>
              <div className="mt-2.5 flex items-baseline justify-between border-t border-pf-border-soft pt-2">
                <span className="text-xs font-semibold text-pf-text-tertiary">Saldo pendiente</span>
                <span className="text-xl font-bold tabular-nums text-pf-warning">{formatMoney(sym, payRow.balance)}</span>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={`Monto a pagar (${sym})`}>
                <Input
                  type="number"
                  step="any"
                  min={0}
                  inputMode="decimal"
                  value={payAmount}
                  onChange={(e) => {
                    setPayAmount(e.target.value);
                    setModalErr("");
                  }}
                  placeholder={payRow.balance.toFixed(2)}
                  className="text-right text-lg font-bold tabular-nums"
                />
              </Field>
              <Field label="Forma de pago">
                <Select value={payMethod} onChange={(e) => setPayMethod(e.target.value)}>
                  {PAYMENT_METHODS.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="secondary"
                className="!min-h-9 px-3 text-xs"
                onClick={() => setPayAmount(payRow.balance.toFixed(2))}
              >
                Saldo completo ({formatMoney(sym, payRow.balance)})
              </Button>
              {payRow.balance >= 2 ? (
                <Button
                  type="button"
                  variant="secondary"
                  className="!min-h-9 px-3 text-xs"
                  onClick={() => setPayAmount((payRow.balance / 2).toFixed(2))}
                >
                  50% ({formatMoney(sym, payRow.balance / 2)})
                </Button>
              ) : null}
            </div>

            {payMethod === "CHEQUE" ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Banco">
                  <Input value={payBank} onChange={(e) => setPayBank(e.target.value)} placeholder="Ej. BAC / Atlántida" />
                </Field>
                <Field label="N° Cheque">
                  <Input value={payCheck} onChange={(e) => setPayCheck(e.target.value)} placeholder="Ej. 000912" />
                </Field>
              </div>
            ) : null}

            {payMethod !== "EFECTIVO" ? (
              <Field label="N° Referencia / Transferencia (opcional)">
                <Input
                  value={payRef}
                  onChange={(e) => setPayRef(e.target.value)}
                  placeholder="Ej. N° de transferencia o depósito"
                />
              </Field>
            ) : null}

            <Field label="Notas (opcional)">
              <Input value={payNotes} onChange={(e) => setPayNotes(e.target.value)} placeholder="Observación en comprobante" />
            </Field>

            {payNeedsCash ? (
              <>
                {cashState === "loading" ? <p className="text-xs text-pf-muted">Verificando caja abierta…</p> : null}
                {token && (cashState === "closed" || cashState === "error") ? (
                  <SaleCashOpening
                    token={token}
                    symbol={sym}
                    error={cashState === "error" ? cashError : ""}
                    retry={refreshCashSession}
                    onOpened={() => void refreshCashSession()}
                  />
                ) : (
                  <p className="text-xs text-pf-text-tertiary">El pago en efectivo se descontará de la caja abierta.</p>
                )}
              </>
            ) : (
              <p className="text-xs text-pf-text-tertiary">
                Este pago por <strong>{methodLabel(payMethod)}</strong> no altera el efectivo físico de caja.
              </p>
            )}

            {modalErr ? (
              <p role="alert" className="rounded-lg border border-pf-danger/30 bg-pf-danger-soft px-3 py-2 text-xs font-semibold text-pf-danger">
                {modalErr}
              </p>
            ) : null}

            <div className="flex justify-end gap-2 border-t border-pf-border pt-3">
              <Button type="button" variant="secondary" onClick={() => setPayRow(null)} disabled={busy}>
                Cancelar
              </Button>
              <Button type="submit" disabled={busy || (payNeedsCash && cashState !== "open")}>
                <Wallet className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                {busy ? "Registrando…" : "Registrar pago"}
              </Button>
            </div>
          </form>
        ) : null}
      </Modal>

      {/* Modal: Agregar recargo */}
      <Modal
        open={surRow !== null}
        title="Agregar recargo"
        onClose={() => {
          if (busy) return;
          setSurRow(null);
          setModalErr("");
        }}
        maxWidthClass="sm:max-w-md"
      >
        {surRow ? (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              void submitSurcharge();
            }}
          >
            <div className="rounded-xl border border-pf-border bg-pf-surface-soft px-4 py-3 text-sm">
              <p className="font-bold text-pf-text">{surRow.supplier?.name ?? "Proveedor"}</p>
              <p className="mt-0.5 font-mono text-xs text-pf-text-tertiary">
                Ref. {surRow.reference ?? surRow.purchaseId.slice(0, 8)} · Saldo actual {formatMoney(sym, surRow.balance)}
              </p>
            </div>

            <Field label={`Monto del recargo (${sym})`}>
              <Input
                type="number"
                step="any"
                min={0}
                inputMode="decimal"
                value={surAmount}
                onChange={(e) => {
                  setSurAmount(e.target.value);
                  setModalErr("");
                }}
                placeholder="0.00"
                className="text-right text-lg font-bold tabular-nums"
              />
            </Field>

            <Field label="Motivo o nota (opcional)">
              <Input value={surNote} onChange={(e) => setSurNote(e.target.value)} placeholder="Ej. Mora por pago tardío" />
            </Field>

            {modalErr ? (
              <p role="alert" className="rounded-lg border border-pf-danger/30 bg-pf-danger-soft px-3 py-2 text-xs font-semibold text-pf-danger">
                {modalErr}
              </p>
            ) : null}

            <div className="flex justify-end gap-2 border-t border-pf-border pt-3">
              <Button type="button" variant="secondary" onClick={() => setSurRow(null)} disabled={busy}>
                Cancelar
              </Button>
              <Button type="submit" disabled={busy}>
                {busy ? "Guardando…" : "Guardar recargo"}
              </Button>
            </div>
          </form>
        ) : null}
      </Modal>

      {/* Modal: Historial de pagos CxP */}
      <Modal
        open={historyRow != null}
        title={
          historyRow
            ? `Pagos · Compra ${historyRow.reference ?? historyRow.purchaseId.slice(0, 8)}`
            : "Historial de pagos"
        }
        onClose={() => {
          setHistoryRow(null);
          setEditPay(null);
        }}
        maxWidthClass="sm:max-w-3xl"
      >
        <div className="space-y-4">
          {historyRow ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-pf-border bg-pf-surface px-3.5 py-2.5 text-sm">
              <span className="font-medium text-pf-text">{historyRow.supplier?.name ?? "Sin proveedor"}</span>
              <span className="tabular-nums text-pf-text-secondary">
                Total {formatMoney(sym, historyRow.total + historyRow.surchargesTotal)} · Pagado{" "}
                <strong>{formatMoney(sym, historyRow.paid)}</strong> · Saldo{" "}
                <strong className="text-pf-warning">{formatMoney(sym, historyRow.balance)}</strong>
              </span>
            </div>
          ) : null}

          {historyErr ? (
            <p className="rounded-xl border border-pf-danger-soft bg-pf-danger-soft px-3 py-2 text-sm font-medium text-pf-danger">
              {historyErr}
            </p>
          ) : null}

          {editPay ? (
            <div className="space-y-3 rounded-xl border border-pf-primary/40 bg-pf-surface p-4">
              <p className="text-sm font-semibold text-pf-text">
                Editando pago {editPay.receiptNumber ?? editPay.id.slice(0, 8)}
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label={`Monto (${sym})`}>
                  <Input type="number" step="any" min={0} value={editAmount} onChange={(e) => setEditAmount(e.target.value)} />
                </Field>
                <Field label="Forma de pago">
                  <Select value={editMethod} onChange={(e) => setEditMethod(e.target.value)}>
                    {PAYMENT_METHODS.map((m) => (
                      <option key={m.value} value={m.value}>
                        {m.label}
                      </option>
                    ))}
                  </Select>
                </Field>
                {editMethod === "CHEQUE" ? (
                  <>
                    <Field label="Banco">
                      <Input value={editBank} onChange={(e) => setEditBank(e.target.value)} />
                    </Field>
                    <Field label="N° Cheque">
                      <Input value={editCheck} onChange={(e) => setEditCheck(e.target.value)} />
                    </Field>
                  </>
                ) : null}
                <Field label="Referencia">
                  <Input value={editRef} onChange={(e) => setEditRef(e.target.value)} />
                </Field>
                <Field label="Notas">
                  <Input value={editNotes} onChange={(e) => setEditNotes(e.target.value)} />
                </Field>
              </div>
              <div className="flex justify-end gap-2">
                <Button type="button" variant="ghost" onClick={() => setEditPay(null)}>
                  Cancelar
                </Button>
                <Button type="button" disabled={busy} onClick={() => void saveEditPayment()}>
                  {busy ? "Guardando…" : "Guardar cambios"}
                </Button>
              </div>
            </div>
          ) : null}

          {historyLoading ? (
            <p className="py-8 text-center text-sm text-pf-muted">Cargando pagos…</p>
          ) : historyList.length === 0 ? (
            <p className="py-8 text-center text-sm text-pf-muted">
              Aún no hay comprobantes individuales registrados para esta compra.
            </p>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-pf-border">
              <table className="w-full min-w-[600px] text-sm">
                <thead>
                  <tr className="border-b border-pf-border text-left text-[11px] font-semibold text-pf-muted">
                    <th className="px-3 py-2 font-semibold">Comprobante / Fecha</th>
                    <th className="px-3 py-2 font-semibold">Forma de pago</th>
                    <th className="px-3 py-2 font-semibold">Detalle</th>
                    <th className="px-3 py-2 text-right font-semibold">Monto</th>
                    <th className="px-3 py-2 text-right font-semibold">Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {historyList.map((p) => {
                    const details = [
                      p.bankName ? `Banco: ${p.bankName}` : "",
                      p.checkNumber ? `Cheque: ${p.checkNumber}` : "",
                      p.reference ? `Ref: ${p.reference}` : "",
                      p.notes ?? "",
                    ]
                      .filter(Boolean)
                      .join(" · ");
                    return (
                      <tr key={p.id} className="border-b border-pf-border last:border-0">
                        <td className="whitespace-nowrap px-3 py-2.5">
                          <span className="font-mono text-xs font-semibold text-pf-text">
                            {p.receiptNumber ?? p.id.slice(0, 8)}
                          </span>
                          <span className="block text-xs text-pf-muted">{formatDate(p.paymentDate)}</span>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5">
                          <span className="inline-flex rounded-full bg-pf-surface px-2 py-0.5 text-xs font-semibold text-pf-text-secondary">
                            {methodLabel(p.paymentMethod)}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-xs text-pf-text-tertiary">
                          {details || "—"}
                          {p.user?.displayName ? <span className="block text-[11px] text-pf-muted">Por {p.user.displayName}</span> : null}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right font-bold tabular-nums text-pf-text">
                          {formatMoney(sym, p.amount)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => void downloadReceiptPdf(p.id, p.receiptNumber)}
                              title="Descargar comprobante PDF"
                              aria-label="Descargar comprobante PDF"
                              className="flex h-8 w-8 items-center justify-center rounded-lg text-pf-text-secondary hover:bg-pf-surface-muted hover:text-pf-text"
                            >
                              <FileText className="h-4 w-4" strokeWidth={2} aria-hidden />
                            </button>
                            <button
                              type="button"
                              onClick={() => startEditPayment(p)}
                              title="Editar pago"
                              aria-label="Editar pago"
                              className="flex h-8 w-8 items-center justify-center rounded-lg text-pf-text-secondary hover:bg-pf-surface-muted hover:text-pf-text"
                            >
                              <Pencil className="h-4 w-4" strokeWidth={2} aria-hidden />
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeletePayTarget(p)}
                              title="Eliminar pago y revertir saldo"
                              aria-label="Eliminar pago"
                              className="flex h-8 w-8 items-center justify-center rounded-lg text-pf-danger hover:bg-pf-danger-soft"
                            >
                              <Trash2 className="h-4 w-4" strokeWidth={2} aria-hidden />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Modal>

      <ConfirmDialog
        open={deletePayTarget != null}
        title="¿Eliminar este pago?"
        confirmLabel="Eliminar pago"
        onConfirm={() => {
          if (deletePayTarget) void deletePayment(deletePayTarget);
        }}
        onClose={() => setDeletePayTarget(null)}
      >
        Se eliminará el comprobante{" "}
        <strong>{deletePayTarget?.receiptNumber ?? deletePayTarget?.id.slice(0, 8)}</strong> por{" "}
        <strong>{deletePayTarget ? formatMoney(sym, deletePayTarget.amount) : ""}</strong> y se restaurará ese saldo por
        pagar al proveedor.
      </ConfirmDialog>
    </div>
  );
}
