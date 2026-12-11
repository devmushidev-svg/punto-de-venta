import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { apiFetch } from "../api/client";
import { formatMoney } from "../lib/format";
import { isCreditSaleTerm } from "../lib/saleTerms";
import { estimateReturnAmount, remainingByLine, type PreviousReturn } from "../lib/saleReturnView";
import type { Sale } from "../types";
import { Button, Input, Modal, Textarea } from "./ui";

type SaleWithReturns = Sale & { returns?: (PreviousReturn & { id: string; total: number; saleDate: string })[] };

type ReturnResult = {
  devolucion: { id: string };
  amount: number;
  creditApplied: number;
  cashRefund: number;
  refundMethod: string;
};

const NON_DRAWER: Record<string, string> = {
  TARJETA: "a la tarjeta del cliente",
  TRANSFERENCIA: "por transferencia",
  DEPOSITO: "por depósito",
  CHEQUE: "con cheque",
};

/** Explica en una línea por dónde sale el dinero de la devolución. */
function refundSentence(sym: string, r: ReturnResult): string {
  const parts: string[] = [];
  if (r.creditApplied > 0) parts.push(`se descontaron ${formatMoney(sym, r.creditApplied)} de lo que debe el cliente`);
  if (r.cashRefund > 0) {
    const how = NON_DRAWER[r.refundMethod];
    parts.push(how ? `devuelva ${formatMoney(sym, r.cashRefund)} ${how}` : `entregue ${formatMoney(sym, r.cashRefund)} en efectivo de la caja`);
  }
  return parts.length ? parts.join(" y ") + "." : "";
}

/** Devolver parte de una venta: el cliente regresa algunos productos (no toda la factura). */
export function SaleReturnModal({
  open,
  saleId,
  token,
  sym,
  onClose,
  onDone,
}: {
  open: boolean;
  saleId: string | null;
  token: string | null;
  sym: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const navigate = useNavigate();
  const [sale, setSale] = useState<SaleWithReturns | null>(null);
  const [loadErr, setLoadErr] = useState("");
  const [qty, setQty] = useState<Record<string, string>>({});
  const [reason, setReason] = useState("");
  const [adminPassword, setAdminPassword] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ReturnResult | null>(null);

  useEffect(() => {
    if (!open || !saleId || !token) return;
    setSale(null);
    setLoadErr("");
    setQty({});
    setReason("");
    setAdminPassword("");
    setErr("");
    setResult(null);
    apiFetch<SaleWithReturns>(`/api/sales/${saleId}`, { token })
      .then(setSale)
      .catch((e) => setLoadErr(e instanceof Error ? e.message : "No se pudo abrir la venta."));
  }, [open, saleId, token]);

  const left = useMemo(() => (sale ? remainingByLine(sale.lines, sale.returns ?? []) : new Map<string, number>()), [sale]);
  const qtyNum = useMemo(() => {
    const out: Record<string, number> = {};
    for (const [id, v] of Object.entries(qty)) {
      const n = Number(v.replace(",", "."));
      if (Number.isFinite(n) && n > 0) out[id] = n;
    }
    return out;
  }, [qty]);
  const tooMany = sale?.lines.find((l) => (qtyNum[l.id] ?? 0) > (left.get(l.id) ?? 0) + 1e-9);
  const amount = sale ? estimateReturnAmount(sale, qtyNum) : 0;
  const nothingLeft = sale ? [...left.values()].every((v) => v <= 0) : false;
  const canSubmit = !!sale && amount > 0 && !tooMany && reason.trim().length >= 4 && adminPassword.length > 0 && !busy;
  const credit = sale ? isCreditSaleTerm(sale.terms) : false;

  async function submit() {
    if (!sale || !token) return;
    setBusy(true);
    setErr("");
    try {
      const r = await apiFetch<ReturnResult>(`/api/sales/${sale.id}/returns`, {
        method: "POST",
        token,
        body: JSON.stringify({
          lines: Object.entries(qtyNum).map(([saleLineId, q]) => ({ saleLineId, qty: q })),
          reason: reason.trim(),
          adminPassword,
        }),
      });
      setResult(r);
      setAdminPassword("");
      onDone();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "No se pudo registrar la devolución.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} title="Devolver productos" onClose={() => (busy ? undefined : onClose())} wide>
      {loadErr ? <p className="text-sm text-pf-danger">{loadErr}</p> : null}
      {!sale && !loadErr ? <p className="text-sm text-pf-muted">Cargando…</p> : null}

      {sale && result ? (
        <div className="space-y-3">
          <p className="text-sm text-pf-text">
            Devolución registrada por <strong>{formatMoney(sym, result.amount)}</strong>. Los productos volvieron al inventario.
          </p>
          {refundSentence(sym, result) ? (
            <p className="rounded-lg bg-pf-success-soft px-3 py-2 text-sm font-medium text-pf-success">
              {refundSentence(sym, result).replace(/^./, (c) => c.toUpperCase())}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => navigate(`/ventas/${result.devolucion.id}/ticket`)}>
              Imprimir comprobante
            </Button>
            <Button type="button" onClick={onClose}>
              Listo
            </Button>
          </div>
        </div>
      ) : null}

      {sale && !result ? (
        <div className="space-y-3">
          <p className="text-sm text-pf-text">
            Venta <strong>{sale.invoiceNumber ?? "sin número"}</strong> · {sale.customer?.name ?? "Consumidor final"} ·{" "}
            {formatMoney(sym, sale.total)}
          </p>
          {nothingLeft ? (
            <p className="text-sm font-medium text-pf-warning">Todos los productos de esta venta ya se devolvieron.</p>
          ) : (
            <div className="overflow-x-auto rounded-[var(--radius-pf)] border border-pf-border">
              <table className="w-full text-sm">
                <thead className="bg-pf-surface text-xs text-pf-text-tertiary">
                  <tr>
                    <th className="px-3 py-2 text-left font-semibold">Producto</th>
                    <th className="px-3 py-2 text-right font-semibold">Vendido</th>
                    <th className="px-3 py-2 text-right font-semibold">Puede devolver</th>
                    <th className="px-3 py-2 text-right font-semibold">Devolver</th>
                  </tr>
                </thead>
                <tbody>
                  {sale.lines.map((l) => {
                    const max = left.get(l.id) ?? 0;
                    return (
                      <tr key={l.id} className="border-t border-pf-border/70">
                        <td className="px-3 py-2 text-pf-text">{l.product.name}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{l.qty}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{max}</td>
                        <td className="px-3 py-1.5 text-right">
                          <Input
                            aria-label={`Cantidad a devolver de ${l.product.name}`}
                            inputMode="decimal"
                            className="ml-auto w-24 text-right"
                            disabled={max <= 0}
                            value={qty[l.id] ?? ""}
                            placeholder="0"
                            onChange={(e) => setQty((q) => ({ ...q, [l.id]: e.target.value }))}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {tooMany ? (
            <p className="text-sm text-pf-danger">
              De «{tooMany.product.name}» solo puede devolver {left.get(tooMany.id) ?? 0}.
            </p>
          ) : null}
          {amount > 0 ? (
            <p className="text-sm text-pf-text">
              Monto a devolver: <strong className="tabular-nums">{formatMoney(sym, amount)}</strong>
              <span className="block text-xs text-pf-text-tertiary">
                {credit
                  ? "Venta a crédito: primero se descuenta de lo que debe el cliente; solo si ya pagó más, se le entrega efectivo."
                  : NON_DRAWER[sale.terms]
                    ? `Se devuelve ${NON_DRAWER[sale.terms]}; no sale efectivo de la caja.`
                    : "Sale en efectivo de la caja abierta."}
              </span>
            </p>
          ) : null}
          <label className="block">
            <span className="mb-1 block text-xs font-semibold text-pf-muted">Motivo de la devolución</span>
            <Textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Ej.: producto dañado, el cliente se equivocó de talla"
              className="min-h-[64px]"
              maxLength={280}
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-semibold text-pf-muted">Contraseña de administrador</span>
            <Input
              type="password"
              value={adminPassword}
              onChange={(e) => setAdminPassword(e.target.value)}
              placeholder="Ingrese la contraseña para autorizar"
              autoComplete="current-password"
            />
          </label>
          {err ? <p className="text-sm text-pf-danger">{err}</p> : null}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>
              Cancelar
            </Button>
            <Button type="button" disabled={!canSubmit || nothingLeft} onClick={() => void submit()}>
              {busy ? "Registrando…" : "Registrar devolución"}
            </Button>
          </div>
        </div>
      ) : null}
    </Modal>
  );
}
