import { useEffect, useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { apiFetch } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { Button, Card } from "../components/ui";
import { formatDate, formatMoney } from "../lib/format";
import { PF_TICKET_PRINT_DONE } from "../lib/ticketPrint";
import { desktopPrintUrl, getDesktop, markPrintReady } from "../lib/desktop";
import { formatCalendarDate } from "../lib/dateOnly";
import type { Sale } from "../types";
import type { OrganizationFull } from "./CompanyInfoPage";

type TicketCfg = {
  headerLine?: string;
  footerLine?: string;
  showTaxBreakdown?: boolean;
};

type SarCfg = { footerSar?: string; cai?: string; rangeStartLabel?: string; rangeEndLabel?: string; rangeValidUntil?: string; exemptBuyerLabels?: string[] };

const numberWords = (value: number): string => {
  const units = ["", "uno", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve", "diez", "once", "doce", "trece", "catorce", "quince", "dieciséis", "diecisiete", "dieciocho", "diecinueve", "veinte", "veintiuno", "veintidós", "veintitrés", "veinticuatro", "veinticinco", "veintiséis", "veintisiete", "veintiocho", "veintinueve"];
  const tens = ["", "", "", "treinta", "cuarenta", "cincuenta", "sesenta", "setenta", "ochenta", "noventa"];
  const hundreds = ["", "ciento", "doscientos", "trescientos", "cuatrocientos", "quinientos", "seiscientos", "setecientos", "ochocientos", "novecientos"];
  const underThousand = (n: number): string => {
    if (n === 0) return "";
    if (n === 100) return "cien";
    if (n < 30) return units[n];
    if (n < 100) return `${tens[Math.floor(n / 10)]}${n % 10 ? ` y ${units[n % 10]}` : ""}`;
    return `${hundreds[Math.floor(n / 100)]}${n % 100 ? ` ${underThousand(n % 100)}` : ""}`;
  };
  const whole = Math.floor(Math.abs(value));
  const millions = Math.floor(whole / 1_000_000);
  const thousands = Math.floor((whole % 1_000_000) / 1000);
  const remainder = whole % 1000;
  const parts = [
    millions ? `${millions === 1 ? "un millón" : `${underThousand(millions)} millones`}` : "",
    thousands ? `${thousands === 1 ? "mil" : `${underThousand(thousands)} mil`}` : "",
    underThousand(remainder),
  ].filter(Boolean);
  return (parts.join(" ") || "cero").toUpperCase();
};

function amountInWords(value: number): string {
  const rounded = Math.round((Number(value) + Number.EPSILON) * 100);
  const whole = Math.floor(Math.abs(rounded) / 100);
  const cents = Math.abs(rounded) % 100;
  return `${numberWords(whole)} LEMPIRAS CON ${String(cents).padStart(2, "0")}/100`;
}

function ticketDateTime(value: string): { date: string; time: string } {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return { date: formatDate(value), time: "" };
  const opts: Intl.DateTimeFormatOptions = { timeZone: "America/Tegucigalpa" };
  return {
    date: new Intl.DateTimeFormat("es-HN", { ...opts, day: "2-digit", month: "2-digit", year: "numeric" }).format(date),
    time: new Intl.DateTimeFormat("es-HN", { ...opts, hour: "numeric", minute: "2-digit", hour12: true }).format(date).toUpperCase(),
  };
}

/** Fila de totales: etiqueta a la derecha y monto en su columna, como la factura anterior del negocio. */
function TotalRow({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`flex justify-end gap-3 ${strong ? "text-[12px] font-bold" : ""}`}>
      <span className="text-right">{label}</span>
      <span className="w-[24mm] shrink-0 text-right tabular-nums">{value}</span>
    </div>
  );
}

export function SaleTicketPage() {
  const { id } = useParams<{ id: string }>();
  const location = useLocation();
  const { token, organization } = useAuth();
  const sym = organization?.currencySymbol ?? "L";
  const [sale, setSale] = useState<Sale | null>(null);
  const [ticket, setTicket] = useState<TicketCfg>({});
  const [sar, setSar] = useState<SarCfg>({});
  const [company, setCompany] = useState<OrganizationFull | null>(null);
  /** Empresa y ajustes (encabezado, SAR) ya respondieron: sin esto el ticket saldría sin encabezado. */
  const [metaLoaded, setMetaLoaded] = useState(0);
  const ready = Boolean(sale) && metaLoaded >= 2;

  useEffect(() => {
    if (!token || !id) return;
    apiFetch<Sale>(`/api/sales/${id}`, { token }).then(setSale).catch(() => setSale(null));
  }, [token, id]);

  useEffect(() => {
    if (!token) return;
    apiFetch<OrganizationFull>("/api/organizations/current", { token })
      .then(setCompany)
      .catch(() => setCompany(null))
      .finally(() => setMetaLoaded((n) => n + 1));
    apiFetch<{ invoice: { ticket?: TicketCfg; sar?: SarCfg } }>("/api/settings", { token })
      .then((s) => {
        setTicket(s.invoice?.ticket ?? {});
        setSar(s.invoice?.sar ?? {});
      })
      .catch(() => {
        setTicket({});
        setSar({});
      })
      .finally(() => setMetaLoaded((n) => n + 1));
  }, [token]);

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
    if (!ready) return;
    const params = new URLSearchParams(location.search);
    if (params.get("print") !== "1") return;
    const embed = params.get("embed") === "1";

    let cancelled = false;
    const outer = window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        if (cancelled) return;
        if (embed && window.parent !== window) {
          window.addEventListener(
            "afterprint",
            () => {
              try {
                window.parent.postMessage({ type: PF_TICKET_PRINT_DONE }, window.location.origin);
              } catch {
                /* */
              }
            },
            { once: true },
          );
        }
        if (getDesktop()) void desktopPrintUrl(location.pathname, "ticket").then((ok) => !ok && window.print());
        else window.print();
        params.delete("print");
        const qs = params.toString();
        const path = qs ? `${location.pathname}?${qs}` : location.pathname;
        window.history.replaceState(null, "", path);
      });
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(outer);
    };
  }, [ready, location.pathname, location.search]);

  function printTicket() {
    if (getDesktop()) void desktopPrintUrl(location.pathname, "ticket").then((ok) => !ok && window.print());
    else window.print();
  }

  const isEmbed = new URLSearchParams(location.search).get("embed") === "1";
  const lineGroups = sale?.lines.reduce((groups, line) => {
    const rate = Number(line.taxPercent) || 0;
    const gross = Number(line.lineTotal) || 0;
    const tax = rate > 0 ? gross * rate / (100 + rate) : 0;
    const key = String(rate);
    groups[key] = { base: (groups[key]?.base ?? 0) + gross - tax, tax: (groups[key]?.tax ?? 0) + tax };
    return groups;
  }, {} as Record<string, { base: number; tax: number }>);
  const address = [company?.address, company?.city, company?.department].filter(Boolean).join(", ");
  const rateGroup = (rate: string) => lineGroups?.[rate] ?? { base: 0, tax: 0 };
  const plain = (n: number) => (Number(n) || 0).toLocaleString("es-HN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const cai = sar.cai?.trim();
  const rangeStart = sar.rangeStartLabel?.trim();
  const rangeEnd = sar.rangeEndLabel?.trim();
  const exemptLabels = sar.exemptBuyerLabels ?? ["N. ORDEN DE COMPRA EXENTA:", "N. CONST. REGISTRO EXONERADO:", "N. REGISTRO SAG:"];
  const saleDateTime = sale ? ticketDateTime(sale.saleDate) : null;
  const rangeValidUntilLabel = formatCalendarDate(sar.rangeValidUntil ?? "");

  if (!sale) {
    return (
      <div className="space-y-4 pf-safe-page">
        <p className="rounded-2xl border border-white/50 bg-white/70 px-4 py-6 text-center font-medium text-pf-muted">
          Cargando ticket…
        </p>
        {!isEmbed && (
          <Link
            to="/ventas"
            className="inline-flex min-h-[48px] w-full items-center justify-center rounded-2xl border border-[color:var(--pf-primary-mid)] bg-pf-primary-soft text-sm font-semibold text-pf-primary-hover shadow-md sm:w-auto sm:px-4 touch-manipulation"
          >
            Volver
          </Link>
        )}
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-md space-y-4 pf-safe-page print:max-w-none print:pb-0">
      {!isEmbed && (
        <div className="flex flex-col gap-2 print:hidden sm:flex-row sm:flex-wrap">
          <Button type="button" className="min-h-[48px] w-full shadow-md sm:min-h-11 sm:w-auto" onClick={printTicket}>
            Imprimir
          </Button>
          <Link to={`/ventas/${sale.id}/comprobante`} className="block w-full sm:w-auto">
            <Button variant="secondary" type="button" className="min-h-[48px] w-full sm:min-h-11 sm:w-auto">
              Comprobante (carta)
            </Button>
          </Link>
          <Link to="/ventas" className="block w-full sm:w-auto">
            <Button variant="secondary" type="button" className="min-h-[48px] w-full sm:min-h-11 sm:w-auto">
              Lista de ventas
            </Button>
          </Link>
          <Link to="/venta" className="block w-full sm:w-auto">
            <Button variant="ghost" type="button" className="min-h-[48px] w-full sm:min-h-11 sm:w-auto">
              Nueva venta
            </Button>
          </Link>
        </div>
      )}

      {/* Ticket térmico al estilo de la factura que ya usaba el negocio: letra normal (cabe más por
          línea), totales alineados a la derecha y el desglose completo del SAR. El ancho de impresión
          lo fija index.css (68 mm, dentro de lo que imprime un rollo de 80 mm). */}
      <Card className="pf-thermal-ticket mx-auto w-full max-w-[320px] border-pf-border bg-white px-5 py-6 text-[11px] leading-[1.3] text-black shadow-lg print:max-w-none print:border-0 print:px-0 print:py-0 print:shadow-none" id="ticket">
        <div className="text-center">
          {company?.logoUrl ? <img src={company.logoUrl} alt="" className="mx-auto mb-1 max-h-[22mm] max-w-[45mm] object-contain grayscale" /> : null}
          <h1 className="text-[15px] font-bold uppercase leading-tight text-black">{company?.name ?? organization?.name ?? "MultiPOS"}</h1>
          {company?.slogan ? <p className="uppercase">{company.slogan}</p> : null}
          {ticket.headerLine ? <p className="whitespace-pre-line">{ticket.headerLine}</p> : null}
          {company?.taxId ? <p>{company.taxIdType ?? "RTN"}: {company.taxId}</p> : null}
          {company?.phone ? <p>TEL: {company.phone}</p> : null}
          {address ? <p className="uppercase">{address}</p> : null}
          {company?.email ? <p>{company.email}</p> : null}
        </div>
        <div className="mt-2 flex items-start justify-between gap-2 font-bold">
          <div>
            <p>FACTURA</p>
            <p>{sale.invoiceNumber ?? sale.id.slice(0, 8)}</p>
          </div>
          <div className="text-right">
            <p>FECHA</p>
            <p>{saleDateTime?.date} {saleDateTime?.time}</p>
          </div>
        </div>
        <p className="mt-2 text-center font-bold uppercase">CLIENTE: {sale.customer?.name ?? "Consumidor final"}</p>
        <div className="mt-1 uppercase">
          {sale.customer?.taxId?.trim() ? <p>RTN: {sale.customer.taxId.trim()}</p> : null}
          {sale.user ? <p>CAJERO: {sale.user.displayName || sale.user.username}</p> : null}
          {sale.sellerName ? <p>VENDEDOR: {sale.sellerName}</p> : null}
          <p>TÉRMINOS: {sale.terms}</p>
          <p>ESTADO: {sale.total - sale.paid <= 0.005 ? "PAGADA" : "PENDIENTE"}</p>
        </div>
        <table className="mt-2 w-full">
          <thead>
            <tr className="border-y border-black text-left">
              <th className="py-0.5 pr-1 font-bold">CANTIDAD / PRECIO / DESCRIPCIÓN</th>
              <th className="py-0.5 text-right font-bold">TOTAL</th>
            </tr>
          </thead>
          <tbody>
            {sale.lines.map((l) => (
              <tr key={l.id} className="align-bottom">
                <td className="py-0.5 pr-1 uppercase">{l.qty} X {plain(l.unitPrice)} {l.product.name}</td>
                <td className="whitespace-nowrap py-0.5 text-right">{plain(l.lineTotal)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="mt-1 border-t border-black pt-1">
          <TotalRow label="DESCUENTOS Y REBAJAS" value={formatMoney(sym, sale.discount ?? 0)} />
          <TotalRow label="SUBTOTAL" value={formatMoney(sym, sale.subtotal)} />
          {ticket.showTaxBreakdown !== false ? (
            <>
              <TotalRow label="IMPORTE EXENTO" value={formatMoney(sym, rateGroup("0").base)} />
              <TotalRow label="IMPORTE EXONERADO" value={formatMoney(sym, 0)} />
              <TotalRow label="IMPORTE GRAVADO 15%" value={formatMoney(sym, rateGroup("15").base)} />
              <TotalRow label="IMPORTE GRAVADO 18%" value={formatMoney(sym, rateGroup("18").base)} />
              <TotalRow label="ISV 15%" value={formatMoney(sym, rateGroup("15").tax)} />
              <TotalRow label="ISV 18%" value={formatMoney(sym, rateGroup("18").tax)} />
            </>
          ) : null}
          <TotalRow label="TOTAL A PAGAR" value={formatMoney(sym, sale.total)} strong />
          <p className="pt-1 text-center uppercase">{amountInWords(sale.total)}</p>
          <TotalRow label={sale.terms === "CREDITO" ? "ABONADO" : "PAGADO"} value={formatMoney(sym, sale.paid)} />
          {sale.total - sale.paid > 0.005 ? <TotalRow label="SALDO" value={formatMoney(sym, sale.total - sale.paid)} strong /> : null}
        </div>
        {exemptLabels.length ? (
          <div className="mt-3 text-center">
            {exemptLabels.map((label) => (
              <p key={label}>{label}</p>
            ))}
          </div>
        ) : null}
        {cai || rangeStart || rangeEnd || rangeValidUntilLabel || sar.footerSar ? (
          <p className="mt-2 whitespace-pre-line text-center text-[10px] leading-snug">
            {cai ? `CAI: ${cai}\n` : ""}
            {rangeStart && rangeEnd ? `RANGO AUTORIZADO:\n${rangeStart} AL ${rangeEnd}\n` : ""}
            {rangeStart && !rangeEnd ? `NÚMERO INICIAL AUTORIZADO: ${rangeStart}\n` : ""}
            {rangeEnd && !rangeStart ? `NÚMERO FINAL AUTORIZADO: ${rangeEnd}\n` : ""}
            {rangeValidUntilLabel ? `FECHA LÍMITE DE EMISIÓN: ${rangeValidUntilLabel}\n` : ""}
            {sar.footerSar?.trim() ?? ""}
          </p>
        ) : null}
        <p className="mt-2 text-center">ORIGINAL: CLIENTE / COPIA: EMISOR</p>
        <p className="mt-2 whitespace-pre-line text-center">{ticket.footerLine ?? "Gracias por su compra"}</p>
      </Card>
    </div>
  );
}
