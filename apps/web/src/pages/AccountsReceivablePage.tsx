import {
  AlertTriangle,
  CheckCircle2,
  Coins,
  FileSpreadsheet,
  FileText,
  History,
  Pencil,
  Plus,
  Printer,
  Search,
  Trash2,
  Users,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { apiDownload, apiFetch } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { SaleCashOpening } from "../components/CashOpeningForm";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Button, Card, Field, Input, Modal, Select } from "../components/ui";
import { formatDate, formatMoney } from "../lib/format";
import { hasPermission, PERMISSION_KEYS } from "../lib/permissions";
import { printPaymentReceiptInHiddenFrame } from "../lib/ticketPrint";
import type { Customer } from "../types";

type Row = {
  saleId: string;
  invoiceNumber: string | null;
  customer: Customer | null;
  total: number;
  surchargesTotal: number;
  paid: number;
  balance: number;
  saleDate: string;
  dueDate: string | null;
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
  { value: "EFECTIVO", label: "Efectivo (entra a caja)" },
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
    case "DEVOLUCION":
      return "Productos devueltos";
    default:
      return "Efectivo";
  }
}

const DAY_MS = 86_400_000;

function startOfToday(): number {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function daysOverdue(dueDate: string | null): number | null {
  if (!dueDate) return null;
  const due = new Date(dueDate);
  if (Number.isNaN(due.getTime())) return null;
  due.setHours(0, 0, 0, 0);
  return Math.round((startOfToday() - due.getTime()) / DAY_MS);
}

function dueLabel(days: number | null): { text: string; tone: "danger" | "warning" | "neutral" } {
  if (days === null) return { text: "Sin fecha de pago", tone: "neutral" };
  if (days > 0) return { text: `Vencida hace ${days} ${days === 1 ? "día" : "días"}`, tone: "danger" };
  if (days === 0) return { text: "Vence hoy", tone: "warning" };
  const left = -days;
  if (left <= 7) return { text: `Vence en ${left} ${left === 1 ? "día" : "días"}`, tone: "warning" };
  return { text: `Vence en ${left} días`, tone: "neutral" };
}

export function AccountsReceivablePage() {
  const { token, user, organization } = useAuth();
  const sym = organization?.currencySymbol ?? "L";
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState("");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "OVERDUE" | "CURRENT">("ALL");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [viewMode, setViewMode] = useState<"invoices" | "customers">("invoices");
  const [busy, setBusy] = useState<string | null>(null);
  const [excelBusy, setExcelBusy] = useState(false);
  const [err, setErr] = useState("");
  const [toast, setToast] = useState("");
  const [toastReceipt, setToastReceipt] = useState<{ id: string; number: string } | null>(null);

  const [cashState, setCashState] = useState<"loading" | "closed" | "open" | "error">("loading");
  const [cashError, setCashError] = useState("");

  // Modal de abono y recargo
  const [payFor, setPayFor] = useState<Row | null>(null);
  const [payAmount, setPayAmount] = useState("");
  const [payMethod, setPayMethod] = useState("EFECTIVO");
  const [payRef, setPayRef] = useState("");
  const [payBank, setPayBank] = useState("");
  const [payCheck, setPayCheck] = useState("");
  const [payNotes, setPayNotes] = useState("");
  const [surOpen, setSurOpen] = useState(false);
  const [surAmount, setSurAmount] = useState("");
  const [surNote, setSurNote] = useState("");

  // Modal de historial de pagos / recibos
  const [historyFor, setHistoryFor] = useState<Row | null>(null);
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
    setLoading(true);
    try {
      const data = await apiFetch<Row[]>("/api/accounts/receivable", { token });
      setRows(data);
    } catch {
      setRows([]);
    } finally {
      setLoading(false);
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

  const sorted = useMemo(() => {
    const term = q.trim().toLowerCase();
    const fromMs = dateFrom ? new Date(dateFrom + "T00:00:00").getTime() : null;
    const toMs = dateTo ? new Date(dateTo + "T23:59:59").getTime() : null;

    const filtered = rows.filter((r) => {
      if (term) {
        const matches =
          (r.customer?.name ?? "").toLowerCase().includes(term) ||
          (r.invoiceNumber ?? "").toLowerCase().includes(term);
        if (!matches) return false;
      }
      const d = daysOverdue(r.dueDate);
      if (statusFilter === "OVERDUE" && !(d !== null && d > 0)) return false;
      if (statusFilter === "CURRENT" && d !== null && d > 0) return false;
      const saleMs = new Date(r.saleDate).getTime();
      if (fromMs !== null && saleMs < fromMs) return false;
      if (toMs !== null && saleMs > toMs) return false;
      return true;
    });

    return [...filtered].sort((a, b) => {
      const da = daysOverdue(a.dueDate);
      const db = daysOverdue(b.dueDate);
      if (da === null && db === null) return b.balance - a.balance;
      if (da === null) return 1;
      if (db === null) return -1;
      return db - da;
    });
  }, [rows, q, statusFilter, dateFrom, dateTo]);

  const customerSummary = useMemo(() => {
    const map = new Map<
      string,
      { key: string; name: string; phone: string | null; count: number; overdueCount: number; balance: number; overdueBalance: number }
    >();
    for (const r of sorted) {
      const key = r.customer?.id ?? "__none__";
      const cur = map.get(key) ?? {
        key,
        name: r.customer?.name ?? "Sin cliente",
        phone: r.customer?.phone ?? null,
        count: 0,
        overdueCount: 0,
        balance: 0,
        overdueBalance: 0,
      };
      cur.count += 1;
      cur.balance += r.balance;
      const d = daysOverdue(r.dueDate);
      if (d !== null && d > 0) {
        cur.overdueCount += 1;
        cur.overdueBalance += r.balance;
      }
      map.set(key, cur);
    }
    return [...map.values()].sort((a, b) => b.balance - a.balance);
  }, [sorted]);

  const totals = useMemo(() => {
    let owed = 0;
    let overdue = 0;
    let overdueCount = 0;
    for (const r of rows) {
      owed += r.balance;
      const d = daysOverdue(r.dueDate);
      if (d !== null && d > 0) {
        overdue += r.balance;
        overdueCount += 1;
      }
    }
    return { owed, overdue, overdueCount };
  }, [rows]);

  function openPay(row: Row) {
    setPayFor(row);
    setPayAmount(row.balance > 0 ? row.balance.toFixed(2) : "");
    setPayMethod("EFECTIVO");
    setPayRef("");
    setPayBank("");
    setPayCheck("");
    setPayNotes("");
    setSurOpen(false);
    setSurAmount("");
    setSurNote("");
    setErr("");
    void refreshCashSession();
  }

  const payNeedsCash = payMethod === "EFECTIVO";

  async function downloadReceiptPdf(paymentId: string, receiptNumber?: string | null) {
    if (!token) return;
    try {
      const blob = await apiDownload(`/api/accounts/receivable/payments/${paymentId}/pdf`, token);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `recibo-${(receiptNumber ?? paymentId.slice(0, 8)).replace(/[^\w.-]+/g, "_")}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "No se pudo descargar el recibo PDF.");
    }
  }

  async function exportExcel() {
    if (!token) return;
    setExcelBusy(true);
    try {
      const blob = await apiDownload("/api/accounts/receivable/export.xlsx", token);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "cuentas-por-cobrar.xlsx";
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "No se pudo exportar Excel.");
    } finally {
      setExcelBusy(false);
    }
  }

  async function pay(printThermal = false) {
    if (!token || !payFor) return;
    if (payNeedsCash && cashState !== "open") {
      setErr("Abra una caja antes de registrar abonos en efectivo (o cambie la forma de pago).");
      return;
    }
    const amount = Number(payAmount);
    if (!amount || amount <= 0) {
      setErr("Indique un monto válido.");
      return;
    }
    setErr("");
    setBusy("pay");
    try {
      const targetRow = payFor;
      const res = await apiFetch<{ payment?: PaymentRow }>(`/api/accounts/receivable/${targetRow.saleId}/pay`, {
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
      setPayFor(null);
      if (printThermal) {
        printPaymentReceiptInHiddenFrame({
          orgName: organization?.name ?? "MultiPOS",
          customerName: targetRow.customer?.name ?? "Cliente",
          invoiceNumber: targetRow.invoiceNumber ?? targetRow.saleId.slice(0, 8),
          amount,
          previousBalance: targetRow.balance,
          newBalance: Math.max(0, targetRow.balance - amount),
          symbol: sym,
          receiptNumber: res.payment?.receiptNumber ?? undefined,
          methodLabel: methodLabel(payMethod),
          reference: payRef.trim() || undefined,
        });
      }
      await load();
      showToast(
        `Abono de ${formatMoney(sym, amount)} (${methodLabel(payMethod)}) registrado.`,
        res.payment
          ? { id: res.payment.id, number: res.payment.receiptNumber ?? res.payment.id.slice(0, 8) }
          : null,
      );
    } catch (e) {
      setErr(e instanceof Error ? e.message : "No se pudo registrar el abono.");
    } finally {
      setBusy(null);
    }
  }

  async function surcharge() {
    if (!token || !payFor) return;
    const amount = Number(surAmount);
    if (!amount || amount <= 0) {
      setErr("Indique un monto de recargo válido.");
      return;
    }
    setErr("");
    setBusy("sur");
    try {
      await apiFetch(`/api/accounts/receivable/${payFor.saleId}/surcharge`, {
        method: "POST",
        body: JSON.stringify({ amount, note: surNote.trim() || undefined }),
        token,
      });
      setPayFor(null);
      await load();
      showToast("Recargo agregado a la cuenta.");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "No se pudo registrar el recargo.");
    } finally {
      setBusy(null);
    }
  }

  async function openHistory(row: Row) {
    if (!token) return;
    setHistoryFor(row);
    setEditPay(null);
    setHistoryErr("");
    setHistoryLoading(true);
    try {
      const data = await apiFetch<PaymentRow[]>(`/api/accounts/receivable/${row.saleId}/payments`, { token });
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
    if (!token || !editPay || !historyFor) return;
    const amt = Number(editAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setHistoryErr("Indique un monto válido.");
      return;
    }
    setBusy("edit-pay");
    setHistoryErr("");
    try {
      await apiFetch(`/api/accounts/receivable/payments/${editPay.id}`, {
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
      await Promise.all([openHistory(historyFor), load()]);
      showToast("Abono actualizado.");
    } catch (e) {
      setHistoryErr(e instanceof Error ? e.message : "No se pudo actualizar el abono.");
    } finally {
      setBusy(null);
    }
  }

  async function deletePayment(p: PaymentRow) {
    if (!token || !historyFor) return;
    setBusy("del-pay");
    setHistoryErr("");
    try {
      await apiFetch(`/api/accounts/receivable/payments/${p.id}`, { method: "DELETE", token });
      setEditPay(null);
      await Promise.all([openHistory(historyFor), load()]);
      showToast("Abono eliminado y saldo revertido.");
    } catch (e) {
      setHistoryErr(e instanceof Error ? e.message : "No se pudo eliminar el abono.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="mx-auto max-w-[78rem] space-y-5 pf-safe-page">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-pf-text">Cuentas por cobrar</h1>
          <p className="mt-1 text-sm text-pf-text-tertiary">
            Control de créditos, abonos por forma de pago, cheques, recibos PDF y resumen por cliente.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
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
          {hasPermission(user, PERMISSION_KEYS.ACCOUNTS_PAYABLE) ? (
            <Link to="/cxp" className="shrink-0">
              <Button type="button" variant="secondary" className="min-h-10">
                Cuentas por pagar →
              </Button>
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
              Descargar recibo {toastReceipt.number}
            </Button>
          ) : null}
        </div>
      ) : null}

      <section className="grid gap-3 sm:grid-cols-3">
        <Card className="rounded-2xl p-5">
          <p className="text-xs font-semibold uppercase tracking-[0.06em] text-pf-text-tertiary">Le deben</p>
          <p className="mt-2 text-3xl font-bold tabular-nums tracking-tight text-pf-text">
            {formatMoney(sym, totals.owed)}
          </p>
          <p className="mt-1 text-xs text-pf-muted">Saldo total por recuperar</p>
        </Card>
        <Card className="rounded-2xl p-5">
          <p className="text-xs font-semibold uppercase tracking-[0.06em] text-pf-text-tertiary">Facturas pendientes</p>
          <p className="mt-2 text-3xl font-bold tabular-nums tracking-tight text-pf-text">{rows.length}</p>
          <p className="mt-1 text-xs text-pf-muted">
            {rows.length === 1 ? "Documento con saldo" : "Documentos con saldo"}
          </p>
        </Card>
        <Card className={`rounded-2xl p-5 ${totals.overdue > 0 ? "border-pf-danger-soft bg-pf-danger-soft/30" : ""}`}>
          <p className="text-xs font-semibold uppercase tracking-[0.06em] text-pf-text-tertiary">Monto vencido</p>
          <p
            className={`mt-2 text-3xl font-bold tabular-nums tracking-tight ${
              totals.overdue > 0 ? "text-pf-danger" : "text-pf-text"
            }`}
          >
            {formatMoney(sym, totals.overdue)}
          </p>
          <p className="mt-1 text-xs text-pf-muted">
            {totals.overdueCount === 0
              ? "Ninguna factura atrasada"
              : `${totals.overdueCount} ${totals.overdueCount === 1 ? "factura atrasada" : "facturas atrasadas"}`}
          </p>
        </Card>
      </section>

      <Card className="space-y-3 rounded-2xl p-3 sm:p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="relative flex-1">
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-pf-muted"
              strokeWidth={2}
              aria-hidden
            />
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Buscar cliente o N° de factura…"
              aria-label="Buscar cliente o factura"
              className="!pl-10"
              autoFocus
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-pf-border bg-pf-surface p-0.5 text-xs">
              {(
                [
                  { id: "ALL", label: "Todas" },
                  { id: "OVERDUE", label: "Vencidas" },
                  { id: "CURRENT", label: "Al día" },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`rounded-md px-2.5 py-1.5 font-semibold transition-colors ${
                    statusFilter === tab.id ? "bg-pf-primary text-white" : "text-pf-text-tertiary hover:text-pf-text"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            <Input
              type="date"
              aria-label="Desde"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="!min-h-9 w-[138px] px-2.5 text-xs"
            />
            <Input
              type="date"
              aria-label="Hasta"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="!min-h-9 w-[138px] px-2.5 text-xs"
            />
            <Button
              type="button"
              variant={viewMode === "customers" ? "primary" : "secondary"}
              className="!min-h-9 px-3 text-xs"
              onClick={() => setViewMode((m) => (m === "invoices" ? "customers" : "invoices"))}
            >
              <Users className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
              {viewMode === "customers" ? "Ver por factura" : "Resumen por cliente"}
            </Button>
          </div>
        </div>
      </Card>

      <Card className="overflow-hidden rounded-2xl p-0">
        {loading ? (
          <p className="p-8 text-center text-sm text-pf-muted">Cargando…</p>
        ) : sorted.length === 0 ? (
          <div className="px-5 py-12 text-center">
            <p className="text-sm font-medium text-pf-text">
              {rows.length === 0 ? "Nadie le debe nada" : "Ninguna factura coincide con los filtros"}
            </p>
            <p className="mt-1 text-sm text-pf-text-tertiary">
              {rows.length === 0
                ? "Las ventas a crédito aparecerán aquí hasta que se salden."
                : "Ajuste la búsqueda o el rango de fechas."}
            </p>
          </div>
        ) : viewMode === "customers" ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[660px] text-sm">
              <thead>
                <tr className="border-b border-pf-border text-left text-[11px] font-semibold text-pf-muted">
                  <th className="px-4 py-2.5 font-semibold">Cliente</th>
                  <th className="px-4 py-2.5 font-semibold">Teléfono</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Facturas</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Vencido</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Saldo total</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Acción</th>
                </tr>
              </thead>
              <tbody>
                {customerSummary.map((cs) => (
                  <tr key={cs.key} className="border-b border-pf-border last:border-0 hover:bg-pf-surface">
                    <td className="px-4 py-3 font-medium text-pf-text">{cs.name}</td>
                    <td className="px-4 py-3 text-pf-text-tertiary">{cs.phone ?? "—"}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-pf-text-secondary">{cs.count}</td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {cs.overdueBalance > 0 ? (
                        <span className="font-semibold text-pf-danger">{formatMoney(sym, cs.overdueBalance)}</span>
                      ) : (
                        <span className="text-pf-muted">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right font-bold tabular-nums text-pf-text">
                      {formatMoney(sym, cs.balance)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Button
                        type="button"
                        variant="secondary"
                        className="min-h-8 px-2.5 text-xs"
                        onClick={() => {
                          setQ(cs.name === "Sin cliente" ? "" : cs.name);
                          setViewMode("invoices");
                        }}
                      >
                        Ver facturas
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <>
            <div className="divide-y divide-pf-border sm:hidden" role="list" aria-label="Facturas por cobrar">
              {sorted.map((r) => {
                const days = daysOverdue(r.dueDate);
                const due = dueLabel(days);
                return (
                  <article key={r.saleId} className="space-y-3 px-4 py-4" role="listitem">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="break-words text-sm font-semibold text-pf-text">
                          {r.customer?.name ?? "Sin cliente"}
                        </p>
                        <p className="mt-1 font-mono text-xs text-pf-text-tertiary">
                          Factura {r.invoiceNumber ?? r.saleId.slice(0, 8)} · {formatDate(r.saleDate)}
                        </p>
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="text-xs font-semibold text-pf-text-tertiary">Saldo</p>
                        <p className="mt-0.5 text-lg font-semibold tabular-nums text-pf-text">
                          {formatMoney(sym, r.balance)}
                        </p>
                      </div>
                    </div>
                    <div
                      className={`flex items-start gap-2 text-sm font-medium ${
                        due.tone === "danger"
                          ? "text-pf-danger"
                          : due.tone === "warning"
                            ? "text-pf-warning"
                            : "text-pf-text-tertiary"
                      }`}
                    >
                      {due.tone === "danger" ? (
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                      ) : null}
                      <p>{due.text}</p>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <Button type="button" className="min-h-11 w-full text-xs" onClick={() => openPay(r)}>
                        <Coins className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                        Abonar
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        className="min-h-11 w-full text-xs"
                        onClick={() => void openHistory(r)}
                      >
                        <History className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                        Historial {r.paymentsCount ? `(${r.paymentsCount})` : ""}
                      </Button>
                    </div>
                  </article>
                );
              })}
            </div>
            <div className="hidden overflow-x-auto sm:block">
              <table className="w-full min-w-[780px] text-sm">
                <caption className="sr-only">Facturas con saldo pendiente, las más atrasadas primero</caption>
                <thead>
                  <tr className="border-b border-pf-border text-left text-[11px] font-semibold text-pf-muted">
                    <th scope="col" className="px-4 py-2.5 font-semibold">Factura</th>
                    <th scope="col" className="px-4 py-2.5 font-semibold">Cliente</th>
                    <th scope="col" className="px-4 py-2.5 font-semibold">Vencimiento</th>
                    <th scope="col" className="px-4 py-2.5 text-right font-semibold">Abonado</th>
                    <th scope="col" className="px-4 py-2.5 text-right font-semibold">Saldo</th>
                    <th scope="col" className="px-4 py-2.5 text-right font-semibold">Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {sorted.map((r) => {
                    const days = daysOverdue(r.dueDate);
                    const due = dueLabel(days);
                    return (
                      <tr key={r.saleId} className="border-b border-pf-border last:border-0 hover:bg-pf-surface">
                        <td className="whitespace-nowrap px-4 py-3 font-mono text-xs text-pf-text-tertiary">
                          {r.invoiceNumber ?? r.saleId.slice(0, 8)}
                          <span className="mt-0.5 block font-sans text-xs text-pf-muted">{formatDate(r.saleDate)}</span>
                        </td>
                        <td className="min-w-[180px] px-4 py-3 font-medium text-pf-text">
                          {r.customer?.name ?? "Sin cliente"}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3">
                          <span
                            className={`inline-flex items-center gap-1.5 font-medium ${
                              due.tone === "danger"
                                ? "text-pf-danger"
                                : due.tone === "warning"
                                  ? "text-pf-warning"
                                  : "text-pf-text-tertiary"
                            }`}
                          >
                            {due.tone === "danger" ? (
                              <AlertTriangle className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
                            ) : null}
                            {due.text}
                          </span>
                          {r.dueDate ? (
                            <span className="ml-1 text-xs text-pf-muted">· {formatDate(r.dueDate)}</span>
                          ) : null}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-pf-text-tertiary">
                          {formatMoney(sym, r.paid)}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-right text-base font-semibold tabular-nums text-pf-text">
                          {formatMoney(sym, r.balance)}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <Button
                              type="button"
                              variant="secondary"
                              className="min-h-9 px-2.5 text-xs"
                              onClick={() => void openHistory(r)}
                              title="Ver historial de abonos y descargar recibos"
                            >
                              <History className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
                              Pagos{r.paymentsCount ? ` (${r.paymentsCount})` : ""}
                            </Button>
                            <Button type="button" className="min-h-9 px-3 text-xs" onClick={() => openPay(r)}>
                              <Coins className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
                              Abonar
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Card>

      {/* Modal: Registrar abono / recargo */}
      <Modal
        open={payFor != null}
        title={payFor ? `Cobrar a ${payFor.customer?.name ?? "cliente"}` : "Cobrar"}
        onClose={() => {
          if (!busy) setPayFor(null);
        }}
        maxWidthClass="sm:max-w-lg"
      >
        {payFor ? (
          <div className="space-y-4">
            <div className="rounded-[var(--radius-pf)] border border-pf-border bg-pf-surface p-3 text-sm">
              <div className="flex justify-between text-pf-text-tertiary">
                <span>Total de la factura</span>
                <span className="tabular-nums">{formatMoney(sym, payFor.total)}</span>
              </div>
              {payFor.surchargesTotal > 0 ? (
                <div className="mt-1 flex justify-between text-pf-text-tertiary">
                  <span>Recargos</span>
                  <span className="tabular-nums">{formatMoney(sym, payFor.surchargesTotal)}</span>
                </div>
              ) : null}
              <div className="mt-1 flex justify-between text-pf-text-tertiary">
                <span>Ya pagó</span>
                <span className="tabular-nums">{formatMoney(sym, payFor.paid)}</span>
              </div>
              <div className="mt-2 flex items-baseline justify-between border-t border-pf-border pt-2">
                <span className="text-[11px] font-semibold text-pf-muted">Debe</span>
                <span className="text-xl font-semibold tabular-nums text-pf-text">
                  {formatMoney(sym, payFor.balance)}
                </span>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={`Monto del abono (${sym})`}>
                <Input
                  type="number"
                  step="any"
                  min={0}
                  autoFocus
                  value={payAmount}
                  onChange={(e) => setPayAmount(e.target.value)}
                  placeholder="0.00"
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
              <button
                type="button"
                className="rounded-lg border border-pf-border bg-pf-surface px-3 py-1.5 text-xs font-semibold text-pf-text-secondary transition hover:border-pf-primary/50 hover:text-pf-primary-hover"
                onClick={() => setPayAmount(payFor.balance.toFixed(2))}
              >
                Saldo completo ({formatMoney(sym, payFor.balance)})
              </button>
              <button
                type="button"
                className="rounded-lg border border-pf-border bg-pf-surface px-3 py-1.5 text-xs font-semibold text-pf-text-secondary transition hover:border-pf-primary/50 hover:text-pf-primary-hover"
                onClick={() => setPayAmount((payFor.balance / 2).toFixed(2))}
              >
                50% ({formatMoney(sym, payFor.balance / 2)})
              </button>
            </div>

            {payMethod === "CHEQUE" ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Banco">
                  <Input value={payBank} onChange={(e) => setPayBank(e.target.value)} placeholder="Ej. BAC / Ficohsa" />
                </Field>
                <Field label="N° de cheque">
                  <Input value={payCheck} onChange={(e) => setPayCheck(e.target.value)} placeholder="Ej. 0004521" />
                </Field>
              </div>
            ) : null}

            {payMethod !== "EFECTIVO" ? (
              <Field label="N° Referencia / Comprobante (opcional)">
                <Input
                  value={payRef}
                  onChange={(e) => setPayRef(e.target.value)}
                  placeholder="Ej. N° de transferencia, voucher o depósito"
                />
              </Field>
            ) : null}

            <Field label="Notas (opcional)">
              <Input value={payNotes} onChange={(e) => setPayNotes(e.target.value)} placeholder="Observación en el recibo" />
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
                  <p className="text-xs text-pf-text-tertiary">El abono en efectivo quedará registrado en la caja abierta.</p>
                )}
              </>
            ) : (
              <p className="text-xs text-pf-text-tertiary">
                Este abono por <strong>{methodLabel(payMethod)}</strong> no altera el efectivo físico en gaveta.
              </p>
            )}

            {err ? (
              <p className="rounded-[var(--radius-pf)] border border-pf-danger-soft bg-pf-danger-soft px-3 py-2 text-sm font-medium text-pf-danger">
                {err}
              </p>
            ) : null}

            <div className="grid gap-2 sm:grid-cols-2">
              <Button
                type="button"
                className="min-h-11 w-full"
                disabled={busy != null || (payNeedsCash && cashState !== "open")}
                onClick={() => void pay(true)}
              >
                <Printer className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                {busy === "pay" ? "Registrando…" : "Abonar e imprimir"}
              </Button>
              <Button
                type="button"
                variant="secondary"
                className="min-h-11 w-full"
                disabled={busy != null || (payNeedsCash && cashState !== "open")}
                onClick={() => void pay(false)}
              >
                <Coins className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                Solo abonar
              </Button>
            </div>

            <div className="border-t border-pf-border pt-3">
              {surOpen ? (
                <div className="space-y-3">
                  <p className="text-sm font-semibold text-pf-text">Agregar un recargo</p>
                  <p className="text-xs text-pf-text-tertiary">
                    Aumenta lo que el cliente debe, por ejemplo por intereses de mora.
                  </p>
                  <Field label="Monto del recargo">
                    <Input
                      type="number"
                      step="any"
                      min={0}
                      value={surAmount}
                      onChange={(e) => setSurAmount(e.target.value)}
                      placeholder="0.00"
                    />
                  </Field>
                  <Field label="Motivo (opcional)">
                    <Input value={surNote} onChange={(e) => setSurNote(e.target.value)} placeholder="Ej. interés por mora" />
                  </Field>
                  <div className="flex justify-end gap-2">
                    <Button type="button" variant="ghost" disabled={busy != null} onClick={() => setSurOpen(false)}>
                      Cancelar
                    </Button>
                    <Button type="button" variant="secondary" disabled={busy != null} onClick={() => void surcharge()}>
                      {busy === "sur" ? "Guardando…" : "Agregar recargo"}
                    </Button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  className="flex min-h-9 items-center gap-1.5 text-sm font-semibold text-pf-text-tertiary hover:text-pf-text"
                  onClick={() => setSurOpen(true)}
                >
                  <Plus className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                  Agregar un recargo
                </button>
              )}
            </div>
          </div>
        ) : null}
      </Modal>

      {/* Modal: Historial de abonos y recibos */}
      <Modal
        open={historyFor != null}
        title={
          historyFor
            ? `Abonos · Factura ${historyFor.invoiceNumber ?? historyFor.saleId.slice(0, 8)}`
            : "Historial de abonos"
        }
        onClose={() => {
          setHistoryFor(null);
          setEditPay(null);
        }}
        maxWidthClass="sm:max-w-3xl"
      >
        <div className="space-y-4">
          {historyFor ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-pf-border bg-pf-surface px-3.5 py-2.5 text-sm">
              <span className="font-medium text-pf-text">{historyFor.customer?.name ?? "Sin cliente"}</span>
              <span className="tabular-nums text-pf-text-secondary">
                Total {formatMoney(sym, historyFor.total + historyFor.surchargesTotal)} · Pagado{" "}
                <strong>{formatMoney(sym, historyFor.paid)}</strong> · Saldo{" "}
                <strong className="text-pf-warning">{formatMoney(sym, historyFor.balance)}</strong>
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
                Editando recibo {editPay.receiptNumber ?? editPay.id.slice(0, 8)}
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
                <Button type="button" disabled={busy != null} onClick={() => void saveEditPayment()}>
                  {busy === "edit-pay" ? "Guardando…" : "Guardar cambios"}
                </Button>
              </div>
            </div>
          ) : null}

          {historyLoading ? (
            <p className="py-8 text-center text-sm text-pf-muted">Cargando abonos…</p>
          ) : historyList.length === 0 ? (
            <p className="py-8 text-center text-sm text-pf-muted">
              Aún no hay recibos detallados registrados para esta factura.
            </p>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-pf-border">
              <table className="w-full min-w-[600px] text-sm">
                <thead>
                  <tr className="border-b border-pf-border text-left text-[11px] font-semibold text-pf-muted">
                    <th className="px-3 py-2 font-semibold">Recibo / Fecha</th>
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
                              title="Descargar recibo PDF"
                              aria-label="Descargar recibo PDF"
                              className="flex h-8 w-8 items-center justify-center rounded-lg text-pf-text-secondary hover:bg-pf-surface-muted hover:text-pf-text"
                            >
                              <FileText className="h-4 w-4" strokeWidth={2} aria-hidden />
                            </button>
                            {/* Un abono que viene de una devolución no se edita ni se borra: lo cuadra la devolución. */}
                            {p.paymentMethod !== "DEVOLUCION" ? (
                              <>
                              <button
                                type="button"
                                onClick={() => startEditPayment(p)}
                                title="Editar abono"
                                aria-label="Editar abono"
                                className="flex h-8 w-8 items-center justify-center rounded-lg text-pf-text-secondary hover:bg-pf-surface-muted hover:text-pf-text"
                              >
                                <Pencil className="h-4 w-4" strokeWidth={2} aria-hidden />
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeletePayTarget(p)}
                                title="Eliminar abono y revertir saldo"
                                aria-label="Eliminar abono"
                                className="flex h-8 w-8 items-center justify-center rounded-lg text-pf-danger hover:bg-pf-danger-soft"
                              >
                                <Trash2 className="h-4 w-4" strokeWidth={2} aria-hidden />
                              </button>
                              </>
                            ) : null}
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
        title="¿Eliminar este abono?"
        confirmLabel="Eliminar abono"
        onConfirm={() => {
          if (deletePayTarget) void deletePayment(deletePayTarget);
        }}
        onClose={() => setDeletePayTarget(null)}
      >
        Se eliminará el recibo{" "}
        <strong>{deletePayTarget?.receiptNumber ?? deletePayTarget?.id.slice(0, 8)}</strong> por{" "}
        <strong>{deletePayTarget ? formatMoney(sym, deletePayTarget.amount) : ""}</strong> y se restaurará ese saldo en
        la factura del cliente.
      </ConfirmDialog>
    </div>
  );
}
