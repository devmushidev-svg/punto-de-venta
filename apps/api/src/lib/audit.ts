/**
 * Bitácora: quién hizo qué y cuándo. Un middleware llama a `describeAuditEvent`
 * tras cada operación exitosa; la descripción vive aquí, no en cada ruta.
 *
 * Nunca se guarda el cuerpo crudo de la petición (puede traer contraseñas):
 * cada regla extrae solo los campos que muestra.
 */
import { prisma } from "./prisma.js";

export type AuditEntry = {
  action: string;
  entityType: AuditEntity;
  entityId?: string | null;
  summary: string;
  detail?: Record<string, unknown>;
};

export type AuditEntity =
  | "venta"
  | "producto"
  | "caja"
  | "compra"
  | "gasto"
  | "cuenta"
  | "inventario"
  | "usuario"
  | "configuracion"
  | "cliente"
  | "proveedor"
  | "planilla"
  | "sesion";

export const AUDIT_ENTITY_LABELS: Record<AuditEntity, string> = {
  venta: "Ventas",
  producto: "Productos",
  caja: "Caja",
  compra: "Compras",
  gasto: "Gastos",
  cuenta: "Cuentas por cobrar y pagar",
  inventario: "Inventario",
  usuario: "Usuarios",
  configuracion: "Configuración",
  cliente: "Clientes",
  proveedor: "Proveedores",
  planilla: "Planillas",
  sesion: "Inicios de sesión",
};

type Obj = Record<string, unknown>;

export type AuditInput = {
  /** "METHOD /api/ruta/:param", como en el manifiesto de autorización. */
  route: string;
  params: Record<string, string>;
  body: Obj;
  res: Obj;
  before: Obj | null;
};

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});

export function money(v: unknown): string {
  const n = num(v) ?? 0;
  return `L ${n.toLocaleString("es-HN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function hnDateTime(v: unknown): string {
  const d = v instanceof Date ? v : typeof v === "string" ? new Date(v) : null;
  if (!d || Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("es-HN", { timeZone: "America/Tegucigalpa", dateStyle: "short", timeStyle: "short" });
}

const TERMS: Record<string, string> = {
  CONTADO: "contado",
  EFECTIVO: "efectivo",
  TARJETA: "tarjeta",
  TRANSFERENCIA: "transferencia",
  DEPOSITO: "depósito",
  CHEQUE: "cheque",
  CREDITO: "crédito",
};
const termsLabel = (v: unknown) => TERMS[str(v).toUpperCase()] ?? str(v).toLowerCase();
const ROLE_LABELS: Record<string, string> = { admin: "administrador", cajero: "cajero", vendedor: "vendedor" };
const roleLabel = (v: unknown) => ROLE_LABELS[str(v)] ?? str(v);
const MOVEMENT_LABELS: Record<string, string> = { RETIRO: "Retiro", GASTO: "Gasto", INGRESO: "Ingreso", DEPOSITO: "Depósito" };
const SETTINGS_SECTIONS: Record<string, string> = {
  invoice: "facturación y SAR",
  general: "general",
  ticket: "ticket",
  pos: "punto de venta",
  posBehavior: "comportamiento de venta",
  printing: "impresión",
};

function invoiceOf(sale: Obj): string {
  return str(sale.invoiceNumber) || `#${str(sale.id).slice(-6)}`;
}

function customerName(sale: Obj): string {
  return str(obj(sale.customer).name);
}

/** Lista legible de cambios campo por campo: "Total: L 500.00 → L 450.00". */
function changes(before: Obj | null, after: Obj, fields: [key: string, label: string, fmt?: (v: unknown) => string][]): string[] {
  if (!before) return [];
  const out: string[] = [];
  for (const [key, label, fmt = (v: unknown) => (v === null || v === undefined || v === "" ? "—" : String(v))] of fields) {
    if (!(key in after)) continue;
    const a = before[key];
    const b = after[key];
    const same = a instanceof Date || b instanceof Date || key.endsWith("Date") ? hnDateTime(a) === hnDateTime(b) : JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
    if (!same) out.push(`${label}: ${fmt(a)} → ${fmt(b)}`);
  }
  return out;
}

const withChanges = (base: string, list: string[]) => (list.length ? `${base}. ${list.join("; ")}` : base);

type Rule = (i: AuditInput) => AuditEntry | null;

const RULES: Record<string, Rule> = {
  "POST /api/sales": ({ res }) => {
    const sale = obj(res.sale ?? res);
    const cliente = customerName(sale);
    return {
      action: "Registró venta",
      entityType: "venta",
      entityId: str(sale.id),
      summary: `Venta ${invoiceOf(sale)} por ${money(sale.total)} (${termsLabel(sale.terms)})${cliente ? ` a ${cliente}` : ""}`,
    };
  },
  "PATCH /api/sales/:id": ({ res, before, params }) => {
    const sale = obj(res.sale ?? res);
    const after = { ...sale, customerName: customerName(sale) };
    const list = changes(before, after, [
      ["total", "Total", money],
      ["saleDate", "Fecha", hnDateTime],
      ["terms", "Términos", termsLabel],
      ["customerName", "Cliente"],
      ["paid", "Pagado", money],
      ["lineCount", "Líneas"],
    ]);
    return {
      action: "Editó factura",
      entityType: "venta",
      entityId: params.id,
      summary: withChanges(`Editó la factura ${invoiceOf(before ?? sale)}`, list),
      detail: { antes: before, despues: { total: sale.total, saleDate: sale.saleDate, terms: sale.terms, customerName: after.customerName, paid: sale.paid } },
    };
  },
  "DELETE /api/sales/:id": ({ before, body, params }) => ({
    action: "Eliminó factura",
    entityType: "venta",
    entityId: params.id,
    summary: `Eliminó la factura ${before ? invoiceOf(before) : params.id} por ${money(before?.total)}. Motivo: ${str(body.reason) || "—"}`,
  }),
  "POST /api/sales/:id/returns": ({ res, body, params }) => ({
    action: "Registró devolución",
    entityType: "venta",
    entityId: params.id,
    summary: `Devolución de productos por ${money(res.amount)}. Motivo: ${str(body.reason) || "—"}`,
  }),
  "POST /api/quotes/:id/convert-to-sale": ({ res, params }) => {
    const sale = obj(res.sale ?? res);
    return { action: "Convirtió cotización", entityType: "venta", entityId: str(sale.id) || params.id, summary: `Convirtió una cotización en la venta ${invoiceOf(sale)} por ${money(sale.total)}` };
  },
  "POST /api/products": ({ res }) => ({
    action: "Creó producto",
    entityType: "producto",
    entityId: str(res.id),
    summary: `Creó el producto ${str(res.name)}${str(res.sku) ? ` (${str(res.sku)})` : ""}: precio ${money(res.price)}, existencia ${num(res.stock) ?? 0}`,
  }),
  "PATCH /api/products/:id": ({ res, before, params }) => ({
    action: "Editó producto",
    entityType: "producto",
    entityId: params.id,
    summary: withChanges(
      `Editó el producto ${str(before?.name) || str(res.name)}`,
      changes(before, res, [
        ["name", "Nombre"],
        ["sku", "Código"],
        ["price", "Precio", money],
        ["price2", "Precio 2", money],
        ["price3", "Precio 3", money],
        ["price4", "Precio 4", money],
        ["cost", "Costo", money],
        ["stock", "Existencia"],
        ["active", "Activo", (v) => (v ? "sí" : "no")],
      ]),
    ),
  }),
  "DELETE /api/products/:id": ({ before, params }) => ({
    action: "Eliminó producto",
    entityType: "producto",
    entityId: params.id,
    summary: `Eliminó el producto ${str(before?.name) || params.id}`,
  }),
  "POST /api/purchases": ({ res }) => {
    const proveedor = str(obj(res.supplier).name);
    return {
      action: "Registró compra",
      entityType: "compra",
      entityId: str(res.id),
      summary: `Compra por ${money(res.total)} (${termsLabel(res.terms)})${proveedor ? ` a ${proveedor}` : ""}${str(res.reference) ? `, ref. ${str(res.reference)}` : ""}`,
    };
  },
  "POST /api/expenses": ({ res }) => ({
    action: "Registró gasto",
    entityType: "gasto",
    entityId: str(res.id),
    summary: `Gasto de ${money(res.amount)} en ${str(res.category) || "sin categoría"}${str(res.notes) ? `: ${str(res.notes)}` : ""}`,
  }),
  "POST /api/cash-sessions/open": ({ res }) => ({
    action: "Abrió caja",
    entityType: "caja",
    entityId: str(res.id),
    summary: `Abrió caja con fondo de ${money(res.openingCash)}`,
  }),
  "POST /api/cash-sessions/:id/close": ({ res, params }) => {
    const diff = num(res.cashDifference);
    return {
      action: "Cerró caja",
      entityType: "caja",
      entityId: params.id,
      summary: `Cerró caja: contado ${money(res.closingCash)}, esperado ${money(res.expectedCash)}${diff === null ? "" : diff === 0 ? ", cuadra" : `, ${diff < 0 ? "faltante" : "sobrante"} de ${money(Math.abs(diff))}`}`,
    };
  },
  "POST /api/cash-movements": ({ res }) => ({
    action: "Movimiento de caja",
    entityType: "caja",
    entityId: str(res.id),
    summary: `${MOVEMENT_LABELS[str(res.category)] ?? str(res.category)} de ${money(res.amount)}${str(res.note) ? `: ${str(res.note)}` : ""}`,
  }),
  "PATCH /api/cash-movements/:id": ({ res, before, params }) => ({
    action: "Editó movimiento de caja",
    entityType: "caja",
    entityId: params.id,
    summary: withChanges("Editó un movimiento de caja", changes(before, res, [["amount", "Monto", money], ["category", "Tipo"], ["note", "Nota"]])),
  }),
  "POST /api/accounts/receivable/:saleId/pay": ({ res, body, params }) => ({
    action: "Abono de cliente",
    entityType: "cuenta",
    entityId: params.saleId,
    summary: `Abono de ${money(body.amount)} a la factura ${invoiceOf(res)}${customerName(res) ? ` de ${customerName(res)}` : ""}`,
  }),
  "POST /api/accounts/receivable/:saleId/surcharge": ({ res, body, params }) => ({
    action: "Recargo a cliente",
    entityType: "cuenta",
    entityId: params.saleId,
    summary: `Recargo de ${money(body.amount)} a la factura ${invoiceOf(res)}`,
  }),
  "POST /api/accounts/payable/:purchaseId/pay": ({ res, body, params }) => ({
    action: "Pago a proveedor",
    entityType: "cuenta",
    entityId: params.purchaseId,
    summary: `Pago de ${money(body.amount)} a ${str(obj(res.supplier).name) || "proveedor"}${str(res.reference) ? `, compra ${str(res.reference)}` : ""}`,
  }),
  "POST /api/accounts/payable/:purchaseId/surcharge": ({ body, params }) => ({
    action: "Recargo de proveedor",
    entityType: "cuenta",
    entityId: params.purchaseId,
    summary: `Recargo de ${money(body.amount)} a una compra`,
  }),
  "POST /api/stock-adjustments": ({ res, body }) => ({
    action: "Ajustó inventario",
    entityType: "inventario",
    entityId: str(res.id),
    summary: `Ajuste de inventario de ${Array.isArray(body.lines) ? body.lines.length : 0} producto(s). Motivo: ${str(body.reason) || "—"}`,
  }),
  "POST /api/stock-transfers/:id/send": ({ params }) => ({ action: "Envió traslado", entityType: "inventario", entityId: params.id, summary: "Envió un traslado entre bodegas" }),
  "POST /api/stock-transfers/:id/receive": ({ params }) => ({ action: "Recibió traslado", entityType: "inventario", entityId: params.id, summary: "Recibió un traslado entre bodegas" }),
  "POST /api/stock-transfers/:id/cancel": ({ params }) => ({ action: "Canceló traslado", entityType: "inventario", entityId: params.id, summary: "Canceló un traslado entre bodegas" }),
  "POST /api/users": ({ res }) => ({
    action: "Creó usuario",
    entityType: "usuario",
    entityId: str(res.id),
    summary: `Creó el usuario ${str(res.username)} (${roleLabel(res.role)})`,
  }),
  "PATCH /api/users/:id": ({ res, before, body, params }) => {
    const list = changes(before, res, [
      ["displayName", "Nombre"],
      ["role", "Rol", roleLabel],
      ["active", "Estado", (v) => (v ? "activo" : "desactivado")],
    ]);
    if (before && "permissionsJson" in res && before.permissionsJson !== res.permissionsJson) list.push("cambió los permisos");
    if (str(body.password)) list.push("cambió la contraseña");
    return { action: "Editó usuario", entityType: "usuario", entityId: params.id, summary: withChanges(`Editó el usuario ${str(before?.username) || str(res.username)}`, list) };
  },
  "PATCH /api/settings": ({ body }) => {
    const sections = Object.keys(body).map((k) => SETTINGS_SECTIONS[k] ?? k);
    return { action: "Cambió configuración", entityType: "configuracion", summary: `Cambió la configuración${sections.length ? ` (${sections.join(", ")})` : ""}` };
  },
  "PATCH /api/organizations/current": () => ({ action: "Editó la empresa", entityType: "configuracion", summary: "Editó los datos de la empresa" }),
  "POST /api/backup/import": () => ({ action: "Restauró respaldo", entityType: "configuracion", summary: "Restauró un respaldo de datos" }),
  "POST /api/import/excel": () => ({ action: "Importó Excel", entityType: "producto", summary: "Importó datos desde Excel" }),
  "POST /api/import/smart": ({ res }) => ({
    action: "Importó Excel",
    entityType: "producto",
    summary: `Importó desde Excel: ${num(res.created) ?? 0} nuevos y ${num(res.updated) ?? 0} actualizados`,
  }),
  "POST /api/sellers": ({ res }) => ({
    action: "Agregó vendedor",
    entityType: "venta",
    entityId: str(obj(res.seller).id),
    summary: `Agregó el vendedor ${str(obj(res.seller).name)}${str(res.authorizedBy) ? ` (autorizó ${str(res.authorizedBy)})` : ""}`,
  }),
  "PATCH /api/sellers/:id": ({ res, params }) => ({
    action: "Renombró vendedor",
    entityType: "venta",
    entityId: params.id,
    summary: `Renombró el vendedor ${str(res.oldName)} → ${str(obj(res.seller).name)}${str(res.authorizedBy) ? ` (autorizó ${str(res.authorizedBy)})` : ""}`,
  }),
  "DELETE /api/sellers/:id": ({ res, params }) => ({
    action: "Quitó vendedor",
    entityType: "venta",
    entityId: params.id,
    summary: `Quitó el vendedor ${str(obj(res.seller).name)}${str(res.authorizedBy) ? ` (autorizó ${str(res.authorizedBy)})` : ""}`,
  }),
  "POST /api/customers": ({ res }) => ({ action: "Creó cliente", entityType: "cliente", entityId: str(res.id), summary: `Creó el cliente ${str(res.name)}` }),
  "PATCH /api/customers/:id": ({ res, before, params }) => {
    const list = changes(before, res, [["name", "Nombre"], ["phone", "Teléfono"], ["address", "Dirección"], ["taxId", "RTN"]]);
    // La venta reenvía los datos del cliente en cada cobro: si nada cambió, no es una edición.
    if (before && list.length === 0) return null;
    return { action: "Editó cliente", entityType: "cliente", entityId: params.id, summary: withChanges(`Editó el cliente ${str(before?.name) || str(res.name)}`, list) };
  },
  "POST /api/suppliers": ({ res }) => ({ action: "Creó proveedor", entityType: "proveedor", entityId: str(res.id), summary: `Creó el proveedor ${str(res.name)}` }),
  "PATCH /api/suppliers/:id": ({ res, before, params }) => ({ action: "Editó proveedor", entityType: "proveedor", entityId: params.id, summary: `Editó el proveedor ${str(before?.name) || str(res.name)}` }),
  "POST /api/payroll-periods": ({ res, body }) => ({ action: "Creó planilla", entityType: "planilla", entityId: str(res.id), summary: `Creó la planilla ${num(body.month) ?? ""}/${num(body.year) ?? ""}` }),
  "PATCH /api/payroll-periods/:id": ({ body, params }) => ({
    action: "Editó planilla",
    entityType: "planilla",
    entityId: params.id,
    summary: str(body.status) ? `Cambió la planilla a ${str(body.status).toLowerCase()}` : "Editó una planilla",
  }),
};

export function describeAuditEvent(input: AuditInput): AuditEntry | null {
  const rule = RULES[input.route];
  return rule ? rule(input) : null;
}

export function isAuditedRoute(route: string): boolean {
  return route in RULES;
}

/** Estado anterior, solo para las rutas que muestran "antes → después". */
export async function loadAuditBefore(route: string, params: Record<string, string>, orgId: string): Promise<Obj | null> {
  const id = params.id;
  if (!id) return null;
  const where = { id, organizationId: orgId };
  switch (route) {
    case "PATCH /api/sales/:id":
    case "DELETE /api/sales/:id": {
      const s = await prisma.sale.findFirst({
        where,
        select: { id: true, invoiceNumber: true, total: true, saleDate: true, terms: true, paid: true, customer: { select: { name: true } }, _count: { select: { lines: true } } },
      });
      return s ? { ...s, customerName: s.customer?.name ?? "", lineCount: s._count.lines } : null;
    }
    case "PATCH /api/products/:id":
    case "DELETE /api/products/:id":
      return prisma.product.findFirst({ where, select: { name: true, sku: true, price: true, price2: true, price3: true, price4: true, cost: true, stock: true, active: true } });
    case "PATCH /api/users/:id":
      return prisma.user.findFirst({ where, select: { username: true, displayName: true, role: true, active: true, permissionsJson: true } });
    case "PATCH /api/cash-movements/:id":
      return prisma.cashMovement.findFirst({ where: { id }, select: { amount: true, category: true, note: true } });
    case "PATCH /api/customers/:id":
      return prisma.customer.findFirst({ where, select: { name: true, phone: true, address: true, taxId: true } });
    case "PATCH /api/suppliers/:id":
      return prisma.supplier.findFirst({ where, select: { name: true } });
    default:
      return null;
  }
}

/** Saca los parámetros comparando el patrón ("/api/sales/:id") con la ruta real. */
export function matchParams(pattern: string, path: string): Record<string, string> {
  const p = pattern.split("/");
  const a = path.split("/");
  const out: Record<string, string> = {};
  p.forEach((seg, i) => {
    if (seg.startsWith(":") && a[i] !== undefined) out[seg.slice(1)] = decodeURIComponent(a[i]);
  });
  return out;
}

// shortcut: la API crea su propia tabla la primera vez, para no exigir un SQL manual en Supabase.
// La misma definición está en prisma/schema.prisma (model AuditLog) y en docs/sql/2026-11-30-bitacora.sql.
let ensured: Promise<void> | null = null;
export function ensureAuditTable(): Promise<void> {
  ensured ??= (async () => {
    await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "AuditLog" (
      "id" TEXT NOT NULL,
      "organizationId" TEXT NOT NULL,
      "userId" TEXT,
      "action" TEXT NOT NULL,
      "entityType" TEXT NOT NULL,
      "entityId" TEXT,
      "summary" TEXT NOT NULL,
      "detailJson" TEXT NOT NULL DEFAULT '{}',
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
    )`);
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "AuditLog_organizationId_createdAt_idx" ON "AuditLog"("organizationId", "createdAt")`);
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "AuditLog_entityType_entityId_idx" ON "AuditLog"("entityType", "entityId")`);
    // Supabase expone las tablas de public por su API REST: sin políticas, RLS deja todo cerrado.
    await prisma.$executeRawUnsafe(`ALTER TABLE "AuditLog" ENABLE ROW LEVEL SECURITY`);
  })().catch((e) => {
    ensured = null;
    throw e;
  });
  return ensured;
}

/** Escribe sin romper nunca la operación que se está registrando. */
export async function writeAudit(orgId: string, userId: string | null, entry: AuditEntry): Promise<void> {
  try {
    await ensureAuditTable();
    await prisma.auditLog.create({
      data: {
        organizationId: orgId,
        userId,
        action: entry.action,
        entityType: entry.entityType,
        entityId: entry.entityId || null,
        summary: entry.summary.slice(0, 1000),
        detailJson: JSON.stringify(entry.detail ?? {}),
      },
    });
  } catch (e) {
    console.error("[bitacora] no se pudo registrar:", entry.action, e instanceof Error ? e.message : e);
  }
}
