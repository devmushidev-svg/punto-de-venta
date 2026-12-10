function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function money(n: number, sym: string): string {
  const x = Number.isFinite(n) ? n : 0;
  return `${esc(sym)} ${x.toLocaleString("es-HN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export type CashCloseDiaryShape = {
  session: {
    id: string;
    openedAt: Date;
    closedAt: Date | null;
    openingCash: number;
    closingCash: number | null;
    expectedCash: number | null;
  } | null;
  saleCount: number;
  contadoTotal: number;
  tarjetaTotal: number;
  transferenciaTotal?: number;
  otrosNoEfectivoTotal?: number;
  efectivoVentasTotal: number;
  creditoTotal: number;
  creditoCobrado: number;
  creditoPendiente: number;
  ventasTotal: number;
  gastosSesion: number;
  movementNet: number;
  movements: { id: string; category: string; amount: number; hasVoucher: boolean; note: string | null; createdAt: Date }[];
  efectivoCajaSugerido: number;
  cashDifference: number | null;
  sales: {
    id: string;
    total: number;
    paid: number;
    terms: string;
    saleDate: Date;
    invoiceNumber: string | null;
  }[];
};

export function buildCashCloseReportHtml(input: {
  orgName: string;
  dateStr: string;
  userDisplay: string;
  currencySymbol: string;
  diary: CashCloseDiaryShape;
  autoPrint: boolean;
  format?: "letter" | "thermal";
}): string {
  const { orgName, dateStr, userDisplay, currencySymbol: sym, diary: d, autoPrint, format = "letter" } = input;
  const sess = d.session;
  const printScript = autoPrint ? `<script>addEventListener("load",()=>{setTimeout(()=>window.print(),200);});</script>` : "";

  if (format === "thermal") {
    const opening = sess?.openingCash ?? 0;
    const creditCash =
      Math.round(
        (d.efectivoCajaSugerido - opening - d.efectivoVentasTotal + d.gastosSesion - d.movementNet) * 100,
      ) / 100 || 0;
    const movLines = d.movements.length
      ? d.movements
          .map(
            (m) => `<div class="line">
              <div class="row"><span>${esc(new Date(m.createdAt).toLocaleTimeString("es-HN", { hour: "2-digit", minute: "2-digit" }))} ${esc(m.category)}</span><strong>${money(m.amount, sym)}</strong></div>
              ${m.note ? `<div class="sub">${esc(m.note)}</div>` : ""}
            </div>`,
          )
          .join("")
      : `<div class="sub">Sin movimientos manuales</div>`;

    const saleLines = d.sales.length
      ? d.sales
          .map(
            (s) => `<div class="row sm"><span>${esc(new Date(s.saleDate).toLocaleTimeString("es-HN", { hour: "2-digit", minute: "2-digit" }))} ${esc(s.invoiceNumber ?? s.id.slice(0, 6))} (${esc(s.terms)})</span><span>${money(s.total, sym)}</span></div>`,
          )
          .join("")
      : `<div class="sub">Sin ventas registradas</div>`;

    return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8"/>
<title>${esc(`Cierre detallado 80mm ${dateStr}`)}</title>
<style>
  @page { size: 80mm auto; margin: 2mm; }
  body { font-family: "Courier New", Courier, monospace; width: 72mm; margin: 0 auto; color: #000; font-size: 11px; line-height: 1.35; }
  .center { text-align: center; }
  .title { font-size: 13px; font-weight: 700; text-transform: uppercase; }
  .sep { border-top: 1px dashed #000; margin: 6px 0; }
  .sec { font-weight: 700; text-transform: uppercase; margin: 6px 0 3px; font-size: 11px; }
  .row { display: flex; justify-content: space-between; gap: 6px; }
  .row.bold { font-weight: 700; font-size: 12px; }
  .row.sm { font-size: 10px; }
  .sub { font-size: 10px; color: #222; padding-left: 4px; }
  .line { margin-bottom: 3px; }
  .sig { margin-top: 18px; border-top: 1px solid #000; padding-top: 3px; text-align: center; font-size: 10px; }
  @media screen { body { border: 1px solid #ccc; padding: 10px; margin: 12px auto; background: #fff; } }
</style>
</head>
<body>
  <div class="center">
    <div class="title">${esc(orgName)}</div>
    <div><strong>CIERRE DETALLADO DE CAJA</strong></div>
    <div>Fecha: ${esc(dateStr)}</div>
    <div>Cajero: ${esc(userDisplay)}</div>
    <div>${sess ? `${esc(new Date(sess.openedAt).toLocaleTimeString("es-HN", { hour: "2-digit", minute: "2-digit" }))} - ${sess.closedAt ? esc(new Date(sess.closedAt).toLocaleTimeString("es-HN", { hour: "2-digit", minute: "2-digit" })) : "ABIERTO"}` : "SIN SESION"}</div>
  </div>
  <div class="sep"></div>
  <div class="sec">Cuadre de efectivo</div>
  <div class="row"><span>Fondo inicial</span><span>${money(opening, sym)}</span></div>
  <div class="row"><span>Ventas efectivo</span><span>${money(d.efectivoVentasTotal, sym)}</span></div>
  <div class="row"><span>Abonos efectivo</span><span>${money(creditCash, sym)}</span></div>
  <div class="row"><span>Gastos turno</span><span>-${money(d.gastosSesion, sym)}</span></div>
  <div class="row"><span>Movimientos netos</span><span>${money(d.movementNet, sym)}</span></div>
  <div class="sep"></div>
  <div class="row bold"><span>EFECTIVO ESPERADO</span><span>${money(d.efectivoCajaSugerido, sym)}</span></div>
  <div class="row"><span>Efectivo contado</span><span>${sess && sess.closingCash != null ? money(sess.closingCash, sym) : "—"}</span></div>
  <div class="row bold"><span>DIFERENCIA</span><span>${d.cashDifference != null ? money(d.cashDifference, sym) : "—"}</span></div>
  <div class="sep"></div>
  <div class="sec">Resumen de ventas (${d.saleCount})</div>
  <div class="row"><span>Efectivo / Contado</span><span>${money(d.efectivoVentasTotal, sym)}</span></div>
  <div class="row"><span>Tarjeta</span><span>${money(d.tarjetaTotal, sym)}</span></div>
  <div class="row"><span>Transferencia</span><span>${money(d.transferenciaTotal ?? 0, sym)}</span></div>
  ${(d.otrosNoEfectivoTotal ?? 0) > 0 ? `<div class="row"><span>Deposito/Cheque</span><span>${money(d.otrosNoEfectivoTotal ?? 0, sym)}</span></div>` : ""}
  <div class="row"><span>Credito facturado</span><span>${money(d.creditoTotal, sym)}</span></div>
  <div class="row"><span>Credito pendiente</span><span>${money(d.creditoPendiente, sym)}</span></div>
  <div class="row bold"><span>TOTAL VENTAS</span><span>${money(d.ventasTotal, sym)}</span></div>
  <div class="sep"></div>
  <div class="sec">Movimientos manuales (${d.movements.length})</div>
  ${movLines}
  <div class="sep"></div>
  <div class="sec">Detalle de ventas (${d.sales.length})</div>
  ${saleLines}
  <div class="sep"></div>
  <div class="sig">Firma del cajero</div>
  <div class="sig">Firma del supervisor</div>
  <div class="center sub" style="margin-top:8px;">Impreso desde MultiPOS</div>
${printScript}
</body>
</html>`;
  }

  const rows = d.movements
    .map(
      (m) =>
        `<tr><td>${esc(new Date(m.createdAt).toLocaleString("es-HN"))}</td><td>${esc(m.category)}</td><td class="r">${esc(
          money(m.amount, sym)
        )}</td><td>${m.hasVoucher ? "Sí" : ""}</td><td>${esc(m.note ?? "")}</td></tr>`
    )
    .join("");
  const saleRows = d.sales
    .map(
      (s) =>
        `<tr><td>${esc(new Date(s.saleDate).toLocaleString("es-HN"))}</td><td>${esc(s.invoiceNumber ?? "—")}</td><td>${esc(
          s.terms
        )}</td><td class="r">${esc(money(s.total, sym))}</td><td class="r">${esc(money(s.paid, sym))}</td></tr>`
    )
    .join("");

  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8"/>
<title>${esc(`Cierre de caja ${dateStr}`)}</title>
<style>
  body{font-family:system-ui,Segoe UI,sans-serif;margin:1.2rem;color:#1c1917;font-size:13px;}
  h1{font-size:1.15rem;margin:0 0 .25rem;}
  .muted{color:#57534e;font-size:12px;margin-bottom:1rem;}
  table{border-collapse:collapse;width:100%;margin:.75rem 0;font-size:12px;}
  th,td{border:1px solid #d6d3d1;padding:6px 8px;text-align:left;}
  th{background:#f5f5f4;}
  .r{text-align:right;}
  .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(11rem,1fr));gap:.5rem;margin:.75rem 0;}
  .box{border:1px solid #d6d3d1;border-radius:8px;padding:8px 10px;background:#fafaf9;}
  .box label{display:block;font-size:10px;text-transform:uppercase;color:#78716c;font-weight:600;}
  .box .v{font-weight:700;margin-top:4px;}
  @media print{body{margin:.5cm;} .noprint{display:none;}}
</style>
</head>
<body>
<h1>Reporte de cierre de caja</h1>
<p class="muted">${esc(orgName)} · Fecha consulta: ${esc(dateStr)} · Cajero: ${esc(userDisplay)}</p>
<div class="grid">
  <div class="box"><label>Turno</label><div class="v">${sess ? esc(new Date(sess.openedAt).toLocaleString("es-HN")) + " — " + (sess.closedAt ? esc(new Date(sess.closedAt).toLocaleString("es-HN")) : "abierto") : "Sin sesión"}</div></div>
  <div class="box"><label>Fondo inicial</label><div class="v">${sess ? esc(money(sess.openingCash, sym)) : "—"}</div></div>
  <div class="box"><label>Efectivo contado al cierre</label><div class="v">${sess && sess.closingCash != null ? esc(money(sess.closingCash, sym)) : "—"}</div></div>
  <div class="box"><label>Efectivo esperado (sugerido)</label><div class="v">${esc(money(d.efectivoCajaSugerido, sym))}</div></div>
  <div class="box"><label>Diferencia caja</label><div class="v">${d.cashDifference != null ? esc(money(d.cashDifference, sym)) : "—"}</div></div>
  <div class="box"><label>Ventas (tickets)</label><div class="v">${d.saleCount}</div></div>
  <div class="box"><label>Total ventas</label><div class="v">${esc(money(d.ventasTotal, sym))}</div></div>
  <div class="box"><label>Contado / tarjeta / crédito</label><div class="v">${esc(money(d.contadoTotal, sym))} / ${esc(money(d.tarjetaTotal, sym))} / ${esc(
    money(d.creditoTotal, sym)
  )}</div></div>
  <div class="box"><label>Transferencias (no entran a caja)</label><div class="v">${esc(money(d.transferenciaTotal ?? 0, sym))}</div></div>${
    (d.otrosNoEfectivoTotal ?? 0) > 0
      ? `\n  <div class="box"><label>Depósito / cheque (no entran a caja)</label><div class="v">${esc(money(d.otrosNoEfectivoTotal ?? 0, sym))}</div></div>`
      : ""
  }
  <div class="box"><label>Gastos sesión</label><div class="v">${esc(money(d.gastosSesion, sym))}</div></div>
  <div class="box"><label>Movimientos netos</label><div class="v">${esc(money(d.movementNet, sym))}</div></div>
</div>
<h2 style="font-size:1rem;margin-top:1.25rem;">Movimientos de caja</h2>
<table><thead><tr><th>Fecha</th><th>Categoría</th><th class="r">Monto</th><th>Compr.</th><th>Nota</th></tr></thead><tbody>${
    rows || `<tr><td colspan="5">Sin movimientos</td></tr>`
  }</tbody></table>
<h2 style="font-size:1rem;margin-top:1.25rem;">Ventas del periodo</h2>
<table><thead><tr><th>Fecha</th><th>Factura</th><th>Términos</th><th class="r">Total</th><th class="r">Pagado</th></tr></thead><tbody>${
    saleRows || `<tr><td colspan="5">Sin ventas</td></tr>`
  }</tbody></table>
<p class="muted noprint" style="margin-top:1.5rem;">Generado por MultiPOS · Use Imprimir del navegador para guardar PDF.</p>
${printScript}
</body>
</html>`;
}
