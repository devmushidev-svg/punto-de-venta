import { Printer } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { apiDownload, apiFetch } from "../api/client";
import { PF_TICKET_PRINT_DONE } from "../lib/ticketPrint";
import { useAuth } from "../auth/AuthContext";
import { Button, Card } from "../components/ui";
import { formatDate, formatMoney } from "../lib/format";
import type { OrganizationFull } from "./CompanyInfoPage";
import type { Sale } from "../types";
import { desktopPrintUrl, getDesktop, markPrintReady } from "../lib/desktop";
import { DEFAULT_TICKET_SETTINGS, parseTicketSettings, type TicketSettings } from "../lib/ticketSettings";
import { formatCalendarDate } from "../lib/dateOnly";
import { saleTermsLabel } from "../lib/saleTerms";

type ComprobantePaperFormat = "letter" | "half_letter" | "preprinted";

type ComprobanteCfg = {
  title?: string;
  showSku?: boolean;
  paperFormat?: ComprobantePaperFormat;
};

/** Datos de facturación SAR configurados en Configuración → Facturación (los mismos que usa el ticket). */
type SarCfg = { footerSar?: string; cai?: string; rangeStartLabel?: string; rangeEndLabel?: string; rangeValidUntil?: string };

function parseComprobante(inv: Record<string, unknown> | undefined): ComprobanteCfg {
  const c = inv?.comprobante;
  if (!c || typeof c !== "object") return {};
  const o = c as Record<string, unknown>;
  const rawPaper = o.paperFormat;
  return {
    title: typeof o.title === "string" ? o.title : undefined,
    showSku: typeof o.showSku === "boolean" ? o.showSku : undefined,
    paperFormat: rawPaper === "half_letter" || rawPaper === "preprinted" ? rawPaper : "letter",
  };
}

export function SaleComprobantePage() {
  const { id } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  const autoPrint = searchParams.get("print") === "1";
  const embedded = searchParams.get("embed") === "1";
  const { token, organization } = useAuth();
  const sym = organization?.currencySymbol ?? "L";
  const [sale, setSale] = useState<Sale | null>(null);
  const [org, setOrg] = useState<OrganizationFull | null>(null);
  const [ticket, setTicket] = useState<TicketSettings>(DEFAULT_TICKET_SETTINGS);
  const [comp, setComp] = useState<ComprobanteCfg>({});
  const [paperFormatOverride, setPaperFormatOverride] = useState<ComprobantePaperFormat | null>(null);
  const [sar, setSar] = useState<SarCfg>({});
  const [pdfBusy, setPdfBusy] = useState(false);
  const [metaLoaded, setMetaLoaded] = useState(0);
  const [loadError, setLoadError] = useState("");
  const ready = Boolean(sale) && metaLoaded >= 2;

  useEffect(() => {
    if (!token || !id) return;
    setLoadError("");
    apiFetch<Sale>(`/api/sales/${id}`, { token })
      .then(setSale)
      .catch((e) => {
        setSale(null);
        setLoadError(e instanceof Error ? e.message : "No se pudo cargar la venta.");
      });
  }, [token, id]);

  useEffect(() => {
    if (!token) return;
    apiFetch<OrganizationFull>("/api/organizations/current", { token })
      .then(setOrg)
      .catch(() => setOrg(null))
      .finally(() => setMetaLoaded((n) => n + 1));
    apiFetch<{ invoice: Record<string, unknown> }>("/api/settings", { token })
      .then((s) => {
        const inv = s.invoice ?? {};
        setTicket(parseTicketSettings(inv.ticket));
        setComp(parseComprobante(inv));
        setSar(inv.sar && typeof inv.sar === "object" ? (inv.sar as SarCfg) : {});
      })
      .catch(() => {
        setTicket(DEFAULT_TICKET_SETTINGS);
        setComp({});
        setSar({});
      })
      .finally(() => setMetaLoaded((n) => n + 1));
  }, [token]);

  const paperFormat: ComprobantePaperFormat = paperFormatOverride ?? comp.paperFormat ?? "letter";
  const isHalfLetter = paperFormat === "half_letter";
  const isPreprinted = paperFormat === "preprinted";

  // Regla @page dinámica según formato: carta completa, media carta (8.5×5.5 in) o preimpreso.
  useEffect(() => {
    const style = document.createElement("style");
    style.textContent = isHalfLetter
      ? "@media print { @page { size: 8.5in 5.5in; margin: 7mm; } }"
      : "@media print { @page { size: letter; margin: 12mm; } }";
    document.head.appendChild(style);
    return () => style.remove();
  }, [isHalfLetter]);

  // La app de escritorio espera esta señal antes de imprimir en segundo plano.
  useEffect(() => {
    if (!ready) return;
    const raf = window.requestAnimationFrame(() => window.requestAnimationFrame(() => markPrintReady(true)));
    return () => {
      cancelAnimationFrame(raf);
      markPrintReady(false);
    };
  }, [ready]);

  useEffect(() => {
    if (!ready || !autoPrint) return;
    const notifyDone = () => {
      if (embedded && window.parent && window.parent !== window) {
        window.parent.postMessage({ type: PF_TICKET_PRINT_DONE }, window.location.origin);
      }
    };
    window.addEventListener("afterprint", notifyDone, { once: true });
    const t = window.setTimeout(() => {
      window.print();
    }, 180);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("afterprint", notifyDone);
    };
  }, [ready, autoPrint, embedded]);

  function printDoc() {
    if (getDesktop()) void desktopPrintUrl(window.location.pathname, "carta").then((ok) => !ok && window.print());
    else window.print();
  }

  async function downloadServerPdf() {
    if (!token || !id) return;
    setPdfBusy(true);
    try {
      const blob = await apiDownload(`/api/sales/${id}/comprobante.pdf?format=${paperFormat}`, token);
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      const num = sale?.invoiceNumber?.replace(/[^\w.\-]+/g, "_") ?? id.slice(0, 8);
      a.download = `comprobante-${num}.pdf`;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch {
      /* apiDownload ya dispara PERM_STALE si aplica */
    } finally {
      setPdfBusy(false);
    }
  }

  const cai = sar.cai?.trim();
  const rangeStart = sar.rangeStartLabel?.trim();
  const rangeEnd = sar.rangeEndLabel?.trim();
  const rangeValidUntilLabel = formatCalendarDate(sar.rangeValidUntil ?? "");
  const hasSarBlock = Boolean(cai || (rangeStart && rangeEnd) || rangeValidUntilLabel || sar.footerSar?.trim());
  const title = comp.title?.trim() || (cai ? "Factura" : "Comprobante de venta");
  const showSku = comp.showSku !== false;
  const showTax = ticket.showTaxBreakdown;

  if (!sale) {
    return (
      <div className="space-y-4 pf-safe-page">
        <p
          className={`rounded-2xl border border-white/50 bg-white/70 px-4 py-6 text-center font-medium ${
            loadError ? "text-pf-danger" : "text-pf-muted"
          }`}
        >
          {loadError ? `No se pudo cargar la venta: ${loadError}` : "Cargando comprobante…"}
        </p>
        <Link
          to="/ventas"
          className="inline-flex min-h-[48px] w-full items-center justify-center rounded-2xl border border-[color:var(--pf-primary-mid)] bg-pf-primary-soft text-sm font-semibold text-pf-primary-hover shadow-md sm:w-auto sm:px-4 touch-manipulation"
        >
          Volver
        </Link>
      </div>
    );
  }

  const o = org;
  const addrLine = [o?.address, o?.city, o?.department, o?.zip].filter(Boolean).join(", ");
  const balance = sale.total - sale.paid;
  const seller = sale.sellerName?.trim() || sale.user?.displayName;
  const cashier = sale.sellerName?.trim() ? sale.user?.displayName || sale.user?.username : null;
  const tendered = sale.amountTendered != null && sale.amountTendered > 0 ? sale.amountTendered : null;
  const paymentRows: { label: string; amount: number }[] =
    sale.terms === "TRANSFERENCIA"
      ? [{ label: "Transferencia", amount: sale.paid }]
      : sale.terms === "TARJETA"
        ? [{ label: "Tarjeta", amount: sale.paid }]
        : sale.terms === "DEPOSITO"
          ? [{ label: "Depósito", amount: sale.paid }]
          : sale.terms === "CHEQUE"
            ? [{ label: "Cheque", amount: sale.paid }]
            : tendered != null
              ? [
                  { label: "Efectivo", amount: tendered },
                  { label: "Cambio", amount: Math.max(0, tendered - sale.total) },
                ]
              : [{ label: "Pagado", amount: sale.paid }];
  const copies = Array.from({ length: ticket.copies }, (_, i) => i);
  // Desglose fiscal SAR (igual que el ticket): base e ISV por tasa; el total de cada línea incluye ISV.
  const taxGroups = sale.lines.reduce(
    (acc, line) => {
      const rate = Number(line.taxPercent) || 0;
      const gross = Number(line.lineTotal) || 0;
      const tax = rate > 0 ? (gross * rate) / (100 + rate) : 0;
      const key = rate === 0 ? "0" : rate === 18 ? "18" : "15";
      acc[key] = { base: acc[key].base + gross - tax, tax: acc[key].tax + tax };
      return acc;
    },
    { "0": { base: 0, tax: 0 }, "15": { base: 0, tax: 0 }, "18": { base: 0, tax: 0 } } as Record<string, { base: number; tax: number }>,
  );

  return (
    <div className="mx-auto max-w-3xl space-y-4 pf-safe-page print:max-w-none print:pb-0">
      <div className="space-y-3 print:hidden">
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          <Button type="button" className="min-h-[48px] w-full shadow-md sm:min-h-11 sm:w-auto" onClick={printDoc}>
            <Printer className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
            Imprimir
          </Button>
          <Button
            type="button"
            variant="secondary"
            className="min-h-[48px] w-full sm:min-h-11 sm:w-auto"
            onClick={() => void downloadServerPdf()}
            disabled={pdfBusy || !sale}
          >
            {pdfBusy ? "Generando…" : "Descargar PDF"}
          </Button>
          <Link to={`/ventas/${sale.id}/ticket`} className="block w-full sm:w-auto">
            <Button variant="secondary" type="button" className="min-h-[48px] w-full sm:min-h-11 sm:w-auto">
              Ticket térmico
            </Button>
          </Link>
          <Link to="/ventas" className="block w-full sm:w-auto">
            <Button variant="secondary" type="button" className="min-h-[48px] w-full sm:min-h-11 sm:w-auto">
              Lista de ventas
            </Button>
          </Link>
          <div
            className="inline-flex rounded-xl border border-pf-border bg-pf-surface-elevated p-1 sm:ml-auto"
            role="group"
            aria-label="Formato de papel"
          >
            {(
              [
                ["letter", "Carta"],
                ["half_letter", "Media carta"],
                ["preprinted", "Preimpreso"],
              ] as [ComprobantePaperFormat, string][]
            ).map(([fmt, label]) => (
              <button
                key={fmt}
                type="button"
                aria-pressed={paperFormat === fmt}
                onClick={() => setPaperFormatOverride(fmt)}
                className={`min-h-9 rounded-lg px-3 text-xs font-semibold transition ${
                  paperFormat === fmt
                    ? "bg-pf-primary text-[color:var(--pf-primary-foreground)] shadow-sm"
                    : "text-pf-text-secondary hover:text-pf-text"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        {isPreprinted ? (
          <Card className="border-pf-warning-soft bg-pf-warning-soft/75 p-3.5 text-xs text-pf-text">
            <strong>Modo formulario preimpreso:</strong> el encabezado de empresa, logo, títulos y líneas fijas se atenúan en pantalla y <strong>se ocultan al imprimir / generar PDF</strong> para calzar en papelería impresa.
          </Card>
        ) : null}
        <Card className="border-pf-info-soft bg-pf-info-soft p-4 text-sm text-pf-text shadow-md">
          <p className="font-medium text-pf-text">Impresión y PDF</p>
          <p className="mt-1 text-pf-text-tertiary">
            <strong className="font-semibold text-pf-text">Imprimir</strong> abre el diálogo de impresión (ahí también
            puede elegir <strong className="font-semibold text-pf-text">Guardar como PDF</strong>).{" "}
            <strong className="font-semibold text-pf-text">Descargar PDF</strong> baja el archivo listo para enviar por
            correo o WhatsApp. Para impresora térmica de 80&nbsp;mm use el{" "}
            <Link to={`/ventas/${sale.id}/ticket`} className="font-medium text-pf-primary-hover underline-offset-2 hover:underline">
              Ticket térmico
            </Link>
            .
          </p>
        </Card>
      </div>

      {/* Con varias copias, cada una sale en su propia hoja; en pantalla se ve solo la primera. */}
      <div className="pf-print-root-comprobante">
      {copies.map((copy) => (
      <article
        key={copy}
        id={copy === 0 ? "pf-comprobante-print" : undefined}
        className={`rounded-xl border border-pf-border bg-white shadow-sm print:rounded-none print:border-0 print:shadow-none ${
          isHalfLetter ? "p-4 md:p-5 text-xs" : "p-6 md:p-8"
        } ${copy > 0 ? "hidden print:block print:[break-before:page]" : ""}`}
      >
        <header
          className={`flex flex-col gap-3 border-b border-pf-border sm:flex-row sm:justify-between sm:items-start ${
            isHalfLetter ? "pb-3" : "pb-6"
          } ${isPreprinted ? "print:border-transparent" : ""}`}
        >
          <div className={`min-w-0 ${isHalfLetter ? "space-y-1" : "space-y-2"} ${isPreprinted ? "opacity-30 print:invisible" : ""}`}>
            {o?.logoUrl ? (
              <img src={o.logoUrl} alt="" className={`${isHalfLetter ? "h-9" : "h-14"} w-auto max-w-[200px] object-contain`} />
            ) : null}
            <h1 className={`${isHalfLetter ? "text-base" : "text-xl"} font-semibold tracking-tight text-pf-text`}>{o?.name ?? organization?.name ?? "Empresa"}</h1>
            {o?.slogan && !isHalfLetter ? <p className="text-sm text-pf-text-tertiary">{o.slogan}</p> : null}
            {ticket.headerLine ? (
              <p className={`${isHalfLetter ? "text-xs" : "text-sm"} text-pf-text-secondary whitespace-pre-line`}>{ticket.headerLine}</p>
            ) : null}
            {addrLine ? <p className={`${isHalfLetter ? "text-xs" : "text-sm"} text-pf-text-secondary`}>{addrLine}</p> : null}
            <div className={`${isHalfLetter ? "text-xs" : "text-sm"} text-pf-text-tertiary space-y-0.5`}>
              {o?.taxId ? (
                <p>
                  <span className="text-pf-muted">{o.taxIdType ?? "RTN"}</span> {o.taxId}
                </p>
              ) : null}
              {o?.phone ? <p>Tel. {o.phone}</p> : null}
              {o?.email && !isHalfLetter ? <p className="break-all">{o.email}</p> : null}
            </div>
          </div>
          <div className={`shrink-0 text-left sm:text-right ${isHalfLetter ? "space-y-0.5" : "space-y-1"}`}>
            {copies.length > 1 ? (
              <p className="text-xs font-bold text-pf-text">{copy === 0 ? "ORIGINAL: CLIENTE" : "COPIA: EMISOR"}</p>
            ) : null}
            <p className={`text-xs font-semibold text-pf-muted ${isPreprinted ? "opacity-30 print:invisible" : ""}`}>{title}</p>
            <p className={`${isHalfLetter ? "text-sm" : "text-lg"} font-mono font-semibold text-pf-text`}>No. {sale.invoiceNumber ?? sale.id.slice(0, 8)}</p>
            <p className={`${isHalfLetter ? "text-xs" : "text-sm"} text-pf-text-tertiary`}>{formatDate(sale.saleDate)}</p>
            {sale.terms ? (
              <p className={isHalfLetter ? "text-xs" : "text-sm"}>
                <span className="text-pf-muted">Términos: </span>
                {saleTermsLabel(sale.terms)}
              </p>
            ) : null}
            {cai ? (
              <p className={`text-xs text-pf-text-secondary [overflow-wrap:anywhere] ${isPreprinted ? "opacity-30 print:invisible" : ""}`}>
                <span className="text-pf-muted">CAI: </span>
                {cai}
              </p>
            ) : null}
            {sale.dueDate ? (
              <p className={isHalfLetter ? "text-xs" : "text-sm"}>
                <span className="text-pf-muted">Vence: </span>
                {formatDate(sale.dueDate)}
              </p>
            ) : null}
          </div>
        </header>

        <section className={`${isHalfLetter ? "py-2.5 text-xs" : "py-5 text-sm"} space-y-1`}>
          <h2 className={`text-xs font-semibold text-pf-muted ${isPreprinted ? "opacity-30 print:invisible" : ""}`}>Cliente</h2>
          {sale.customer ? (
            <div className="text-pf-text">
              <p className="font-medium text-pf-text">{sale.customer.name}</p>
              {sale.customer.taxId ? (
                <p className="text-pf-muted">ID fiscal: {sale.customer.taxId}</p>
              ) : null}
              {[sale.customer.address, sale.customer.phone].filter(Boolean).length > 0 ? (
                <p>{[sale.customer.address, sale.customer.phone].filter(Boolean).join(" · ")}</p>
              ) : null}
            </div>
          ) : (
            <p className="text-pf-muted">Consumidor final / sin cliente registrado</p>
          )}
        </section>

        <div className={`overflow-x-auto border border-pf-border rounded-lg ${isPreprinted ? "print:border-transparent" : "print:border-pf-border"}`}>
          <table className={`pf-no-stripe w-full min-w-[640px] ${isHalfLetter ? "text-xs" : "text-sm"}`}>
            <thead className={isPreprinted ? "opacity-30 print:invisible" : ""}>
              <tr className="bg-pf-surface border-b border-pf-border text-left text-xs font-medium text-pf-muted">
                {showSku ? <th className={`${isHalfLetter ? "p-1.5" : "p-2"} w-24`}>Código</th> : null}
                <th className={isHalfLetter ? "p-1.5" : "p-2"}>Descripción</th>
                <th className={`${isHalfLetter ? "p-1.5" : "p-2"} text-right w-20`}>Cant.</th>
                <th className={`${isHalfLetter ? "p-1.5" : "p-2"} text-right whitespace-nowrap`}>P. unit.</th>
                <th className={`${isHalfLetter ? "p-1.5" : "p-2"} text-right w-14`}>%Desc.</th>
                <th className={`${isHalfLetter ? "p-1.5" : "p-2"} text-right w-14`}>ISV</th>
                <th className={`${isHalfLetter ? "p-1.5" : "p-2"} text-right whitespace-nowrap`}>Total</th>
              </tr>
            </thead>
            <tbody>
              {sale.lines.map((l) => (
                <tr key={l.id} className={`border-b border-pf-border ${isPreprinted ? "print:border-transparent" : ""}`}>
                  {showSku ? (
                    <td className={`${isHalfLetter ? "p-1.5" : "p-2"} font-mono text-xs text-pf-text-secondary align-top`}>{l.product.sku}</td>
                  ) : null}
                  <td className={`${isHalfLetter ? "p-1.5" : "p-2"} text-pf-text align-top`}>{l.product.name}</td>
                  <td className={`${isHalfLetter ? "p-1.5" : "p-2"} text-right tabular-nums align-top`}>{l.qty}</td>
                  <td className={`${isHalfLetter ? "p-1.5" : "p-2"} text-right tabular-nums whitespace-nowrap align-top`}>
                    {formatMoney(sym, l.unitPrice)}
                  </td>
                  <td className={`${isHalfLetter ? "p-1.5" : "p-2"} text-right tabular-nums align-top`}>{l.discountPercent > 0 ? l.discountPercent : "—"}</td>
                  <td className={`${isHalfLetter ? "p-1.5" : "p-2"} text-right tabular-nums align-top`}>{l.taxPercent > 0 ? `${l.taxPercent}%` : "—"}</td>
                  <td className={`${isHalfLetter ? "p-1.5" : "p-2"} text-right font-medium tabular-nums whitespace-nowrap align-top`}>
                    {formatMoney(sym, l.lineTotal)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <footer className={`${isHalfLetter ? "mt-3 gap-3" : "mt-6 gap-4"} flex flex-col sm:flex-row sm:justify-between sm:items-end`}>
          <div className="text-sm text-pf-text-tertiary space-y-1">
            {seller ? (
              <p>
                <span className="text-pf-muted">Vendedor: </span>
                {seller}
              </p>
            ) : null}
            {cashier ? (
              <p>
                <span className="text-pf-muted">Cajero: </span>
                {cashier}
              </p>
            ) : null}
            {sale.notes ? (
              <p>
                <span className="text-pf-muted">Notas: </span>
                {sale.notes}
              </p>
            ) : null}
          </div>
          <div className="w-full max-w-xs space-y-1.5 text-sm border-t border-pf-border pt-4 sm:border-0 sm:pt-0">
            {showTax ? (
              <>
                <div className="flex justify-between">
                  <span className="text-pf-muted">Subtotal</span>
                  <span className="tabular-nums">{formatMoney(sym, sale.subtotal)}</span>
                </div>
                {[
                  { label: "Importe exento", value: sale.taxExempt ? 0 : taxGroups["0"].base },
                  { label: "Importe exonerado", value: sale.taxExempt ? sale.subtotal : 0 },
                  { label: "Importe gravado 15%", value: sale.taxExempt ? 0 : taxGroups["15"].base },
                  { label: "Importe gravado 18%", value: sale.taxExempt ? 0 : taxGroups["18"].base },
                  { label: "ISV 15%", value: sale.taxExempt ? 0 : taxGroups["15"].tax },
                  { label: "ISV 18%", value: sale.taxExempt ? 0 : taxGroups["18"].tax },
                ].map((row) => (
                  <div key={row.label} className="flex justify-between">
                    <span className="text-pf-muted">{row.label}</span>
                    <span className="tabular-nums">{formatMoney(sym, row.value)}</span>
                  </div>
                ))}
              </>
            ) : null}
            <div className="flex justify-between text-base font-semibold text-pf-text pt-1">
              <span>Total</span>
              <span className="tabular-nums">{formatMoney(sym, sale.total)}</span>
            </div>
            {paymentRows.map((row) => (
              <div key={row.label} className="flex justify-between text-pf-muted">
                <span>{row.label}</span>
                <span className="tabular-nums">{formatMoney(sym, row.amount)}</span>
              </div>
            ))}
            {sale.terms === "TRANSFERENCIA" && sale.paymentReference ? (
              <p className="text-pf-muted">Transferencia No. {sale.paymentReference}</p>
            ) : null}
            {balance > 0.009 ? (
              <div className="flex justify-between font-semibold text-pf-warning">
                <span>Saldo</span>
                <span className="tabular-nums">{formatMoney(sym, balance)}</span>
              </div>
            ) : null}
          </div>
        </footer>

        {sale.taxExempt ? (
          <div className="mt-6 rounded-lg border border-pf-border bg-pf-surface px-4 py-3 text-xs text-pf-text-secondary">
            <p className="font-semibold uppercase text-pf-text">Datos del adquiriente exonerado (SAR)</p>
            <div className="mt-1.5 grid gap-1 sm:grid-cols-3">
              <p>
                <span className="text-pf-muted">Orden de Compra Exenta: </span>
                <strong className="text-pf-text">{sale.exemptOrderNumber?.trim() || "—"}</strong>
              </p>
              <p>
                <span className="text-pf-muted">Constancia Exonerada: </span>
                <strong className="text-pf-text">{sale.exemptConstancyNumber?.trim() || "—"}</strong>
              </p>
              <p>
                <span className="text-pf-muted">Registro SAG: </span>
                <strong className="text-pf-text">{sale.exemptSagNumber?.trim() || "—"}</strong>
              </p>
            </div>
          </div>
        ) : null}

        {hasSarBlock ? (
          <div
            className={`${isHalfLetter ? "mt-3" : "mt-6"} space-y-0.5 text-center text-xs text-pf-text-secondary whitespace-pre-line ${
              isPreprinted ? "opacity-30 print:invisible" : ""
            }`}
          >
            {cai ? <p className="[overflow-wrap:anywhere]">CAI: {cai}</p> : null}
            {rangeStart && rangeEnd ? (
              <p>
                Rango autorizado: {rangeStart} al {rangeEnd}
              </p>
            ) : null}
            {rangeValidUntilLabel ? <p>Fecha límite de emisión: {rangeValidUntilLabel}</p> : null}
            {sar.footerSar?.trim() ? <p>{sar.footerSar.trim()}</p> : null}
          </div>
        ) : null}

        <p
          className={`text-center text-xs text-pf-muted ${isHalfLetter ? "mt-4 pt-3" : "mt-8 pt-6"} border-t border-pf-border whitespace-pre-line ${
            isPreprinted ? "opacity-30 print:invisible print:border-transparent" : ""
          }`}
        >
          {ticket.footerLine.trim() || "Documento generado electrónicamente — válido como comprobante de operación."}
        </p>
      </article>
      ))}
      </div>
    </div>
  );
}
