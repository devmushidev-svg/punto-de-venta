/**
 * Devolución parcial: qué se devuelve y cuánto dinero representa.
 * La devolución se guarda como una venta en negativo que apunta a la original, así los reportes,
 * las ganancias y el cierre de caja la restan solos.
 */

export type SoldLine = {
  id: string;
  productId: string;
  qty: number;
  unitPrice: number;
  unitCost: number | null;
  discountPercent: number;
  taxPercent: number;
  lineTotal: number;
};

export type ReturnRequestLine = { saleLineId: string; qty: number };

export type ReturnPlan = {
  lines: Omit<SoldLine, "id">[];
  amount: number;
  subtotal: number;
  tax: number;
  discount: number;
};

export class ReturnError extends Error {
  constructor(public readonly userMessage: string) {
    super(userMessage);
    this.name = "ReturnError";
  }
}

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const EPS = 1e-9;

/** Cantidad que todavía se puede devolver por producto (vendido menos lo ya devuelto). */
export function returnableByProduct(sold: SoldLine[], previouslyReturned: { productId: string; qty: number }[]): Map<string, number> {
  const left = new Map<string, number>();
  for (const l of sold) left.set(l.productId, (left.get(l.productId) ?? 0) + l.qty);
  for (const r of previouslyReturned) left.set(r.productId, (left.get(r.productId) ?? 0) - Math.abs(r.qty));
  return left;
}

/**
 * Cada línea devuelta conserva precio, descuento, impuesto y costo de la original, en proporción a
 * la cantidad. Si la venta tuvo un descuento global, el monto se ajusta en la misma proporción.
 */
export function planSaleReturn(
  sale: { total: number; subtotal: number; tax: number; discount: number; lines: SoldLine[] },
  previouslyReturned: { productId: string; qty: number }[],
  request: ReturnRequestLine[],
  productName: (productId: string) => string = (id) => id,
): ReturnPlan {
  if (!Array.isArray(request) || request.length === 0) throw new ReturnError("Indique qué productos se devuelven.");
  const byId = new Map(sale.lines.map((l) => [l.id, l]));
  const wanted = new Map<string, number>();
  for (const r of request) {
    const qty = Number(r?.qty);
    if (!Number.isFinite(qty) || qty < 0) throw new ReturnError("Cada cantidad a devolver debe ser un número mayor que cero.");
    if (qty === 0) continue;
    if (!byId.has(String(r.saleLineId))) throw new ReturnError("Una línea no pertenece a esta venta.");
    wanted.set(String(r.saleLineId), (wanted.get(String(r.saleLineId)) ?? 0) + qty);
  }
  if (wanted.size === 0) throw new ReturnError("Indique qué productos se devuelven.");

  const left = returnableByProduct(sale.lines, previouslyReturned);
  const perProduct = new Map<string, number>();
  for (const [lineId, qty] of wanted) {
    const line = byId.get(lineId)!;
    if (qty > line.qty + EPS) throw new ReturnError(`No se pueden devolver más de ${line.qty} de «${productName(line.productId)}».`);
    perProduct.set(line.productId, (perProduct.get(line.productId) ?? 0) + qty);
  }
  for (const [productId, qty] of perProduct) {
    const available = Math.max(0, left.get(productId) ?? 0);
    if (qty > available + EPS) {
      throw new ReturnError(
        available <= EPS
          ? `«${productName(productId)}» ya se devolvió completo.`
          : `Solo quedan ${round2(available)} de «${productName(productId)}» por devolver.`,
      );
    }
  }

  const lines = [...wanted].map(([lineId, qty]) => {
    const l = byId.get(lineId)!;
    return {
      productId: l.productId,
      qty: -qty,
      unitPrice: l.unitPrice,
      unitCost: l.unitCost,
      discountPercent: l.discountPercent,
      taxPercent: l.taxPercent,
      lineTotal: -round2((l.lineTotal / l.qty) * qty),
    };
  });
  const soldLinesTotal = sale.lines.reduce((a, l) => a + l.lineTotal, 0);
  const factor = soldLinesTotal > 0.005 ? sale.total / soldLinesTotal : 1;
  const amount = Math.min(round2(-lines.reduce((a, l) => a + l.lineTotal, 0) * factor), round2(sale.total));
  const ratio = sale.total > 0.005 ? amount / sale.total : 0;
  return {
    lines,
    amount,
    subtotal: round2(sale.subtotal * ratio),
    tax: round2(sale.tax * ratio),
    discount: round2(sale.discount * ratio),
  };
}

/**
 * A crédito, lo devuelto baja primero lo que el cliente debe; solo se le da efectivo
 * si ya había pagado más de lo que queda de la venta.
 */
export function splitCreditRefund(amount: number, balance: number): { creditApplied: number; cashRefund: number } {
  const creditApplied = round2(Math.min(amount, Math.max(0, balance)));
  return { creditApplied, cashRefund: round2(amount - creditApplied) };
}
