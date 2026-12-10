/** Términos de venta: contado inmediato vs crédito (aparece en CxC). */

export function normalizeSaleTerms(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/Á/g, "A")
    .replace(/É/g, "E")
    .replace(/Í/g, "I")
    .replace(/Ó/g, "O")
    .replace(/Ú/g, "U")
    .replace(/\s+/g, " ");
}

export const IMMEDIATE_CASH_SALE_TERMS = ["CONTADO", "EFECTIVO"] as const;
export const IMMEDIATE_NON_CASH_SALE_TERMS = ["TARJETA", "TRANSFERENCIA", "DEPOSITO", "CHEQUE"] as const;
export const IMMEDIATE_SALE_TERMS = [...IMMEDIATE_CASH_SALE_TERMS, ...IMMEDIATE_NON_CASH_SALE_TERMS] as const;

export const CREDIT_SALE_TERMS_EXACT = ["CREDITO", "15 DIAS", "30 DIAS", "45 DIAS", "60 DIAS"] as const;

export const SALE_TERMS_VALUES = [
  "CONTADO",
  "TARJETA",
  "TRANSFERENCIA",
  "EFECTIVO",
  "DEPOSITO",
  "CHEQUE",
  ...CREDIT_SALE_TERMS_EXACT,
] as const;

const NEW_PAYMENT_METHODS_V2 = ["TRANSFERENCIA", "DEPOSITO", "CHEQUE"] as const;
const EXTRA_NON_CASH_V2 = ["DEPOSITO", "CHEQUE"] as const;

/**
 * Resuelve los términos permitidos guardados en configuración.
 * Organizaciones que guardaron `posBehavior` antes de agregar Transferencia/Depósito/Cheque
 * los reciben habilitados automáticamente hasta que un administrador los edite explícitamente.
 */
export function resolveAllowedSaleTerms(posBehavior: Record<string, unknown> | undefined): string[] {
  const raw = posBehavior?.allowedSaleTerms;
  if (!Array.isArray(raw) || raw.length === 0) {
    return [...SALE_TERMS_VALUES];
  }
  const configured = raw
    .map((term) => normalizeSaleTerms(String(term)))
    .filter((term) => (SALE_TERMS_VALUES as readonly string[]).includes(term));
  const merged =
    posBehavior?.allowedSaleTermsV2 === true
      ? configured
      : posBehavior?.saleTermsVersion === 2
        ? [...configured, ...EXTRA_NON_CASH_V2]
        : [...configured, ...NEW_PAYMENT_METHODS_V2];
  return [...new Set(["CONTADO", ...merged])];
}

/** Pagos que no entran a la caja como efectivo: no suman al efectivo esperado del cierre. */
export function isNonCashSaleTerm(terms: string): boolean {
  const t = normalizeSaleTerms(terms);
  return (IMMEDIATE_NON_CASH_SALE_TERMS as readonly string[]).includes(t);
}

export function isCreditSaleTerm(terms: string): boolean {
  const t = normalizeSaleTerms(terms);
  if ((CREDIT_SALE_TERMS_EXACT as readonly string[]).includes(t)) return true;
  if (/^\d+\s*DIAS$/.test(t)) return true;
  return false;
}

export function isImmediateSaleTerm(terms: string): boolean {
  const t = normalizeSaleTerms(terms);
  return (IMMEDIATE_SALE_TERMS as readonly string[]).includes(t);
}

export function isNonCashImmediateSaleTerm(terms: string): boolean {
  return isNonCashSaleTerm(terms);
}

const SALE_TERMS_LABELS: Record<string, string> = {
  CONTADO: "Contado",
  TARJETA: "Tarjeta",
  TRANSFERENCIA: "Transferencia",
  EFECTIVO: "Efectivo",
  DEPOSITO: "Depósito",
  CHEQUE: "Cheque",
  CREDITO: "Crédito",
  "15 DIAS": "15 días",
  "30 DIAS": "30 días",
  "45 DIAS": "45 días",
  "60 DIAS": "60 días",
};

export function saleTermsLabel(terms: string): string {
  const norm = normalizeSaleTerms(terms);
  return SALE_TERMS_LABELS[norm] ?? (terms || "—");
}

/** Fecha de vencimiento de los plazos fijos, calculada desde la fecha de venta. */
export function saleDueDate(terms: string, saleDate: Date): Date | null {
  const match = /^(15|30|45|60) DIAS$/.exec(normalizeSaleTerms(terms));
  if (!match) return null;
  return new Date(saleDate.getTime() + Number(match[1]) * 24 * 60 * 60 * 1000);
}

export function resolveSalePaid(total: number, terms: string, bodyPaid?: number): number {
  const t = normalizeSaleTerms(terms);
  if (isImmediateSaleTerm(t)) {
    let paid = bodyPaid != null ? Number(bodyPaid) : total;
    if (!Number.isFinite(paid)) paid = total;
    if (paid < total) paid = total;
    if (paid > total) paid = total;
    return paid;
  }
  if (isCreditSaleTerm(t)) {
    let paid = Number(bodyPaid) || 0;
    if (!Number.isFinite(paid)) paid = 0;
    if (paid < 0) paid = 0;
    if (paid > total) paid = total;
    return paid;
  }
  return total;
}
