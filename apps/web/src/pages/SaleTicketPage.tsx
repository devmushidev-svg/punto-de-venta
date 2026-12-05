import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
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

export function SaleTicketPage() {
  const { id } = useParams<{ id: string }>();
  const location = useLocation();
  const navigate = useNavigate();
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

      <Card className="pf-thermal-ticket mx-auto w-full max-w-[320px] border-pf-border bg-white px-5 py-6 font-mono text-[11px] leading-[1.35] text-black shadow-lg print:max-w-none print:border-0 print:px-0 print:py-0 print:shadow-none" id="ticket">
        <div className="text-center pb-3 mb-3 border-b border-dashed border-gray-400">
          <h1 className="text-base font-semibold text-black">{company?.name ?? organization?.name ?? "MultiPOS"}</h1>
          {company?.slogan ? <p>{company.slogan}</p> : null}
          {ticket.headerLine ? <p className="mt-1 whitespace-pre-line">{ticket.headerLine}</p> : null}
          {address ? <p>{address}</p> : null}
          {company?.email ? <p>{company.email}</p> : null}
          {company?.phone ? <p>TEL. {company.phone}</p> : null}
          {company?.taxId ? <p>{company.taxIdType ?? "RTN"} {company.taxId}</p> : null}
          <p className="mt-3 font-semibold tracking-[0.18em]">FACTURA</p>
          <p className="text-xs font-semibold">{sale.invoiceNumber ?? sale.id.slice(0, 8)}</p>
          <div className="mt-2 flex justify-between gap-2"><span>FECHA: {saleDateTime?.date}</span><span>HORA: {saleDateTime?.time}</span></div>
          <p className="mt-2 font-semibold">{sale.customer ? "CLIENTE" : "CONSUMIDOR FINAL"}</p>
        </div>
        <div className="space-y-0.5 mb-3">
          <p>CLIENTE: {sale.customer?.name ?? "Consumidor final"}</p>
          {sale.customer?.taxId?.trim() && <p>RTN: {sale.customer.taxId.trim()}</p>}
          {sale.sellerName ? <p>VENDEDOR: {sale.sellerName}</p> : null}
          <p>TÉRMINOS: {sale.terms}</p>
          <p>ESTADO: {sale.total - sale.paid <= 0 ? "PAGADA" : "PENDIENTE"}</p>
        </div>
        <table className="w-full text-[10px] mb-3">
          <thead>
            <tr className="text-left border-y border-dashed border-gray-400">
              <th className="py-1 pr-1">CANT/PRECIO/DESCRIPCIÓN</th>
              <th className="py-1 text-right">TOTAL</th>
            </tr>
          </thead>
          <tbody>
            {sale.lines.map((l) => (
              <tr key={l.id} className="border-b border-dashed border-gray-300 align-top">
                <td className="py-1 pr-1">{l.qty} × {formatMoney(sym, l.unitPrice)} {l.product.name}</td>
                <td className="py-1 text-right whitespace-nowrap">{formatMoney(sym, l.lineTotal)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="space-y-1 border-t border-dashed border-gray-400 pt-2">
          {sale.discount ? <div className="flex justify-between"><span>DESCUENTOS Y REBAJAS</span><span>{formatMoney(sym, sale.discount)}</span></div> : null}
          <div className="flex justify-between"><span>SUBTOTAL</span><span>{formatMoney(sym, sale.subtotal)}</span></div>
          {ticket.showTaxBreakdown !== false ? Object.entries(lineGroups ?? {}).sort(([a],[b]) => Number(a)-Number(b)).map(([rate, values]) => Number(rate) === 0 ? (
            <div className="flex justify-between" key={rate}><span>IMPORTE EXENTO</span><span>{formatMoney(sym, values.base)}</span></div>
          ) : <div key={rate}>
            <div className="flex justify-between"><span>IMPORTE GRAVADO {rate}%</span><span>{formatMoney(sym, values.base)}</span></div>
            <div className="flex justify-between"><span>ISV {rate}%</span><span>{formatMoney(sym, values.tax)}</span></div>
          </div>) : null}
          <div className="flex justify-between border-t border-dashed border-gray-400 pt-2 text-sm font-semibold">
            <span>TOTAL</span>
            <span>{formatMoney(sym, sale.total)}</span>
          </div>
          <p className="pt-1 text-center">{amountInWords(sale.total)}</p>
          <div className="flex justify-between"><span>{sale.terms === "CREDITO" ? "ABONADO" : "PAGADO"}</span>
            <span>{formatMoney(sym, sale.paid)}</span>
          </div>
          {cashReceived !== null ? (
            <>
              <div className="flex justify-between">
                <span>RECIBIDO</span>
                <span>{formatMoney(sym, cashReceived)}</span>
              </div>
              <div className="flex justify-between font-semibold">
                <span>CAMBIO</span>
                <span>{formatMoney(sym, cashChange ?? Math.max(0, cashReceived - sale.total))}</span>
              </div>
            </>
          ) : null}
          {sale.total - sale.paid > 0 ? <div className="flex justify-between font-semibold"><span>SALDO</span><span>{formatMoney(sym, sale.total - sale.paid)}</span></div> : null}
        </div>
        {exemptLabels.length ? <div className="mt-4 space-y-0.5">DATOS DEL ADQUIRENTE EXONERADO{exemptLabels.map((label) => <p key={label}>{label}</p>)}</div> : null}
        <p className="text-center mt-5 whitespace-pre-line">
          {ticket.footerLine ?? "Gracias por su compra"}
        </p>
        {cai || rangeStart || rangeEnd || rangeValidUntilLabel || sar.footerSar ? (
          <p className="text-center text-[9px] mt-3 whitespace-pre-line leading-snug px-1">
            {cai ? `CAI: ${cai}\n` : ""}
            {rangeStart && rangeEnd ? `RANGO AUTORIZADO:\n${rangeStart} AL ${rangeEnd}\n` : ""}
            {rangeStart && !rangeEnd ? `NÚMERO INICIAL AUTORIZADO: ${rangeStart}\n` : ""}
            {rangeEnd && !rangeStart ? `NÚMERO FINAL AUTORIZADO: ${rangeEnd}\n` : ""}
            {rangeValidUntilLabel ? `FECHA LÍMITE DE EMISIÓN: ${rangeValidUntilLabel}\n` : ""}
            {sar.footerSar?.trim() ?? ""}
          </p>
        ) : null}
      </Card>
    </div>
  );
}
