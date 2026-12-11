import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Customer, Organization, Product, Sale, SaleLine, User } from "@prisma/client";
import PDFDocument from "pdfkit";
import { saleTermsLabel } from "./saleTerms.js";

export type SaleComprobanteModel = Sale & {
  customer: Customer | null;
  user: Pick<User, "displayName"> | null;
  lines: (SaleLine & { product: Product })[];
  /** En una devolución: número de la factura original. */
  returnOfInvoiceNumber?: string | null;
};

export type ComprobantePaperFormat = "letter" | "half_letter" | "preprinted";

type ComprobanteCfg = { title?: string; showSku?: boolean; paperFormat?: ComprobantePaperFormat };
type TicketCfg = { headerLine?: string; footerLine?: string; showTaxBreakdown?: boolean };
type SarCfg = {
  footerSar?: string;
  cai?: string;
  rangeStartLabel?: string;
  rangeEndLabel?: string;
  rangeValidUntil?: string;
};

export function normalizeComprobantePaperFormat(v: unknown): ComprobantePaperFormat {
  if (v === "half_letter" || v === "preprinted") return v;
  return "letter";
}

function parseInvoice(invoice: Record<string, unknown>): { comp: ComprobanteCfg; ticket: TicketCfg; sar: SarCfg } {
  const ticket = (invoice.ticket as TicketCfg) ?? {};
  const sar = invoice.sar && typeof invoice.sar === "object" ? (invoice.sar as SarCfg) : {};
  const c = invoice.comprobante;
  const comp: ComprobanteCfg = {};
  if (c && typeof c === "object") {
    const o = c as Record<string, unknown>;
    if (typeof o.title === "string") comp.title = o.title;
    if (typeof o.showSku === "boolean") comp.showSku = o.showSku;
    if (typeof o.paperFormat === "string") comp.paperFormat = normalizeComprobantePaperFormat(o.paperFormat);
  }
  return { comp, ticket, sar };
}

export type SarTaxGroups = {
  "0": { base: number; tax: number };
  "15": { base: number; tax: number };
  "18": { base: number; tax: number };
};

/** Desglose fiscal SAR (igual que el ticket y la vista carta): base e ISV por tasa; lineTotal incluye ISV. */
export function computeSarTaxGroups(lines: { taxPercent: number; lineTotal: number }[]): SarTaxGroups {
  const acc: SarTaxGroups = {
    "0": { base: 0, tax: 0 },
    "15": { base: 0, tax: 0 },
    "18": { base: 0, tax: 0 },
  };
  for (const line of lines) {
    const rate = Number(line.taxPercent) || 0;
    const gross = Number(line.lineTotal) || 0;
    const tax = rate > 0 ? (gross * rate) / (100 + rate) : 0;
    const key: keyof SarTaxGroups = rate === 0 ? "0" : rate === 18 ? "18" : "15";
    acc[key].base += gross - tax;
    acc[key].tax += tax;
  }
  return acc;
}

export type PaymentRow = { label: string; amount: number };

/**
 * Cómo se pagó, igual que en el ticket: transferencia (con su número), tarjeta,
 * o efectivo recibido y cambio. Si no se guardó lo recibido, solo lo pagado.
 */
export function salePaymentRows(
  sale: Pick<Sale, "terms" | "total" | "paid" | "paymentReference" | "amountTendered">,
): { rows: PaymentRow[]; reference: string | null } {
  if (sale.terms === "TRANSFERENCIA") {
    return { rows: [{ label: "Transferencia", amount: sale.paid }], reference: sale.paymentReference?.trim() || null };
  }
  if (sale.terms === "TARJETA") return { rows: [{ label: "Tarjeta", amount: sale.paid }], reference: null };
  if (sale.terms === "DEPOSITO") return { rows: [{ label: "Depósito", amount: sale.paid }], reference: null };
  if (sale.terms === "CHEQUE") return { rows: [{ label: "Cheque", amount: sale.paid }], reference: null };
  if (sale.amountTendered != null && sale.amountTendered > 0) {
    return {
      rows: [
        { label: "Efectivo", amount: sale.amountTendered },
        { label: "Cambio", amount: Math.max(0, sale.amountTendered - sale.total) },
      ],
      reference: null,
    };
  }
  return { rows: [{ label: "Pagado", amount: sale.paid }], reference: null };
}

function money(sym: string, n: number): string {
  return `${sym} ${n.toFixed(2)}`;
}

function fmtDate(d: Date): string {
  return d.toLocaleDateString("es-HN", { day: "2-digit", month: "short", year: "numeric" });
}

/** Formatea una fecha calendario YYYY-MM-DD sin desfase horario UTC. */
function fmtCalendarDate(raw: string | undefined): string {
  const s = (raw ?? "").trim();
  if (!s) return "";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) {
    const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    if (!Number.isNaN(dt.getTime())) {
      return dt.toLocaleDateString("es-HN", { day: "2-digit", month: "short", year: "numeric" });
    }
  }
  return s;
}

function safeLine(s: string, max = 120): string {
  return s.replace(/\r\n/g, "\n").replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "").slice(0, max);
}

const MAX_PDF_LOGO_BYTES = 5 * 1024 * 1024;
const LOGO_FIT_W = 120;
const LOGO_FIT_H = 52;
const LEFT_COL_GAP = 8;

/** Lee el logo subido por la empresa o una imagen incrustada. */
async function loadLogoBufferForPdf(org: Organization): Promise<Buffer | null> {
  const raw = org.logoUrl?.trim();
  if (!raw) return null;
  try {
    if (raw.startsWith("data:image/") && raw.length <= Math.ceil(MAX_PDF_LOGO_BYTES / 3) * 4 + 32) {
      const m = raw.match(/^data:image\/(?:png|jpe?g);base64,([A-Za-z0-9+/]+={0,2})$/i);
      if (!m) return null;
      const data = Buffer.from(m[1], "base64");
      return data.length <= MAX_PDF_LOGO_BYTES ? data : null;
    }

    const publicBase = process.env.API_PUBLIC_URL?.replace(/\/$/, "") ?? "";
    const filename = raw.split("/").pop() ?? "";
    const allowedNames = ["png", "jpg", "jpeg"].map((ext) => `${org.id}.${ext}`);
    if (/^[A-Za-z0-9_-]+$/.test(org.id) && allowedNames.includes(filename)) {
      const relative = `/uploads/logos/${filename}`;
      if (raw === relative || raw === `${publicBase}${relative}`) {
        const data = await readFile(join(process.cwd(), "uploads", "logos", filename));
        return data.length <= MAX_PDF_LOGO_BYTES ? data : null;
      }
    }
  } catch {
    return null;
  }
  return null;
}

/** Genera PDF en formato carta, media carta o formulario preimpreso (incluye datos SAR). */
export async function buildSaleComprobantePdf(
  org: Organization,
  sale: SaleComprobanteModel,
  invoiceJson: Record<string, unknown>,
  paperFormatOverride?: ComprobantePaperFormat,
): Promise<Buffer> {
  const { comp, ticket, sar } = parseInvoice(invoiceJson);
  const paperFormat = paperFormatOverride ?? comp.paperFormat ?? "letter";
  const isHalf = paperFormat === "half_letter";
  const isPreprinted = paperFormat === "preprinted";
  // Una devolución es un documento interno: sin CAI ni rango autorizado.
  const isReturn = sale.status === "DEVOLUCION";
  const cai = isReturn ? "" : sar.cai?.trim() || "";
  const rangeStart = isReturn ? "" : sar.rangeStartLabel?.trim() || "";
  const rangeEnd = isReturn ? "" : sar.rangeEndLabel?.trim() || "";
  const rangeValidUntilLabel = isReturn ? "" : fmtCalendarDate(sar.rangeValidUntil);
  const sarFoot = isReturn ? "" : sar.footerSar?.trim() || "";
  const hasSarBlock = Boolean(cai || (rangeStart && rangeEnd) || rangeValidUntilLabel || sarFoot);

  const title = isReturn
    ? "Devolución (no es factura)"
    : comp.title?.trim() || (cai ? "Factura" : "Comprobante de venta");
  const showSku = comp.showSku !== false;
  const showTax = ticket.showTaxBreakdown !== false;
  const sym = org.currencySymbol || "L";
  const balance = sale.total - sale.paid;
  const docNo = isReturn
    ? `De la factura ${sale.returnOfInvoiceNumber ?? "—"}`
    : (sale.invoiceNumber ?? sale.id.slice(0, 8));
  const addrLine = [org.address, org.city, org.department, org.zip].filter(Boolean).join(", ");
  const taxGroups = computeSarTaxGroups(sale.lines);

  const logoBuf = isPreprinted ? null : await loadLogoBufferForPdf(org);
  const margin = isHalf ? 28 : 48;
  const pageSize: "LETTER" | [number, number] = isHalf ? [612, 396] : "LETTER";

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin, size: pageSize, bufferPages: true });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const pageBottom = isHalf ? 364 : 720;
    const ensureSpace = (need: number) => {
      if (doc.y + need > pageBottom) doc.addPage();
    };

    const rightW = isHalf ? 195 : 210;
    const rightX = doc.page.width - margin - rightW;
    const topY = isPreprinted ? 92 : margin;
    let leftColX = margin;
    if (logoBuf) {
      try {
        doc.image(logoBuf, margin, topY, { fit: isHalf ? [88, 36] : [LOGO_FIT_W, LOGO_FIT_H] });
        leftColX = margin + (isHalf ? 88 : LOGO_FIT_W) + LEFT_COL_GAP;
      } catch {
        leftColX = margin;
      }
    }
    const leftColW = Math.max(80, rightX - leftColX - LEFT_COL_GAP);

    let ry = topY;
    if (!isPreprinted) {
      doc.fontSize(isHalf ? 7.5 : 8).font("Helvetica-Bold").text(title.toUpperCase(), rightX, ry, { width: rightW, align: "right" });
      ry = doc.y + (isHalf ? 2 : 4);
    }
    doc.font("Helvetica-Bold").fontSize(isHalf ? 9.5 : 11).text(isReturn ? docNo : `No. ${docNo}`, rightX, ry, { width: rightW, align: "right" });
    ry = doc.y + 2;
    doc.font("Helvetica").fontSize(isHalf ? 8 : 9).text(fmtDate(sale.saleDate), rightX, ry, { width: rightW, align: "right" });
    ry = doc.y + 2;
    doc.text(`Términos: ${safeLine(saleTermsLabel(sale.terms), 40)}`, rightX, ry, { width: rightW, align: "right" });
    ry = doc.y + 2;
    if (cai && !isPreprinted) {
      doc.fontSize(isHalf ? 6.5 : 7.5).fillColor("#444444").text(`CAI: ${safeLine(cai, 80)}`, rightX, ry, { width: rightW, align: "right" });
      doc.fillColor("#000000").fontSize(isHalf ? 8 : 9);
      ry = doc.y + 2;
    }
    if (sale.dueDate) {
      doc.text(`Vence: ${fmtDate(sale.dueDate)}`, rightX, ry, { width: rightW, align: "right" });
      ry = doc.y + 2;
    }
    const rightBottom = ry;

    if (!isPreprinted) {
      doc.fontSize(isHalf ? 12.5 : 16).font("Helvetica-Bold").text(safeLine(org.name), leftColX, topY, { width: leftColW });
      doc.x = leftColX;
      doc.moveDown(isHalf ? 0.15 : 0.25);
      doc.fontSize(isHalf ? 7.5 : 9).font("Helvetica");
      if (org.slogan && !isHalf) doc.text(safeLine(org.slogan), { width: leftColW });
      if (ticket.headerLine) doc.text(safeLine(ticket.headerLine, 400), { width: Math.min(320, leftColW) });
      if (addrLine) doc.text(safeLine(addrLine), { width: leftColW });
      if (org.taxId) doc.text(`${org.taxIdType ?? "RTN"} ${org.taxId}`);
      if (org.phone) doc.text(`Tel. ${safeLine(org.phone, 40)}`);
      if (org.email && !isHalf) doc.text(safeLine(org.email, 60), { width: leftColW });
    }

    const headerFloor = isPreprinted
      ? rightBottom + 6
      : Math.max(topY + (isHalf ? 54 : 88), rightBottom + 4, topY + (logoBuf ? (isHalf ? 36 : LOGO_FIT_H) : 0) + 4);
    doc.y = Math.max(doc.y, headerFloor);
    if (!isPreprinted) {
      doc.moveDown(isHalf ? 0.35 : 0.75);
      doc.moveTo(margin, doc.y).lineTo(doc.page.width - margin, doc.y).strokeColor("#cccccc").stroke();
      doc.moveDown(isHalf ? 0.35 : 0.75);
    } else {
      doc.moveDown(0.4);
    }

    if (!isPreprinted) {
      doc.fontSize(isHalf ? 8 : 9).font("Helvetica-Bold").text("CLIENTE", margin, doc.y);
      doc.moveDown(0.2);
    }
    doc.fontSize(isHalf ? 8 : 9).font("Helvetica");
    if (sale.customer) {
      doc.font("Helvetica-Bold").text(safeLine(sale.customer.name), margin, doc.y);
      doc.font("Helvetica");
      if (sale.customer.taxId) doc.text(`ID fiscal: ${safeLine(sale.customer.taxId)}`, margin, doc.y);
      const cx = [sale.customer.address, sale.customer.phone].filter(Boolean).join(" · ");
      if (cx) doc.text(safeLine(cx, 200), margin, doc.y);
    } else {
      doc.fillColor("#666666").text("Consumidor final / sin cliente registrado", margin, doc.y);
      doc.fillColor("#000000");
    }
    doc.moveDown(isHalf ? 0.5 : 1);

    const left = margin;
    const right = doc.page.width - margin;
    const w = right - left;
    const colSku = left;
    const colDesc = showSku ? left + 58 : left;
    const colQty = left + w * 0.52;
    const colUnit = left + w * 0.6;
    const colDisc = left + w * 0.72;
    const colTax = left + w * 0.8;
    const colTot = left + w * 0.86;
    const rowH = isHalf ? 11 : 13;

    ensureSpace(30);
    const headerY = doc.y;
    if (!isPreprinted) {
      doc.fontSize(isHalf ? 7.5 : 8).font("Helvetica-Bold");
      if (showSku) doc.text("Código", colSku, headerY, { width: 54 });
      doc.text("Descripción", colDesc, headerY, { width: colQty - colDesc - 4 });
      doc.text("Cant.", colQty, headerY, { width: 34, align: "right" });
      doc.text("P.unit.", colUnit, headerY, { width: 48, align: "right" });
      doc.text("%D", colDisc, headerY, { width: 22, align: "right" });
      doc.text("ISV", colTax, headerY, { width: 26, align: "right" });
      doc.text("Total", colTot, headerY, { width: right - colTot, align: "right" });
      doc.y = headerY + rowH;
      doc.moveTo(left, doc.y).lineTo(right, doc.y).strokeColor("#e5e5e5").stroke();
      doc.moveDown(0.25);
    }

    doc.font("Helvetica").fontSize(isHalf ? 7.5 : 8);
    for (const l of sale.lines) {
      ensureSpace(rowH + 5);
      const y0 = doc.y;
      const name = safeLine(l.product.name, 48);
      if (showSku) doc.text(safeLine(l.product.sku, 12), colSku, y0, { width: 54 });
      doc.text(name, colDesc, y0, { width: colQty - colDesc - 4 });
      doc.text(String(l.qty), colQty, y0, { width: 34, align: "right" });
      doc.text(money(sym, l.unitPrice), colUnit, y0, { width: 48, align: "right" });
      doc.text(l.discountPercent > 0 ? String(l.discountPercent) : "—", colDisc, y0, { width: 22, align: "right" });
      doc.text(l.taxPercent > 0 ? `${l.taxPercent}%` : "—", colTax, y0, { width: 26, align: "right" });
      doc.font("Helvetica-Bold").text(money(sym, l.lineTotal), colTot, y0, { width: right - colTot, align: "right" });
      doc.font("Helvetica");
      doc.y = y0 + rowH;
    }

    doc.moveDown(isHalf ? 0.5 : 1);
    ensureSpace(isHalf ? 115 : 165);
    const boxW = isHalf ? 205 : 220;
    const boxLeft = doc.page.width - margin - boxW;
    const labelW = isHalf ? 124 : 132;
    const valW = boxW - labelW;
    const startTotalsY = doc.y;

    doc.font("Helvetica").fontSize(isHalf ? 8 : 9);
    // Columna izquierda con x y ancho fijos: después de la tabla, doc.x queda en la última columna.
    const leftCol = { width: boxLeft - margin - LEFT_COL_GAP };
    const seller = sale.sellerName?.trim() || sale.user?.displayName;
    if (seller) doc.text(`Vendedor: ${safeLine(seller)}`, margin, startTotalsY, leftCol);
    if (sale.sellerName?.trim() && sale.user?.displayName) doc.text(`Cajero: ${safeLine(sale.user.displayName)}`, margin, doc.y, leftCol);
    if (sale.notes) doc.text(`Notas: ${safeLine(sale.notes, 300)}`, margin, doc.y, leftCol);
    const leftSummaryEndY = doc.y;

    const lineStep = isHalf ? 11 : 14;
    const sarStep = isHalf ? 10.5 : 13;
    doc.fontSize(isHalf ? 8 : 9);
    let ty = startTotalsY;
    if (showTax) {
      doc.text("Subtotal", boxLeft, ty, { width: labelW });
      doc.text(money(sym, sale.subtotal), boxLeft + labelW, ty, { width: valW, align: "right" });
      ty += lineStep;
      if (sale.lines.length > 0) {
        const isExonerada = Boolean(sale.taxExempt);
        const sarTaxRows: [string, number][] = [
          ["Importe exento", isExonerada ? 0 : taxGroups["0"].base],
          ["Importe exonerado", isExonerada ? sale.subtotal : 0],
          ["Importe gravado 15%", isExonerada ? 0 : taxGroups["15"].base],
          ["Importe gravado 18%", isExonerada ? 0 : taxGroups["18"].base],
          ["ISV 15%", isExonerada ? 0 : taxGroups["15"].tax],
          ["ISV 18%", isExonerada ? 0 : taxGroups["18"].tax],
        ];
        doc.fontSize(isHalf ? 7.5 : 8.5).fillColor("#444444");
        for (const [label, amount] of sarTaxRows) {
          doc.text(label, boxLeft, ty, { width: labelW });
          doc.text(money(sym, amount), boxLeft + labelW, ty, { width: valW, align: "right" });
          ty += sarStep;
        }
        doc.fillColor("#000000").fontSize(isHalf ? 8 : 9);
      } else {
        doc.text("Impuesto", boxLeft, ty, { width: labelW });
        doc.text(money(sym, sale.tax), boxLeft + labelW, ty, { width: valW, align: "right" });
        ty += lineStep;
      }
    }
    ty += 2;
    doc.font("Helvetica-Bold").fontSize(isHalf ? 9 : 10).text("Total", boxLeft, ty, { width: labelW });
    doc.text(money(sym, sale.total), boxLeft + labelW, ty, { width: valW, align: "right" });
    ty += isHalf ? 13 : 17;
    const payment = salePaymentRows(sale);
    doc.font("Helvetica").fontSize(isHalf ? 8 : 9).fillColor("#555555");
    for (const row of payment.rows) {
      doc.text(row.label, boxLeft, ty, { width: labelW });
      doc.text(money(sym, row.amount), boxLeft + labelW, ty, { width: valW, align: "right" });
      ty += lineStep;
    }
    if (payment.reference) {
      doc.text(`Transferencia No. ${safeLine(payment.reference, 60)}`, boxLeft, ty, { width: boxW });
      ty += lineStep;
    }
    doc.fillColor("#000000");
    if (balance > 0.009) {
      doc.fillColor("#8b4513").font("Helvetica-Bold").text("Saldo", boxLeft, ty, { width: labelW });
      doc.text(money(sym, balance), boxLeft + labelW, ty, { width: valW, align: "right" });
      doc.fillColor("#000000").font("Helvetica");
      ty += lineStep;
    }

    doc.y = Math.max(leftSummaryEndY, ty) + (isHalf ? 10 : 16);

    if (sale.taxExempt) {
      ensureSpace(46);
      doc.font("Helvetica-Bold").fontSize(isHalf ? 7.5 : 8.5).fillColor("#1C1917");
      doc.text("DATOS DEL ADQUIRIENTE EXONERADO (SAR)", margin, doc.y, { width: doc.page.width - margin * 2 });
      doc.font("Helvetica").fontSize(isHalf ? 7 : 8).fillColor("#444444");
      doc.text(
        `N° Orden de Compra Exenta: ${safeLine(sale.exemptOrderNumber?.trim() || "—", 80)}`,
        margin,
        doc.y + 2,
        { width: doc.page.width - margin * 2 },
      );
      doc.text(
        `N° Constancia de Registro Exonerado: ${safeLine(sale.exemptConstancyNumber?.trim() || "—", 80)}`,
        margin,
        doc.y + 1,
        { width: doc.page.width - margin * 2 },
      );
      doc.text(
        `N° Registro de la SAG: ${safeLine(sale.exemptSagNumber?.trim() || "—", 80)}`,
        margin,
        doc.y + 1,
        { width: doc.page.width - margin * 2 },
      );
      doc.moveDown(0.5);
    }

    if (hasSarBlock && !isPreprinted) {
      ensureSpace(isHalf ? 42 : 64);
      doc.fontSize(isHalf ? 7 : 8).fillColor("#444444");
      if (cai) {
        doc.text(`CAI: ${safeLine(cai, 100)}`, margin, doc.y, { width: doc.page.width - margin * 2, align: "center" });
      }
      if (rangeStart && rangeEnd) {
        doc.text(`Rango autorizado: ${safeLine(rangeStart, 60)} al ${safeLine(rangeEnd, 60)}`, margin, doc.y + 1, {
          width: doc.page.width - margin * 2,
          align: "center",
        });
      }
      if (rangeValidUntilLabel) {
        doc.text(`Fecha límite de emisión: ${safeLine(rangeValidUntilLabel, 40)}`, margin, doc.y + 1, {
          width: doc.page.width - margin * 2,
          align: "center",
        });
      }
      if (sarFoot) {
        doc.text(safeLine(sarFoot, 500), margin, doc.y + 2, {
          width: doc.page.width - margin * 2,
          align: "center",
        });
      }
      doc.moveDown(isHalf ? 0.45 : 0.9);
    }

    if (!isPreprinted) {
      ensureSpace(24);
      const foot =
        ticket.footerLine?.trim() ||
        "Documento generado electrónicamente — válido como comprobante de operación.";
      doc.fontSize(isHalf ? 7 : 8).fillColor("#666666").text(safeLine(foot, 500), margin, doc.y, {
        width: doc.page.width - margin * 2,
        align: "center",
      });
    }

    doc.end();
  });
}
