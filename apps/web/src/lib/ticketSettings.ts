/**
 * Qué imprime el ticket de venta. Son las mismas opciones que traía el sistema anterior del
 * negocio ("Configuración de Facturas"): formato SAR, datos de cliente / cajero / vendedor,
 * descuentos, código del producto, términos / hora / estado, total en letras y desglose de ISV.
 */
export type TicketSettings = {
  /** "logo": letra normal y logo. "plain": texto plano, como el recibo de la impresora vieja. */
  receiptStyle: "logo" | "plain";
  title: string;
  headerLine: string;
  /** Nota que solo sale en ventas a crédito o a plazo. */
  creditNote: string;
  footerLine: string;
  showSarFormat: boolean;
  showPeople: boolean;
  showDiscounts: boolean;
  showProductCode: boolean;
  showTermsTimeStatus: boolean;
  showAmountInWords: boolean;
  showTaxBreakdown: boolean;
  /** Cuántas veces se imprime cada factura (ticket y carta): la primera dice ORIGINAL y las demás COPIA. */
  copies: number;
};

export const MAX_PRINT_COPIES = 3;

export const DEFAULT_TICKET_SETTINGS: TicketSettings = {
  receiptStyle: "logo",
  title: "FACTURA",
  headerLine: "",
  creditNote: "",
  footerLine: "Exija su factura, gracias por su compra...",
  showSarFormat: true,
  showPeople: true,
  showDiscounts: true,
  showProductCode: false,
  showTermsTimeStatus: true,
  showAmountInWords: true,
  showTaxBreakdown: true,
  copies: 1,
};

export function parseTicketSettings(raw: unknown): TicketSettings {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const text = (key: keyof TicketSettings) =>
    typeof o[key] === "string" ? (o[key] as string) : (DEFAULT_TICKET_SETTINGS[key] as string);
  const flag = (key: keyof TicketSettings) =>
    typeof o[key] === "boolean" ? (o[key] as boolean) : (DEFAULT_TICKET_SETTINGS[key] as boolean);
  return {
    receiptStyle: o.receiptStyle === "plain" ? "plain" : "logo",
    title: text("title"),
    headerLine: text("headerLine"),
    creditNote: text("creditNote"),
    footerLine: text("footerLine"),
    showSarFormat: flag("showSarFormat"),
    showPeople: flag("showPeople"),
    showDiscounts: flag("showDiscounts"),
    showProductCode: flag("showProductCode"),
    showTermsTimeStatus: flag("showTermsTimeStatus"),
    showAmountInWords: flag("showAmountInWords"),
    showTaxBreakdown: flag("showTaxBreakdown"),
    copies: parseCopies(o.copies),
  };
}

function parseCopies(raw: unknown): number {
  const n = Math.trunc(Number(raw));
  return Number.isFinite(n) ? Math.min(MAX_PRINT_COPIES, Math.max(1, n)) : 1;
}
