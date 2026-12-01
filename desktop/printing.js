// Impresión silenciosa: carga el documento en una ventana oculta (misma sesión
// que la app, así hereda el inicio de sesión) y lo manda a la impresora elegida.
const { BrowserWindow } = require("electron");

const PX_TO_MM = 25.4 / 96;
const READY_TIMEOUT_MS = 20_000;

/** Ancho de papel admitido para tickets. */
function ticketWidth(mm) {
  return Number(mm) === 58 ? 58 : 80;
}

/**
 * Tamaño de página del ticket en micras, según el alto real del contenido.
 * Un rollo térmico no tiene alto fijo: si se pide carta, sale medio metro de papel en blanco.
 */
function ticketPageSize(widthMm, contentHeightPx) {
  const marginsMm = 6 + 4; // @page margin 3 mm arriba/abajo + holgura para el corte
  const heightMm = Math.max(60, Math.ceil(contentHeightPx * PX_TO_MM + marginsMm));
  return { width: ticketWidth(widthMm) * 1000, height: Math.min(heightMm, 3000) * 1000 };
}

/** CSS para rollo de 58 mm: la web viene preparada para 80 mm. */
function css58() {
  return `@media print {
    @page { size: 58mm auto; margin: 2mm; }
    #ticket, .pf-thermal-ticket { width: 54mm !important; max-width: 54mm !important; font-size: 8pt !important; }
  }`;
}

function buildPrintOptions(kind, { deviceName, pageSize }) {
  const base = { silent: true, printBackground: kind === "carta", color: kind === "carta", margins: { marginType: "default" } };
  if (deviceName) base.deviceName = deviceName;
  return kind === "ticket" ? { ...base, pageSize } : { ...base, pageSize: "Letter" };
}

async function waitUntilReady(win, isHtml) {
  const started = Date.now();
  const probe = isHtml
    ? "document.readyState === 'complete'"
    : "document.documentElement.dataset.pfPrintReady === '1'";
  while (Date.now() - started < READY_TIMEOUT_MS) {
    if (win.isDestroyed()) throw new Error("La ventana de impresión se cerró.");
    if (await win.webContents.executeJavaScript(probe).catch(() => false)) return;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error("El documento tardó demasiado en cargar (revise la conexión).");
}

/** Alto del contenido tal como se imprime (medios de impresión emulados). */
async function measurePrintHeightPx(win) {
  const dbg = win.webContents.debugger;
  try {
    dbg.attach("1.3");
    await dbg.sendCommand("Emulation.setEmulatedMedia", { media: "print" });
  } catch {
    /* sin emulación se mide en pantalla: un poco menos exacto, igual sirve */
  }
  try {
    return await win.webContents.executeJavaScript(`(() => {
      const el = document.getElementById("ticket");
      const h = el ? el.getBoundingClientRect().height : document.body.scrollHeight;
      return Math.ceil(h);
    })()`);
  } finally {
    try {
      await dbg.sendCommand("Emulation.setEmulatedMedia", { media: "" });
      dbg.detach();
    } catch {
      /* ya desconectado */
    }
  }
}

/**
 * @param {{ url?: string, html?: string, kind: "ticket"|"carta" }} job
 * @param {{ ticketPrinter: string, cartaPrinter: string, ticketWidthMm: number }} config
 */
async function printJob(job, config, availablePrinters) {
  const deviceName = job.kind === "ticket" ? config.ticketPrinter : config.cartaPrinter;
  if (deviceName && !availablePrinters.some((p) => p.name === deviceName)) {
    return { ok: false, error: `La impresora "${deviceName}" no está conectada.` };
  }
  const widthMm = ticketWidth(config.ticketWidthMm);
  const win = new BrowserWindow({
    show: false,
    // Ancho cercano al papel para que el texto se acomode como en la impresión.
    width: job.kind === "ticket" ? Math.round(widthMm / PX_TO_MM) + 40 : 900,
    height: 1200,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false },
  });
  try {
    if (job.html) await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(job.html)}`);
    else await win.loadURL(job.url);
    await waitUntilReady(win, Boolean(job.html));
    if (job.kind === "ticket" && widthMm === 58) await win.webContents.insertCSS(css58());
    await win.webContents.executeJavaScript("document.fonts ? document.fonts.ready.then(() => true) : true").catch(() => true);
    const pageSize = job.kind === "ticket" ? ticketPageSize(widthMm, await measurePrintHeightPx(win)) : undefined;
    const options = buildPrintOptions(job.kind, { deviceName, pageSize });
    // Diagnóstico (soporte y pruebas): guarda un PDF con el mismo papel en vez de imprimir.
    if (process.env.MULTIPOS_PDF_DIR) {
      const fs = require("node:fs");
      const path = require("node:path");
      // printToPDF mide en pulgadas; print() en micras.
      const pdfSize = typeof options.pageSize === "string" ? options.pageSize : { width: options.pageSize.width / 25400, height: options.pageSize.height / 25400 };
      const pdf = await win.webContents.printToPDF({ pageSize: pdfSize, preferCSSPageSize: false, margins: { marginType: "default" }, printBackground: options.printBackground });
      fs.mkdirSync(process.env.MULTIPOS_PDF_DIR, { recursive: true });
      fs.writeFileSync(path.join(process.env.MULTIPOS_PDF_DIR, `${job.kind}-${Date.now()}.pdf`), pdf);
      return { ok: true };
    }
    await new Promise((resolve, reject) => {
      win.webContents.print(options, (success, reason) => (success ? resolve() : reject(new Error(reason || "La impresión falló."))));
    });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  } finally {
    if (!win.isDestroyed()) win.destroy();
  }
}

/** Ticket de muestra para el botón "Imprimir prueba". */
function sampleTicketHtml(kind) {
  const now = new Date().toLocaleString("es-HN", { timeZone: "America/Tegucigalpa" });
  if (kind === "carta") {
    return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
      body{font-family:system-ui,sans-serif;padding:24px;color:#111} h1{font-size:20px;margin:0 0 8px}
      .box{border:1px solid #999;padding:16px;margin-top:16px}</style></head><body>
      <h1>MultiPOS · Prueba de impresora (carta)</h1><p>${now}</p>
      <div class="box">Si lee esto en tamaño carta, la impresora de facturas quedó bien configurada.</div></body></html>`;
  }
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
    @page { size: 80mm auto; margin: 3mm; }
    body{margin:0} #ticket{width:74mm;font-family:ui-monospace,Consolas,monospace;font-size:10pt;color:#000}
    .c{text-align:center} hr{border:0;border-top:1px dashed #000} table{width:100%;border-collapse:collapse}
    td:last-child{text-align:right}</style></head><body><div id="ticket">
    <p class="c"><strong>MULTIPOS</strong><br>Prueba de impresora</p><hr>
    <table><tr><td>Producto de prueba</td><td>L 100.00</td></tr><tr><td>ISV 15%</td><td>L 15.00</td></tr>
    <tr><td><strong>TOTAL</strong></td><td><strong>L 115.00</strong></td></tr></table><hr>
    <p class="c">${now}<br>Si el texto se ve completo y del ancho del papel,<br>la impresora quedó bien.</p></div></body></html>`;
}

module.exports = { printJob, sampleTicketHtml, ticketPageSize, buildPrintOptions, ticketWidth };
