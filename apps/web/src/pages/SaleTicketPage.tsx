import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { apiFetch } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { Button, Card } from "../components/ui";
import { formatDate, formatMoney } from "../lib/format";
import { PF_TICKET_PRINT_DONE } from "../lib/ticketPrint";
import { desktopPrintUrl, getDesktop, markPrintReady } from "../lib/desktop";
import { formatCalendarDate } from "../lib/dateOnly";
import { isCreditSaleTerm } from "../lib/saleTerms";
import { DEFAULT_TICKET_SETTINGS, parseTicketSettings, type TicketSettings } from "../lib/ticketSettings";
import type { Sale } from "../types";
import type { OrganizationFull } from "./CompanyInfoPage";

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
  // Delante de "lempiras" se dice "un" y "veintiún", no "uno" ni "veintiuno".
  const words = numberWords(whole).replace(/VEINTIUNO$/, "VEINTIÚN").replace(/UNO$/, "UN");
  return `${words} LEMPIRAS CON ${String(cents).padStart(2, "0")}/100`;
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
  const navigate = useNavigate();
  const { token, organization } = useAuth();
  const sym = organization?.currencySymbol ?? "L";
  const [sale, setSale] = useState<Sale | null>(null);
  const [ticket, setTicket] = useState<TicketSettings>(DEFAULT_TICKET_SETTINGS);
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
    apiFetch<{ invoice: { ticket?: unknown; sar?: SarCfg } }>("/api/settings", { token })
      .then((s) => {
        setTicket(parseTicketSettings(s.invoice?.ticket));
        setSar(s.invoice?.sar ?? {});
      })
      .catch(() => {
        setTicket(DEFAULT_TICKET_SETTINGS);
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

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && t.closest("input, textarea, select")) return;
      if (e.key === "F8" || e.key === "p" || e.key === "P") {
        e.preventDefault();
        printTicket();
      } else if (e.key === "Escape" || e.key === "n" || e.key === "N") {
        e.preventDefault();
        navigate("/venta");
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [location.pathname, navigate]);

  const isEmbed = new URLSearchParams(location.search).get("embed") === "1";
  const navState = (location.state ?? null) as { cashReceived?: number; cashChange?: number } | null;
  const cashReceived = typeof navState?.cashReceived === "number" ? navState.cashReceived : null;
  const cashChange = typeof navState?.cashChange === "number" ? navState.cashChange : null;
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
  const plain = (n: number, decimals = 2) =>
    (Number(n) || 0).toLocaleString("es-HN", { minimumFractionDigits: decimals, maximumFractionDigits: Math.max(decimals, 3) });
  /** Lo rebajado en la línea (precio de lista por cantidad menos lo cobrado), con ISV incluido. */
  const lineDiscountOf = (l: { qty: number; unitPrice: number; lineTotal: number }) =>
    Math.max(0, (Number(l.unitPrice) || 0) * (Number(l.qty) || 0) - (Number(l.lineTotal) || 0));
  const discountTotal = sale?.lines.reduce((acc, l) => acc + lineDiscountOf(l), 0) ?? 0;
  const pending = sale ? Math.max(0, sale.total - sale.paid) : 0;
  const creditSale = sale ? isCreditSaleTerm(sale.terms) : false;
  const plainStyle = ticket.receiptStyle === "plain";
  const copies = Array.from({ length: ticket.copies }, (_, i) => i);
  // Una devolución es un documento interno: no lleva datos fiscales (CAI, rango autorizado).
  const isReturn = sale?.status === "DEVOLUCION";
  const cai = isReturn ? "" : sar.cai?.trim();
  const rangeStart = isReturn ? "" : sar.rangeStartLabel?.trim();
  const rangeEnd = isReturn ? "" : sar.rangeEndLabel?.trim();
  const exemptLabels = sar.exemptBuyerLabels ?? ["N. ORDEN DE COMPRA EXENTA:", "N. CONST. REGISTRO EXONERADO:", "N. REGISTRO SAG:"];
  const saleDateTime = sale ? ticketDateTime(sale.saleDate) : null;
  const rangeValidUntilLabel = isReturn ? "" : formatCalendarDate(sar.rangeValidUntil ?? "");
  const footerSar = isReturn ? "" : (sar.footerSar ?? "");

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
    <div className="mx-auto max-w-2xl space-y-5 pf-safe-page print:max-w-none print:pb-0">
      {!isEmbed && (
        <div className="flex flex-col gap-2 print:hidden sm:flex-row sm:flex-wrap sm:items-center sm:justify-center">
          <Link to="/venta" className="block w-full sm:w-auto">
            <Button variant="primary" type="button" autoFocus className="min-h-[48px] w-full sm:min-h-11 sm:w-auto">
              Nueva venta
            </Button>
          </Link>
          <Button variant="secondary" type="button" className="min-h-[48px] w-full sm:min-h-11 sm:w-auto" onClick={printTicket}>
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
        </div>
      )}

      {/* Ticket térmico con los mismos datos y el mismo orden que la factura que el negocio ya
          usaba en su sistema anterior; Configuración > Factura y ticket decide qué partes salen.
          El ancho de impresión lo fija index.css (68 mm, dentro de lo que imprime un rollo de 80 mm).
          Con varias copias, cada una va en su propia página (la térmica corta entre una y otra) y
          todas miden lo mismo: la app de escritorio mide la primera (#ticket) para el largo del papel. */}
      <div className="pf-ticket-copies">
      {copies.map((copy) => (
      <Card
        key={copy}
        className={`pf-thermal-ticket mx-auto w-full max-w-[320px] border-pf-border bg-white px-5 py-6 leading-[1.3] text-black shadow-lg print:max-w-none print:border-0 print:px-0 print:py-0 print:shadow-none ${
          plainStyle ? "pf-ticket-plain font-mono text-[10.5px]" : "text-[11px]"
        } ${copy > 0 ? "pf-ticket-copy-extra hidden print:block" : ""}`}
        id={copy === 0 ? "ticket" : undefined}
      >
        <div className="text-center uppercase">
          {!plainStyle && company?.logoUrl ? <img src={company.logoUrl} alt="" className="mx-auto mb-1 max-h-[22mm] max-w-[45mm] object-contain grayscale" /> : null}
          <h1 className={`${plainStyle ? "text-[12px]" : "text-[14px]"} font-bold leading-tight text-black`}>{company?.name ?? organization?.name ?? "MultiPOS"}</h1>
          {company?.slogan ? <p>{company.slogan}</p> : null}
          {address ? <p>{address}</p> : null}
          {company?.email ? <p>{company.email}</p> : null}
          {company?.phone ? <p>TEL {company.phone}</p> : null}
          {company?.taxId ? <p>{company.taxIdType ?? "RTN"} {company.taxId}</p> : null}
          {ticket.headerLine.trim() ? <p className="mt-1 whitespace-pre-line">{ticket.headerLine}</p> : null}
        </div>

        <div className="mt-3 text-center font-bold uppercase">
          {copies.length > 1 ? <p>{copy === 0 ? "ORIGINAL" : "COPIA"}</p> : null}
          {isReturn ? (
            <>
              <p>DEVOLUCIÓN</p>
              <p>DE LA FACTURA {sale.returnOf?.invoiceNumber ?? "—"}</p>
              <p className="font-normal normal-case">Comprobante interno, no es factura</p>
            </>
          ) : (
            <>
              <p>{ticket.title.trim() || "FACTURA"}</p>
              <p>{sale.invoiceNumber ?? sale.id.slice(0, 8)}</p>
            </>
          )}
        </div>
        <div className="mt-2 flex justify-between gap-2">
          <span>FECHA: {saleDateTime?.date}</span>
          {ticket.showTermsTimeStatus ? <span>HORA: {saleDateTime?.time}</span> : null}
        </div>

        {ticket.showPeople ? (
          <div className="mt-1 border-y border-dashed border-black py-1.5 text-center uppercase">
            <p className="font-bold">{sale.customer?.name ?? "Consumidor final"}</p>
            {sale.customer?.taxId?.trim() ? <p>RTN: {sale.customer.taxId.trim()}</p> : null}
          </div>
        ) : (
          <div className="mt-1 border-t border-dashed border-black" />
        )}

        {ticket.showPeople || ticket.showTermsTimeStatus ? (
          <div className="mt-2 uppercase">
            {ticket.showPeople && sale.sellerName ? <p>VENDEDOR: {sale.sellerName}</p> : null}
            {ticket.showPeople && sale.user ? <p>CAJERO: {sale.user.displayName || sale.user.username}</p> : null}
            {ticket.showTermsTimeStatus ? (
              <>
                <p>TÉRMINOS: {sale.terms}</p>
                <p>ESTADO: {pending > 0.005 ? "PENDIENTE" : "PAGADA"}</p>
              </>
            ) : null}
          </div>
        ) : null}

        <div className="mt-2 flex justify-between gap-2 border-b-[3px] border-double border-black pb-0.5">
          <span>CANT/PRECIO/DESCRIPCIÓN</span>
          <span>TOTAL</span>
        </div>
        <div className="py-1">
          {sale.lines.map((l) => {
            const lineDiscount = lineDiscountOf(l);
            return (
              <div key={l.id} className="py-0.5">
                <div className="flex justify-between gap-2">
                  <span className="min-w-0 uppercase [overflow-wrap:anywhere]">
                    {plain(l.qty, 0)} X {plain(l.unitPrice)} {ticket.showProductCode && l.product.sku ? `${l.product.sku} ` : ""}
                    {l.product.name}
                  </span>
                  <span className="shrink-0 tabular-nums">{plain(l.lineTotal)}</span>
                </div>
                {ticket.showDiscounts && lineDiscount > 0.005 ? <TotalRow label="DESC. Y REBAJA" value={plain(lineDiscount)} /> : null}
              </div>
            );
          })}
        </div>

        <div className="border-t-[3px] border-double border-black pt-1">
          {ticket.showDiscounts ? <TotalRow label="DESCUENTOS Y REBAJAS" value={formatMoney(sym, discountTotal)} /> : null}
          <TotalRow label="SUBTOTAL" value={formatMoney(sym, sale.subtotal)} />
          {ticket.showTaxBreakdown ? (
            <>
              <TotalRow label="IMPORTE EXENTO" value={formatMoney(sym, sale.taxExempt ? 0 : rateGroup("0").base)} />
              <TotalRow label="IMPORTE EXONERADO" value={formatMoney(sym, sale.taxExempt ? sale.subtotal : 0)} />
              <TotalRow label="IMPORTE GRAVADO 15%" value={formatMoney(sym, sale.taxExempt ? 0 : rateGroup("15").base)} />
              <TotalRow label="IMPORTE GRAVADO 18%" value={formatMoney(sym, sale.taxExempt ? 0 : rateGroup("18").base)} />
              <TotalRow label="ISV 15%" value={formatMoney(sym, sale.taxExempt ? 0 : rateGroup("15").tax)} />
              <TotalRow label="ISV 18%" value={formatMoney(sym, sale.taxExempt ? 0 : rateGroup("18").tax)} />
            </>
          ) : (
            <TotalRow label="ISV" value={formatMoney(sym, sale.tax)} />
          )}
          <div className="mt-1 border-t border-dashed border-black pt-1">
            <TotalRow label="T O T A L" value={formatMoney(sym, sale.total)} strong />
          </div>
        </div>
        {ticket.showAmountInWords ? <p className="mt-2 text-center uppercase">{amountInWords(sale.total)}</p> : null}

        <div className="mt-2">
          {sale.terms === "TRANSFERENCIA" ? (
            <>
              <TotalRow label="TRANSFERENCIA" value={formatMoney(sym, sale.paid)} />
              {sale.paymentReference ? <p className="text-center">TRANSFERENCIA No. {sale.paymentReference}</p> : null}
            </>
          ) : sale.terms === "TARJETA" ? (
            <TotalRow label="TARJETA" value={formatMoney(sym, sale.paid)} />
          ) : sale.terms === "DEPOSITO" ? (
            <TotalRow label="DEPÓSITO" value={formatMoney(sym, sale.paid)} />
          ) : sale.terms === "CHEQUE" ? (
            <TotalRow label="CHEQUE" value={formatMoney(sym, sale.paid)} />
          ) : (sale.amountTendered != null && sale.amountTendered > 0) || cashReceived !== null ? (
            <>
              <TotalRow label="EFECTIVO" value={formatMoney(sym, sale.amountTendered ?? cashReceived ?? sale.paid)} />
              <TotalRow
                label="CAMBIO"
                value={formatMoney(
                  sym,
                  sale.amountTendered != null && sale.amountTendered > 0
                    ? Math.max(0, sale.amountTendered - sale.total)
                    : (cashChange ?? Math.max(0, (cashReceived ?? sale.total) - sale.total)),
                )}
              />
            </>
          ) : pending > 0.005 ? (
            <TotalRow label="ABONADO" value={formatMoney(sym, sale.paid)} />
          ) : (
            <TotalRow label="EFECTIVO" value={formatMoney(sym, sale.paid)} />
          )}
        </div>
        {pending > 0.005 ? <p className="mt-2 text-center font-bold">PENDIENTE {formatMoney(sym, pending)}</p> : null}
        {ticket.showDiscounts && discountTotal > 0.005 ? <p className="mt-2 text-center">USTED AHORRÓ: {formatMoney(sym, discountTotal)}</p> : null}
        {creditSale && ticket.creditNote.trim() ? <p className="mt-2 whitespace-pre-line text-center">{ticket.creditNote}</p> : null}

        {ticket.showSarFormat ? (
          <>
            {exemptLabels.length || sale.taxExempt ? (
              <div className="mt-3 text-center">
                <p>DATOS DEL ADQUIRIENTE EXONERADO</p>
                {[
                  { label: exemptLabels[0] ?? "N. ORDEN DE COMPRA EXENTA:", value: sale.exemptOrderNumber },
                  { label: exemptLabels[1] ?? "N. CONST. REGISTRO EXONERADO:", value: sale.exemptConstancyNumber },
                  { label: exemptLabels[2] ?? "N. REGISTRO SAG:", value: sale.exemptSagNumber },
                ].map((row) => (
                  <p key={row.label}>
                    {row.label}
                    {row.value ? ` ${row.value}` : ""}
                  </p>
                ))}
              </div>
            ) : null}
            {cai ? <p className="mt-3 text-center [overflow-wrap:anywhere]">CAI: {cai}</p> : null}
            <p className="mt-2 text-center">ORIGINAL: CLIENTE / COPIA: EMISOR</p>
            {rangeStart || rangeEnd || rangeValidUntilLabel || footerSar ? (
              <p className="whitespace-pre-line text-center leading-snug">
                {rangeStart && rangeEnd ? `RANGO AUTORIZADO:\n${rangeStart} AL ${rangeEnd}\n` : ""}
                {rangeStart && !rangeEnd ? `NÚMERO INICIAL AUTORIZADO: ${rangeStart}\n` : ""}
                {rangeEnd && !rangeStart ? `NÚMERO FINAL AUTORIZADO: ${rangeEnd}\n` : ""}
                {rangeValidUntilLabel ? `FECHA LÍMITE DE EMISIÓN: ${rangeValidUntilLabel}\n` : ""}
                {footerSar.trim()}
              </p>
            ) : null}
          </>
        ) : null}
        {ticket.footerLine.trim() ? <p className="mt-1 whitespace-pre-line text-center uppercase">{ticket.footerLine}</p> : null}
      </Card>
      ))}
      </div>
    </div>
  );
}
