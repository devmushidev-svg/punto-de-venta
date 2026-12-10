/** Alineado con la API: términos de venta y detección de crédito / pagos sin efectivo. */

export const SALE_TERMS_OPTIONS = [
  { value: "CONTADO", label: "Contado" },
  { value: "TARJETA", label: "Tarjeta" },
  { value: "TRANSFERENCIA", label: "Transferencia" },
  { value: "EFECTIVO", label: "Efectivo" },
  { value: "DEPOSITO", label: "Depósito" },
  { value: "CHEQUE", label: "Cheque" },
  { value: "CREDITO", label: "Crédito" },
  { value: "15 DIAS", label: "15 días" },
  { value: "30 DIAS", label: "30 días" },
  { value: "45 DIAS", label: "45 días" },
  { value: "60 DIAS", label: "60 días" },
] as const;

export const SALE_TERMS_VALUES = SALE_TERMS_OPTIONS.map((o) => o.value);

export type SaleTermOption = { value: string; label: string };
export type SaleTermGroup = { label: string; options: SaleTermOption[] };

/**
 * Agrupa las formas de pago para los selectores de venta: "Paga ahora" y "A crédito".
 * "Contado" y "Efectivo" significan lo mismo para el cajero: se muestra una sola opción
 * ("Efectivo"), salvo que el valor actual sea justamente el otro (p. ej. al editar una venta vieja).
 */
export function groupSaleTermOptions(options: readonly SaleTermOption[], currentValue?: string): SaleTermGroup[] {
  const has = (v: string) => options.some((o) => o.value === v);
  const hideEfectivo = has("CONTADO") && has("EFECTIVO") && currentValue !== "EFECTIVO";
  const immediate: SaleTermOption[] = [];
  const credit: SaleTermOption[] = [];
  for (const o of options) {
    if (o.value === "EFECTIVO" && hideEfectivo) continue;
    const label = o.value === "CONTADO" && hideEfectivo ? "Efectivo" : o.label;
    (isCreditSaleTerm(o.value) ? credit : immediate).push({ value: o.value, label });
  }
  return [
    { label: "Paga ahora", options: immediate },
    { label: "A crédito", options: credit },
  ].filter((g) => g.options.length > 0);
}

export const IMMEDIATE_NON_CASH_TERMS = ["TARJETA", "TRANSFERENCIA", "DEPOSITO", "CHEQUE"] as const;

function normalizeTerm(terms: string): string {
  return terms
    .trim()
    .toUpperCase()
    .replace(/Á/g, "A")
    .replace(/É/g, "E")
    .replace(/Í/g, "I")
    .replace(/Ó/g, "O")
    .replace(/Ú/g, "U")
    .replace(/\s+/g, " ");
}

export function isCreditSaleTerm(terms: string): boolean {
  const t = normalizeTerm(terms);
  if (t === "CREDITO") return true;
  if (/^\d+\s*DIAS$/.test(t)) return true;
  return false;
}

export function isNonCashImmediateSaleTerm(terms: string): boolean {
  const t = normalizeTerm(terms);
  return (IMMEDIATE_NON_CASH_TERMS as readonly string[]).includes(t);
}

export function saleTermsLabel(terms: string): string {
  const norm = normalizeTerm(terms);
  const hit = SALE_TERMS_OPTIONS.find((o) => normalizeTerm(o.value) === norm);
  return hit ? hit.label : terms || "—";
}

export function nonCashCheckoutCopy(terms: string): {
  title: string;
  hint: string;
  cta: string;
} {
  switch (normalizeTerm(terms)) {
    case "TRANSFERENCIA":
      return {
        title: "Cobrar por transferencia",
        hint: "Confirme cuando haya verificado la transferencia bancaria recibida.",
        cta: "Confirmar transferencia",
      };
    case "DEPOSITO":
      return {
        title: "Cobrar por depósito",
        hint: "Confirme cuando haya verificado el comprobante de depósito.",
        cta: "Confirmar depósito",
      };
    case "CHEQUE":
      return {
        title: "Cobrar con cheque",
        hint: "Confirme cuando haya revisado y recibido el cheque.",
        cta: "Confirmar cobro con cheque",
      };
    default:
      return {
        title: "Cobrar con tarjeta",
        hint: "Confirme cuando la terminal haya aprobado el importe.",
        cta: "Confirmar cobro con tarjeta",
      };
  }
}
