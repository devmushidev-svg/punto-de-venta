import { readFile } from "node:fs/promises";
import { join } from "node:path";
import ExcelJS from "exceljs";
import PDFDocument from "pdfkit";
import type { ReportColumn, ReportResult } from "./reportsEngine.js";

export type ReportOrgHeader = {
  name: string;
  slogan?: string | null;
  taxId?: string | null;
  taxIdType?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  city?: string | null;
  currencySymbol?: string | null;
  logoUrl?: string | null;
};

function safeText(v: unknown, max = 140): string {
  if (v === null || v === undefined) return "";
  return String(v)
    .replace(/\r\n/g, " ")
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "")
    .slice(0, max);
}

function formatCellText(v: string | number | null | undefined, col: ReportColumn, sym: string): string {
  if (v === null || v === undefined || v === "") return "—";
  if (typeof v === "number") {
    if (!Number.isFinite(v)) return "—";
    if (col.format === "money") {
      return `${sym} ${v.toLocaleString("es-HN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    }
    if (col.format === "percent") {
      return `${v.toLocaleString("es-HN", { minimumFractionDigits: 1, maximumFractionDigits: 2 })}%`;
    }
    if (col.format === "number") {
      return v.toLocaleString("es-HN", { maximumFractionDigits: 2 });
    }
  }
  return safeText(v, 90);
}

function formatHnToday(): string {
  return new Intl.DateTimeFormat("es-HN", {
    timeZone: "America/Tegucigalpa",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(new Date());
}

const MAX_LOGO_BYTES = 5 * 1024 * 1024;
const LOGO_UPLOAD_DIR = join(process.cwd(), "uploads", "logos");

async function loadLogoBuffer(logoUrl?: string | null): Promise<Buffer | null> {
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

// ═══════════════════════════════════════════════════════════════════════════
// EXCEL (.xlsx) EXPORTER
// ═══════════════════════════════════════════════════════════════════════════

export async function buildReportExcelBuffer(report: ReportResult, org: ReportOrgHeader): Promise<Buffer> {
  const sym = org.currencySymbol?.trim() || "L";
  const wb = new ExcelJS.Workbook();
  wb.creator = "MultiPOS";
  wb.created = new Date();

  const sheetName = report.title.replace(/[*?:\\/\[\]]/g, " ").trim().slice(0, 31) || "Reporte";
  const ws = wb.addWorksheet(sheetName, {
    pageSetup: {
      orientation: report.landscape || report.columns.length >= 8 ? "landscape" : "portrait",
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
    },
  });

  const colCount = Math.max(1, report.columns.length);

  // Header block
  ws.mergeCells(1, 1, 1, colCount);
  const c1 = ws.getCell(1, 1);
  c1.value = org.name || "Empresa";
  c1.font = { name: "Calibri", size: 14, bold: true, color: { argb: "FF1C1917" } };
  c1.alignment = { horizontal: "left", vertical: "middle" };

  const metaParts: string[] = [];
  if (org.taxId) metaParts.push(`${org.taxIdType || "RTN"}: ${org.taxId}`);
  if (org.phone) metaParts.push(`Tel: ${org.phone}`);
  if (org.address) metaParts.push([org.address, org.city].filter(Boolean).join(", "));
  ws.mergeCells(2, 1, 2, colCount);
  const c2 = ws.getCell(2, 1);
  c2.value = metaParts.join(" · ") || org.slogan || "";
  c2.font = { name: "Calibri", size: 9, color: { argb: "FF57534E" } };

  ws.mergeCells(3, 1, 3, colCount);
  const c3 = ws.getCell(3, 1);
  c3.value = `${report.title.toUpperCase()} — ${report.subtitle} (Generado: ${formatHnToday()})`;
  c3.font = { name: "Calibri", size: 11, bold: true, color: { argb: "FFB9481F" } };

  // KPI summary line
  if (report.kpis.length > 0) {
    const kpiSummary = report.kpis
      .map((k) => {
        let valStr = String(k.value);
        if (typeof k.value === "number") {
          if (k.format === "money") valStr = `${sym} ${k.value.toLocaleString("es-HN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
          else if (k.format === "percent") valStr = `${k.value.toFixed(1)}%`;
          else valStr = k.value.toLocaleString("es-HN");
        }
        return `${k.label}: ${valStr}`;
      })
      .join("   |   ");
    ws.mergeCells(4, 1, 4, colCount);
    const c4 = ws.getCell(4, 1);
    c4.value = kpiSummary;
    c4.font = { name: "Calibri", size: 10, bold: true, color: { argb: "FF292524" } };
    c4.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFAF5F0" } };
  }

  let rowIdx = 6;
  const headerRow = ws.getRow(rowIdx);
  report.columns.forEach((col, i) => {
    const cell = headerRow.getCell(i + 1);
    cell.value = col.label;
    cell.font = { name: "Calibri", size: 10, bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF292524" } };
    cell.alignment = { horizontal: col.align ?? "left", vertical: "middle" };
    cell.border = { bottom: { style: "thin", color: { argb: "FF1C1917" } } };
  });
  headerRow.height = 22;
  rowIdx++;

  const escapedSym = sym.replace(/"/g, "");
  const applyNumberFormat = (cell: ExcelJS.Cell, col: ReportColumn) => {
    cell.alignment = { horizontal: col.align ?? "left", vertical: "middle" };
    if (typeof cell.value !== "number") return;
    if (col.format === "money") cell.numFmt = `"${escapedSym} "#,##0.00`;
    else if (col.format === "percent") cell.numFmt = `0.00"%"`;
    else if (col.format === "number") cell.numFmt = "#,##0.##";
  };

  for (const section of report.sections) {
    if (section.groupTitle) {
      ws.mergeCells(rowIdx, 1, rowIdx, colCount);
      const gCell = ws.getCell(rowIdx, 1);
      gCell.value = section.groupTitle;
      gCell.font = { name: "Calibri", size: 10, bold: true, color: { argb: "FF1C1917" } };
      gCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF5EFEA" } };
      rowIdx++;
    }

    for (const r of section.rows) {
      const excelRow = ws.getRow(rowIdx);
      report.columns.forEach((col, i) => {
        const cell = excelRow.getCell(i + 1);
        const val = r[col.key];
        cell.value = val === null || val === undefined ? "" : val;
        cell.font = { name: "Calibri", size: 10, color: { argb: "FF1C1917" } };
        applyNumberFormat(cell, col);
        cell.border = { bottom: { style: "hair", color: { argb: "FFE7E5E4" } } };
      });
      rowIdx++;
    }

    if (section.subtotals && Object.keys(section.subtotals).length > 0) {
      const subRow = ws.getRow(rowIdx);
      report.columns.forEach((col, i) => {
        const cell = subRow.getCell(i + 1);
        if (i === 0) cell.value = "Subtotal";
        else if (section.subtotals && col.key in section.subtotals) cell.value = section.subtotals[col.key];
        else cell.value = "";
        cell.font = { name: "Calibri", size: 10, bold: true, color: { argb: "FF292524" } };
        applyNumberFormat(cell, col);
        cell.border = {
          top: { style: "thin", color: { argb: "FFA8A29E" } },
          bottom: { style: "thin", color: { argb: "FFD6D3D1" } },
        };
      });
      rowIdx++;
    }
  }

  if (report.totals && Object.keys(report.totals).length > 0) {
    rowIdx++;
    const totRow = ws.getRow(rowIdx);
    report.columns.forEach((col, i) => {
      const cell = totRow.getCell(i + 1);
      if (i === 0) cell.value = "RESUMEN";
      else if (report.totals && col.key in report.totals) cell.value = report.totals[col.key];
      else cell.value = "";
      cell.font = { name: "Calibri", size: 11, bold: true, color: { argb: "FF1C1917" } };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFAF5F0" } };
      applyNumberFormat(cell, col);
      cell.border = {
        top: { style: "medium", color: { argb: "FF1C1917" } },
        bottom: { style: "double", color: { argb: "FF1C1917" } },
      };
    });
  }

  // Auto-size columns safely
  report.columns.forEach((col, i) => {
    let maxLen = col.label.length + 3;
    for (const sec of report.sections) {
      for (const r of sec.rows.slice(0, 200)) {
        const txt = formatCellText(r[col.key], col, sym);
        if (txt.length + 2 > maxLen) maxLen = txt.length + 2;
      }
    }
    ws.getColumn(i + 1).width = Math.min(42, Math.max(11, maxLen));
  });

  const out = await wb.xlsx.writeBuffer();
  return Buffer.from(out);
}

// ═══════════════════════════════════════════════════════════════════════════
// PDF EXPORTER (Official Printable Document with Header, Logo & Subtotals)
// ═══════════════════════════════════════════════════════════════════════════

function computeColumnWidths(columns: ReportColumn[], availableWidth: number): number[] {
  const weights = columns.map((c) => {
    if (c.key === "producto" || c.key === "cliente" || c.key === "proveedor" || c.key === "descripcion") return 2.4;
    if (c.key === "tipo" || c.key === "categoria" || c.key === "empleado" || c.key === "terminos") return 1.5;
    if (c.key === "factura" || c.key === "referencia" || c.key === "rtn") return 1.35;
    if (c.format === "money") return 1.15;
    if (c.format === "date") return 1.0;
    if (c.key === "rank") return 0.5;
    if (c.format === "number" || c.format === "percent") return 0.9;
    return 1.2;
  });
  const sum = weights.reduce((a, b) => a + b, 0) || 1;
  return weights.map((w) => (w / sum) * availableWidth);
}

export async function buildReportPdfBuffer(report: ReportResult, org: ReportOrgHeader): Promise<Buffer> {
  const sym = org.currencySymbol?.trim() || "L";
  const landscape = report.landscape || report.columns.length >= 8;
  const logoBuf = await loadLogoBuffer(org.logoUrl);

  const doc = new PDFDocument({
    size: "LETTER",
    layout: landscape ? "landscape" : "portrait",
    margin: 28,
    bufferPages: true,
    info: {
      Title: report.title,
      Author: org.name || "MultiPOS",
    },
  });

  const chunks: Buffer[] = [];
  doc.on("data", (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });

  const margin = 28;
  const pageW = doc.page.width;
  const pageH = doc.page.height;
  const contentW = pageW - margin * 2;
  const colWidths = computeColumnWidths(report.columns, contentW);
  const colXs: number[] = [];
  let cx = margin;
  for (const w of colWidths) {
    colXs.push(cx);
    cx += w;
  }

  const fontSize = report.columns.length >= 10 ? 7.2 : report.columns.length >= 8 ? 8 : 8.5;
  const rowH = 15;

  const drawDocumentHeader = () => {
    const topY = margin;
    if (logoBuf) {
      try {
        doc.image(logoBuf, margin, topY, { fit: [64, 42] });
      } catch {
        /* ignore invalid image bytes */
      }
    }
    doc.fillColor("#1C1917").font("Helvetica-Bold").fontSize(12);
    doc.text(safeText(org.name || "Empresa", 70).toUpperCase(), margin + 70, topY, {
      width: contentW - 140,
      align: "center",
    });

    doc.fillColor("#57534E").font("Helvetica").fontSize(8);
    const subLines: string[] = [];
    if (org.slogan) subLines.push(safeText(org.slogan, 80));
    const contactLine = [
      org.taxId ? `${org.taxIdType || "RTN"}: ${org.taxId}` : null,
      org.phone ? `TEL: ${org.phone}` : null,
    ]
      .filter(Boolean)
      .join("   ·   ");
    if (contactLine) subLines.push(contactLine);
    if (subLines.length) {
      doc.text(subLines.join("\n"), margin + 70, doc.y + 1, {
        width: contentW - 140,
        align: "center",
      });
    }

    doc.fillColor("#1C1917").font("Helvetica-Bold").fontSize(10.5);
    doc.text(safeText(report.title, 80).toUpperCase(), margin + 70, doc.y + 3, {
      width: contentW - 140,
      align: "center",
    });
    doc.fillColor("#57534E").font("Helvetica").fontSize(8);
    doc.text(safeText(report.subtitle, 90), margin + 70, doc.y + 1, {
      width: contentW - 140,
      align: "center",
    });

    // Right date stamp
    doc.fillColor("#1C1917").font("Helvetica-Bold").fontSize(7.5);
    doc.text("FECHA", pageW - margin - 68, topY + 20, { width: 68, align: "right" });
    doc.font("Helvetica").fontSize(8);
    doc.text(formatHnToday(), pageW - margin - 68, topY + 30, { width: 68, align: "right" });

    const sepY = Math.max(doc.y + 6, topY + 52);
    doc.moveTo(margin, sepY).lineTo(pageW - margin, sepY).lineWidth(0.8).strokeColor("#D6D3D1").stroke();
    doc.y = sepY + 6;
  };

  const drawTableHeader = () => {
    const y = doc.y;
    doc.rect(margin, y, contentW, 17).fill("#292524");
    doc.fillColor("#FFFFFF").font("Helvetica-Bold").fontSize(fontSize);
    report.columns.forEach((col, i) => {
      doc.text(safeText(col.label, 30).toUpperCase(), colXs[i] + 3, y + 4.5, {
        width: colWidths[i] - 6,
        align: col.align ?? "left",
        lineBreak: false,
        ellipsis: true,
      });
    });
    doc.y = y + 18;
  };

  const ensureSpace = (needed: number) => {
    if (doc.y + needed <= pageH - 36) return;
    doc.addPage();
    drawTableHeader();
  };

  drawDocumentHeader();

  // KPI strip
  if (report.kpis.length > 0) {
    const kpiW = contentW / report.kpis.length;
    const kY = doc.y;
    report.kpis.forEach((k, i) => {
      const x = margin + i * kpiW;
      doc.rect(x + 2, kY, kpiW - 4, 28).fillAndStroke("#FAF7F4", "#E7E5E4");
      doc.fillColor("#78716C").font("Helvetica-Bold").fontSize(6.5);
      doc.text(safeText(k.label, 35).toUpperCase(), x + 6, kY + 4, { width: kpiW - 12, lineBreak: false, ellipsis: true });
      const valStr =
        typeof k.value === "number"
          ? k.format === "money"
            ? `${sym} ${k.value.toLocaleString("es-HN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
            : k.format === "percent"
              ? `${k.value.toFixed(1)}%`
              : k.value.toLocaleString("es-HN")
          : safeText(k.value, 30);
      doc.fillColor("#1C1917").font("Helvetica-Bold").fontSize(9.5);
      doc.text(valStr, x + 6, kY + 13.5, { width: kpiW - 12, lineBreak: false, ellipsis: true });
    });
    doc.y = kY + 34;
  }

  drawTableHeader();

  if (report.rowCount === 0) {
    doc.fillColor("#78716C").font("Helvetica").fontSize(9);
    doc.text("No hay registros para los filtros seleccionados.", margin, doc.y + 12, { width: contentW, align: "center" });
  } else {
    for (const section of report.sections) {
      if (section.groupTitle) {
        ensureSpace(22);
        const gy = doc.y + 3;
        doc.rect(margin, gy, contentW, 15).fill("#F5EFEA");
        doc.fillColor("#1C1917").font("Helvetica-Bold").fontSize(fontSize + 0.5);
        doc.text(safeText(section.groupTitle, 110), margin + 4, gy + 3.5, { width: contentW - 8, lineBreak: false, ellipsis: true });
        doc.y = gy + 16;
      }

      section.rows.forEach((row, rIdx) => {
        ensureSpace(rowH);
        const y = doc.y;
        if (rIdx % 2 === 1) {
          doc.rect(margin, y, contentW, rowH).fill("#FAFAF9");
        }
        doc.fillColor("#1C1917").font("Helvetica").fontSize(fontSize);
        report.columns.forEach((col, i) => {
          doc.text(formatCellText(row[col.key], col, sym), colXs[i] + 3, y + 3.5, {
            width: colWidths[i] - 6,
            align: col.align ?? "left",
            lineBreak: false,
            ellipsis: true,
          });
        });
        doc.moveTo(margin, y + rowH).lineTo(pageW - margin, y + rowH).lineWidth(0.3).strokeColor("#E7E5E4").stroke();
        doc.y = y + rowH;
      });

      if (section.subtotals && Object.keys(section.subtotals).length > 0) {
        ensureSpace(rowH + 4);
        const y = doc.y;
        doc.moveTo(margin, y).lineTo(pageW - margin, y).lineWidth(0.7).strokeColor("#78716C").stroke();
        doc.fillColor("#1C1917").font("Helvetica-Bold").fontSize(fontSize);
        report.columns.forEach((col, i) => {
          const text =
            i === 0
              ? "Subtotal"
              : section.subtotals && col.key in section.subtotals
                ? formatCellText(section.subtotals[col.key], col, sym)
                : "";
          if (text) {
            doc.text(text, colXs[i] + 3, y + 3.5, {
              width: colWidths[i] - 6,
              align: col.align ?? "left",
              lineBreak: false,
              ellipsis: true,
            });
          }
        });
        doc.y = y + rowH + 3;
      }
    }

    if (report.totals && Object.keys(report.totals).length > 0) {
      ensureSpace(22);
      const y = doc.y + 4;
      doc.rect(margin, y, contentW, 18).fill("#FAF5F0");
      doc.moveTo(margin, y).lineTo(pageW - margin, y).lineWidth(1).strokeColor("#1C1917").stroke();
      doc.fillColor("#1C1917").font("Helvetica-Bold").fontSize(fontSize + 0.5);
      report.columns.forEach((col, i) => {
        const text =
          i === 0
            ? "RESUMEN"
            : report.totals && col.key in report.totals
              ? formatCellText(report.totals[col.key], col, sym)
              : "";
        if (text) {
          doc.text(text, colXs[i] + 3, y + 4.5, {
            width: colWidths[i] - 6,
            align: col.align ?? "left",
            lineBreak: false,
            ellipsis: true,
          });
        }
      });
      doc.y = y + 20;
    }
  }

  // Page numbers on all buffered pages
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    doc.fillColor("#78716C").font("Helvetica").fontSize(7.5);
    doc.text(
      `Generado por MultiPOS · Página ${i + 1} de ${range.count}`,
      margin,
      pageH - 22,
      { width: contentW, align: "right" },
    );
  }

  doc.end();
  return done;
}
