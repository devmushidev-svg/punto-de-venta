// Pruebas E2E por módulo contra una API local con datos demo (ADMIN/admin, CAJERO/cajero, empresa "demo").
// Nunca contra producción: crea y modifica datos.
// Uso: node scripts/e2e-modulos.mjs http://127.0.0.1:3001
const A = process.argv[2] || "http://127.0.0.1:3001";
const results = [];
let failures = 0;

async function call(token, method, path, body) {
  const res = await fetch(A + path, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let data = null;
  try { data = await res.json(); } catch { /* sin cuerpo */ }
  return { status: res.status, data };
}

/** expected: número, lista de números, o función (status) => bool. */
function check(modulo, caso, r, expected, extra = "") {
  const ok = typeof expected === "function" ? expected(r.status) : [].concat(expected).includes(r.status);
  const fail = !ok || r.status >= 500;
  if (fail) failures++;
  results.push({ modulo, caso, status: r.status, ok: !fail, detalle: fail ? JSON.stringify(r.data).slice(0, 160) : extra });
  return r;
}
const ok2xx = (s) => s >= 200 && s < 300;
const is4xx = (s) => s >= 400 && s < 500;

async function login(username, password) {
  const r = await call(null, "POST", "/auth/login", { organizationSlug: "demo", username, password });
  if (!r.data?.token) throw new Error(`login ${username}: ${r.status} ${JSON.stringify(r.data)}`);
  return r.data.token;
}

const admin = await login("ADMIN", "admin");
const cajero = await login("CAJERO", "cajero");
const stamp = Date.now().toString(36);

const prods = (await call(admin, "GET", "/api/products?pageSize=200")).data;
const productList = Array.isArray(prods) ? prods : prods?.items || prods?.products || [];
const stocked = productList.find((p) => p.productType !== "SERVICIO" && p.stock >= 20 && !p.esGranel) || productList[0];
const P = stocked?.id;
const stockOf = async (id) => {
  const r = await call(admin, "GET", `/api/products/${id}`);
  return r.data?.stock ?? r.data?.product?.stock;
};

// ───────── Caja ─────────
{
  const M = "Caja";
  const cur = await call(admin, "GET", "/api/cash-sessions/current");
  if (cur.data?.id && !cur.data.closedAt) await call(admin, "POST", `/api/cash-sessions/${cur.data.id}/close`, { closingCash: cur.data.expectedCash ?? 0 });
  check(M, "abrir con fondo negativo", await call(admin, "POST", "/api/cash-sessions/open", { openingCash: -100 }), is4xx);
  check(M, "abrir con 3 decimales", await call(admin, "POST", "/api/cash-sessions/open", { openingCash: 10.555 }), is4xx);
  check(M, "abrir con texto", await call(admin, "POST", "/api/cash-sessions/open", { openingCash: "mil" }), is4xx);
  const open = check(M, "abrir con L 1000", await call(admin, "POST", "/api/cash-sessions/open", { openingCash: 1000 }), ok2xx);
  const sid = open.data?.id ?? open.data?.session?.id;
  check(M, "abrir otra vez con caja abierta", await call(admin, "POST", "/api/cash-sessions/open", { openingCash: 500 }), (s) => is4xx(s) || ok2xx(s), "devuelve la abierta o rechaza");
  check(M, "ingreso de L 50", await call(admin, "POST", "/api/cash-movements", { sessionId: sid, category: "INGRESO", amount: 50, note: "e2e" }), ok2xx);
  check(M, "retiro de L 25", await call(admin, "POST", "/api/cash-movements", { sessionId: sid, category: "RETIRO", amount: 25, note: "e2e" }), ok2xx);
  check(M, "movimiento con monto negativo", await call(admin, "POST", "/api/cash-movements", { sessionId: sid, category: "INGRESO", amount: -5 }), is4xx);
  check(M, "movimiento con monto 0", await call(admin, "POST", "/api/cash-movements", { sessionId: sid, category: "INGRESO", amount: 0 }), is4xx);
  check(M, "movimiento con categoría inventada", await call(admin, "POST", "/api/cash-movements", { sessionId: sid, category: "XYZ", amount: 5 }), is4xx);
  check(M, "movimiento en sesión inexistente", await call(admin, "POST", "/api/cash-movements", { sessionId: "noexiste", category: "INGRESO", amount: 5 }), is4xx);
  check(M, "retiro mayor al efectivo", await call(admin, "POST", "/api/cash-movements", { sessionId: sid, category: "RETIRO", amount: 999999 }), (s) => is4xx(s) || ok2xx(s), "¿permite dejar la caja en negativo?");
  const diary = check(M, "diario del turno", await call(admin, "GET", "/api/cash-sessions/current/diary"), ok2xx);
  results.at(-1).detalle = `esperado=${diary.data?.summary?.expectedCash ?? diary.data?.expectedCash ?? "?"}`;
  check(M, "cajero ve su caja", await call(cajero, "GET", "/api/cash-sessions/current"), ok2xx);
  check(M, "reporte de cierre html", await call(admin, "GET", `/api/cash-diary/close-report.html?sessionId=${sid}`), (s) => ok2xx(s) || s === 404 || s === 400, "");
  globalThis.SID = sid;
}

// ───────── Clientes ─────────
{
  const M = "Clientes";
  const c = check(M, "crear cliente", await call(admin, "POST", "/api/customers", { name: `Cliente E2E ${stamp}`, taxId: "08011999123456", phone: "99990000" }), ok2xx);
  globalThis.CID = c.data?.id;
  check(M, "crear sin nombre", await call(admin, "POST", "/api/customers", { name: "" }), is4xx);
  check(M, "crear solo espacios", await call(admin, "POST", "/api/customers", { name: "   " }), is4xx);
  check(M, "nombre de 5000 caracteres", await call(admin, "POST", "/api/customers", { name: "x".repeat(5000) }), (s) => is4xx(s) || ok2xx(s), "¿limita el largo?");
  check(M, "código duplicado (se permite: \"0\" = sin código)", await call(admin, "POST", "/api/customers", { name: "Dup", code: c.data?.code }), (s) => is4xx(s) || ok2xx(s));
  check(M, "tarifa de precio 9 (se ajusta a 4)", await call(admin, "POST", "/api/customers", { name: "Tarifa mala", defaultPriceTier: 9 }), (s) => is4xx(s) || ok2xx(s));
  check(M, "editar cliente", await call(admin, "PATCH", `/api/customers/${globalThis.CID}`, { phone: "88887777" }), ok2xx);
  check(M, "editar a nombre vacío", await call(admin, "PATCH", `/api/customers/${globalThis.CID}`, { name: "" }), is4xx);
  check(M, "cliente inexistente", await call(admin, "GET", "/api/customers/noexiste"), 404);
  check(M, "cajero crea cliente", await call(cajero, "POST", "/api/customers", { name: `Cliente cajero ${stamp}` }), (s) => ok2xx(s) || s === 403, "");
}

// ───────── Proveedores ─────────
{
  const M = "Proveedores";
  const s = check(M, "crear proveedor", await call(admin, "POST", "/api/suppliers", { name: `Proveedor E2E ${stamp}`, email: "prov@example.test" }), ok2xx);
  globalThis.SUP = s.data?.id;
  check(M, "crear sin nombre", await call(admin, "POST", "/api/suppliers", { name: "" }), is4xx);
  check(M, "correo inválido", await call(admin, "POST", "/api/suppliers", { name: "Correo malo", email: "no-es-correo" }), (st) => is4xx(st) || ok2xx(st), "¿valida correo?");
  check(M, "editar proveedor", await call(admin, "PATCH", `/api/suppliers/${globalThis.SUP}`, { phone: "22223333" }), ok2xx);
  check(M, "editar a nombre vacío", await call(admin, "PATCH", `/api/suppliers/${globalThis.SUP}`, { name: "" }), is4xx);
}

// ───────── Compras y cuentas por pagar ─────────
{
  const M = "Compras";
  const before = await stockOf(P);
  const pc = check(M, "compra al contado 5 u.", await call(admin, "POST", "/api/purchases", { supplierId: globalThis.SUP, terms: "contado", reference: `F-${stamp}`, lines: [{ productId: P, qty: 5, unitCost: 10 }] }), ok2xx);
  const after = await stockOf(P);
  results.push({ modulo: M, caso: "stock sube 5 tras la compra", status: "-", ok: after === before + 5, detalle: `${before} → ${after}` }); if (after !== before + 5) failures++;
  check(M, "cantidad 0", await call(admin, "POST", "/api/purchases", { lines: [{ productId: P, qty: 0, unitCost: 10 }] }), is4xx);
  check(M, "cantidad negativa", await call(admin, "POST", "/api/purchases", { lines: [{ productId: P, qty: -3, unitCost: 10 }] }), is4xx);
  check(M, "costo negativo", await call(admin, "POST", "/api/purchases", { lines: [{ productId: P, qty: 1, unitCost: -10 }] }), is4xx);
  check(M, "sin líneas", await call(admin, "POST", "/api/purchases", { lines: [] }), is4xx);
  check(M, "producto inexistente", await call(admin, "POST", "/api/purchases", { lines: [{ productId: "noexiste", qty: 1, unitCost: 1 }] }), is4xx);
  check(M, "pagado mayor al total", await call(admin, "POST", "/api/purchases", { terms: "credito", paid: 99999, lines: [{ productId: P, qty: 1, unitCost: 10 }] }), (s) => is4xx(s) || ok2xx(s), "¿acepta pago mayor al total?");
  check(M, "cajero registra compra (sin permiso por defecto)", await call(cajero, "POST", "/api/purchases", { lines: [{ productId: P, qty: 1, unitCost: 1 }] }), 403);
  const credit = check(M, "compra a crédito L 100", await call(admin, "POST", "/api/purchases", { supplierId: globalThis.SUP, terms: "credito", paid: 0, lines: [{ productId: P, qty: 10, unitCost: 10 }] }), ok2xx);
  const purchaseId = credit.data?.id ?? credit.data?.purchase?.id;

  const N = "Cuentas por pagar";
  const ap = check(N, "lista de cuentas por pagar", await call(admin, "GET", "/api/accounts/payable"), ok2xx);
  const inList = JSON.stringify(ap.data || "").includes(purchaseId);
  results.push({ modulo: N, caso: "la compra a crédito aparece", status: "-", ok: inList, detalle: "" }); if (!inList) failures++;
  check(N, "abono de L 30", await call(admin, "POST", `/api/accounts/payable/${purchaseId}/pay`, { amount: 30 }), ok2xx);
  check(N, "abono negativo", await call(admin, "POST", `/api/accounts/payable/${purchaseId}/pay`, { amount: -5 }), is4xx);
  check(N, "abono mayor al saldo", await call(admin, "POST", `/api/accounts/payable/${purchaseId}/pay`, { amount: 99999 }), is4xx);
  check(N, "recargo de L 5", await call(admin, "POST", `/api/accounts/payable/${purchaseId}/surcharge`, { amount: 5, note: "mora" }), ok2xx);
  check(N, "recargo negativo", await call(admin, "POST", `/api/accounts/payable/${purchaseId}/surcharge`, { amount: -5 }), is4xx);
  check(N, "abono a compra inexistente", await call(admin, "POST", "/api/accounts/payable/noexiste/pay", { amount: 1 }), is4xx);
  check(N, "cajero ve cuentas por pagar (sin permiso)", await call(cajero, "GET", "/api/accounts/payable"), 403);
}

// ───────── Cuentas por cobrar (venta a crédito) ─────────
{
  const M = "Cuentas por cobrar";
  const sale = await call(admin, "POST", "/api/sales", { customerId: globalThis.CID, terms: "credito", paid: 0, clientRef: `e2e-${stamp}`, lines: [{ productId: P, qty: 1 }] });
  check(M, "venta a crédito para el cliente", sale, ok2xx);
  const saleId = sale.data?.id ?? sale.data?.sale?.id;
  const total = sale.data?.total ?? sale.data?.sale?.total;
  check(M, "lista de cuentas por cobrar", await call(admin, "GET", "/api/accounts/receivable"), ok2xx);
  check(M, "abono parcial", await call(admin, "POST", `/api/accounts/receivable/${saleId}/pay`, { amount: Math.min(10, total / 2) }), ok2xx);
  check(M, "abono negativo", await call(admin, "POST", `/api/accounts/receivable/${saleId}/pay`, { amount: -1 }), is4xx);
  check(M, "abono mayor al saldo", await call(admin, "POST", `/api/accounts/receivable/${saleId}/pay`, { amount: 999999 }), is4xx);
  check(M, "recargo", await call(admin, "POST", `/api/accounts/receivable/${saleId}/surcharge`, { amount: 3 }), ok2xx);
  check(M, "venta a crédito sin cliente", await call(admin, "POST", "/api/sales", { terms: "credito", paid: 0, clientRef: `e2e-nc-${stamp}`, lines: [{ productId: P, qty: 1 }] }), is4xx);
}

// ───────── Cotizaciones ─────────
{
  const M = "Cotizaciones";
  const q = check(M, "crear cotización", await call(admin, "POST", "/api/quotes", { customerId: globalThis.CID, notes: "e2e", lines: [{ productId: P, qty: 2 }] }), ok2xx);
  const qid = q.data?.id ?? q.data?.quote?.id;
  check(M, "sin líneas", await call(admin, "POST", "/api/quotes", { lines: [] }), is4xx);
  check(M, "cantidad negativa", await call(admin, "POST", "/api/quotes", { lines: [{ productId: P, qty: -1 }] }), is4xx);
  check(M, "precio negativo", await call(admin, "POST", "/api/quotes", { lines: [{ productId: P, qty: 1, unitPrice: -50 }] }), is4xx);
  check(M, "fecha de validez inválida", await call(admin, "POST", "/api/quotes", { validUntil: "31/02/2026", lines: [{ productId: P, qty: 1 }] }), is4xx);
  check(M, "editar cotización", await call(admin, "PATCH", `/api/quotes/${qid}`, { notes: "editada", lines: [{ productId: P, qty: 3 }] }), ok2xx);
  const before = await stockOf(P);
  check(M, "convertir a venta", await call(admin, "POST", `/api/quotes/${qid}/convert-to-sale`, {}), ok2xx);
  const after = await stockOf(P);
  results.push({ modulo: M, caso: "stock baja 3 al convertir", status: "-", ok: after === before - 3, detalle: `${before} → ${after}` }); if (after !== before - 3) failures++;
  check(M, "convertir dos veces", await call(admin, "POST", `/api/quotes/${qid}/convert-to-sale`, {}), is4xx);
  check(M, "editar una convertida", await call(admin, "PATCH", `/api/quotes/${qid}`, { lines: [{ productId: P, qty: 1 }] }), is4xx);
}

// ───────── Pedidos a proveedor ─────────
{
  const M = "Pedidos a proveedor";
  const o = check(M, "crear pedido", await call(admin, "POST", "/api/orders", { supplierId: globalThis.SUP, lines: [{ productId: P, qty: 4 }] }), ok2xx);
  const oid = o.data?.id ?? o.data?.order?.id;
  check(M, "sin líneas", await call(admin, "POST", "/api/orders", { supplierId: globalThis.SUP, lines: [] }), is4xx);
  check(M, "cantidad 0", await call(admin, "POST", "/api/orders", { lines: [{ productId: P, qty: 0 }] }), is4xx);
  check(M, "estado inventado", await call(admin, "PATCH", `/api/orders/${oid}/status`, { status: "VOLANDO" }), is4xx);
  const st = await call(admin, "PATCH", `/api/orders/${oid}/status`, { status: "SENT" });
  check(M, "marcar enviado", st, (s) => ok2xx(s) || is4xx(s), `respuesta ${st.status}`);
}

// ───────── Inventario: bodegas, traslados y ajustes ─────────
{
  const M = "Traslados";
  const l1 = check(M, "crear bodega A", await call(admin, "POST", "/api/stock-locations", { code: `A${stamp}`.slice(0, 12), name: "Bodega A E2E" }), ok2xx);
  const l2 = check(M, "crear bodega B", await call(admin, "POST", "/api/stock-locations", { code: `B${stamp}`.slice(0, 12), name: "Bodega B E2E" }), ok2xx);
  check(M, "bodega con código repetido", await call(admin, "POST", "/api/stock-locations", { code: `A${stamp}`.slice(0, 12), name: "Repetida" }), is4xx);
  const locs = (await call(admin, "GET", "/api/stock-locations")).data;
  const list = Array.isArray(locs) ? locs : locs?.items || [];
  const from = list.find((l) => l.code !== `A${stamp}`.slice(0, 12) && l.code !== `B${stamp}`.slice(0, 12))?.id || l1.data?.id;
  const to = l2.data?.id;
  check(M, "traslado a la misma bodega", await call(admin, "POST", "/api/stock-transfers", { fromLocationId: from, toLocationId: from, lines: [{ productId: P, qty: 1 }] }), is4xx);
  check(M, "traslado con cantidad negativa", await call(admin, "POST", "/api/stock-transfers", { fromLocationId: from, toLocationId: to, lines: [{ productId: P, qty: -2 }] }), is4xx);
  check(M, "traslado mayor al stock", await call(admin, "POST", "/api/stock-transfers", { fromLocationId: from, toLocationId: to, lines: [{ productId: P, qty: 999999 }] }), (s) => is4xx(s) || ok2xx(s), "¿se valida al crear o al enviar?");
  const t = check(M, "crear traslado de 2 u.", await call(admin, "POST", "/api/stock-transfers", { fromLocationId: from, toLocationId: to, lines: [{ productId: P, qty: 2 }] }), ok2xx);
  const tid = t.data?.id ?? t.data?.transfer?.id;
  check(M, "enviar traslado", await call(admin, "POST", `/api/stock-transfers/${tid}/send`, {}), ok2xx);
  check(M, "enviar dos veces", await call(admin, "POST", `/api/stock-transfers/${tid}/send`, {}), is4xx);
  check(M, "recibir traslado", await call(admin, "POST", `/api/stock-transfers/${tid}/receive`, {}), ok2xx);
  check(M, "cancelar uno ya recibido", await call(admin, "POST", `/api/stock-transfers/${tid}/cancel`, {}), is4xx);
  check(M, "imprimir traslado", await call(admin, "GET", `/api/stock-transfers/${tid}/print.html`), (s) => ok2xx(s), "");

  const N = "Auditoría / ajustes";
  const before = await stockOf(P);
  check(N, "ajuste −1 con motivo", await call(admin, "POST", "/api/stock-adjustments", { reason: "Merma", lines: [{ productId: P, qtyDelta: -1 }] }), ok2xx);
  const after = await stockOf(P);
  results.push({ modulo: N, caso: "stock baja 1 tras el ajuste", status: "-", ok: after === before - 1, detalle: `${before} → ${after}` }); if (after !== before - 1) failures++;
  check(N, "ajuste sin motivo", await call(admin, "POST", "/api/stock-adjustments", { reason: "", lines: [{ productId: P, qtyDelta: 1 }] }), is4xx);
  check(N, "ajuste con delta 0", await call(admin, "POST", "/api/stock-adjustments", { reason: "x", lines: [{ productId: P, qtyDelta: 0 }] }), is4xx);
  check(N, "ajuste que deja stock negativo", await call(admin, "POST", "/api/stock-adjustments", { reason: "Prueba", lines: [{ productId: P, qtyDelta: -999999 }] }), (s) => is4xx(s) || ok2xx(s), "¿permite stock negativo?");
  check(N, "cajero hace ajuste", await call(cajero, "POST", "/api/stock-adjustments", { reason: "x", lines: [{ productId: P, qtyDelta: 1 }] }), 403);
}

// ───────── Gastos ─────────
{
  const M = "Gastos";
  const b = check(M, "crear libro", await call(admin, "POST", "/api/expense-books", { name: `Libro E2E ${stamp}` }), ok2xx);
  const bookId = b.data?.id;
  const cat = check(M, "crear categoría", await call(admin, "POST", `/api/expense-books/${bookId}/categories`, { name: "Luz" }), ok2xx);
  check(M, "libro sin nombre", await call(admin, "POST", "/api/expense-books", { name: "" }), is4xx);
  check(M, "registrar gasto L 150", await call(admin, "POST", "/api/expenses", { category: "Luz", amount: 150, bookId, categoryId: cat.data?.id }), ok2xx);
  check(M, "gasto negativo", await call(admin, "POST", "/api/expenses", { category: "Luz", amount: -10 }), is4xx);
  check(M, "gasto en 0", await call(admin, "POST", "/api/expenses", { category: "Luz", amount: 0 }), is4xx);
  check(M, "gasto con fecha inválida", await call(admin, "POST", "/api/expenses", { category: "Luz", amount: 5, expenseDate: "2026-13-45" }), is4xx);
  check(M, "gasto sin categoría", await call(admin, "POST", "/api/expenses", { category: "", amount: 5 }), is4xx);
  check(M, "cajero registra gasto", await call(cajero, "POST", "/api/expenses", { category: "Luz", amount: 5 }), 403);
  check(M, "resumen de gastos", await call(admin, "GET", "/api/reports/expenses-summary"), ok2xx);
}

// ───────── Empleados y planillas ─────────
{
  const M = "Empleados";
  const e = check(M, "crear empleado", await call(admin, "POST", "/api/employees", { name: `Empleado E2E ${stamp}`, employeeCode: `E${stamp}`.slice(0, 10), hireDate: "2026-01-15" }), ok2xx);
  const empId = e.data?.id;
  check(M, "sin nombre", await call(admin, "POST", "/api/employees", { name: "" }), is4xx);
  check(M, "código repetido", await call(admin, "POST", "/api/employees", { name: "Otro", employeeCode: `E${stamp}`.slice(0, 10) }), is4xx);
  check(M, "fecha de ingreso inválida", await call(admin, "POST", "/api/employees", { name: "Fecha mala", hireDate: "ayer" }), is4xx);
  check(M, "editar empleado", await call(admin, "PATCH", `/api/employees/${empId}`, { position: "Cajero" }), ok2xx);

  const N = "Planillas";
  const year = 2030 + (Date.now() % 50);
  const p = check(N, "crear planilla", await call(admin, "POST", "/api/payroll-periods", { year, month: 1, lines: [{ employeeId: empId, gross: 12000, deductions: 500, net: 11500, deductionItems: [{ concept: "IHSS", amount: 500 }] }] }), ok2xx);
  const pid = p.data?.id;
  check(N, "planilla del mismo mes repetida", await call(admin, "POST", "/api/payroll-periods", { year, month: 1, lines: [] }), is4xx);
  check(N, "mes 13", await call(admin, "POST", "/api/payroll-periods", { year, month: 13, lines: [] }), is4xx);
  check(N, "sueldo negativo", await call(admin, "POST", "/api/payroll-periods", { year, month: 2, lines: [{ employeeId: empId, gross: -100, deductions: 0, net: -100 }] }), is4xx);
  check(N, "deducción mayor al sueldo", await call(admin, "POST", "/api/payroll-periods", { year, month: 3, lines: [{ employeeId: empId, gross: 100, deductions: 500, net: -400 }] }), (s) => is4xx(s) || ok2xx(s), "¿acepta neto negativo?");
  check(N, "cerrar planilla", await call(admin, "PATCH", `/api/payroll-periods/${pid}`, { status: "CERRADA" }), ok2xx);
  check(N, "editar planilla cerrada", await call(admin, "PATCH", `/api/payroll-periods/${pid}`, { lines: [{ employeeId: empId, gross: 1, deductions: 0, net: 1 }] }), is4xx);
  check(N, "resumen de planillas", await call(admin, "GET", "/api/reports/payroll-summary"), ok2xx);
  check(N, "cajero ve planillas", await call(cajero, "GET", "/api/payroll-periods"), 403);
}

// ───────── Reportes ─────────
{
  const M = "Reportes";
  for (const r of ["/api/reports/sales-summary", "/api/reports/inventory", "/api/reports/top-products", "/api/reports/expenses-summary", "/api/reports/payroll-summary"]) {
    check(M, `admin ${r.split("/").pop()}`, await call(admin, "GET", r), ok2xx);
  }
  check(M, "cajero ve reportes (sin permiso)", await call(cajero, "GET", "/api/reports/sales-summary"), 403);
  check(M, "rango de fechas al revés", await call(admin, "GET", "/api/reports/sales-summary?from=2026-12-31&to=2026-01-01"), (s) => is4xx(s) || ok2xx(s), "");
  check(M, "fecha basura", await call(admin, "GET", "/api/reports/sales-summary?from=abc&to=xyz"), (s) => is4xx(s) || ok2xx(s), "");
}

// ───────── Usuarios ─────────
{
  const M = "Usuarios";
  const u = check(M, "crear cajero", await call(admin, "POST", "/api/users", { username: `CAJ${stamp}`.toUpperCase().slice(0, 20), password: "clave1234", displayName: "Cajero E2E", role: "cajero" }), ok2xx);
  check(M, "usuario repetido", await call(admin, "POST", "/api/users", { username: `CAJ${stamp}`.toUpperCase().slice(0, 20), password: "clave1234", displayName: "Dup", role: "cajero" }), is4xx);
  check(M, "contraseña corta", await call(admin, "POST", "/api/users", { username: `X${stamp}`.toUpperCase(), password: "123", displayName: "Corta", role: "cajero" }), is4xx);
  check(M, "rol inventado", await call(admin, "POST", "/api/users", { username: `Y${stamp}`.toUpperCase(), password: "clave1234", displayName: "Rol", role: "superjefe" }), is4xx);
  check(M, "usuario con espacios y tildes", await call(admin, "POST", "/api/users", { username: "José Pérez", password: "clave1234", displayName: "Tilde", role: "cajero" }), is4xx);
  check(M, "cajero crea usuario", await call(cajero, "POST", "/api/users", { username: `Z${stamp}`.toUpperCase(), password: "clave1234", displayName: "No", role: "admin" }), 403);
  const me = (await call(admin, "GET", "/api/auth/me")).data;
  const myId = me?.user?.id ?? me?.id;
  check(M, "admin se desactiva a sí mismo", await call(admin, "PATCH", `/api/users/${myId}`, { active: false }), is4xx);
  check(M, "desactivar cajero nuevo", await call(admin, "PATCH", `/api/users/${u.data?.id}`, { active: false }), ok2xx);
}

// ───────── Configuración y empresa ─────────
{
  const M = "Configuración";
  const s = check(M, "leer ajustes", await call(admin, "GET", "/api/settings"), ok2xx);
  check(M, "guardar ajustes generales sin cambios", await call(admin, "PATCH", "/api/settings", { general: s.data?.general ?? {} }), ok2xx);
  check(M, "SAR: activar numeración sin CAI (la pantalla lo valida)", await call(admin, "PATCH", "/api/settings", { invoice: { ...(s.data?.invoice ?? {}), sar: { autoNumber: true } } }), (s) => is4xx(s) || ok2xx(s));
  check(M, "SAR: tope menor que siguiente número (las ventas quedan bloqueadas)", await call(admin, "PATCH", "/api/settings", { invoice: { ...(s.data?.invoice ?? {}), sar: { autoNumber: true, cai: "ABC-123", nextNum: 50, rangeEnd: 10, rangeValidUntil: "2027-12-31", rangeStartLabel: "000-001-01-00000001", rangeEndLabel: "000-001-01-00000010" } } }), (s) => is4xx(s) || ok2xx(s));
  // La API mezcla los campos de SAR: hay que apagar la numeración explícitamente.
  await call(admin, "PATCH", "/api/settings", { invoice: { ...(s.data?.invoice ?? {}), sar: { ...(s.data?.invoice?.sar ?? {}), autoNumber: s.data?.invoice?.sar?.autoNumber ?? false } } });
  check(M, "cajero cambia ajustes", await call(cajero, "PATCH", "/api/settings", { general: {} }), 403);
  check(M, "cajero exporta respaldo", await call(cajero, "GET", "/api/backup/export"), 403);
  const exp = await call(admin, "GET", "/api/backup/export");
  check(M, "admin exporta respaldo", exp, ok2xx, exp.data ? `${Object.keys(exp.data).length} secciones` : "");

  const N = "Empresa";
  const org = check(N, "leer empresa", await call(admin, "GET", "/api/organizations/current"), ok2xx);
  check(N, "nombre vacío", await call(admin, "PATCH", "/api/organizations/current", { name: "" }), is4xx);
  check(N, "símbolo de moneda vacío", await call(admin, "PATCH", "/api/organizations/current", { currencySymbol: "" }), is4xx);
  check(N, "guardar sin cambios", await call(admin, "PATCH", "/api/organizations/current", { name: org.data?.name ?? "Mi Empresa Demo" }), ok2xx);
  check(N, "cajero edita empresa", await call(cajero, "PATCH", "/api/organizations/current", { name: "Hackeada" }), 403);
}

// ───────── Cierre de caja ─────────
{
  const M = "Caja";
  const d = (await call(admin, "GET", "/api/cash-sessions/current/diary")).data;
  const expected = d?.summary?.expectedCash ?? d?.expectedCash;
  check(M, "cerrar con efectivo negativo", await call(admin, "POST", `/api/cash-sessions/${globalThis.SID}/close`, { closingCash: -1 }), is4xx);
  check(M, "cerrar con el esperado", await call(admin, "POST", `/api/cash-sessions/${globalThis.SID}/close`, { closingCash: expected ?? 0 }), ok2xx, `esperado ${expected}`);
  check(M, "cerrar dos veces", await call(admin, "POST", `/api/cash-sessions/${globalThis.SID}/close`, { closingCash: 0 }), is4xx);
  check(M, "movimiento en caja cerrada", await call(admin, "POST", "/api/cash-movements", { sessionId: globalThis.SID, category: "INGRESO", amount: 5 }), is4xx);
}

console.log(`\nProducto usado: ${stocked?.name} (${P})`);
let last = "";
for (const r of results) {
  if (r.modulo !== last) { console.log(`\n## ${r.modulo}`); last = r.modulo; }
  console.log(`${r.ok ? "  ok " : "  XX "} ${String(r.status).padEnd(4)} ${r.caso}${r.detalle ? "  — " + r.detalle : ""}`);
}
console.log(`\nTotal: ${results.length} casos, ${failures} con problema`);
