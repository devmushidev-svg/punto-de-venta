import type { SaleLine } from "../types";

export type PreviousReturn = { lines: { productId: string; qty: number }[] };

/**
 * Cuánto queda por devolver de cada línea. Lo ya devuelto se cuenta por producto (el servidor
 * valida igual) y se descuenta de las líneas de ese producto en orden.
 */
export function remainingByLine(lines: SaleLine[], previous: PreviousReturn[]): Map<string, number> {
  const returned = new Map<string, number>();
  for (const r of previous) for (const l of r.lines) returned.set(l.productId, (returned.get(l.productId) ?? 0) + Math.abs(l.qty));
  const out = new Map<string, number>();
  for (const line of lines) {
    const used = Math.min(line.qty, returned.get(line.product.id) ?? 0);
    returned.set(line.product.id, (returned.get(line.product.id) ?? 0) - used);
    out.set(line.id, Math.max(0, Math.round((line.qty - used) * 1000) / 1000));
  }
  return out;
}

/** Monto aproximado a devolver (el servidor hace el cálculo final con el mismo criterio). */
export function estimateReturnAmount(sale: { total: number; lines: SaleLine[] }, qtyByLine: Record<string, number>): number {
  const linesTotal = sale.lines.reduce((a, l) => a + l.lineTotal, 0);
  const factor = linesTotal > 0.005 ? sale.total / linesTotal : 1;
  const raw = sale.lines.reduce((a, l) => a + (qtyByLine[l.id] > 0 ? (l.lineTotal / l.qty) * qtyByLine[l.id] : 0), 0);
  return Math.min(Math.round(raw * factor * 100) / 100, sale.total);
}
