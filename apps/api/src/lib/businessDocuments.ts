import { readFile } from "node:fs/promises";
import { join } from "node:path";
import ExcelJS from "exceljs";
import PDFDocument from "pdfkit";
import type { ReportOrgHeader } from "./reportsExport.js";

const MAX_LOGO_BYTES = 5 * 1024 * 1024;
const LOGO_UPLOAD_DIR = join(process.cwd(), "uploads", "logos");

function safe(v: unknown, max = 140): string {
  if (v === null || v === undefined) return "";
  return String(v)
    .replace(/\r\n/g, " ")
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "")
    .slice(0, max);
}

function fmtMoney(sym: string, n: number): string {
  const x = Number.isFinite(n) ? n : 0;
  return `${sym} ${x.toLocaleString("es-HN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtDate(d: Date | string | null | undefined): string {
  if (!d) return "—";
  const dt = d instanceof Date ? d : new Date(d);
  if (!Number.isFinite(dt.getTime())) return "—";
  return new Intl.DateTimeFormat("es-HN", {
    timeZone: "America/Tegucigalpa",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(dt);
}

async function loadLogo(logoUrl?: string | null): Promise<Buffer | null> {
  const raw = logoUrl?.trim();
  if (!raw) return null;
  try {
    if (raw.startsWith("data:image/")) {
      const m = raw.match(/^data:image\/(?:png|jpe?g);base64,([A-Za-z0-9+/]+={0,2})$/i);
      if (!m) return null;
      const buf = Buffer.from(m[1], "base64");
      return buf.length <= MAX_LOGO_BYTES ? buf : null;
    }
    if (raw.startsWith("/uploads/logos/")) {
      const file = raw.slice("/uploads/logos/".length);
      if (/^[a-zA-Z0-9._-]+$/.test(file)) {
        const buf = await readFile(join(LOGO_UPLOAD_DIR, file));
        return buf.length <= MAX_LOGO_BYTES ? buf : null;
      }
    }
  } catch {
    return null;
  }
  return null;
}

type DocColumn = { label: string; width: number; align?: "left" | "right" | "center" };

async function renderStandardDocumentPdf(input: {
  org: ReportOrgHeader;
  docTitle: string;
  docNumber: string;
  metaRight: { label: string; value: string }[];
  partyTitle: string;
  partyLines: string[];
  columns: DocColumn[];
  rows: string[][];
  summaryRows: { label: string; value: string; bold?: boolean }[];
  notes?: string | null;
  footerNote?: string;
}): Promise<Buffer> {
  const { org, docTitle, docNumber, metaRight, partyTitle, partyLines, columns, rows, summaryRows, notes, footerNote } = input;
  const logo = await loadLogo(org.logoUrl);

  const doc = new PDFDocument({
    size: "LETTER",
    margin: 36,
    bufferPages: true,
    info: { Title: `${docTitle} ${docNumber}`, Author: org.name || "MultiPOS" },
  });
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });

  const margin = 36;
  const pageW = doc.page.width;
  const pageH = doc.page.height;
  const contentW = pageW - margin * 2;

  // Header left (Logo + Company)
  let leftX = margin;
  if (logo) {
    try {
      doc.image(logo, margin, margin, { fit: [72, 48] });
      leftX = margin + 82;
    } catch {
      /* ignore */
    }
  }

  doc.fillColor("#1C1917").font("Helvetica-Bold").fontSize(13);
  doc.text(safe(org.name || "Empresa", 60), leftX, margin, { width: 280 });
  doc.fillColor("#57534E").font("Helvetica").fontSize(8.5);
  if (org.slogan) doc.text(safe(org.slogan, 80), leftX, doc.y + 1, { width: 280 });
  const orgContact = [
    org.taxId ? `${org.taxIdType || "RTN"}: ${org.taxId}` : null,
    org.phone ? `Tel: ${org.phone}` : null,
    org.email || null,
  ]
    .filter(Boolean)
    .join(" · ");
  if (orgContact) doc.text(safe(orgContact, 100), leftX, doc.y + 1, { width: 280 });
  const orgAddr = [org.address, org.city].filter(Boolean).join(", ");
  if (orgAddr) doc.text(safe(orgAddr, 100), leftX, doc.y + 1, { width: 280 });
  const leftBottom = doc.y;

  // Header right (Document box)
  const boxW = 180;
  const boxX = pageW - margin - boxW;
  doc.fillColor("#B9481F").font("Helvetica-Bold").fontSize(11);
  doc.text(docTitle.toUpperCase(), boxX, margin, { width: boxW, align: "right" });
  doc.fillColor("#1C1917").font("Helvetica-Bold").fontSize(11);
  doc.text(`No. ${safe(docNumber, 40)}`, boxX, doc.y + 2, { width: boxW, align: "right" });
  doc.font("Helvetica").fontSize(8.5).fillColor("#44403C");
  for (const m of metaRight) {
    doc.text(`${m.label}: ${safe(m.value, 40)}`, boxX, doc.y + 1, { width: boxW, align: "right" });
  }
  const rightBottom = doc.y;

  const sepY = Math.max(leftBottom, rightBottom, margin + 56) + 10;
  doc.moveTo(margin, sepY).lineTo(pageW - margin, sepY).lineWidth(1).strokeColor("#D6D3D1").stroke();

  // Party block
  doc.y = sepY + 8;
  doc.fillColor("#78716C").font("Helvetica-Bold").fontSize(8);
  doc.text(partyTitle.toUpperCase(), margin, doc.y);
  doc.fillColor("#1C1917").font("Helvetica").fontSize(9.5);
  partyLines.forEach((line, idx) => {
    doc.font(idx === 0 ? "Helvetica-Bold" : "Helvetica").text(safe(line, 110), margin, doc.y + 1, { width: contentW });
  });
  doc.y += 10;

  // Normalize column widths to contentW
  const totalW = columns.reduce((a, c) => a + c.width, 0) || 1;
  const widths = columns.map((c) => (c.width / totalW) * contentW);
  const xs: number[] = [];
  let cx = margin;
  for (const w of widths) {
    xs.push(cx);
    cx += w;
  }

  const drawHeader = () => {
    const y = doc.y;
    doc.rect(margin, y, contentW, 19).fill("#292524");
    doc.fillColor("#FFFFFF").font("Helvetica-Bold").fontSize(8);
    columns.forEach((col, i) => {
      doc.text(col.label.toUpperCase(), xs[i] + 4, y + 5.5, {
        width: widths[i] - 8,
        align: col.align ?? "left",
        lineBreak: false,
        ellipsis: true,
      });
    });
    doc.y = y + 20;
  };

  drawHeader();

  const rowH = 17;
  rows.forEach((row, rIdx) => {
    if (doc.y + rowH > pageH - 120) {
      doc.addPage();
      drawHeader();
    }
    const y = doc.y;
    if (rIdx % 2 === 1) doc.rect(margin, y, contentW, rowH).fill("#FAFAF9");
    doc.fillColor("#1C1917").font("Helvetica").fontSize(8.5);
    columns.forEach((col, i) => {
      doc.text(safe(row[i] ?? "", 70), xs[i] + 4, y + 4.5, {
        width: widths[i] - 8,
        align: col.align ?? "left",
        lineBreak: false,
        ellipsis: true,
      });
    });
    doc.moveTo(margin, y + rowH).lineTo(pageW - margin, y + rowH).lineWidth(0.35).strokeColor("#E7E5E4").stroke();
    doc.y = y + rowH;
  });

  // Totals & notes footer
  if (doc.y + 110 > pageH - 36) doc.addPage();
  const footY = doc.y + 14;
  if (notes?.trim()) {
    doc.fillColor("#78716C").font("Helvetica-Bold").fontSize(8);
    doc.text("NOTAS / OBSERVACIONES", margin, footY, { width: 310 });
    doc.fillColor("#44403C").font("Helvetica").fontSize(8.5);
    doc.text(safe(notes, 400), margin, doc.y + 2, { width: 310 });
  }

  let sy = footY;
  const sumX = pageW - margin - 205;
  for (const s of summaryRows) {
    if (s.bold) {
      doc.rect(sumX, sy - 2, 205, 19).fill("#FAF5F0");
      doc.moveTo(sumX, sy - 2).lineTo(sumX + 205, sy - 2).lineWidth(0.8).strokeColor("#1C1917").stroke();
    }
    doc.fillColor("#1C1917").font(s.bold ? "Helvetica-Bold" : "Helvetica").fontSize(s.bold ? 10 : 9);
    doc.text(s.label, sumX + 6, sy + 2, { width: 105, align: "left", lineBreak: false });
    doc.text(s.value, sumX + 110, sy + 2, { width: 89, align: "right", lineBreak: false });
    sy += s.bold ? 22 : 16;
  }

  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    doc.fillColor("#78716C").font("Helvetica").fontSize(7.5);
    doc.text(
      `${footerNote ?? "Documento generado por MultiPOS"} · Página ${i + 1} de ${range.count}`,
      margin,
      pageH - 24,
      { width: contentW, align: "center" },
    );
  }

  doc.end();
  return done;
}

// ── 1. Quote PDF ────────────────────────────────────────────────────────────

export async function buildQuotePdfBuffer(
  org: ReportOrgHeader,
  quote: {
    id: string;
    quoteNumber: string | null;
    status: string;
    createdAt: Date;
    validUntil: Date | null;
    serviceLabel: string | null;
    subtotal: number;
    tax: number;
    total: number;
    notes: string | null;
    customer: { name: string; taxId?: string | null; phone?: string | null; address?: string | null } | null;
    lines: {
      qty: number;
      unitPrice: number;
      discountPercent?: number;
      taxPercent: number;
      lineTotal: number;
      product: { sku: string; name: string; unit?: string | null };
    }[];
  },
): Promise<Buffer> {
  const sym = org.currencySymbol?.trim() || "L";
  const partyLines = quote.customer
    ? [
        quote.customer.name,
        quote.customer.taxId ? `RTN: ${quote.customer.taxId}` : "",
        [quote.customer.address, quote.customer.phone].filter(Boolean).join(" · "),
      ].filter(Boolean)
    : ["Consumidor final"];
  if (quote.serviceLabel) partyLines.push(`Referencia / Mesa: ${quote.serviceLabel}`);

  return renderStandardDocumentPdf({
    org,
    docTitle: quote.serviceLabel ? "PreVenta / Cotización" : "Cotización",
    docNumber: quote.quoteNumber ?? quote.id.slice(0, 8),
    metaRight: [
      { label: "Fecha", value: fmtDate(quote.createdAt) },
      { label: "Válida hasta", value: quote.validUntil ? fmtDate(quote.validUntil) : "Sin vencimiento" },
      { label: "Estado", value: quote.status },
    ],
    partyTitle: "Cliente",
    partyLines,
    columns: [
      { label: "Código", width: 1.1 },
      { label: "Descripción", width: 3.1 },
      { label: "Cant.", width: 0.75, align: "right" },
      { label: "P. Unit.", width: 1.15, align: "right" },
      { label: "%Desc.", width: 0.7, align: "right" },
      { label: "ISV", width: 0.65, align: "right" },
      { label: "Total", width: 1.25, align: "right" },
    ],
    rows: quote.lines.map((l) => [
      l.product.sku,
      l.product.name,
      String(l.qty),
      fmtMoney(sym, l.unitPrice),
      l.discountPercent ? `${l.discountPercent}%` : "—",
      l.taxPercent > 0 ? `${l.taxPercent}%` : "—",
      fmtMoney(sym, l.lineTotal),
    ]),
    summaryRows: [
      { label: "Subtotal", value: fmtMoney(sym, quote.subtotal) },
      { label: "Impuesto (ISV)", value: fmtMoney(sym, quote.tax) },
      { label: "TOTAL", value: fmtMoney(sym, quote.total), bold: true },
    ],
    notes: quote.notes,
    footerNote: "Presupuesto sujeto a disponibilidad de inventario · MultiPOS",
  });
}

// ── 2. Supplier Order PDF ───────────────────────────────────────────────────

export async function buildSupplierOrderPdfBuffer(
  org: ReportOrgHeader,
  order: {
    id: string;
    orderNumber: string | null;
    status: string;
    createdAt: Date;
    expectedDate: Date | null;
    notes: string | null;
    supplier: { name: string; taxId?: string | null; phone?: string | null; email?: string | null; address?: string | null } | null;
    lines: {
      qty: number;
      unitPrice: number | null;
      notes?: string | null;
      product: { sku: string; name: string; unit?: string | null; cost: number };
    }[];
  },
): Promise<Buffer> {
  const sym = org.currencySymbol?.trim() || "L";
  const partyLines = order.supplier
    ? [
        order.supplier.name,
        order.supplier.taxId ? `RTN: ${order.supplier.taxId}` : "",
        [order.supplier.address, order.supplier.phone, order.supplier.email].filter(Boolean).join(" · "),
      ].filter(Boolean)
    : ["Sin proveedor asignado"];

  let estTotal = 0;
  const rows = order.lines.map((l) => {
    const unit = l.unitPrice ?? l.product.cost ?? 0;
    const sub = unit * l.qty;
    estTotal += sub;
    return [
      l.product.sku,
      l.product.name,
      l.product.unit || "UND",
      String(l.qty),
      fmtMoney(sym, unit),
      fmtMoney(sym, sub),
    ];
  });

  return renderStandardDocumentPdf({
    org,
    docTitle: "Pedido a Proveedor",
    docNumber: order.orderNumber ?? order.id.slice(0, 8),
    metaRight: [
      { label: "Fecha", value: fmtDate(order.createdAt) },
      { label: "Entrega esperada", value: order.expectedDate ? fmtDate(order.expectedDate) : "Por confirmar" },
      { label: "Estado", value: order.status },
    ],
    partyTitle: "Proveedor",
    partyLines,
    columns: [
      { label: "Código", width: 1.1 },
      { label: "Producto", width: 3.3 },
      { label: "Unidad", width: 0.8 },
      { label: "Cant.", width: 0.8, align: "right" },
      { label: "Costo Est.", width: 1.2, align: "right" },
      { label: "Total Est.", width: 1.3, align: "right" },
    ],
    rows,
    summaryRows: [
      { label: "Líneas solicitadas", value: String(order.lines.length) },
      { label: "TOTAL ESTIMADO", value: fmtMoney(sym, estTotal), bold: true },
    ],
    notes: order.notes,
    footerNote: "Orden de compra / pedido a proveedor · MultiPOS",
  });
}

// ── 3. Purchase PDF ─────────────────────────────────────────────────────────

export async function buildPurchasePdfBuffer(
  org: ReportOrgHeader,
  purchase: {
    id: string;
    reference: string | null;
    status: string;
    terms: string;
    purchaseDate: Date;
    subtotal: number;
    tax: number;
    total: number;
    paid: number;
    notes: string | null;
    supplier: { name: string; taxId?: string | null; phone?: string | null; address?: string | null } | null;
    lines: {
      qty: number;
      unitCost: number;
      taxPercent: number;
      lineTotal: number;
      product: { sku: string; name: string; unit?: string | null };
    }[];
  },
): Promise<Buffer> {
  const sym = org.currencySymbol?.trim() || "L";
  const balance = Math.max(0, purchase.total - purchase.paid);
  const partyLines = purchase.supplier
    ? [
        purchase.supplier.name,
        purchase.supplier.taxId ? `RTN: ${purchase.supplier.taxId}` : "",
        [purchase.supplier.address, purchase.supplier.phone].filter(Boolean).join(" · "),
      ].filter(Boolean)
    : ["Sin proveedor asignado"];

  return renderStandardDocumentPdf({
    org,
    docTitle: "Comprobante de Compra",
    docNumber: purchase.reference?.trim() || purchase.id.slice(0, 8),
    metaRight: [
      { label: "Fecha", value: fmtDate(purchase.purchaseDate) },
      { label: "Condición", value: purchase.terms },
      { label: "Recepción", value: purchase.status === "SIN_RECIBIR" ? "SIN RECIBIR" : "RECIBIDA" },
    ],
    partyTitle: "Proveedor",
    partyLines,
    columns: [
      { label: "Código", width: 1.1 },
      { label: "Producto", width: 3.3 },
      { label: "Cant.", width: 0.8, align: "right" },
      { label: "Costo Unit.", width: 1.2, align: "right" },
      { label: "ISV", width: 0.7, align: "right" },
      { label: "Total", width: 1.3, align: "right" },
    ],
    rows: purchase.lines.map((l) => [
      l.product.sku,
      l.product.name,
      String(l.qty),
      fmtMoney(sym, l.unitCost),
      l.taxPercent > 0 ? `${l.taxPercent}%` : "—",
      fmtMoney(sym, l.lineTotal),
    ]),
    summaryRows: [
      { label: "Subtotal", value: fmtMoney(sym, purchase.subtotal) },
      { label: "Impuesto (ISV)", value: fmtMoney(sym, purchase.tax) },
      { label: "TOTAL", value: fmtMoney(sym, purchase.total), bold: true },
      { label: "Pagado", value: fmtMoney(sym, purchase.paid) },
      ...(balance > 0.009 ? [{ label: "Saldo pendiente", value: fmtMoney(sym, balance), bold: true }] : []),
    ],
    notes: purchase.notes,
    footerNote: "Registro interno de ingreso de mercadería · MultiPOS",
  });
}

// ── 4. Excel List Exporters (Quotes, Orders, Purchases) ─────────────────────

async function buildSimpleExcel(
  title: string,
  org: ReportOrgHeader,
  headers: { label: string; key: string; width: number; money?: boolean }[],
  rows: Record<string, string | number | null>[],
): Promise<Buffer> {
  const sym = (org.currencySymbol?.trim() || "L").replace(/"/g, "");
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(title.slice(0, 31));
  ws.mergeCells(1, 1, 1, headers.length);
  ws.getCell(1, 1).value = `${org.name || "Empresa"} — ${title}`;
  ws.getCell(1, 1).font = { bold: true, size: 13 };

  const hRow = ws.getRow(3);
  headers.forEach((h, i) => {
    const c = hRow.getCell(i + 1);
    c.value = h.label;
    c.font = { bold: true, color: { argb: "FFFFFFFF" } };
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF292524" } };
    ws.getColumn(i + 1).width = h.width;
  });

  rows.forEach((r, idx) => {
    const excelRow = ws.getRow(4 + idx);
    headers.forEach((h, i) => {
      const c = excelRow.getCell(i + 1);
      c.value = r[h.key] ?? "";
      if (h.money && typeof c.value === "number") c.numFmt = `"${sym} "#,##0.00`;
    });
  });

  return Buffer.from(await wb.xlsx.writeBuffer());
}

export async function buildQuotesExcelBuffer(
  org: ReportOrgHeader,
  quotes: { quoteNumber: string | null; createdAt: Date; validUntil: Date | null; status: string; serviceLabel: string | null; subtotal: number; tax: number; total: number; customer: { name: string } | null; notes: string | null }[],
): Promise<Buffer> {
  return buildSimpleExcel(
    "Cotizaciones",
    org,
    [
      { label: "N° Cotización", key: "num", width: 16 },
      { label: "Fecha", key: "fecha", width: 13 },
      { label: "Cliente", key: "cliente", width: 28 },
      { label: "Mesa / Ref.", key: "ref", width: 18 },
      { label: "Estado", key: "estado", width: 14 },
      { label: "Válida hasta", key: "valida", width: 14 },
      { label: "Subtotal", key: "subtotal", width: 14, money: true },
      { label: "ISV", key: "isv", width: 12, money: true },
      { label: "Total", key: "total", width: 15, money: true },
      { label: "Notas", key: "notas", width: 30 },
    ],
    quotes.map((q) => ({
      num: q.quoteNumber ?? "—",
      fecha: fmtDate(q.createdAt),
      cliente: q.customer?.name ?? "Consumidor final",
      ref: q.serviceLabel ?? "",
      estado: q.status,
      valida: q.validUntil ? fmtDate(q.validUntil) : "",
      subtotal: q.subtotal,
      isv: q.tax,
      total: q.total,
      notas: q.notes ?? "",
    })),
  );
}

export async function buildOrdersExcelBuffer(
  org: ReportOrgHeader,
  orders: { orderNumber: string | null; createdAt: Date; expectedDate: Date | null; status: string; supplier: { name: string } | null; notes: string | null; lines: { qty: number; unitPrice: number | null; product: { cost: number } }[] }[],
): Promise<Buffer> {
  return buildSimpleExcel(
    "Pedidos a Proveedor",
    org,
    [
      { label: "N° Pedido", key: "num", width: 16 },
      { label: "Fecha", key: "fecha", width: 13 },
      { label: "Proveedor", key: "proveedor", width: 28 },
      { label: "Estado", key: "estado", width: 14 },
      { label: "Entrega esp.", key: "entrega", width: 14 },
      { label: "Artículos", key: "items", width: 11 },
      { label: "Total estimado", key: "total", width: 16, money: true },
      { label: "Notas", key: "notas", width: 30 },
    ],
    orders.map((o) => ({
      num: o.orderNumber ?? "—",
      fecha: fmtDate(o.createdAt),
      proveedor: o.supplier?.name ?? "Sin proveedor",
      estado: o.status,
      entrega: o.expectedDate ? fmtDate(o.expectedDate) : "",
      items: o.lines.length,
      total: o.lines.reduce((acc, l) => acc + l.qty * (l.unitPrice ?? l.product.cost ?? 0), 0),
      notas: o.notes ?? "",
    })),
  );
}

export async function buildPurchasesExcelBuffer(
  org: ReportOrgHeader,
  purchases: { reference: string | null; purchaseDate: Date; status: string; terms: string; subtotal: number; tax: number; total: number; paid: number; supplier: { name: string } | null; notes: string | null }[],
): Promise<Buffer> {
  return buildSimpleExcel(
    "Compras",
    org,
    [
      { label: "Fecha", key: "fecha", width: 13 },
      { label: "N° Factura / Ref.", key: "ref", width: 18 },
      { label: "Proveedor", key: "proveedor", width: 28 },
      { label: "Recepción", key: "estado", width: 14 },
      { label: "Términos", key: "terminos", width: 13 },
      { label: "Subtotal", key: "subtotal", width: 14, money: true },
      { label: "ISV", key: "isv", width: 12, money: true },
      { label: "Total", key: "total", width: 15, money: true },
      { label: "Pagado", key: "pagado", width: 14, money: true },
      { label: "Saldo", key: "saldo", width: 14, money: true },
      { label: "Notas", key: "notas", width: 26 },
    ],
    purchases.map((p) => ({
      fecha: fmtDate(p.purchaseDate),
      ref: p.reference ?? "",
      proveedor: p.supplier?.name ?? "Sin proveedor",
      estado: p.status === "SIN_RECIBIR" ? "SIN RECIBIR" : "RECIBIDA",
      terminos: p.terms,
      subtotal: p.subtotal,
      isv: p.tax,
      total: p.total,
      pagado: p.paid,
      saldo: Math.max(0, p.total - p.paid),
      notas: p.notes ?? "",
    })),
  );
}

// ── 5. Payment Receipt PDFs (CxC / CxP) ─────────────────────────────────────

function paymentMethodLabel(method: string): string {
  switch ((method ?? "").toUpperCase()) {
    case "TRANSFERENCIA":
      return "Transferencia";
    case "TARJETA":
      return "Tarjeta";
    case "DEPOSITO":
      return "Depósito";
    case "CHEQUE":
      return "Cheque";
    case "DEVOLUCION":
      return "Productos devueltos";
    default:
      return "Efectivo";
  }
}

export async function buildReceivableReceiptPdfBuffer(
  org: ReportOrgHeader,
  data: {
    receiptNumber: string;
    paymentDate: Date;
    paymentMethod: string;
    amount: number;
    reference?: string | null;
    bankName?: string | null;
    checkNumber?: string | null;
    notes?: string | null;
    userDisplay?: string | null;
    invoiceNumber: string;
    saleTotal: number;
    saleSurcharges: number;
    salePaidAfter: number;
    saleBalanceAfter: number;
    customer: { name: string; taxId?: string | null; phone?: string | null; address?: string | null } | null;
  },
): Promise<Buffer> {
  const sym = org.currencySymbol?.trim() || "L";
  const partyLines = data.customer
    ? [
        data.customer.name,
        data.customer.taxId ? `RTN: ${data.customer.taxId}` : "",
        [data.customer.address, data.customer.phone].filter(Boolean).join(" · "),
      ].filter(Boolean)
    : ["Cliente"];

  const detailParts = [
    `Abono a factura ${data.invoiceNumber}`,
    data.bankName ? `Banco: ${data.bankName}` : "",
    data.checkNumber ? `Cheque N°: ${data.checkNumber}` : "",
    data.reference ? `Ref.: ${data.reference}` : "",
  ].filter(Boolean);

  return renderStandardDocumentPdf({
    org,
    docTitle: "Recibo de Abono (CxC)",
    docNumber: data.receiptNumber,
    metaRight: [
      { label: "Fecha", value: fmtDate(data.paymentDate) },
      { label: "Forma de pago", value: paymentMethodLabel(data.paymentMethod) },
      ...(data.userDisplay ? [{ label: "Recibió", value: data.userDisplay }] : []),
    ],
    partyTitle: "Recibimos de",
    partyLines,
    columns: [
      { label: "Factura", width: 1.5 },
      { label: "Concepto / Detalle", width: 3.7 },
      { label: "Forma de pago", width: 1.4 },
      { label: "Monto abonado", width: 1.5, align: "right" },
    ],
    rows: [[data.invoiceNumber, detailParts.join(" · "), paymentMethodLabel(data.paymentMethod), fmtMoney(sym, data.amount)]],
    summaryRows: [
      { label: "Total factura", value: fmtMoney(sym, data.saleTotal + data.saleSurcharges) },
      { label: "Total abonado acumulado", value: fmtMoney(sym, data.salePaidAfter) },
      { label: "MONTO DE ESTE RECIBO", value: fmtMoney(sym, data.amount), bold: true },
      { label: "Saldo pendiente", value: fmtMoney(sym, Math.max(0, data.saleBalanceAfter)), bold: true },
    ],
    notes: data.notes,
    footerNote: "Comprobante de abono a cuenta por cobrar · MultiPOS",
  });
}

export async function buildPayableReceiptPdfBuffer(
  org: ReportOrgHeader,
  data: {
    receiptNumber: string;
    paymentDate: Date;
    paymentMethod: string;
    amount: number;
    reference?: string | null;
    bankName?: string | null;
    checkNumber?: string | null;
    notes?: string | null;
    userDisplay?: string | null;
    purchaseRef: string;
    purchaseTotal: number;
    purchaseSurcharges: number;
    purchasePaidAfter: number;
    purchaseBalanceAfter: number;
    supplier: { name: string; taxId?: string | null; phone?: string | null; address?: string | null } | null;
  },
): Promise<Buffer> {
  const sym = org.currencySymbol?.trim() || "L";
  const partyLines = data.supplier
    ? [
        data.supplier.name,
        data.supplier.taxId ? `RTN: ${data.supplier.taxId}` : "",
        [data.supplier.address, data.supplier.phone].filter(Boolean).join(" · "),
      ].filter(Boolean)
    : ["Sin proveedor asignado"];

  const detailParts = [
    `Pago a compra ${data.purchaseRef}`,
    data.bankName ? `Banco: ${data.bankName}` : "",
    data.checkNumber ? `Cheque N°: ${data.checkNumber}` : "",
    data.reference ? `Ref.: ${data.reference}` : "",
  ].filter(Boolean);

  return renderStandardDocumentPdf({
    org,
    docTitle: "Comprobante de Pago (CxP)",
    docNumber: data.receiptNumber,
    metaRight: [
      { label: "Fecha", value: fmtDate(data.paymentDate) },
      { label: "Forma de pago", value: paymentMethodLabel(data.paymentMethod) },
      ...(data.userDisplay ? [{ label: "Registró", value: data.userDisplay }] : []),
    ],
    partyTitle: "Pagado a proveedor",
    partyLines,
    columns: [
      { label: "Compra / Ref.", width: 1.5 },
      { label: "Concepto / Detalle", width: 3.7 },
      { label: "Forma de pago", width: 1.4 },
      { label: "Monto pagado", width: 1.5, align: "right" },
    ],
    rows: [[data.purchaseRef, detailParts.join(" · "), paymentMethodLabel(data.paymentMethod), fmtMoney(sym, data.amount)]],
    summaryRows: [
      { label: "Total compra", value: fmtMoney(sym, data.purchaseTotal + data.purchaseSurcharges) },
      { label: "Total pagado acumulado", value: fmtMoney(sym, data.purchasePaidAfter) },
      { label: "MONTO DE ESTE PAGO", value: fmtMoney(sym, data.amount), bold: true },
      { label: "Saldo por pagar", value: fmtMoney(sym, Math.max(0, data.purchaseBalanceAfter)), bold: true },
    ],
    notes: data.notes,
    footerNote: "Comprobante de pago a proveedor · MultiPOS",
  });
}

// ── 6. Excel Exporters for CxC, CxP, Customers & Suppliers ──────────────────

export async function buildReceivablesExcelBuffer(
  org: ReportOrgHeader,
  rows: {
    invoiceNumber: string | null;
    saleDate: Date;
    dueDate: Date | null;
    customerName: string;
    total: number;
    surchargesTotal: number;
    paid: number;
    balance: number;
  }[],
): Promise<Buffer> {
  return buildSimpleExcel(
    "Cuentas por Cobrar",
    org,
    [
      { label: "Factura", key: "factura", width: 18 },
      { label: "Fecha", key: "fecha", width: 13 },
      { label: "Vence", key: "vence", width: 13 },
      { label: "Cliente", key: "cliente", width: 30 },
      { label: "Total", key: "total", width: 14, money: true },
      { label: "Recargos", key: "recargos", width: 13, money: true },
      { label: "Abonado", key: "abonado", width: 14, money: true },
      { label: "Saldo", key: "saldo", width: 15, money: true },
    ],
    rows.map((r) => ({
      factura: r.invoiceNumber ?? "—",
      fecha: fmtDate(r.saleDate),
      vence: r.dueDate ? fmtDate(r.dueDate) : "Sin vencimiento",
      cliente: r.customerName,
      total: r.total,
      recargos: r.surchargesTotal,
      abonado: r.paid,
      saldo: r.balance,
    })),
  );
}

export async function buildPayablesExcelBuffer(
  org: ReportOrgHeader,
  rows: {
    reference: string | null;
    purchaseDate: Date;
    supplierName: string;
    total: number;
    surchargesTotal: number;
    paid: number;
    balance: number;
  }[],
): Promise<Buffer> {
  return buildSimpleExcel(
    "Cuentas por Pagar",
    org,
    [
      { label: "Referencia", key: "ref", width: 18 },
      { label: "Fecha", key: "fecha", width: 13 },
      { label: "Proveedor", key: "proveedor", width: 30 },
      { label: "Total", key: "total", width: 14, money: true },
      { label: "Recargos", key: "recargos", width: 13, money: true },
      { label: "Pagado", key: "pagado", width: 14, money: true },
      { label: "Saldo", key: "saldo", width: 15, money: true },
    ],
    rows.map((r) => ({
      ref: r.reference ?? "—",
      fecha: fmtDate(r.purchaseDate),
      proveedor: r.supplierName,
      total: r.total,
      recargos: r.surchargesTotal,
      pagado: r.paid,
      saldo: r.balance,
    })),
  );
}

export async function buildCustomersExcelBuffer(
  org: ReportOrgHeader,
  customers: {
    code: string;
    name: string;
    taxId: string | null;
    phone: string | null;
    address: string | null;
    defaultPriceTier: number | null;
    creditLimit: number;
    defaultTerms: string;
    taxExempt: boolean;
    active: boolean;
  }[],
): Promise<Buffer> {
  return buildSimpleExcel(
    "Clientes",
    org,
    [
      { label: "Código", key: "code", width: 12 },
      { label: "Nombre", key: "name", width: 30 },
      { label: "RTN / ID", key: "taxId", width: 18 },
      { label: "Teléfono", key: "phone", width: 16 },
      { label: "Dirección", key: "address", width: 28 },
      { label: "Tarifa", key: "tier", width: 10 },
      { label: "Límite crédito", key: "creditLimit", width: 15, money: true },
      { label: "Término", key: "defaultTerms", width: 13 },
      { label: "Exonerado", key: "taxExempt", width: 11 },
      { label: "Estado", key: "active", width: 11 },
    ],
    customers.map((c) => ({
      code: c.code,
      name: c.name,
      taxId: c.taxId ?? "",
      phone: c.phone ?? "",
      address: c.address ?? "",
      tier: c.defaultPriceTier ? `Precio ${c.defaultPriceTier}` : "Precio 1",
      creditLimit: c.creditLimit,
      defaultTerms: c.defaultTerms,
      taxExempt: c.taxExempt ? "Sí" : "No",
      active: c.active ? "Activo" : "Inactivo",
    })),
  );
}

export async function buildSuppliersExcelBuffer(
  org: ReportOrgHeader,
  suppliers: {
    name: string;
    taxId: string | null;
    phone: string | null;
    email: string | null;
    address: string | null;
    creditLimit: number;
    defaultTerms: string;
    active: boolean;
  }[],
): Promise<Buffer> {
  return buildSimpleExcel(
    "Proveedores",
    org,
    [
      { label: "Proveedor", key: "name", width: 30 },
      { label: "RTN / ID", key: "taxId", width: 18 },
      { label: "Teléfono", key: "phone", width: 16 },
      { label: "Correo", key: "email", width: 24 },
      { label: "Dirección", key: "address", width: 28 },
      { label: "Límite crédito", key: "creditLimit", width: 15, money: true },
      { label: "Término", key: "defaultTerms", width: 13 },
      { label: "Estado", key: "active", width: 11 },
    ],
    suppliers.map((s) => ({
      name: s.name,
      taxId: s.taxId ?? "",
      phone: s.phone ?? "",
      email: s.email ?? "",
      address: s.address ?? "",
      creditLimit: s.creditLimit,
      defaultTerms: s.defaultTerms,
      active: s.active ? "Activo" : "Inactivo",
    })),
  );
}
