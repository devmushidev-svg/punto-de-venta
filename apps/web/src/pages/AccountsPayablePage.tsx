import { ArrowRight, PlusCircle, Search, Wallet } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { apiFetch } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { Button, Field, Input, Modal } from "../components/ui";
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
};

type CashSessionStatus = { id: string } | null;

export function AccountsPayablePage() {
  const { token, user, organization } = useAuth();
  const navigate = useNavigate();
  const sym = organization?.currencySymbol ?? "L";
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [modalErr, setModalErr] = useState("");
  const [cashSessionChecked, setCashSessionChecked] = useState(false);
  const [cashSessionOpen, setCashSessionOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [payRow, setPayRow] = useState<Row | null>(null);
  const [payAmount, setPayAmount] = useState("");
  const [surRow, setSurRow] = useState<Row | null>(null);
  const [surAmount, setSurAmount] = useState("");
  const [surNote, setSurNote] = useState("");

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
    setCashSessionChecked(false);
    try {
      const session = await apiFetch<CashSessionStatus>("/api/cash-sessions/current", { token });
      setCashSessionOpen(Boolean(session));
    } catch {
      setCashSessionOpen(false);
    } finally {
      setCashSessionChecked(true);
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    void refreshCashSession();
  }, [refreshCashSession]);

  const cashRequiredBlocked = cashSessionChecked && !cashSessionOpen;
  const cashRequiredLoading = !cashSessionChecked;

  const filteredRows = rows.filter((r) => {
    const q = query.trim().toLocaleLowerCase();
    return (
      !q ||
      [r.reference, r.purchaseId, r.supplier?.name]
        .filter(Boolean)
        .some((v) => String(v).toLocaleLowerCase().includes(q))
    );
  });

  const openCount = rows.filter((r) => r.balance > 0).length;
  const balanceTotal = rows.reduce((sum, r) => sum + r.balance, 0);
  const totalSurcharges = rows.reduce((sum, r) => sum + (r.surchargesTotal ?? 0), 0);

  function openPayModal(row: Row) {
    setModalErr("");
    setPayAmount(row.balance > 0 ? row.balance.toFixed(2) : "");
    setPayRow(row);
  }

  function openSurModal(row: Row) {
    setModalErr("");
    setSurAmount("");
    setSurNote("");
    setSurRow(row);
  }

  async function submitPay() {
    if (!token || !payRow) return;
    if (cashRequiredLoading || cashRequiredBlocked) {
      setModalErr("Abra una caja antes de registrar pagos a proveedores.");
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
      await apiFetch(`/api/accounts/payable/${payRow.purchaseId}/pay`, {
        method: "POST",
        body: JSON.stringify({ amount }),
        token,
      });
      setPayRow(null);
      setPayAmount("");
      await load();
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
    } catch (e) {
      setModalErr(e instanceof Error ? e.message : "No se pudo agregar el recargo.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="pf-admin-page space-y-5 pf-safe-page">
      <div className="pf-admin-heading">
        <div>
          <h1>Cuentas por pagar</h1>
          <p>Saldos pendientes con proveedores, pagos desde caja y recargos.</p>
        </div>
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

      {/* KPIs principales */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border border-pf-border bg-pf-surface-elevated p-4 shadow-[var(--pf-shadow-card)]">
          <span className="text-xs font-bold uppercase tracking-wide text-pf-text-tertiary">
            Debe a proveedores
          </span>
          <p className="mt-1.5 text-3xl font-bold tabular-nums tracking-tight text-pf-text">
            {formatMoney(sym, balanceTotal)}
          </p>
          <p className="mt-1 text-xs text-pf-text-tertiary">
            {openCount === 1 ? "1 compra con saldo abierto" : `${openCount} compras con saldo abierto`}
          </p>
        </div>
        <div className="rounded-2xl border border-pf-border bg-pf-surface-elevated p-4 shadow-[var(--pf-shadow-card)]">
          <span className="text-xs font-bold uppercase tracking-wide text-pf-text-tertiary">
            Documentos pendientes
          </span>
          <p className="mt-1.5 text-3xl font-bold tabular-nums tracking-tight text-pf-text">
            {openCount}
          </p>
          <p className="mt-1 text-xs text-pf-text-tertiary">Compras a crédito registradas</p>
        </div>
        <div className="rounded-2xl border border-pf-border bg-pf-surface-elevated p-4 shadow-[var(--pf-shadow-card)]">
          <span className="text-xs font-bold uppercase tracking-wide text-pf-text-tertiary">
            Recargos acumulados
          </span>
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

      {cashRequiredLoading || cashRequiredBlocked ? (
        <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-pf-warning/40 bg-pf-warning-soft/55 p-4">
          <div>
            <p className="font-bold text-pf-text">
              {cashRequiredLoading ? "Verificando caja abierta…" : "Caja requerida para pagar proveedores"}
            </p>
            <p className="mt-0.5 text-sm text-pf-text-secondary">
              {cashRequiredLoading
                ? "Revisando si hay una caja abierta antes de permitir pagos."
                : "Todo pago a proveedor sale de caja, por eso necesita una caja abierta."}
            </p>
          </div>
          {cashRequiredBlocked ? (
            <div className="flex flex-wrap gap-2">
              <Button type="button" onClick={() => navigate("/caja")}>
                Abrir caja
              </Button>
              <Button type="button" variant="secondary" onClick={() => void refreshCashSession()}>
                Ya abrí caja, verificar
              </Button>
            </div>
          ) : null}
        </section>
      ) : null}

      <section className="overflow-hidden rounded-2xl border border-pf-border bg-pf-surface-elevated shadow-[var(--pf-shadow-card)]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-pf-border px-4 py-3.5 sm:px-5">
          <div>
            <h2 className="text-base font-bold text-pf-text">Compras por pagar</h2>
            <p className="text-xs text-pf-text-tertiary">
              {filteredRows.length === rows.length
                ? `${rows.length} ${rows.length === 1 ? "compra" : "compras"}`
                : `${filteredRows.length} de ${rows.length} compras`}
            </p>
          </div>
          <div className="relative min-w-[220px] flex-1 sm:max-w-xs">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-pf-text-tertiary"
              strokeWidth={2}
              aria-hidden
            />
            <Input
              aria-label="Buscar cuentas por pagar"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar proveedor o referencia…"
              className="!min-h-10 pl-9 text-sm"
            />
          </div>
        </div>

        {/* Vista móvil */}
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
                    <p className="text-base font-bold tabular-nums text-pf-warning">
                      {formatMoney(sym, r.balance)}
                    </p>
                  </div>
                </div>
                <dl className="grid grid-cols-3 gap-2 border-y border-pf-border-soft py-2 text-xs">
                  <div>
                    <dt className="text-pf-text-tertiary">Total</dt>
                    <dd className="font-semibold tabular-nums text-pf-text">{formatMoney(sym, r.total)}</dd>
                  </div>
                  <div>
                    <dt className="text-pf-text-tertiary">Pagado</dt>
                    <dd className="font-semibold tabular-nums text-pf-text">{formatMoney(sym, r.paid)}</dd>
                  </div>
                  <div>
                    <dt className="text-pf-text-tertiary">Recargos</dt>
                    <dd className="font-semibold tabular-nums text-pf-text">
                      {formatMoney(sym, r.surchargesTotal ?? 0)}
                    </dd>
                  </div>
                </dl>
                <div className="grid grid-cols-2 gap-2">
                  <Button
                    type="button"
                    className="min-h-10 text-xs"
                    disabled={cashRequiredLoading || cashRequiredBlocked}
                    onClick={() => openPayModal(r)}
                  >
                    <Wallet className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                    Pagar
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    className="min-h-10 text-xs"
                    onClick={() => openSurModal(r)}
                  >
                    <PlusCircle className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                    Recargo
                  </Button>
                </div>
              </article>
            );
          })}
        </div>

        {/* Vista escritorio */}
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
                    <span className="block font-semibold text-pf-text">
                      {r.supplier?.name ?? "Proveedor sin nombre"}
                    </span>
                    {(r.surchargesTotal ?? 0) > 0 ? (
                      <span className="mt-0.5 block text-xs text-pf-text-tertiary">
                        Incluye recargos: {formatMoney(sym, r.surchargesTotal)}
                      </span>
                    ) : null}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3.5 text-pf-text-secondary">
                    {formatDate(r.purchaseDate)}
                  </td>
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
                    <div className="inline-flex items-center justify-end gap-2">
                      <Button
                        type="button"
                        variant="secondary"
                        className="!min-h-9 px-3 text-xs font-bold"
                        disabled={cashRequiredLoading || cashRequiredBlocked}
                        onClick={() => openPayModal(r)}
                      >
                        <Wallet className="h-3.5 w-3.5 shrink-0 text-pf-primary-hover" strokeWidth={2} aria-hidden />
                        Pagar
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        className="!min-h-9 px-2.5 text-xs font-semibold"
                        onClick={() => openSurModal(r)}
                      >
                        + Recargo
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {filteredRows.length === 0 ? (
          <div className="pf-admin-empty">
            <strong>
              {rows.length === 0 ? "No hay saldos por pagar" : "No encontramos esa compra"}
            </strong>
            <span>
              {rows.length === 0
                ? "Las compras a crédito aparecerán aquí cuando tengan saldo."
                : "Pruebe con otro proveedor o referencia."}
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
        maxWidthClass="sm:max-w-md"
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
                <span className="text-xl font-bold tabular-nums text-pf-warning">
                  {formatMoney(sym, payRow.balance)}
                </span>
              </div>
            </div>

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

            {modalErr ? (
              <p role="alert" className="rounded-lg border border-pf-danger/30 bg-pf-danger-soft px-3 py-2 text-xs font-semibold text-pf-danger">
                {modalErr}
              </p>
            ) : null}

            <div className="flex justify-end gap-2 border-t border-pf-border pt-3">
              <Button type="button" variant="secondary" onClick={() => setPayRow(null)} disabled={busy}>
                Cancelar
              </Button>
              <Button type="submit" disabled={busy}>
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
                Ref. {surRow.reference ?? surRow.purchaseId.slice(0, 8)} · Saldo actual{" "}
                {formatMoney(sym, surRow.balance)}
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
              <Input
                value={surNote}
                onChange={(e) => setSurNote(e.target.value)}
                placeholder="Ej. Mora por pago tardío"
              />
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
    </div>
  );
}
