/**
 * Utilidades puras de cálculo de precios, margen y desglose de ISV para el formulario de productos.
 * En MultiPOS los precios de venta al público incluyen ISV.
 */

export function parseNumericInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : null;
}

/**
 * Porcentaje de utilidad sobre el costo: ((precio - costo) / costo) * 100.
 * Devuelve null si el costo no es positivo o falta el precio.
 */
export function marginPercentFromCostAndPrice(cost: number | null, price: number | null): number | null {
  if (cost === null || price === null || cost <= 0) return null;
  return ((price - cost) / cost) * 100;
}

/**
 * Calcula precio de venta a partir de costo y porcentaje de utilidad sobre costo.
 * Redondea a 2 decimales (evitando artefactos flotantes como 115.00000000000001).
 */
export function priceFromCostAndMargin(cost: number | null, marginPercent: number | null): number | null {
  if (cost === null || marginPercent === null || cost <= 0) return null;
  const raw = cost * (1 + marginPercent / 100);
  if (!Number.isFinite(raw) || raw < 0) return 0;
  return Math.round(raw * 100) / 100;
}

/**
 * Ganancia unitaria en moneda (precio - costo). Devuelve null si falta precio.
 */
export function profitFromCostAndPrice(cost: number | null, price: number | null): number | null {
  if (price === null) return null;
  const safeCost = cost !== null && cost >= 0 ? cost : 0;
  return price - safeCost;
}

/**
 * Desglosa un precio de venta (ISV incluido) en base gravable e impuesto.
 */
export function taxBreakdownFromGrossPrice(
  grossPrice: number | null,
  taxPercent: number | null
): { netBase: number; taxAmount: number } | null {
  if (grossPrice === null || grossPrice <= 0) return null;
  const rate = taxPercent !== null && taxPercent > 0 ? taxPercent : 0;
  if (rate <= 0) return { netBase: grossPrice, taxAmount: 0 };
  const netBase = grossPrice / (1 + rate / 100);
  const taxAmount = grossPrice - netBase;
  return { netBase, taxAmount };
}

/**
 * Formatea un número para mostrarse dentro de un `<input type="number">` sin ceros innecesarios ni NaN.
 */
export function formatCompactDecimal(value: number | null, maxDecimals = 2): string {
  if (value === null || !Number.isFinite(value)) return "";
  const factor = 10 ** maxDecimals;
  const rounded = Math.round(value * factor) / factor;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(maxDecimals).replace(/\.?0+$/, "");
}
