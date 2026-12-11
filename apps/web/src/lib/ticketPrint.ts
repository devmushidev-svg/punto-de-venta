import { absoluteAppUrl } from "./appUrl";
import { desktopPrintUrl, getDesktop } from "./desktop";

/** SaleTicketPage en iframe avisa al padre para retirar el iframe tras imprimir o cancelar el diálogo. */
export const PF_TICKET_PRINT_DONE = "PF_TICKET_PRINT_DONE";

/**
 * Carga el ticket en un iframe casi invisible y ejecuta impresión (cuadro de diálogo del navegador).
 * No abre pestañas ni navega fuera de Nueva venta / venta táctil.
 */
export function printSaleTicketInHiddenFrame(saleId: string): void {
  // En la app de escritorio sale directo a la impresora de tickets; si falla, diálogo normal.
  if (getDesktop()) {
    void desktopPrintUrl(`/ventas/${encodeURIComponent(saleId)}/ticket`, "ticket").then((ok) => {
      if (!ok) printUrlInIframe(`/ventas/${encodeURIComponent(saleId)}/ticket?print=1&embed=1`, "Impresión de ticket");
    });
    return;
  }
  printUrlInIframe(`/ventas/${encodeURIComponent(saleId)}/ticket?print=1&embed=1`, "Impresión de ticket");
}

/**
 * Imprime el comprobante tamaño carta en un iframe oculto sin sacar al usuario de su pantalla actual.
 */
export function printSaleComprobanteInHiddenFrame(saleId: string): void {
  if (getDesktop()) {
    void desktopPrintUrl(`/ventas/${encodeURIComponent(saleId)}/comprobante`, "carta").then((ok) => {
      if (!ok) printUrlInIframe(`/ventas/${encodeURIComponent(saleId)}/comprobante?print=1&embed=1`, "Impresión de comprobante");
    });
    return;
  }
  printUrlInIframe(`/ventas/${encodeURIComponent(saleId)}/comprobante?print=1&embed=1`, "Impresión de comprobante");
}

/** Imprime un recibo térmico breve de abono CxC sin salir de la pantalla actual. */
export function printPaymentReceiptInHiddenFrame(opts: {
  orgName: string;
  customerName: string;
  invoiceNumber: string;
  amount: number;
  previousBalance: number;
  newBalance: number;
  symbol: string;
  /** N° del recibo (REC-00001): con él se encuentra el abono en el sistema. */
  receiptNumber?: string;
  /** Forma de pago ya en palabras (Efectivo, Transferencia…). */
  methodLabel?: string;
  reference?: string;
}): void {
  const iframe = document.createElement("iframe");
  iframe.setAttribute("title", "Recibo de abono");
  iframe.setAttribute("aria-hidden", "true");
  Object.assign(iframe.style, {
    position: "fixed",
    right: "0",
    bottom: "0",
    width: "1px",
    height: "1px",
    border: "0",
    opacity: "0",
    pointerEvents: "none",
  });
  document.body.appendChild(iframe);
  const doc = iframe.contentWindow?.document;
  if (!doc) {
    iframe.remove();
    return;
  }
  const esc = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const money = (n: number) => `${opts.symbol} ${n.toFixed(2)}`;
  const nowStr = new Date().toLocaleString("es-HN", { dateStyle: "short", timeStyle: "short" });
  doc.open();
  doc.write(`<!doctype html><html lang="es"><head><meta charset="utf-8"/><title>Recibo de abono</title>
<style>
  @page { size: 80mm auto; margin: 4mm; }
  body { font-family: ui-monospace, Consolas, monospace; font-size: 12px; color: #111; margin: 0; padding: 6px; width: 72mm; }
  h1 { font-size: 14px; text-align: center; margin: 0 0 4px; }
  p { margin: 2px 0; }
  .center { text-align: center; }
  .line { border-top: 1px dashed #444; margin: 8px 0; }
  .row { display: flex; justify-content: space-between; gap: 8px; }
  .bold { font-weight: 700; }
</style></head><body>
  <h1>${esc(opts.orgName || "MultiPOS")}</h1>
  <p class="center bold">RECIBO DE ABONO</p>
  ${opts.receiptNumber ? `<p class="center bold">${esc(opts.receiptNumber)}</p>` : ""}
  <p class="center">${esc(nowStr)}</p>
  <div class="line"></div>
  <p><span class="bold">Cliente:</span> ${esc(opts.customerName)}</p>
  <p><span class="bold">Factura:</span> ${esc(opts.invoiceNumber)}</p>
  <div class="line"></div>
  <div class="row"><span>Saldo anterior:</span><span>${esc(money(opts.previousBalance))}</span></div>
  <div class="row bold"><span>Abono recibido:</span><span>${esc(money(opts.amount))}</span></div>
  ${opts.methodLabel ? `<div class="row"><span>Forma de pago:</span><span>${esc(opts.methodLabel)}</span></div>` : ""}
  ${opts.reference ? `<div class="row"><span>Referencia:</span><span>${esc(opts.reference)}</span></div>` : ""}
  <div class="row bold"><span>Saldo pendiente:</span><span>${esc(money(Math.max(0, opts.newBalance)))}</span></div>
  <div class="line"></div>
  <p class="center">Gracias por su pago</p>
</body></html>`);
  doc.close();
  const cleanup = () => window.setTimeout(() => iframe.remove(), 1000);
  iframe.contentWindow?.addEventListener("afterprint", cleanup, { once: true });
  window.setTimeout(() => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } catch {
      cleanup();
    }
  }, 150);
  window.setTimeout(cleanup, 60_000);
}

function printUrlInIframe(path: string, title: string): void {
  const iframe = document.createElement("iframe");
  iframe.setAttribute("title", title);
  iframe.setAttribute("aria-hidden", "true");
  Object.assign(iframe.style, {
    position: "fixed",
    right: "0",
    bottom: "0",
    width: "1px",
    height: "1px",
    border: "0",
    opacity: "0",
    pointerEvents: "none",
  });

  const url = absoluteAppUrl(path);

  let removed = false;
  const cleanup = () => {
    if (removed) return;
    removed = true;
    window.removeEventListener("message", onMsg);
    window.clearTimeout(failsafeTimer);
    iframe.remove();
  };

  const onMsg = (e: MessageEvent) => {
    if (e.origin !== window.location.origin) return;
    if (e.data?.type === PF_TICKET_PRINT_DONE) cleanup();
  };

  const failsafeTimer = window.setTimeout(cleanup, 120_000);

  window.addEventListener("message", onMsg);
  document.body.appendChild(iframe);
  iframe.src = url;
}
