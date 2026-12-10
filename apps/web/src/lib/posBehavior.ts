import { SALE_TERMS_VALUES } from "./saleTerms";

export type PosBehavior = {
  warnOutOfStock: boolean;
  barcodeAddsLineDirectly: boolean;
  barcodeFocusAfterAdd: "quickAdd" | "qty";
  allowedSaleTerms: string[];
  allowedSaleTermsV2?: boolean;
  immediateSaleDocument: "none" | "ticket" | "comprobante";
  showStockWhileSelling: boolean;
  roundTotals: boolean;
  retainInventoryOnSaleEdit: boolean;
  creditRequiresCustomer: boolean;
  creditRequiresInitialPayment: boolean;
  defaultTaxPercent: number;
  requireAdminPasswordForSaleChanges: boolean;
  returnsRequireInvoice: boolean;
  autoPrintImmediateSale: boolean;
  /** Caja compartida: no deja cobrar sin elegir quién atendió. */
  requireSeller: boolean;
  /** Minutos de inactividad antes de bloquear la pantalla automáticamente (0 = desactivado). */
  autoLockMinutes: number;
  /**
   * 2 = la lista de formas de pago ya conoce TRANSFERENCIA. Una lista guardada antes (sin este
   * número) la recibe activada; desde que se guarda de nuevo, manda lo que eligió el negocio.
   */
  saleTermsVersion: number;
};

export const DEFAULT_POS_BEHAVIOR: PosBehavior = {
  warnOutOfStock: false,
  barcodeAddsLineDirectly: true,
  barcodeFocusAfterAdd: "quickAdd",
  allowedSaleTerms: [...SALE_TERMS_VALUES],
  immediateSaleDocument: "none",
  showStockWhileSelling: true,
  roundTotals: false,
  retainInventoryOnSaleEdit: false,
  creditRequiresCustomer: true,
  creditRequiresInitialPayment: false,
  defaultTaxPercent: 15,
  requireAdminPasswordForSaleChanges: true,
  returnsRequireInvoice: true,
  autoPrintImmediateSale: false,
  requireSeller: false,
  autoLockMinutes: 0,
  saleTermsVersion: 2,
};

export function parsePosBehavior(v: unknown): PosBehavior {
  if (!v || typeof v !== "object") return { ...DEFAULT_POS_BEHAVIOR };
  const o = v as Record<string, unknown>;
  const configuredSaleTerms = Array.isArray(o.allowedSaleTerms)
    ? o.allowedSaleTerms
        .filter((term): term is string => typeof term === "string")
        .filter((term) => SALE_TERMS_VALUES.includes(term as (typeof SALE_TERMS_VALUES)[number]))
    : [...SALE_TERMS_VALUES];
  const mergedSaleTerms =
    o.allowedSaleTermsV2 === true
      ? configuredSaleTerms
      : o.saleTermsVersion === 2
        ? [...configuredSaleTerms, "DEPOSITO", "CHEQUE"]
        : [...configuredSaleTerms, "TRANSFERENCIA", "DEPOSITO", "CHEQUE"];
  const immediateSaleDocument =
    o.immediateSaleDocument === "none" || o.immediateSaleDocument === "ticket" || o.immediateSaleDocument === "comprobante"
      ? o.immediateSaleDocument
      : "none";
  const allowedSaleTerms = [...new Set(["CONTADO", ...mergedSaleTerms])];
  const defaultTaxPercent = typeof o.defaultTaxPercent === "number" && Number.isFinite(o.defaultTaxPercent)
    ? Math.min(100, Math.max(0, o.defaultTaxPercent))
    : 15;
  const rawAutoLock = Number(o.autoLockMinutes);
  const autoLockMinutes = Number.isFinite(rawAutoLock) && rawAutoLock > 0 ? Math.min(240, Math.round(rawAutoLock)) : 0;
  return {
    warnOutOfStock: o.warnOutOfStock === true,
    barcodeAddsLineDirectly: o.barcodeAddsLineDirectly !== false,
    barcodeFocusAfterAdd: o.barcodeFocusAfterAdd === "qty" ? "qty" : "quickAdd",
    allowedSaleTerms,
    allowedSaleTermsV2: o.allowedSaleTermsV2 === true,
    immediateSaleDocument,
    showStockWhileSelling: o.showStockWhileSelling !== false,
    roundTotals: o.roundTotals === true,
    retainInventoryOnSaleEdit: o.retainInventoryOnSaleEdit === true,
    creditRequiresCustomer: o.creditRequiresCustomer !== false,
    creditRequiresInitialPayment: o.creditRequiresInitialPayment === true,
    defaultTaxPercent,
    requireAdminPasswordForSaleChanges: o.requireAdminPasswordForSaleChanges !== false,
    returnsRequireInvoice: o.returnsRequireInvoice !== false,
    autoPrintImmediateSale: o.autoPrintImmediateSale === true,
    requireSeller: o.requireSeller === true,
    autoLockMinutes,
    saleTermsVersion: 2,
  };
}
