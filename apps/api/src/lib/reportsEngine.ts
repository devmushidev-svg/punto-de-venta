import type { PrismaClient } from "@prisma/client";
import { PERMISSION_KEYS, type PermissionKey } from "./permissions.js";
import { isCreditSaleTerm, normalizeSaleTerms } from "./saleTerms.js";

export type ReportCategory = "ventas" | "productos" | "compras" | "administracion";

export type ReportFilterKey =
  | "dateRange"
  | "term"
  | "seller"
  | "userId"
  | "customerId"
  | "supplierId"
  | "category"
  | "brand"
  | "location"
  | "productId"
  | "expiringDays";

export type ReportDefinition = {
  id: ReportId;
  category: ReportCategory;
  title: string;
  description: string;
  permission: PermissionKey;
  filters: ReportFilterKey[];
  featured?: boolean;
  landscape?: boolean;
};

export type ReportId =
  // Ventas / Facturas (14 del manual Smart POS)
  | "ventas-todas"
  | "ventas-utilidad"
  | "ventas-libro"
  | "ventas-efectivo"
  | "ventas-credito"
  | "ventas-tarjeta"
  | "ventas-transferencia"
  | "ventas-detalles-factura"
  | "ventas-productos-vendedor"
  | "ventas-productos-cliente"
  | "ventas-por-terminos"
  | "ventas-facturas-credito"
  | "ventas-por-vendedor"
  | "ventas-por-usuario"
  // Productos e Inventario (18 del manual Smart POS)
  | "productos-mas-vendidos"
  | "productos-ventas-categoria"
  | "productos-valor-inventario"
  | "productos-historial-inventario"
  | "productos-ventas-combos"
  | "productos-por-proveedor"
  | "productos-proveedores-por-producto"
  | "productos-compras-por-producto"
  | "productos-por-categoria"
  | "productos-por-marca"
  | "productos-por-ubicacion"
  | "productos-con-existencia"
  | "productos-sin-existencia"
  | "productos-almacen-minimo"
  | "productos-ventas-por-producto"
  | "productos-vencidos"
  | "productos-por-estado"
  | "productos-catalogo"
  // Compras (7 del manual Smart POS)
  | "compras-por-proveedor"
  | "compras-libro"
  | "compras-credito"
  | "compras-canceladas"
  | "compras-por-terminos"
  | "compras-por-producto"
  | "compras-productos-proveedor"
  // Administración (Gastos / Utilidad Neta y Planillas)
  | "admin-gastos-utilidad"
  | "admin-planillas";

export type ReportColumn = {
  key: string;
  label: string;
  align?: "left" | "right" | "center";
  format?: "text" | "money" | "number" | "percent" | "date";
};

export type ReportKpi = {
  label: string;
  value: number | string;
  format?: "money" | "number" | "percent" | "text";
  hint?: string;
  tone?: "default" | "primary" | "success" | "warning" | "danger";
};

export type ReportSection = {
  groupTitle?: string;
  rows: Record<string, string | number | null>[];
  subtotals?: Record<string, number>;
};

export type ReportFilters = {
  from?: string;
  to?: string;
  term?: string;
  seller?: string;
  userId?: string;
  customerId?: string;
  supplierId?: string;
  category?: string;
  brand?: string;
  location?: string;
  productId?: string;
  expiringDays?: number;
};

export type ReportResult = {
  id: ReportId;
  category: ReportCategory;
  title: string;
  subtitle: string;
  landscape: boolean;
  generatedAt: string;
  filters: ReportFilters;
  kpis: ReportKpi[];
  columns: ReportColumn[];
  sections: ReportSection[];
  totals?: Record<string, number>;
  rowCount: number;
};

export const REPORT_CATALOG: ReportDefinition[] = [
  // ── VENTAS / FACTURAS (14) ────────────────────────────────────────────────
  {
    id: "ventas-libro",
    category: "ventas",
    title: "Libro de Ventas (SAR)",
    description: "Registro diario con exento, exonerado, gravado 15%/18%, ISV y subtotales por día.",
    permission: PERMISSION_KEYS.REPORTS_VIEW,
    filters: ["dateRange"],
    featured: true,
    landscape: true,
  },
  {
    id: "ventas-utilidad",
    category: "ventas",
    title: "Utilidad de Ventas",
    description: "Venta neta, costo histórico, ganancia bruta y margen porcentual por factura.",
    permission: PERMISSION_KEYS.REPORTS_VIEW,
    filters: ["dateRange", "seller", "customerId"],
    featured: true,
    landscape: true,
  },
  {
    id: "ventas-todas",
    category: "ventas",
    title: "Todas las Ventas",
    description: "Listado completo de facturas emitidas con cliente, términos, subtotal, ISV y total.",
    permission: PERMISSION_KEYS.REPORTS_VIEW,
    filters: ["dateRange", "term", "customerId", "seller", "userId"],
    featured: true,
    landscape: true,
  },
  {
    id: "ventas-efectivo",
    category: "ventas",
    title: "Ventas en Efectivo",
    description: "Facturas cobradas al contado / efectivo en el rango de fechas.",
    permission: PERMISSION_KEYS.REPORTS_VIEW,
    filters: ["dateRange", "userId", "seller"],
  },
  {
    id: "ventas-credito",
    category: "ventas",
    title: "Ventas a Crédito",
    description: "Todas las ventas a plazo con total, abonado, saldo y fecha de vencimiento.",
    permission: PERMISSION_KEYS.REPORTS_VIEW,
    filters: ["dateRange", "customerId", "seller"],
    landscape: true,
  },
  {
    id: "ventas-tarjeta",
    category: "ventas",
    title: "Ventas con Tarjeta",
    description: "Facturas pagadas con tarjeta de débito o crédito.",
    permission: PERMISSION_KEYS.REPORTS_VIEW,
    filters: ["dateRange", "userId"],
  },
  {
    id: "ventas-transferencia",
    category: "ventas",
    title: "Ventas por Transferencia / Otros",
    description: "Transferencias (con número de referencia), depósitos y cheques.",
    permission: PERMISSION_KEYS.REPORTS_VIEW,
    filters: ["dateRange", "term", "userId"],
    landscape: true,
  },
  {
    id: "ventas-detalles-factura",
    category: "ventas",
    title: "Detalles por Facturas",
    description: "Desglose línea por línea de productos vendidos dentro de cada factura.",
    permission: PERMISSION_KEYS.REPORTS_VIEW,
    filters: ["dateRange", "customerId", "seller"],
    landscape: true,
  },
  {
    id: "ventas-productos-vendedor",
    category: "ventas",
    title: "Productos por Vendedor",
    description: "Qué artículos, cantidades e importes vendió cada vendedor.",
    permission: PERMISSION_KEYS.REPORTS_VIEW,
    filters: ["dateRange", "seller"],
    landscape: true,
  },
  {
    id: "ventas-productos-cliente",
    category: "ventas",
    title: "Productos por Cliente",
    description: "Historial de artículos adquiridos agrupados por cliente.",
    permission: PERMISSION_KEYS.REPORTS_VIEW,
    filters: ["dateRange", "customerId"],
    landscape: true,
  },
  {
    id: "ventas-por-terminos",
    category: "ventas",
    title: "Facturas por Términos",
    description: "Comparativo consolidado por forma de pago (contado, tarjeta, transferencia, crédito).",
    permission: PERMISSION_KEYS.REPORTS_VIEW,
    filters: ["dateRange"],
  },
  {
    id: "ventas-facturas-credito",
    category: "ventas",
    title: "Facturas de Crédito Pendientes",
    description: "Cartera por cobrar activa con recargos, saldo pendiente y días de mora.",
    permission: PERMISSION_KEYS.REPORTS_VIEW,
    filters: ["dateRange", "customerId"],
    landscape: true,
  },
  {
    id: "ventas-por-vendedor",
    category: "ventas",
    title: "Facturas por Vendedor",
    description: "Ventas y totales por vendedor para seguimiento y cálculo de comisiones.",
    permission: PERMISSION_KEYS.REPORTS_VIEW,
    filters: ["dateRange", "seller"],
  },
  {
    id: "ventas-por-usuario",
    category: "ventas",
    title: "Facturas por Usuario (Cajero)",
    description: "Facturas agrupadas por el usuario del sistema que las registró.",
    permission: PERMISSION_KEYS.REPORTS_VIEW,
    filters: ["dateRange", "userId"],
  },

  // ── PRODUCTOS E INVENTARIO (18) ───────────────────────────────────────────
  {
    id: "productos-mas-vendidos",
    category: "productos",
    title: "Productos más Vendidos",
    description: "Ranking de artículos con mayor volumen de venta, importe, costo y utilidad.",
    permission: PERMISSION_KEYS.REPORTS_VIEW,
    filters: ["dateRange", "category"],
    featured: true,
    landscape: true,
  },
  {
    id: "productos-valor-inventario",
    category: "productos",
    title: "Valor del Inventario",
    description: "Valuación actual a costo, valor a precio de venta y utilidad potencial.",
    permission: PERMISSION_KEYS.REPORTS_VIEW,
    filters: ["category", "brand", "location", "supplierId"],
    featured: true,
    landscape: true,
  },
  {
    id: "productos-ventas-categoria",
    category: "productos",
    title: "Ventas por Categoría",
    description: "Ventas, unidades vendidas, costo y utilidad agrupados por categoría.",
    permission: PERMISSION_KEYS.REPORTS_VIEW,
    filters: ["dateRange"],
    featured: true,
    landscape: true,
  },
  {
    id: "productos-almacen-minimo",
    category: "productos",
    title: "Productos con Almacén Mínimo",
    description: "Artículos en o bajo existencia mínima con sugerencia de reposición.",
    permission: PERMISSION_KEYS.REPORTS_VIEW,
    filters: ["category", "supplierId"],
    landscape: true,
  },
  {
    id: "productos-sin-existencia",
    category: "productos",
    title: "Productos sin Existencia",
    description: "Artículos agotados (stock en 0 o negativo) que requieren reabastecimiento.",
    permission: PERMISSION_KEYS.REPORTS_VIEW,
    filters: ["category", "supplierId"],
  },
  {
    id: "productos-con-existencia",
    category: "productos",
    title: "Productos con Existencia",
    description: "Inventario disponible actualmente en almacén (stock mayor que 0).",
    permission: PERMISSION_KEYS.REPORTS_VIEW,
    filters: ["category", "brand", "location"],
    landscape: true,
  },
  {
    id: "productos-vencidos",
    category: "productos",
    title: "Productos Vencidos / Por Vencer",
    description: "Control de lotes y fechas de vencimiento vencidas o próximas a expirar.",
    permission: PERMISSION_KEYS.REPORTS_VIEW,
    filters: ["expiringDays", "category"],
    landscape: true,
  },
  {
    id: "productos-historial-inventario",
    category: "productos",
    title: "Historial del Inventario",
    description: "Kardex global de entradas y salidas (ventas, compras, traslados y ajustes).",
    permission: PERMISSION_KEYS.REPORTS_VIEW,
    filters: ["dateRange", "productId"],
    landscape: true,
  },
  {
    id: "productos-ventas-combos",
    category: "productos",
    title: "Venta de Productos en Combos",
    description: "Ventas realizadas en paquetes/combos (KIT), ingresos y margen.",
    permission: PERMISSION_KEYS.REPORTS_VIEW,
    filters: ["dateRange"],
    landscape: true,
  },
  {
    id: "productos-ventas-por-producto",
    category: "productos",
    title: "Ventas por Producto",
    description: "Historial detallado de ventas por artículo con factura, fecha y cliente.",
    permission: PERMISSION_KEYS.REPORTS_VIEW,
    filters: ["dateRange", "productId", "category"],
    landscape: true,
  },
  {
    id: "productos-compras-por-producto",
    category: "productos",
    title: "Compras por Producto",
    description: "Historial de compras por artículo con proveedor, cantidad y costo unitario.",
    permission: PERMISSION_KEYS.REPORTS_VIEW,
    filters: ["dateRange", "productId", "supplierId"],
    landscape: true,
  },
  {
    id: "productos-por-proveedor",
    category: "productos",
    title: "Productos por Proveedor",
    description: "Catálogo de productos agrupado por su proveedor asignado.",
    permission: PERMISSION_KEYS.REPORTS_VIEW,
    filters: ["supplierId"],
    landscape: true,
  },
  {
    id: "productos-proveedores-por-producto",
    category: "productos",
    title: "Proveedores por Producto",
    description: "Qué proveedores surten cada producto según catálogo e historial de compras.",
    permission: PERMISSION_KEYS.REPORTS_VIEW,
    filters: ["productId"],
    landscape: true,
  },
  {
    id: "productos-por-categoria",
    category: "productos",
    title: "Productos por Categorías",
    description: "Inventario agrupado por categoría con subtotales de unidades y valor.",
    permission: PERMISSION_KEYS.REPORTS_VIEW,
    filters: ["category"],
    landscape: true,
  },
  {
    id: "productos-por-marca",
    category: "productos",
    title: "Productos por Marca",
    description: "Listado agrupado por marca comercial con stock y valuación.",
    permission: PERMISSION_KEYS.REPORTS_VIEW,
    filters: ["brand"],
    landscape: true,
  },
  {
    id: "productos-por-ubicacion",
    category: "productos",
    title: "Productos por Ubicación",
    description: "Existencias agrupadas por estantería/ubicación y bodegas registradas.",
    permission: PERMISSION_KEYS.REPORTS_VIEW,
    filters: ["location"],
    landscape: true,
  },
  {
    id: "productos-por-estado",
    category: "productos",
    title: "Productos por Estado",
    description: "Comparativo de productos activos e inactivos en el catálogo.",
    permission: PERMISSION_KEYS.REPORTS_VIEW,
    filters: ["category"],
  },
  {
    id: "productos-catalogo",
    category: "productos",
    title: "Catálogo de Productos",
    description: "Lista completa con código, categoría, marca, precios 1–4, costo, ISV y stock.",
    permission: PERMISSION_KEYS.REPORTS_VIEW,
    filters: ["category", "brand", "supplierId"],
    landscape: true,
  },

  // ── COMPRAS (7) ───────────────────────────────────────────────────────────
  {
    id: "compras-libro",
    category: "compras",
    title: "Libro de Compras",
    description: "Registro cronológico diario de compras con proveedor, RTN, subtotal, ISV y total.",
    permission: PERMISSION_KEYS.REPORTS_VIEW,
    filters: ["dateRange", "supplierId"],
    featured: true,
    landscape: true,
  },
  {
    id: "compras-por-proveedor",
    category: "compras",
    title: "Compras por Proveedor",
    description: "Total comprado, pagado y saldo pendiente agrupado por proveedor.",
    permission: PERMISSION_KEYS.REPORTS_VIEW,
    filters: ["dateRange", "supplierId"],
    featured: true,
    landscape: true,
  },
  {
    id: "compras-credito",
    category: "compras",
    title: "Compras de Crédito (Pendientes)",
    description: "Facturas de proveedores con saldo por pagar incluyendo recargos.",
    permission: PERMISSION_KEYS.REPORTS_VIEW,
    filters: ["dateRange", "supplierId"],
    landscape: true,
  },
  {
    id: "compras-canceladas",
    category: "compras",
    title: "Compras Pagadas / Canceladas",
    description: "Compras liquidadas totalmente con sus proveedores en el periodo.",
    permission: PERMISSION_KEYS.REPORTS_VIEW,
    filters: ["dateRange", "supplierId"],
    landscape: true,
  },
  {
    id: "compras-por-terminos",
    category: "compras",
    title: "Compras por Términos",
    description: "Resumen de compras clasificadas por condición de pago (contado, crédito, plazos).",
    permission: PERMISSION_KEYS.REPORTS_VIEW,
    filters: ["dateRange"],
  },
  {
    id: "compras-por-producto",
    category: "compras",
    title: "Compras por Producto",
    description: "Total de unidades compradas, costo promedio e inversión por producto.",
    permission: PERMISSION_KEYS.REPORTS_VIEW,
    filters: ["dateRange", "supplierId", "productId"],
    landscape: true,
  },
  {
    id: "compras-productos-proveedor",
    category: "compras",
    title: "Productos por Proveedor (Comprados)",
    description: "Qué productos y montos se adquirieron a cada proveedor.",
    permission: PERMISSION_KEYS.REPORTS_VIEW,
    filters: ["dateRange", "supplierId"],
    landscape: true,
  },

  // ── ADMINISTRACIÓN (2) ────────────────────────────────────────────────────
  {
    id: "admin-gastos-utilidad",
    category: "administracion",
    title: "Gastos y Utilidad Neta",
    description: "Gastos por libro/categoría contrastados contra la utilidad de ventas del periodo.",
    permission: PERMISSION_KEYS.EXPENSES_VIEW,
    filters: ["dateRange"],
    featured: true,
    landscape: true,
  },
  {
    id: "admin-planillas",
    category: "administracion",
    title: "Resumen de Planillas (RH)",
    description: "Periodos de planilla con detalle de bruto, deducciones y neto por empleado.",
    permission: PERMISSION_KEYS.PAYROLL_VIEW,
    filters: [],
    landscape: true,
  },
];

export const REPORT_MAP = new Map<ReportId, ReportDefinition>(REPORT_CATALOG.map((r) => [r.id, r]));

// ── Helpers ─────────────────────────────────────────────────────────────────

/** Facturas emitidas: las devoluciones restan en los montos, pero no son una factura más. */
function invoiceCount(sales: { status?: string | null }[]): number {
  return sales.filter((x) => x.status !== "DEVOLUCION").length;
}

function round2(n: number): number {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function splitTax(gross: number, taxPercent: number): { net: number; tax: number } {
  if (!Number.isFinite(gross) || !Number.isFinite(taxPercent) || taxPercent <= 0) {
    return { net: gross, tax: 0 };
  }
  const tax = gross * (taxPercent / (100 + taxPercent));
  return { net: gross - tax, tax };
}

function hnDayStart(ymd: string): Date {
  return /^\d{4}-\d{2}-\d{2}$/.test(ymd) ? new Date(`${ymd}T00:00:00-06:00`) : new Date(ymd);
}

function hnDayEnd(ymd: string): Date {
  if (/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return new Date(`${ymd}T23:59:59.999-06:00`);
  const d = new Date(ymd);
  d.setHours(23, 59, 59, 999);
  return d;
}

function formatHnDateShort(d: Date | string | null | undefined): string {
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

function formatHnDateTime(d: Date | string | null | undefined): string {
  if (!d) return "—";
  const dt = d instanceof Date ? d : new Date(d);
  if (!Number.isFinite(dt.getTime())) return "—";
  return new Intl.DateTimeFormat("es-HN", {
    timeZone: "America/Tegucigalpa",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(dt);
}

function hnDayKey(d: Date | string): string {
  const dt = d instanceof Date ? d : new Date(d);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Tegucigalpa",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(dt);
}

function hnDayHeading(d: Date | string): string {
  const dt = d instanceof Date ? d : new Date(d);
  return new Intl.DateTimeFormat("es-HN", {
    timeZone: "America/Tegucigalpa",
    weekday: "long",
    day: "2-digit",
    month: "long",
    year: "numeric",
  }).format(dt);
}

function rangeSubtitle(filters: ReportFilters): string {
  if (filters.from && filters.to) return `Del ${filters.from} al ${filters.to}`;
  if (filters.from) return `Desde ${filters.from}`;
  if (filters.to) return `Hasta ${filters.to}`;
  return "Historial completo";
}

function dateRangeWhere(from?: string, to?: string): { gte?: Date; lte?: Date } | undefined {
  if (!from && !to) return undefined;
  const r: { gte?: Date; lte?: Date } = {};
  if (from) r.gte = hnDayStart(from);
  if (to) r.lte = hnDayEnd(to);
  return r;
}

function sumFields(rows: Record<string, string | number | null>[], keys: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const k of keys) out[k] = 0;
  for (const row of rows) {
    for (const k of keys) {
      const v = Number(row[k]);
      if (Number.isFinite(v)) out[k] += v;
    }
  }
  for (const k of keys) out[k] = round2(out[k]);
  return out;
}

function groupRows(
  entries: { groupKey: string; groupTitle: string; row: Record<string, string | number | null> }[],
  subtotalKeys: string[],
): ReportSection[] {
  const map = new Map<string, { groupTitle: string; rows: Record<string, string | number | null>[] }>();
  for (const e of entries) {
    let bucket = map.get(e.groupKey);
    if (!bucket) {
      bucket = { groupTitle: e.groupTitle, rows: [] };
      map.set(e.groupKey, bucket);
    }
    bucket.rows.push(e.row);
  }
  return [...map.values()].map((b) => ({
    groupTitle: b.groupTitle,
    rows: b.rows,
    subtotals: subtotalKeys.length ? sumFields(b.rows, subtotalKeys) : undefined,
  }));
}

async function buildKitCostMap(prisma: PrismaClient, orgId: string): Promise<Map<string, number>> {
  const kitLines = await prisma.productKitLine.findMany({
    where: { kitProduct: { organizationId: orgId } },
    include: { component: { select: { cost: true } } },
  });
  const map = new Map<string, number>();
  for (const kl of kitLines) {
    map.set(kl.kitProductId, (map.get(kl.kitProductId) ?? 0) + (Number(kl.component.cost) || 0) * kl.qty);
  }
  return map;
}

function resolveLineUnitCost(
  line: { unitCost: number | null; productId: string; product: { cost: number; productType: string } },
  kitCostMap: Map<string, number>,
): number {
  if (line.unitCost != null && Number.isFinite(line.unitCost) && line.unitCost > 0) return line.unitCost;
  if (line.product.productType === "KIT") {
    const kitSum = kitCostMap.get(line.productId) ?? 0;
    if (kitSum > 0) return kitSum;
  }
  if (line.unitCost != null && Number.isFinite(line.unitCost)) return line.unitCost;
  return Number(line.product.cost) || 0;
}

function termPretty(term: string): string {
  const t = normalizeSaleTerms(term);
  const map: Record<string, string> = {
    CONTADO: "Contado",
    EFECTIVO: "Efectivo",
    TARJETA: "Tarjeta",
    TRANSFERENCIA: "Transferencia",
    DEPOSITO: "Depósito",
    CHEQUE: "Cheque",
    CREDITO: "Crédito",
    "15 DIAS": "15 días",
    "30 DIAS": "30 días",
    "45 DIAS": "45 días",
    "60 DIAS": "60 días",
  };
  return map[t] ?? term;
}

// ── Lookup options for UI filters ───────────────────────────────────────────

export async function getReportFilterOptions(prisma: PrismaClient, orgId: string) {
  const [customers, suppliers, users, products, salesSellers, locations] = await Promise.all([
    prisma.customer.findMany({
      where: { organizationId: orgId },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
      take: 400,
    }),
    prisma.supplier.findMany({
      where: { organizationId: orgId },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
      take: 300,
    }),
    prisma.user.findMany({
      where: { organizationId: orgId },
      select: { id: true, displayName: true, username: true },
      orderBy: { displayName: "asc" },
    }),
    prisma.product.findMany({
      where: { organizationId: orgId },
      select: { id: true, sku: true, name: true, category: true, brand: true, location: true },
      orderBy: { name: "asc" },
      take: 1000,
    }),
    prisma.sale.findMany({
      where: { organizationId: orgId, sellerName: { not: null } },
      distinct: ["sellerName"],
      select: { sellerName: true },
    }),
    prisma.stockLocation.findMany({
      where: { organizationId: orgId, active: true },
      select: { id: true, code: true, name: true },
      orderBy: { sortOrder: "asc" },
    }),
  ]);

  const categories = [...new Set(products.map((p) => p.category?.trim()).filter((v): v is string => Boolean(v)))].sort();
  const brands = [...new Set(products.map((p) => p.brand?.trim()).filter((v): v is string => Boolean(v)))].sort();
  const shelfLocations = [
    ...new Set([
      ...products.map((p) => p.location?.trim()).filter((v): v is string => Boolean(v)),
      ...locations.map((l) => l.name),
    ]),
  ].sort();
  const sellers = [...new Set(salesSellers.map((s) => s.sellerName?.trim()).filter((v): v is string => Boolean(v)))].sort();

  return {
    customers,
    suppliers,
    users: users.map((u) => ({ id: u.id, name: u.displayName || u.username })),
    sellers,
    categories,
    brands,
    locations: shelfLocations,
    products: products.map((p) => ({ id: p.id, label: `${p.sku} — ${p.name}` })),
  };
}

// ── Main Report Runner ──────────────────────────────────────────────────────

export async function runReport(
  prisma: PrismaClient,
  orgId: string,
  reportId: ReportId,
  filters: ReportFilters,
): Promise<ReportResult> {
  const def = REPORT_MAP.get(reportId);
  if (!def) throw new Error(`UNKNOWN_REPORT:${reportId}`);

  const generatedAt = new Date().toISOString();
  const saleDate = dateRangeWhere(filters.from, filters.to);
  const purchaseDate = dateRangeWhere(filters.from, filters.to);

  const finish = (
    kpis: ReportKpi[],
    columns: ReportColumn[],
    sections: ReportSection[],
    totals?: Record<string, number>,
    customSubtitle?: string,
  ): ReportResult => ({
    id: def.id,
    category: def.category,
    title: def.title,
    subtitle: customSubtitle ?? rangeSubtitle(filters),
    landscape: Boolean(def.landscape),
    generatedAt,
    filters,
    kpis,
    columns,
    sections,
    totals,
    rowCount: sections.reduce((acc, s) => acc + s.rows.length, 0),
  });

  // Helper to fetch sales with common filters
  const fetchSales = async (extraWhere: Record<string, unknown> = {}) => {
    const where: Record<string, unknown> = { organizationId: orgId, ...extraWhere };
    if (saleDate) where.saleDate = saleDate;
    if (filters.customerId) where.customerId = filters.customerId;
    if (filters.userId) where.userId = filters.userId;
    if (filters.seller === "__none__") {
      where.AND = [{ OR: [{ sellerName: null }, { sellerName: "" }] }];
    } else if (filters.seller) {
      where.sellerName = filters.seller;
    }
    if (filters.term) where.terms = normalizeSaleTerms(filters.term);
    const sales = await prisma.sale.findMany({
      where,
      include: {
        customer: { select: { id: true, name: true, taxId: true } },
        user: { select: { id: true, displayName: true, username: true } },
        receivableSurcharges: { select: { amount: true } },
        lines: {
          include: {
            product: {
              select: {
                id: true,
                sku: true,
                name: true,
                category: true,
                brand: true,
                cost: true,
                productType: true,
                unit: true,
              },
            },
          },
        },
      },
      orderBy: { saleDate: "asc" },
      take: 3000,
    });
    // Una devolución no tiene número propio: se muestra con el de la venta que devuelve.
    const originals = [...new Set(sales.map((x) => x.returnOfSaleId).filter((id): id is string => !!id))];
    const originalNumber = new Map(
      originals.length
        ? (
            await prisma.sale.findMany({
              where: { organizationId: orgId, id: { in: originals } },
              select: { id: true, invoiceNumber: true },
            })
          ).map((o) => [o.id, o.invoiceNumber ?? o.id.slice(0, 8)])
        : [],
    );
    return sales.map((x) => ({
      ...x,
      docRef:
        x.status === "DEVOLUCION"
          ? `Devolución de ${originalNumber.get(x.returnOfSaleId ?? "") ?? "venta"}`
          : (x.invoiceNumber ?? x.id.slice(0, 8)),
    }));
  };

  // Helper to fetch purchases with common filters (excluye borradores SIN_RECIBIR y eliminadas)
  const fetchPurchases = async (extraWhere: Record<string, unknown> = {}) => {
    const where: Record<string, unknown> = {
      organizationId: orgId,
      deletedAt: null,
      status: { not: "SIN_RECIBIR" },
      ...extraWhere,
    };
    if (purchaseDate) where.purchaseDate = purchaseDate;
    if (filters.supplierId) where.supplierId = filters.supplierId;
    return prisma.purchase.findMany({
      where,
      include: {
        supplier: { select: { id: true, name: true, taxId: true } },
        user: { select: { id: true, displayName: true, username: true } },
        payableSurcharges: { select: { amount: true } },
        lines: {
          include: {
            product: { select: { id: true, sku: true, name: true, category: true, unit: true, cost: true } },
          },
        },
      },
      orderBy: { purchaseDate: "asc" },
      take: 3000,
    });
  };

  // ═══════════════════════════════════════════════════════════════════════════
  // 1. VENTAS / FACTURAS (14 reportes)
  // ═══════════════════════════════════════════════════════════════════════════

  if (reportId === "ventas-libro") {
    const sales = await fetchSales();
    const entries = sales.map((s) => {
      let exento = 0;
      let exonerado = 0;
      let grav15 = 0;
      let isv15 = 0;
      let grav18 = 0;
      let isv18 = 0;
      if (s.taxExempt) {
        exonerado = round2(s.subtotal);
      } else {
        for (const l of s.lines) {
          const rate = Math.round(Number(l.taxPercent) || 0);
          const sp = splitTax(l.lineTotal, l.taxPercent);
          if (rate <= 0) {
            exento += sp.net;
          } else if (rate === 18) {
            grav18 += sp.net;
            isv18 += sp.tax;
          } else {
            grav15 += sp.net;
            isv15 += sp.tax;
          }
        }
      }
      const subtotal = round2(exento + exonerado + grav15 + grav18);
      return {
        groupKey: hnDayKey(s.saleDate),
        groupTitle: hnDayHeading(s.saleDate),
        row: {
          fecha: formatHnDateShort(s.saleDate),
          cliente: s.customer?.name ?? "CONSUMIDOR FINAL",
          rtn: s.customer?.taxId?.trim() || "",
          factura: s.docRef,
          subtotal,
          exento: round2(exento),
          exonerado: round2(exonerado),
          grav15: round2(grav15),
          isv15: round2(isv15),
          grav18: round2(grav18),
          isv18: round2(isv18),
          total: round2(s.total),
        },
      };
    });
    const sumCols = ["subtotal", "exento", "exonerado", "grav15", "isv15", "grav18", "isv18", "total"];
    const sections = groupRows(entries, sumCols);
    const allRows = entries.map((e) => e.row);
    const totals = sumFields(allRows, sumCols);
    return finish(
      [
        { label: "Facturas", value: invoiceCount(sales), format: "number" },
        { label: "Subtotal", value: totals.subtotal, format: "money" },
        { label: "ISV total (15% + 18%)", value: round2(totals.isv15 + totals.isv18), format: "money" },
        { label: "Total vendido", value: totals.total, format: "money", tone: "primary" },
      ],
      [
        { key: "fecha", label: "Fecha", format: "date" },
        { key: "cliente", label: "Cliente" },
        { key: "rtn", label: "RTN" },
        { key: "factura", label: "N° Factura" },
        { key: "subtotal", label: "Subtotal", align: "right", format: "money" },
        { key: "exento", label: "Exento", align: "right", format: "money" },
        { key: "exonerado", label: "Exonerado", align: "right", format: "money" },
        { key: "grav15", label: "Gravado 15%", align: "right", format: "money" },
        { key: "isv15", label: "ISV 15%", align: "right", format: "money" },
        { key: "grav18", label: "Gravado 18%", align: "right", format: "money" },
        { key: "isv18", label: "ISV 18%", align: "right", format: "money" },
        { key: "total", label: "Total", align: "right", format: "money" },
      ],
      sections,
      totals,
    );
  }

  if (reportId === "ventas-utilidad") {
    const [sales, kitCostMap] = await Promise.all([fetchSales(), buildKitCostMap(prisma, orgId)]);
    const rows = sales.map((s) => {
      let costTotal = 0;
      for (const l of s.lines) {
        costTotal += resolveLineUnitCost(l, kitCostMap) * l.qty;
      }
      const netSale = round2(s.subtotal);
      const cost = round2(costTotal);
      const profit = round2(netSale - cost);
      const margin = netSale > 0 ? round2((profit / netSale) * 100) : 0;
      return {
        fecha: formatHnDateShort(s.saleDate),
        factura: s.docRef,
        cliente: s.customer?.name ?? "Consumidor final",
        terminos: termPretty(s.terms),
        subtotal: netSale,
        isv: round2(s.tax),
        total: round2(s.total),
        costo: cost,
        utilidad: profit,
        margen: margin,
      };
    });
    const totals = sumFields(rows, ["subtotal", "isv", "total", "costo", "utilidad"]);
    const marginGlobal = totals.subtotal > 0 ? round2((totals.utilidad / totals.subtotal) * 100) : 0;
    return finish(
      [
        { label: "Venta neta (sin ISV)", value: totals.subtotal, format: "money", hint: `${invoiceCount(sales)} facturas` },
        { label: "Costo de mercancía", value: totals.costo, format: "money" },
        { label: "Utilidad bruta", value: totals.utilidad, format: "money", tone: totals.utilidad >= 0 ? "success" : "danger" },
        { label: "Margen bruto", value: marginGlobal, format: "percent", tone: "primary" },
      ],
      [
        { key: "fecha", label: "Fecha", format: "date" },
        { key: "factura", label: "N° Factura" },
        { key: "cliente", label: "Cliente" },
        { key: "terminos", label: "Términos" },
        { key: "subtotal", label: "Venta neta", align: "right", format: "money" },
        { key: "isv", label: "ISV", align: "right", format: "money" },
        { key: "total", label: "Total", align: "right", format: "money" },
        { key: "costo", label: "Costo", align: "right", format: "money" },
        { key: "utilidad", label: "Utilidad", align: "right", format: "money" },
        { key: "margen", label: "Margen %", align: "right", format: "percent" },
      ],
      [{ rows }],
      { ...totals, margen: marginGlobal },
    );
  }

  if (
    reportId === "ventas-todas" ||
    reportId === "ventas-efectivo" ||
    reportId === "ventas-credito" ||
    reportId === "ventas-tarjeta" ||
    reportId === "ventas-transferencia"
  ) {
    const allSales = await fetchSales();
    const filtered = allSales.filter((s) => {
      const t = normalizeSaleTerms(s.terms);
      if (reportId === "ventas-efectivo") return t === "CONTADO" || t === "EFECTIVO";
      if (reportId === "ventas-credito") return isCreditSaleTerm(t);
      if (reportId === "ventas-tarjeta") return t === "TARJETA";
      if (reportId === "ventas-transferencia") return t === "TRANSFERENCIA" || t === "DEPOSITO" || t === "CHEQUE";
      return true;
    });
    const rows = filtered.map((s) => {
      const sur = s.receivableSurcharges.reduce((a, x) => a + x.amount, 0);
      const balance = round2(Math.max(0, s.total + sur - s.paid));
      return {
        fecha: formatHnDateShort(s.saleDate),
        factura: s.docRef,
        cliente: s.customer?.name ?? "Consumidor final",
        terminos: termPretty(s.terms),
        referencia: s.paymentReference?.trim() || "—",
        vendedor: s.sellerName?.trim() || "—",
        cajero: s.user?.displayName || s.user?.username || "—",
        subtotal: round2(s.subtotal),
        isv: round2(s.tax),
        total: round2(s.total),
        pagado: round2(s.paid),
        saldo: balance,
        vence: s.dueDate ? formatHnDateShort(s.dueDate) : "—",
      };
    });
    const totals = sumFields(rows, ["subtotal", "isv", "total", "pagado", "saldo"]);
    const baseCols: ReportColumn[] = [
      { key: "fecha", label: "Fecha", format: "date" },
      { key: "factura", label: "N° Factura" },
      { key: "cliente", label: "Cliente" },
      { key: "terminos", label: "Términos" },
      ...(reportId === "ventas-transferencia" ? [{ key: "referencia", label: "N° Referencia" }] : []),
      ...(reportId === "ventas-credito" ? [{ key: "vence", label: "Vence", format: "date" as const }] : []),
      { key: "vendedor", label: "Vendedor" },
      { key: "subtotal", label: "Subtotal", align: "right", format: "money" },
      { key: "isv", label: "ISV", align: "right", format: "money" },
      { key: "total", label: "Total", align: "right", format: "money" },
      ...(reportId === "ventas-credito" || reportId === "ventas-todas"
        ? [
            { key: "pagado", label: "Pagado", align: "right" as const, format: "money" as const },
            { key: "saldo", label: "Saldo", align: "right" as const, format: "money" as const },
          ]
        : []),
    ];
    return finish(
      [
        { label: "Facturas", value: invoiceCount(filtered), format: "number" },
        { label: "Subtotal", value: totals.subtotal, format: "money" },
        { label: "Impuesto (ISV)", value: totals.isv, format: "money" },
        {
          label: reportId === "ventas-credito" ? "Saldo pendiente" : "Total vendido",
          value: reportId === "ventas-credito" ? totals.saldo : totals.total,
          format: "money",
          tone: reportId === "ventas-credito" && totals.saldo > 0 ? "warning" : "primary",
          hint: reportId === "ventas-credito" ? `Total facturado: ${totals.total.toFixed(2)}` : undefined,
        },
      ],
      baseCols,
      [{ rows }],
      totals,
    );
  }

  if (reportId === "ventas-detalles-factura") {
    const sales = await fetchSales();
    const sections: ReportSection[] = sales.map((s) => {
      const rows = s.lines.map((l) => ({
        sku: l.product.sku,
        producto: l.product.name,
        unidad: l.product.unit || "UND",
        qty: round2(l.qty),
        precio: round2(l.unitPrice),
        desc: round2(l.discountPercent),
        isvPct: round2(l.taxPercent),
        total: round2(l.lineTotal),
      }));
      return {
        groupTitle: `Factura ${s.docRef} · ${formatHnDateShort(s.saleDate)} · ${s.customer?.name ?? "Consumidor final"} (${termPretty(s.terms)})`,
        rows,
        subtotals: sumFields(rows, ["qty", "total"]),
      };
    });
    const allRows = sections.flatMap((s) => s.rows);
    const totals = sumFields(allRows, ["qty", "total"]);
    return finish(
      [
        { label: "Facturas", value: invoiceCount(sales), format: "number" },
        { label: "Líneas vendidas", value: allRows.length, format: "number" },
        { label: "Unidades", value: totals.qty, format: "number" },
        { label: "Total general", value: totals.total, format: "money", tone: "primary" },
      ],
      [
        { key: "sku", label: "SKU" },
        { key: "producto", label: "Producto" },
        { key: "unidad", label: "Unidad" },
        { key: "qty", label: "Cant.", align: "right", format: "number" },
        { key: "precio", label: "P. unitario", align: "right", format: "money" },
        { key: "desc", label: "Desc. %", align: "right", format: "percent" },
        { key: "isvPct", label: "ISV %", align: "right", format: "percent" },
        { key: "total", label: "Total", align: "right", format: "money" },
      ],
      sections,
      totals,
    );
  }

  if (reportId === "ventas-productos-vendedor") {
    const [sales, kitCostMap] = await Promise.all([fetchSales(), buildKitCostMap(prisma, orgId)]);
    const agg = new Map<string, { seller: string; sku: string; name: string; qty: number; net: number; total: number; cost: number }>();
    for (const s of sales) {
      const seller = s.sellerName?.trim() || "Sin vendedor";
      for (const l of s.lines) {
        const key = `${seller}||${l.productId}`;
        const cur = agg.get(key) ?? { seller, sku: l.product.sku, name: l.product.name, qty: 0, net: 0, total: 0, cost: 0 };
        cur.qty += l.qty;
        cur.net += splitTax(l.lineTotal, l.taxPercent).net;
        cur.total += l.lineTotal;
        cur.cost += resolveLineUnitCost(l, kitCostMap) * l.qty;
        agg.set(key, cur);
      }
    }
    const sorted = [...agg.values()].sort((a, b) => a.seller.localeCompare(b.seller) || b.total - a.total);
    const entries = sorted.map((r) => ({
      groupKey: r.seller,
      groupTitle: `Vendedor: ${r.seller}`,
      row: {
        sku: r.sku,
        producto: r.name,
        qty: round2(r.qty),
        total: round2(r.total),
        costo: round2(r.cost),
        utilidad: round2(r.net - r.cost),
      },
    }));
    const sections = groupRows(entries, ["qty", "total", "costo", "utilidad"]);
    const totals = sumFields(entries.map((e) => e.row), ["qty", "total", "costo", "utilidad"]);
    return finish(
      [
        { label: "Vendedores", value: sections.length, format: "number" },
        { label: "Unidades vendidas", value: totals.qty, format: "number" },
        { label: "Total vendido", value: totals.total, format: "money", tone: "primary" },
        { label: "Utilidad bruta", value: totals.utilidad, format: "money", tone: "success" },
      ],
      [
        { key: "sku", label: "SKU" },
        { key: "producto", label: "Producto" },
        { key: "qty", label: "Cant.", align: "right", format: "number" },
        { key: "total", label: "Total vendido", align: "right", format: "money" },
        { key: "costo", label: "Costo", align: "right", format: "money" },
        { key: "utilidad", label: "Utilidad", align: "right", format: "money" },
      ],
      sections,
      totals,
    );
  }

  if (reportId === "ventas-productos-cliente") {
    const sales = await fetchSales();
    const agg = new Map<string, { customer: string; sku: string; name: string; qty: number; total: number; invoices: number }>();
    for (const s of sales) {
      const customer = s.customer?.name ?? "Consumidor final";
      for (const l of s.lines) {
        const key = `${customer}||${l.productId}`;
        const cur = agg.get(key) ?? { customer, sku: l.product.sku, name: l.product.name, qty: 0, total: 0, invoices: 0 };
        cur.qty += l.qty;
        cur.total += l.lineTotal;
        cur.invoices += 1;
        agg.set(key, cur);
      }
    }
    const sorted = [...agg.values()].sort((a, b) => a.customer.localeCompare(b.customer) || b.total - a.total);
    const entries = sorted.map((r) => ({
      groupKey: r.customer,
      groupTitle: `Cliente: ${r.customer}`,
      row: {
        sku: r.sku,
        producto: r.name,
        veces: r.invoices,
        qty: round2(r.qty),
        total: round2(r.total),
      },
    }));
    const sections = groupRows(entries, ["qty", "total"]);
    const totals = sumFields(entries.map((e) => e.row), ["qty", "total"]);
    return finish(
      [
        { label: "Clientes", value: sections.length, format: "number" },
        { label: "Unidades compradas", value: totals.qty, format: "number" },
        { label: "Total facturado", value: totals.total, format: "money", tone: "primary" },
      ],
      [
        { key: "sku", label: "SKU" },
        { key: "producto", label: "Producto" },
        { key: "veces", label: "Compras", align: "right", format: "number" },
        { key: "qty", label: "Cant.", align: "right", format: "number" },
        { key: "total", label: "Total", align: "right", format: "money" },
      ],
      sections,
      totals,
    );
  }

  if (reportId === "ventas-por-terminos") {
    const sales = await fetchSales();
    const grandTotal = sales.reduce((a, s) => a + s.total, 0);
    const map = new Map<string, { term: string; count: number; subtotal: number; isv: number; total: number; paid: number }>();
    for (const s of sales) {
      const k = normalizeSaleTerms(s.terms);
      const cur = map.get(k) ?? { term: termPretty(k), count: 0, subtotal: 0, isv: 0, total: 0, paid: 0 };
      cur.count += 1;
      cur.subtotal += s.subtotal;
      cur.isv += s.tax;
      cur.total += s.total;
      cur.paid += s.paid;
      map.set(k, cur);
    }
    const rows = [...map.values()]
      .sort((a, b) => b.total - a.total)
      .map((r) => ({
        terminos: r.term,
        facturas: r.count,
        subtotal: round2(r.subtotal),
        isv: round2(r.isv),
        total: round2(r.total),
        pagado: round2(r.paid),
        participacion: grandTotal > 0 ? round2((r.total / grandTotal) * 100) : 0,
      }));
    const totals = sumFields(rows, ["facturas", "subtotal", "isv", "total", "pagado"]);
    return finish(
      [
        { label: "Formas usadas", value: rows.length, format: "number" },
        { label: "Total facturas", value: totals.facturas, format: "number" },
        { label: "Total vendido", value: totals.total, format: "money", tone: "primary" },
        { label: "Total cobrado", value: totals.pagado, format: "money", tone: "success" },
      ],
      [
        { key: "terminos", label: "Término / Forma de pago" },
        { key: "facturas", label: "Facturas", align: "right", format: "number" },
        { key: "subtotal", label: "Subtotal", align: "right", format: "money" },
        { key: "isv", label: "ISV", align: "right", format: "money" },
        { key: "total", label: "Total", align: "right", format: "money" },
        { key: "pagado", label: "Cobrado", align: "right", format: "money" },
        { key: "participacion", label: "% Part.", align: "right", format: "percent" },
      ],
      [{ rows }],
      { ...totals, participacion: grandTotal > 0 ? 100 : 0 },
    );
  }

  if (reportId === "ventas-facturas-credito") {
    const sales = await fetchSales();
    const now = Date.now();
    const rows = sales
      .filter((s) => isCreditSaleTerm(s.terms))
      .map((s) => {
        const recargo = round2(s.receivableSurcharges.reduce((a, x) => a + x.amount, 0));
        const saldo = round2(Math.max(0, s.total + recargo - s.paid));
        const dueMs = s.dueDate ? new Date(s.dueDate).getTime() : null;
        const mora = dueMs && saldo > 0.005 && dueMs < now ? Math.floor((now - dueMs) / 86_400_000) : 0;
        return {
          fecha: formatHnDateShort(s.saleDate),
          factura: s.docRef,
          cliente: s.customer?.name ?? "Sin cliente",
          terminos: termPretty(s.terms),
          vence: s.dueDate ? formatHnDateShort(s.dueDate) : "—",
          mora,
          total: round2(s.total),
          recargo,
          pagado: round2(s.paid),
          saldo,
        };
      })
      .filter((r) => r.saldo > 0.005);
    const totals = sumFields(rows, ["total", "recargo", "pagado", "saldo"]);
    const vencido = round2(rows.filter((r) => r.mora > 0).reduce((a, r) => a + r.saldo, 0));
    return finish(
      [
        { label: "Facturas pendientes", value: rows.length, format: "number" },
        { label: "Total facturado", value: totals.total, format: "money" },
        { label: "Saldo por cobrar", value: totals.saldo, format: "money", tone: "warning" },
        { label: "Saldo vencido", value: vencido, format: "money", tone: vencido > 0 ? "danger" : "success" },
      ],
      [
        { key: "fecha", label: "Fecha", format: "date" },
        { key: "factura", label: "N° Factura" },
        { key: "cliente", label: "Cliente" },
        { key: "terminos", label: "Plazo" },
        { key: "vence", label: "Vence", format: "date" },
        { key: "mora", label: "Días mora", align: "right", format: "number" },
        { key: "total", label: "Total", align: "right", format: "money" },
        { key: "recargo", label: "Recargo", align: "right", format: "money" },
        { key: "pagado", label: "Abonado", align: "right", format: "money" },
        { key: "saldo", label: "Saldo", align: "right", format: "money" },
      ],
      [{ rows }],
      totals,
    );
  }

  if (reportId === "ventas-por-vendedor") {
    const sales = await fetchSales();
    const entries = sales.map((s) => {
      const seller = s.sellerName?.trim() || "Sin vendedor";
      return {
        groupKey: seller,
        groupTitle: `Vendedor: ${seller}`,
        row: {
          fecha: formatHnDateShort(s.saleDate),
          factura: s.docRef,
          cliente: s.customer?.name ?? "Consumidor final",
          terminos: termPretty(s.terms),
          subtotal: round2(s.subtotal),
          isv: round2(s.tax),
          total: round2(s.total),
        },
      };
    });
    const sections = groupRows(entries, ["subtotal", "isv", "total"]).sort(
      (a, b) => (b.subtotals?.total ?? 0) - (a.subtotals?.total ?? 0),
    );
    const totals = sumFields(entries.map((e) => e.row), ["subtotal", "isv", "total"]);
    return finish(
      [
        { label: "Vendedores", value: sections.length, format: "number" },
        { label: "Facturas", value: invoiceCount(sales), format: "number" },
        { label: "Total vendido", value: totals.total, format: "money", tone: "primary" },
        { label: "Ticket promedio", value: invoiceCount(sales) ? round2(totals.total / invoiceCount(sales)) : 0, format: "money" },
      ],
      [
        { key: "fecha", label: "Fecha", format: "date" },
        { key: "factura", label: "N° Factura" },
        { key: "cliente", label: "Cliente" },
        { key: "terminos", label: "Términos" },
        { key: "subtotal", label: "Subtotal", align: "right", format: "money" },
        { key: "isv", label: "ISV", align: "right", format: "money" },
        { key: "total", label: "Total", align: "right", format: "money" },
      ],
      sections,
      totals,
    );
  }

  if (reportId === "ventas-por-usuario") {
    const sales = await fetchSales();
    const entries = sales.map((s) => {
      const uName = s.user?.displayName || s.user?.username || "Usuario";
      return {
        groupKey: s.userId,
        groupTitle: `Usuario: ${uName}`,
        row: {
          fecha: formatHnDateShort(s.saleDate),
          factura: s.docRef,
          cliente: s.customer?.name ?? "Consumidor final",
          terminos: termPretty(s.terms),
          subtotal: round2(s.subtotal),
          isv: round2(s.tax),
          total: round2(s.total),
        },
      };
    });
    const sections = groupRows(entries, ["subtotal", "isv", "total"]).sort(
      (a, b) => (b.subtotals?.total ?? 0) - (a.subtotals?.total ?? 0),
    );
    const totals = sumFields(entries.map((e) => e.row), ["subtotal", "isv", "total"]);
    return finish(
      [
        { label: "Usuarios activos", value: sections.length, format: "number" },
        { label: "Facturas emitidas", value: invoiceCount(sales), format: "number" },
        { label: "Total vendido", value: totals.total, format: "money", tone: "primary" },
      ],
      [
        { key: "fecha", label: "Fecha", format: "date" },
        { key: "factura", label: "N° Factura" },
        { key: "cliente", label: "Cliente" },
        { key: "terminos", label: "Términos" },
        { key: "subtotal", label: "Subtotal", align: "right", format: "money" },
        { key: "isv", label: "ISV", align: "right", format: "money" },
        { key: "total", label: "Total", align: "right", format: "money" },
      ],
      sections,
      totals,
    );
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 2. PRODUCTOS E INVENTARIO (18 reportes)
  // ═══════════════════════════════════════════════════════════════════════════

  if (reportId === "productos-mas-vendidos" || reportId === "productos-ventas-combos") {
    const [sales, kitCostMap] = await Promise.all([fetchSales(), buildKitCostMap(prisma, orgId)]);
    const agg = new Map<
      string,
      { sku: string; name: string; category: string; qty: number; net: number; total: number; cost: number }
    >();
    for (const s of sales) {
      for (const l of s.lines) {
        if (reportId === "productos-ventas-combos" && l.product.productType !== "KIT") continue;
        if (filters.category && (l.product.category ?? "").trim() !== filters.category) continue;
        const cur = agg.get(l.productId) ?? {
          sku: l.product.sku,
          name: l.product.name,
          category: l.product.category?.trim() || "Sin categoría",
          qty: 0,
          net: 0,
          total: 0,
          cost: 0,
        };
        cur.qty += l.qty;
        cur.net += splitTax(l.lineTotal, l.taxPercent).net;
        cur.total += l.lineTotal;
        cur.cost += resolveLineUnitCost(l, kitCostMap) * l.qty;
        agg.set(l.productId, cur);
      }
    }
    const rows = [...agg.values()]
      .sort((a, b) => b.total - a.total)
      .map((r, idx) => {
        const utilidad = round2(r.net - r.cost);
        const margen = r.net > 0 ? round2((utilidad / r.net) * 100) : 0;
        return {
          rank: idx + 1,
          sku: r.sku,
          producto: r.name,
          categoria: r.category,
          qty: round2(r.qty),
          total: round2(r.total),
          costo: round2(r.cost),
          utilidad,
          margen,
        };
      });
    const totals = sumFields(rows, ["qty", "total", "costo", "utilidad"]);
    return finish(
      [
        { label: reportId === "productos-ventas-combos" ? "Combos vendidos" : "Productos distintos", value: rows.length, format: "number" },
        { label: "Unidades vendidas", value: totals.qty, format: "number" },
        { label: "Total vendido", value: totals.total, format: "money", tone: "primary" },
        { label: "Utilidad bruta", value: totals.utilidad, format: "money", tone: "success" },
      ],
      [
        { key: "rank", label: "#", align: "center", format: "number" },
        { key: "sku", label: "SKU" },
        { key: "producto", label: "Producto" },
        { key: "categoria", label: "Categoría" },
        { key: "qty", label: "Cant.", align: "right", format: "number" },
        { key: "total", label: "Importe", align: "right", format: "money" },
        { key: "costo", label: "Costo", align: "right", format: "money" },
        { key: "utilidad", label: "Utilidad", align: "right", format: "money" },
        { key: "margen", label: "Margen %", align: "right", format: "percent" },
      ],
      [{ rows }],
      totals,
    );
  }

  if (reportId === "productos-ventas-categoria") {
    const [sales, kitCostMap] = await Promise.all([fetchSales(), buildKitCostMap(prisma, orgId)]);
    const agg = new Map<string, { cat: string; products: Set<string>; qty: number; net: number; total: number; cost: number }>();
    for (const s of sales) {
      for (const l of s.lines) {
        const cat = l.product.category?.trim() || "Sin categoría";
        const cur = agg.get(cat) ?? { cat, products: new Set(), qty: 0, net: 0, total: 0, cost: 0 };
        cur.products.add(l.productId);
        cur.qty += l.qty;
        cur.net += splitTax(l.lineTotal, l.taxPercent).net;
        cur.total += l.lineTotal;
        cur.cost += resolveLineUnitCost(l, kitCostMap) * l.qty;
        agg.set(cat, cur);
      }
    }
    const rows = [...agg.values()]
      .sort((a, b) => b.total - a.total)
      .map((r) => {
        const utilidad = round2(r.net - r.cost);
        const margen = r.net > 0 ? round2((utilidad / r.net) * 100) : 0;
        return {
          categoria: r.cat,
          articulos: r.products.size,
          qty: round2(r.qty),
          total: round2(r.total),
          costo: round2(r.cost),
          utilidad,
          margen,
        };
      });
    const totals = sumFields(rows, ["qty", "total", "costo", "utilidad"]);
    return finish(
      [
        { label: "Categorías activas", value: rows.length, format: "number" },
        { label: "Unidades vendidas", value: totals.qty, format: "number" },
        { label: "Total vendido", value: totals.total, format: "money", tone: "primary" },
        { label: "Utilidad bruta", value: totals.utilidad, format: "money", tone: "success" },
      ],
      [
        { key: "categoria", label: "Categoría" },
        { key: "articulos", label: "Artículos", align: "right", format: "number" },
        { key: "qty", label: "Unidades", align: "right", format: "number" },
        { key: "total", label: "Importe", align: "right", format: "money" },
        { key: "costo", label: "Costo", align: "right", format: "money" },
        { key: "utilidad", label: "Utilidad", align: "right", format: "money" },
        { key: "margen", label: "Margen %", align: "right", format: "percent" },
      ],
      [{ rows }],
      totals,
    );
  }

  if (reportId === "productos-historial-inventario") {
    const prodFilter = filters.productId ? { productId: filters.productId } : {};
    const [saleLines, purchaseLines, transferLines, adjustLines] = await Promise.all([
      prisma.saleLine.findMany({
        where: { ...prodFilter, sale: { organizationId: orgId, ...(saleDate ? { saleDate } : {}) } },
        include: {
          product: { select: { sku: true, name: true } },
          sale: { select: { saleDate: true, invoiceNumber: true, user: { select: { displayName: true, username: true } } } },
        },
        take: 1000,
      }),
      prisma.purchaseLine.findMany({
        where: { ...prodFilter, purchase: { organizationId: orgId, ...(purchaseDate ? { purchaseDate } : {}) } },
        include: {
          product: { select: { sku: true, name: true } },
          purchase: { select: { purchaseDate: true, reference: true, user: { select: { displayName: true, username: true } } } },
        },
        take: 1000,
      }),
      prisma.stockTransferLine.findMany({
        where: {
          ...prodFilter,
          transfer: {
            organizationId: orgId,
            status: { in: ["EN_TRANSITO", "RECIBIDO"] },
            ...(saleDate ? { createdAt: saleDate } : {}),
          },
        },
        include: {
          product: { select: { sku: true, name: true } },
          transfer: {
            select: {
              createdAt: true,
              transferNumber: true,
              status: true,
              fromLocation: { select: { name: true } },
              toLocation: { select: { name: true } },
              user: { select: { displayName: true, username: true } },
            },
          },
        },
        take: 600,
      }),
      prisma.stockAdjustmentLine.findMany({
        where: {
          ...prodFilter,
          adjustment: { organizationId: orgId, ...(saleDate ? { createdAt: saleDate } : {}) },
        },
        include: {
          product: { select: { sku: true, name: true } },
          adjustment: {
            select: {
              createdAt: true,
              adjustmentNumber: true,
              reason: true,
              user: { select: { displayName: true, username: true } },
            },
          },
        },
        take: 600,
      }),
    ]);

    type Mov = { ts: number; fecha: string; tipo: string; ref: string; sku: string; producto: string; delta: number; usuario: string };
    const movs: Mov[] = [];
    for (const l of saleLines) {
      movs.push({
        ts: new Date(l.sale.saleDate).getTime(),
        fecha: formatHnDateTime(l.sale.saleDate),
        tipo: "Venta",
        ref: l.sale.invoiceNumber ?? "—",
        sku: l.product.sku,
        producto: l.product.name,
        delta: -round2(l.qty),
        usuario: l.sale.user?.displayName || l.sale.user?.username || "—",
      });
    }
    for (const l of purchaseLines) {
      movs.push({
        ts: new Date(l.purchase.purchaseDate).getTime(),
        fecha: formatHnDateTime(l.purchase.purchaseDate),
        tipo: "Compra",
        ref: l.purchase.reference ?? "—",
        sku: l.product.sku,
        producto: l.product.name,
        delta: round2(l.qty),
        usuario: l.purchase.user?.displayName || l.purchase.user?.username || "—",
      });
    }
    for (const l of transferLines) {
      movs.push({
        ts: new Date(l.transfer.createdAt).getTime(),
        fecha: formatHnDateTime(l.transfer.createdAt),
        tipo: `Traslado (${l.transfer.fromLocation.name} → ${l.transfer.toLocation.name})`,
        ref: l.transfer.transferNumber ?? "—",
        sku: l.product.sku,
        producto: l.product.name,
        delta: l.transfer.status === "RECIBIDO" ? 0 : -round2(l.qty),
        usuario: l.transfer.user?.displayName || l.transfer.user?.username || "—",
      });
    }
    for (const l of adjustLines) {
      movs.push({
        ts: new Date(l.adjustment.createdAt).getTime(),
        fecha: formatHnDateTime(l.adjustment.createdAt),
        tipo: `Ajuste (${l.adjustment.reason})`,
        ref: l.adjustment.adjustmentNumber ?? "—",
        sku: l.product.sku,
        producto: l.product.name,
        delta: round2(l.qtyDelta),
        usuario: l.adjustment.user?.displayName || l.adjustment.user?.username || "—",
      });
    }
    movs.sort((a, b) => b.ts - a.ts);
    const rows = movs.slice(0, 1500).map((m) => ({
      fecha: m.fecha,
      tipo: m.tipo,
      ref: m.ref,
      sku: m.sku,
      producto: m.producto,
      entrada: m.delta > 0 ? m.delta : 0,
      salida: m.delta < 0 ? Math.abs(m.delta) : 0,
      usuario: m.usuario,
    }));
    const totals = sumFields(rows, ["entrada", "salida"]);
    return finish(
      [
        { label: "Movimientos", value: rows.length, format: "number" },
        { label: "Total entradas", value: totals.entrada, format: "number", tone: "success" },
        { label: "Total salidas", value: totals.salida, format: "number", tone: "warning" },
        { label: "Variación neta", value: round2(totals.entrada - totals.salida), format: "number" },
      ],
      [
        { key: "fecha", label: "Fecha / Hora" },
        { key: "tipo", label: "Operación" },
        { key: "ref", label: "Referencia" },
        { key: "sku", label: "SKU" },
        { key: "producto", label: "Producto" },
        { key: "entrada", label: "Entrada (+)", align: "right", format: "number" },
        { key: "salida", label: "Salida (−)", align: "right", format: "number" },
        { key: "usuario", label: "Usuario" },
      ],
      [{ rows }],
      totals,
    );
  }

  if (reportId === "productos-ventas-por-producto") {
    const sales = await fetchSales();
    const entries: { groupKey: string; groupTitle: string; row: Record<string, string | number | null> }[] = [];
    for (const s of sales) {
      for (const l of s.lines) {
        if (filters.productId && l.productId !== filters.productId) continue;
        if (filters.category && (l.product.category ?? "").trim() !== filters.category) continue;
        entries.push({
          groupKey: l.productId,
          groupTitle: `${l.product.sku} — ${l.product.name}`,
          row: {
            fecha: formatHnDateShort(s.saleDate),
            factura: s.docRef,
            cliente: s.customer?.name ?? "Consumidor final",
            qty: round2(l.qty),
            precio: round2(l.unitPrice),
            total: round2(l.lineTotal),
          },
        });
      }
    }
    const sections = groupRows(entries, ["qty", "total"]).sort(
      (a, b) => (b.subtotals?.total ?? 0) - (a.subtotals?.total ?? 0),
    );
    const totals = sumFields(entries.map((e) => e.row), ["qty", "total"]);
    return finish(
      [
        { label: "Productos con ventas", value: sections.length, format: "number" },
        { label: "Líneas de venta", value: entries.length, format: "number" },
        { label: "Unidades vendidas", value: totals.qty, format: "number" },
        { label: "Total vendido", value: totals.total, format: "money", tone: "primary" },
      ],
      [
        { key: "fecha", label: "Fecha", format: "date" },
        { key: "factura", label: "N° Factura" },
        { key: "cliente", label: "Cliente" },
        { key: "qty", label: "Cant.", align: "right", format: "number" },
        { key: "precio", label: "P. unitario", align: "right", format: "money" },
        { key: "total", label: "Total", align: "right", format: "money" },
      ],
      sections,
      totals,
    );
  }

  if (reportId === "productos-compras-por-producto" || reportId === "compras-por-producto") {
    const purchases = await fetchPurchases();
    const entries: { groupKey: string; groupTitle: string; row: Record<string, string | number | null> }[] = [];
    for (const p of purchases) {
      for (const l of p.lines) {
        if (filters.productId && l.productId !== filters.productId) continue;
        entries.push({
          groupKey: l.productId,
          groupTitle: `${l.product.sku} — ${l.product.name}`,
          row: {
            fecha: formatHnDateShort(p.purchaseDate),
            referencia: p.reference ?? p.id.slice(0, 8),
            proveedor: p.supplier?.name ?? "Sin proveedor",
            qty: round2(l.qty),
            costo: round2(l.unitCost),
            total: round2(l.lineTotal),
          },
        });
      }
    }
    const sections = groupRows(entries, ["qty", "total"]).sort(
      (a, b) => (b.subtotals?.total ?? 0) - (a.subtotals?.total ?? 0),
    );
    const totals = sumFields(entries.map((e) => e.row), ["qty", "total"]);
    return finish(
      [
        { label: "Productos comprados", value: sections.length, format: "number" },
        { label: "Líneas de compra", value: entries.length, format: "number" },
        { label: "Unidades ingresadas", value: totals.qty, format: "number" },
        { label: "Total invertido", value: totals.total, format: "money", tone: "primary" },
      ],
      [
        { key: "fecha", label: "Fecha", format: "date" },
        { key: "referencia", label: "N° Factura / Ref." },
        { key: "proveedor", label: "Proveedor" },
        { key: "qty", label: "Cant.", align: "right", format: "number" },
        { key: "costo", label: "Costo unit.", align: "right", format: "money" },
        { key: "total", label: "Total", align: "right", format: "money" },
      ],
      sections,
      totals,
    );
  }

  if (reportId === "productos-proveedores-por-producto") {
    const [products, purchaseLines] = await Promise.all([
      prisma.product.findMany({
        where: { organizationId: orgId, ...(filters.productId ? { id: filters.productId } : {}) },
        include: { supplier: { select: { name: true, phone: true } } },
        orderBy: { name: "asc" },
        take: 1500,
      }),
      prisma.purchaseLine.findMany({
        where: {
          ...(filters.productId ? { productId: filters.productId } : {}),
          purchase: { organizationId: orgId, supplierId: { not: null } },
        },
        include: {
          purchase: { select: { purchaseDate: true, supplier: { select: { id: true, name: true, phone: true } } } },
        },
        orderBy: { purchase: { purchaseDate: "desc" } },
        take: 2500,
      }),
    ]);

    const byProd = new Map<string, Map<string, { supplier: string; phone: string; lastCost: number; lastDate: string; count: number }>>();
    for (const pl of purchaseLines) {
      const sup = pl.purchase.supplier;
      if (!sup) continue;
      let m = byProd.get(pl.productId);
      if (!m) {
        m = new Map();
        byProd.set(pl.productId, m);
      }
      const existing = m.get(sup.id);
      if (!existing) {
        m.set(sup.id, {
          supplier: sup.name,
          phone: sup.phone ?? "—",
          lastCost: round2(pl.unitCost),
          lastDate: formatHnDateShort(pl.purchase.purchaseDate),
          count: 1,
        });
      } else {
        existing.count += 1;
      }
    }

    const entries: { groupKey: string; groupTitle: string; row: Record<string, string | number | null> }[] = [];
    for (const p of products) {
      const hist = byProd.get(p.id);
      if (hist && hist.size > 0) {
        for (const h of hist.values()) {
          entries.push({
            groupKey: p.id,
            groupTitle: `${p.sku} — ${p.name}`,
            row: {
              proveedor: h.supplier,
              telefono: h.phone,
              origen: "Historial compras",
              compras: h.count,
              ultimoCosto: h.lastCost,
              ultimaFecha: h.lastDate,
            },
          });
        }
      } else if (p.supplier) {
        entries.push({
          groupKey: p.id,
          groupTitle: `${p.sku} — ${p.name}`,
          row: {
            proveedor: p.supplier.name,
            telefono: p.supplier.phone ?? "—",
            origen: "Catálogo asignado",
            compras: 0,
            ultimoCosto: round2(p.cost),
            ultimaFecha: "—",
          },
        });
      }
    }
    const sections = groupRows(entries, []);
    return finish(
      [
        { label: "Productos con proveedor", value: sections.length, format: "number" },
        { label: "Relaciones encontradas", value: entries.length, format: "number" },
      ],
      [
        { key: "proveedor", label: "Proveedor" },
        { key: "telefono", label: "Teléfono" },
        { key: "origen", label: "Origen" },
        { key: "compras", label: "Compras", align: "right", format: "number" },
        { key: "ultimoCosto", label: "Último costo", align: "right", format: "money" },
        { key: "ultimaFecha", label: "Última compra", format: "date" },
      ],
      sections,
      undefined,
      "Basado en catálogo y compras registradas",
    );
  }

  // Remaining catalog-based product reports (all query Product cleanly)
  if (reportId.startsWith("productos-")) {
    const includeInactive = reportId === "productos-por-estado" || reportId === "productos-catalogo";
    const where: Record<string, unknown> = { organizationId: orgId };
    if (!includeInactive) where.active = true;
    if (filters.category) where.category = filters.category;
    if (filters.brand) where.brand = filters.brand;
    if (filters.supplierId) where.supplierId = filters.supplierId;
    if (filters.location && reportId !== "productos-por-ubicacion") where.location = filters.location;

    const products = await prisma.product.findMany({
      where,
      include: {
        supplier: { select: { name: true } },
        productStocks: { include: { location: { select: { name: true, code: true } } } },
      },
      orderBy: { name: "asc" },
      take: 3000,
    });

    if (reportId === "productos-valor-inventario") {
      const rows = products.map((p) => {
        const valCost = round2(Math.max(0, p.stock) * p.cost);
        const valSale = round2(Math.max(0, p.stock) * p.price);
        return {
          sku: p.sku,
          producto: p.name,
          categoria: p.category?.trim() || "Sin categoría",
          stock: round2(p.stock),
          costo: round2(p.cost),
          precio: round2(p.price),
          valorCosto: valCost,
          valorVenta: valSale,
          utilidadPotencial: round2(valSale - valCost),
        };
      });
      const totals = sumFields(rows, ["stock", "valorCosto", "valorVenta", "utilidadPotencial"]);
      return finish(
        [
          { label: "Productos activos", value: rows.length, format: "number", hint: `${totals.stock} uds. totales` },
          { label: "Valor a costo", value: totals.valorCosto, format: "money", tone: "primary" },
          { label: "Valor a precio venta", value: totals.valorVenta, format: "money" },
          { label: "Utilidad potencial", value: totals.utilidadPotencial, format: "money", tone: "success" },
        ],
        [
          { key: "sku", label: "SKU" },
          { key: "producto", label: "Producto" },
          { key: "categoria", label: "Categoría" },
          { key: "stock", label: "Existencia", align: "right", format: "number" },
          { key: "costo", label: "Costo unit.", align: "right", format: "money" },
          { key: "precio", label: "Precio venta", align: "right", format: "money" },
          { key: "valorCosto", label: "Valor costo", align: "right", format: "money" },
          { key: "valorVenta", label: "Valor venta", align: "right", format: "money" },
          { key: "utilidadPotencial", label: "Utilidad est.", align: "right", format: "money" },
        ],
        [{ rows }],
        totals,
        "Existencias actuales al momento de la consulta",
      );
    }

    if (reportId === "productos-almacen-minimo") {
      const low = products.filter((p) => p.productType === "PRODUCTO" && p.stock <= p.minStock);
      const rows = low.map((p) => {
        const deficit = round2(Math.max(0, p.minStock - p.stock));
        const sugerido = round2(Math.max(1, deficit || p.minStock || 1));
        return {
          sku: p.sku,
          producto: p.name,
          proveedor: p.supplier?.name ?? "Sin proveedor",
          categoria: p.category?.trim() || "—",
          stock: round2(p.stock),
          minimo: round2(p.minStock),
          sugerido,
          costo: round2(p.cost),
          costoReposicion: round2(sugerido * p.cost),
        };
      });
      const totals = sumFields(rows, ["sugerido", "costoReposicion"]);
      return finish(
        [
          { label: "Artículos bajo mínimo", value: rows.length, format: "number", tone: rows.length > 0 ? "warning" : "success" },
          { label: "Unidades sugeridas", value: totals.sugerido, format: "number" },
          { label: "Inversión estimada", value: totals.costoReposicion, format: "money", tone: "primary" },
        ],
        [
          { key: "sku", label: "SKU" },
          { key: "producto", label: "Producto" },
          { key: "proveedor", label: "Proveedor" },
          { key: "categoria", label: "Categoría" },
          { key: "stock", label: "Actual", align: "right", format: "number" },
          { key: "minimo", label: "Mínimo", align: "right", format: "number" },
          { key: "sugerido", label: "Sugerido", align: "right", format: "number" },
          { key: "costo", label: "Costo unit.", align: "right", format: "money" },
          { key: "costoReposicion", label: "Inversión est.", align: "right", format: "money" },
        ],
        [{ rows }],
        totals,
        "Productos con existencia menor o igual al mínimo configurado",
      );
    }

    if (reportId === "productos-sin-existencia" || reportId === "productos-con-existencia") {
      const wantStock = reportId === "productos-con-existencia";
      const filtered = products.filter((p) => {
        if (!wantStock && p.productType !== "PRODUCTO") return false;
        return wantStock ? p.stock > 0 : p.stock <= 0;
      });
      const rows = filtered.map((p) => ({
        sku: p.sku,
        producto: p.name,
        categoria: p.category?.trim() || "—",
        ubicacion: p.location?.trim() || "—",
        proveedor: p.supplier?.name ?? "—",
        stock: round2(p.stock),
        costo: round2(p.cost),
        precio: round2(p.price),
        valorCosto: round2(Math.max(0, p.stock) * p.cost),
      }));
      const totals = sumFields(rows, ["stock", "valorCosto"]);
      return finish(
        [
          { label: wantStock ? "Productos con stock" : "Productos agotados", value: rows.length, format: "number", tone: wantStock ? "success" : "warning" },
          ...(wantStock
            ? [
                { label: "Unidades totales", value: totals.stock, format: "number" as const },
                { label: "Valor a costo", value: totals.valorCosto, format: "money" as const, tone: "primary" as const },
              ]
            : []),
        ],
        [
          { key: "sku", label: "SKU" },
          { key: "producto", label: "Producto" },
          { key: "categoria", label: "Categoría" },
          { key: "ubicacion", label: "Ubicación" },
          { key: "proveedor", label: "Proveedor" },
          { key: "stock", label: "Stock", align: "right", format: "number" },
          { key: "costo", label: "Costo", align: "right", format: "money" },
          { key: "precio", label: "Precio", align: "right", format: "money" },
          ...(wantStock ? [{ key: "valorCosto", label: "Valor costo", align: "right" as const, format: "money" as const }] : []),
        ],
        [{ rows }],
        wantStock ? totals : undefined,
        wantStock ? "Artículos con existencia positiva" : "Artículos con existencia en 0 o negativa",
      );
    }

    if (reportId === "productos-vencidos") {
      const daysAhead = Number.isFinite(filters.expiringDays) ? Number(filters.expiringDays) : 30;
      const now = Date.now();
      const cutoff = now + daysAhead * 86_400_000;
      const withExp = products
        .filter((p) => p.expiresAt != null && new Date(p.expiresAt).getTime() <= cutoff)
        .sort((a, b) => new Date(a.expiresAt!).getTime() - new Date(b.expiresAt!).getTime());
      const rows = withExp.map((p) => {
        const diffDays = Math.ceil((new Date(p.expiresAt!).getTime() - now) / 86_400_000);
        const estado = diffDays < 0 ? `Vencido (${Math.abs(diffDays)} d)` : diffDays === 0 ? "Vence hoy" : `Vence en ${diffDays} d`;
        return {
          sku: p.sku,
          producto: p.name,
          lote: p.lotCode?.trim() || "—",
          vence: formatHnDateShort(p.expiresAt),
          estado,
          stock: round2(p.stock),
          valorCosto: round2(Math.max(0, p.stock) * p.cost),
        };
      });
      const vencidosCount = withExp.filter((p) => new Date(p.expiresAt!).getTime() < now).length;
      const totals = sumFields(rows, ["stock", "valorCosto"]);
      return finish(
        [
          { label: "Ya vencidos", value: vencidosCount, format: "number", tone: vencidosCount > 0 ? "danger" : "success" },
          { label: `Por vencer (≤ ${daysAhead} días)`, value: rows.length - vencidosCount, format: "number", tone: "warning" },
          { label: "Valor en riesgo (costo)", value: totals.valorCosto, format: "money" },
        ],
        [
          { key: "sku", label: "SKU" },
          { key: "producto", label: "Producto" },
          { key: "lote", label: "Lote" },
          { key: "vence", label: "Vencimiento", format: "date" },
          { key: "estado", label: "Estado" },
          { key: "stock", label: "Stock", align: "right", format: "number" },
          { key: "valorCosto", label: "Valor costo", align: "right", format: "money" },
        ],
        [{ rows }],
        totals,
        `Productos vencidos o que vencen en los próximos ${daysAhead} días`,
      );
    }

    if (
      reportId === "productos-por-proveedor" ||
      reportId === "productos-por-categoria" ||
      reportId === "productos-por-marca" ||
      reportId === "productos-por-estado"
    ) {
      const entries = products.map((p) => {
        let g = "General";
        if (reportId === "productos-por-proveedor") g = p.supplier?.name ?? "Sin proveedor";
        else if (reportId === "productos-por-categoria") g = p.category?.trim() || "Sin categoría";
        else if (reportId === "productos-por-marca") g = p.brand?.trim() || "Sin marca";
        else g = p.active ? "Activos" : "Inactivos";
        return {
          groupKey: g,
          groupTitle: g,
          row: {
            sku: p.sku,
            producto: p.name,
            tipo: p.productType,
            stock: round2(p.stock),
            costo: round2(p.cost),
            precio: round2(p.price),
            valorCosto: round2(Math.max(0, p.stock) * p.cost),
          },
        };
      });
      const sections = groupRows(entries, ["stock", "valorCosto"]).sort((a, b) =>
        (a.groupTitle ?? "").localeCompare(b.groupTitle ?? ""),
      );
      const totals = sumFields(entries.map((e) => e.row), ["stock", "valorCosto"]);
      return finish(
        [
          { label: "Grupos", value: sections.length, format: "number" },
          { label: "Productos", value: entries.length, format: "number" },
          { label: "Unidades", value: totals.stock, format: "number" },
          { label: "Valor a costo", value: totals.valorCosto, format: "money", tone: "primary" },
        ],
        [
          { key: "sku", label: "SKU" },
          { key: "producto", label: "Producto" },
          { key: "tipo", label: "Tipo" },
          { key: "stock", label: "Stock", align: "right", format: "number" },
          { key: "costo", label: "Costo", align: "right", format: "money" },
          { key: "precio", label: "Precio", align: "right", format: "money" },
          { key: "valorCosto", label: "Valor costo", align: "right", format: "money" },
        ],
        sections,
        totals,
        "Catálogo actual agrupado",
      );
    }

    if (reportId === "productos-por-ubicacion") {
      const entries: { groupKey: string; groupTitle: string; row: Record<string, string | number | null> }[] = [];
      for (const p of products) {
        if (p.productStocks.length > 0) {
          for (const ps of p.productStocks) {
            const locName = `${ps.location.name} (${ps.location.code})`;
            if (filters.location && ps.location.name !== filters.location && (p.location ?? "").trim() !== filters.location) continue;
            entries.push({
              groupKey: locName,
              groupTitle: `Bodega: ${locName}`,
              row: {
                sku: p.sku,
                producto: p.name,
                estanteria: p.location?.trim() || "—",
                stock: round2(ps.qty),
                costo: round2(p.cost),
                valorCosto: round2(Math.max(0, ps.qty) * p.cost),
              },
            });
          }
        } else {
          const shelf = p.location?.trim() || "Sin ubicación";
          if (filters.location && shelf !== filters.location) continue;
          entries.push({
            groupKey: shelf,
            groupTitle: `Ubicación: ${shelf}`,
            row: {
              sku: p.sku,
              producto: p.name,
              estanteria: shelf,
              stock: round2(p.stock),
              costo: round2(p.cost),
              valorCosto: round2(Math.max(0, p.stock) * p.cost),
            },
          });
        }
      }
      const sections = groupRows(entries, ["stock", "valorCosto"]).sort((a, b) =>
        (a.groupTitle ?? "").localeCompare(b.groupTitle ?? ""),
      );
      const totals = sumFields(entries.map((e) => e.row), ["stock", "valorCosto"]);
      return finish(
        [
          { label: "Ubicaciones / bodegas", value: sections.length, format: "number" },
          { label: "Registros", value: entries.length, format: "number" },
          { label: "Unidades", value: totals.stock, format: "number" },
          { label: "Valor a costo", value: totals.valorCosto, format: "money", tone: "primary" },
        ],
        [
          { key: "sku", label: "SKU" },
          { key: "producto", label: "Producto" },
          { key: "estanteria", label: "Estantería" },
          { key: "stock", label: "Existencia", align: "right", format: "number" },
          { key: "costo", label: "Costo", align: "right", format: "money" },
          { key: "valorCosto", label: "Valor costo", align: "right", format: "money" },
        ],
        sections,
        totals,
        "Distribución actual por bodega / ubicación física",
      );
    }

    // productos-catalogo
    const rows = products.map((p) => ({
      sku: p.sku,
      producto: p.name,
      tipo: p.productType,
      categoria: p.category?.trim() || "—",
      marca: p.brand?.trim() || "—",
      ubicacion: p.location?.trim() || "—",
      stock: round2(p.stock),
      costo: round2(p.cost),
      precio1: round2(p.price),
      precio2: p.price2 != null ? round2(p.price2) : null,
      precio3: p.price3 != null ? round2(p.price3) : null,
      precio4: p.price4 != null ? round2(p.price4) : null,
      isv: round2(p.taxPercent),
      estado: p.active ? "Activo" : "Inactivo",
    }));
    return finish(
      [
        { label: "Total productos", value: rows.length, format: "number" },
        { label: "Activos", value: products.filter((p) => p.active).length, format: "number", tone: "success" },
        { label: "Inactivos", value: products.filter((p) => !p.active).length, format: "number" },
      ],
      [
        { key: "sku", label: "SKU" },
        { key: "producto", label: "Producto" },
        { key: "categoria", label: "Categoría" },
        { key: "marca", label: "Marca" },
        { key: "stock", label: "Stock", align: "right", format: "number" },
        { key: "costo", label: "Costo", align: "right", format: "money" },
        { key: "precio1", label: "Precio 1", align: "right", format: "money" },
        { key: "precio2", label: "Precio 2", align: "right", format: "money" },
        { key: "precio3", label: "Precio 3", align: "right", format: "money" },
        { key: "precio4", label: "Precio 4", align: "right", format: "money" },
        { key: "isv", label: "ISV %", align: "right", format: "percent" },
        { key: "estado", label: "Estado" },
      ],
      [{ rows }],
      undefined,
      "Catálogo completo de productos y tarifas",
    );
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 3. COMPRAS (7 reportes)
  // ═══════════════════════════════════════════════════════════════════════════

  if (reportId === "compras-libro") {
    const purchases = await fetchPurchases();
    const entries = purchases.map((p) => ({
      groupKey: hnDayKey(p.purchaseDate),
      groupTitle: hnDayHeading(p.purchaseDate),
      row: {
        fecha: formatHnDateShort(p.purchaseDate),
        proveedor: p.supplier?.name ?? "Sin proveedor",
        rtn: p.supplier?.taxId?.trim() || "",
        referencia: p.reference?.trim() || p.id.slice(0, 8),
        terminos: termPretty(p.terms),
        subtotal: round2(p.subtotal),
        isv: round2(p.tax),
        total: round2(p.total),
      },
    }));
    const sections = groupRows(entries, ["subtotal", "isv", "total"]);
    const totals = sumFields(entries.map((e) => e.row), ["subtotal", "isv", "total"]);
    return finish(
      [
        { label: "Compras", value: purchases.length, format: "number" },
        { label: "Subtotal", value: totals.subtotal, format: "money" },
        { label: "ISV compras", value: totals.isv, format: "money" },
        { label: "Total comprado", value: totals.total, format: "money", tone: "primary" },
      ],
      [
        { key: "fecha", label: "Fecha", format: "date" },
        { key: "proveedor", label: "Proveedor" },
        { key: "rtn", label: "RTN" },
        { key: "referencia", label: "N° Factura / Ref." },
        { key: "terminos", label: "Términos" },
        { key: "subtotal", label: "Subtotal", align: "right", format: "money" },
        { key: "isv", label: "ISV", align: "right", format: "money" },
        { key: "total", label: "Total", align: "right", format: "money" },
      ],
      sections,
      totals,
    );
  }

  if (reportId === "compras-por-proveedor") {
    const purchases = await fetchPurchases();
    const entries = purchases.map((p) => {
      const sup = p.supplier?.name ?? "Sin proveedor";
      const sur = p.payableSurcharges.reduce((a, x) => a + x.amount, 0);
      const saldo = round2(Math.max(0, p.total + sur - p.paid));
      return {
        groupKey: p.supplierId ?? "__none__",
        groupTitle: `Proveedor: ${sup}`,
        row: {
          fecha: formatHnDateShort(p.purchaseDate),
          referencia: p.reference?.trim() || p.id.slice(0, 8),
          terminos: termPretty(p.terms),
          subtotal: round2(p.subtotal),
          isv: round2(p.tax),
          total: round2(p.total),
          pagado: round2(p.paid),
          saldo,
        },
      };
    });
    const sections = groupRows(entries, ["subtotal", "isv", "total", "pagado", "saldo"]).sort(
      (a, b) => (b.subtotals?.total ?? 0) - (a.subtotals?.total ?? 0),
    );
    const totals = sumFields(entries.map((e) => e.row), ["subtotal", "isv", "total", "pagado", "saldo"]);
    return finish(
      [
        { label: "Proveedores", value: sections.length, format: "number" },
        { label: "Compras", value: purchases.length, format: "number" },
        { label: "Total comprado", value: totals.total, format: "money", tone: "primary" },
        { label: "Saldo por pagar", value: totals.saldo, format: "money", tone: totals.saldo > 0 ? "warning" : "success" },
      ],
      [
        { key: "fecha", label: "Fecha", format: "date" },
        { key: "referencia", label: "N° Factura / Ref." },
        { key: "terminos", label: "Términos" },
        { key: "subtotal", label: "Subtotal", align: "right", format: "money" },
        { key: "isv", label: "ISV", align: "right", format: "money" },
        { key: "total", label: "Total", align: "right", format: "money" },
        { key: "pagado", label: "Pagado", align: "right", format: "money" },
        { key: "saldo", label: "Saldo", align: "right", format: "money" },
      ],
      sections,
      totals,
    );
  }

  if (reportId === "compras-credito" || reportId === "compras-canceladas") {
    const purchases = await fetchPurchases();
    const wantPending = reportId === "compras-credito";
    const rows = purchases
      .map((p) => {
        const recargo = round2(p.payableSurcharges.reduce((a, x) => a + x.amount, 0));
        const saldo = round2(Math.max(0, p.total + recargo - p.paid));
        return {
          fecha: formatHnDateShort(p.purchaseDate),
          referencia: p.reference?.trim() || p.id.slice(0, 8),
          proveedor: p.supplier?.name ?? "Sin proveedor",
          terminos: termPretty(p.terms),
          subtotal: round2(p.subtotal),
          isv: round2(p.tax),
          total: round2(p.total),
          recargo,
          pagado: round2(p.paid),
          saldo,
        };
      })
      .filter((r) => (wantPending ? r.saldo > 0.005 : r.saldo <= 0.005));
    const totals = sumFields(rows, ["subtotal", "isv", "total", "recargo", "pagado", "saldo"]);
    return finish(
      [
        { label: wantPending ? "Compras pendientes" : "Compras pagadas", value: rows.length, format: "number" },
        { label: "Total facturado", value: totals.total, format: "money" },
        { label: "Total pagado", value: totals.pagado, format: "money", tone: "success" },
        { label: "Saldo pendiente", value: totals.saldo, format: "money", tone: totals.saldo > 0 ? "warning" : "default" },
      ],
      [
        { key: "fecha", label: "Fecha", format: "date" },
        { key: "referencia", label: "N° Factura / Ref." },
        { key: "proveedor", label: "Proveedor" },
        { key: "terminos", label: "Términos" },
        { key: "total", label: "Total", align: "right", format: "money" },
        { key: "recargo", label: "Recargo", align: "right", format: "money" },
        { key: "pagado", label: "Pagado", align: "right", format: "money" },
        { key: "saldo", label: "Saldo", align: "right", format: "money" },
      ],
      [{ rows }],
      totals,
    );
  }

  if (reportId === "compras-por-terminos") {
    const purchases = await fetchPurchases();
    const grand = purchases.reduce((a, p) => a + p.total, 0);
    const map = new Map<string, { term: string; count: number; subtotal: number; isv: number; total: number; paid: number; saldo: number }>();
    for (const p of purchases) {
      const k = normalizeSaleTerms(p.terms);
      const sur = p.payableSurcharges.reduce((a, x) => a + x.amount, 0);
      const cur = map.get(k) ?? { term: termPretty(k), count: 0, subtotal: 0, isv: 0, total: 0, paid: 0, saldo: 0 };
      cur.count += 1;
      cur.subtotal += p.subtotal;
      cur.isv += p.tax;
      cur.total += p.total;
      cur.paid += p.paid;
      cur.saldo += Math.max(0, p.total + sur - p.paid);
      map.set(k, cur);
    }
    const rows = [...map.values()]
      .sort((a, b) => b.total - a.total)
      .map((r) => ({
        terminos: r.term,
        compras: r.count,
        subtotal: round2(r.subtotal),
        isv: round2(r.isv),
        total: round2(r.total),
        pagado: round2(r.paid),
        saldo: round2(r.saldo),
        participacion: grand > 0 ? round2((r.total / grand) * 100) : 0,
      }));
    const totals = sumFields(rows, ["compras", "subtotal", "isv", "total", "pagado", "saldo"]);
    return finish(
      [
        { label: "Condiciones", value: rows.length, format: "number" },
        { label: "Compras", value: totals.compras, format: "number" },
        { label: "Total comprado", value: totals.total, format: "money", tone: "primary" },
        { label: "Saldo pendiente", value: totals.saldo, format: "money", tone: totals.saldo > 0 ? "warning" : "success" },
      ],
      [
        { key: "terminos", label: "Término de compra" },
        { key: "compras", label: "Compras", align: "right", format: "number" },
        { key: "subtotal", label: "Subtotal", align: "right", format: "money" },
        { key: "isv", label: "ISV", align: "right", format: "money" },
        { key: "total", label: "Total", align: "right", format: "money" },
        { key: "pagado", label: "Pagado", align: "right", format: "money" },
        { key: "saldo", label: "Saldo", align: "right", format: "money" },
        { key: "participacion", label: "% Part.", align: "right", format: "percent" },
      ],
      [{ rows }],
      { ...totals, participacion: grand > 0 ? 100 : 0 },
    );
  }

  if (reportId === "compras-productos-proveedor") {
    const purchases = await fetchPurchases();
    const agg = new Map<string, { sup: string; sku: string; name: string; qty: number; total: number; count: number }>();
    for (const p of purchases) {
      const sup = p.supplier?.name ?? "Sin proveedor";
      for (const l of p.lines) {
        const key = `${sup}||${l.productId}`;
        const cur = agg.get(key) ?? { sup, sku: l.product.sku, name: l.product.name, qty: 0, total: 0, count: 0 };
        cur.qty += l.qty;
        cur.total += l.lineTotal;
        cur.count += 1;
        agg.set(key, cur);
      }
    }
    const entries = [...agg.values()]
      .sort((a, b) => a.sup.localeCompare(b.sup) || b.total - a.total)
      .map((r) => ({
        groupKey: r.sup,
        groupTitle: `Proveedor: ${r.sup}`,
        row: {
          sku: r.sku,
          producto: r.name,
          compras: r.count,
          qty: round2(r.qty),
          costoProm: r.qty > 0 ? round2(r.total / r.qty) : 0,
          total: round2(r.total),
        },
      }));
    const sections = groupRows(entries, ["qty", "total"]);
    const totals = sumFields(entries.map((e) => e.row), ["qty", "total"]);
    return finish(
      [
        { label: "Proveedores", value: sections.length, format: "number" },
        { label: "Unidades compradas", value: totals.qty, format: "number" },
        { label: "Total comprado", value: totals.total, format: "money", tone: "primary" },
      ],
      [
        { key: "sku", label: "SKU" },
        { key: "producto", label: "Producto" },
        { key: "compras", label: "Compras", align: "right", format: "number" },
        { key: "qty", label: "Cant.", align: "right", format: "number" },
        { key: "costoProm", label: "Costo prom.", align: "right", format: "money" },
        { key: "total", label: "Total", align: "right", format: "money" },
      ],
      sections,
      totals,
    );
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 4. ADMINISTRACIÓN (Gastos + Utilidad Neta, Planillas)
  // ═══════════════════════════════════════════════════════════════════════════

  if (reportId === "admin-gastos-utilidad") {
    const expWhere: Record<string, unknown> = { organizationId: orgId };
    if (saleDate) expWhere.expenseDate = saleDate;
    const [expenses, sales, kitCostMap] = await Promise.all([
      prisma.expense.findMany({
        where: expWhere,
        include: {
          book: { select: { name: true } },
          user: { select: { displayName: true, username: true } },
        },
        orderBy: { expenseDate: "desc" },
        take: 2000,
      }),
      fetchSales(),
      buildKitCostMap(prisma, orgId),
    ]);

    let salesNet = 0;
    let salesCost = 0;
    for (const s of sales) {
      salesNet += s.subtotal;
      for (const l of s.lines) {
        salesCost += resolveLineUnitCost(l, kitCostMap) * l.qty;
      }
    }
    const grossProfit = round2(salesNet - salesCost);
    const totalExpenses = round2(expenses.reduce((a, e) => a + e.amount, 0));
    const netProfit = round2(grossProfit - totalExpenses);

    const entries = expenses.map((e) => {
      const cat = e.book?.name ? `${e.book.name} · ${e.category}` : e.category;
      return {
        groupKey: cat,
        groupTitle: `Categoría: ${cat}`,
        row: {
          fecha: formatHnDateShort(e.expenseDate),
          descripcion: e.notes?.trim() || e.category,
          usuario: e.user?.displayName || e.user?.username || "—",
          monto: round2(e.amount),
        },
      };
    });
    const sections = groupRows(entries, ["monto"]).sort((a, b) => (b.subtotals?.monto ?? 0) - (a.subtotals?.monto ?? 0));
    return finish(
      [
        { label: "Utilidad bruta de ventas", value: grossProfit, format: "money", hint: `${sales.length} ventas` },
        { label: "Total gastos", value: totalExpenses, format: "money", tone: "warning", hint: `${expenses.length} movimientos` },
        {
          label: "Utilidad neta estimada",
          value: netProfit,
          format: "money",
          tone: netProfit >= 0 ? "success" : "danger",
          hint: "Utilidad de ventas − gastos del periodo",
        },
      ],
      [
        { key: "fecha", label: "Fecha", format: "date" },
        { key: "descripcion", label: "Descripción / Nota" },
        { key: "usuario", label: "Registró" },
        { key: "monto", label: "Monto", align: "right", format: "money" },
      ],
      sections,
      { monto: totalExpenses },
    );
  }

  // admin-planillas
  const periods = await prisma.payrollPeriod.findMany({
    where: { organizationId: orgId },
    orderBy: [{ year: "desc" }, { month: "desc" }],
    take: 36,
    include: {
      lines: {
        include: { employee: { select: { name: true, employeeCode: true, position: true } } },
        orderBy: { employee: { name: "asc" } },
      },
    },
  });
  const monthName = (y: number, m: number) =>
    new Date(y, m - 1, 1).toLocaleDateString("es-HN", { month: "long", year: "numeric" });
  const sections: ReportSection[] = periods.map((p) => {
    const rows = p.lines.map((l) => ({
      codigo: l.employee.employeeCode ?? "—",
      empleado: l.employee.name,
      cargo: l.employee.position ?? "—",
      bruto: round2(l.gross),
      deducciones: round2(l.deductions),
      neto: round2(l.net),
      notas: l.notes?.trim() || "—",
    }));
    return {
      groupTitle: `${monthName(p.year, p.month).toUpperCase()} · Estado: ${p.status}`,
      rows,
      subtotals: sumFields(rows, ["bruto", "deducciones", "neto"]),
    };
  });
  const allRows = sections.flatMap((s) => s.rows);
  const totals = sumFields(allRows, ["bruto", "deducciones", "neto"]);
  return finish(
    [
      { label: "Periodos registrados", value: periods.length, format: "number" },
      { label: "Total bruto", value: totals.bruto, format: "money" },
      { label: "Total deducciones", value: totals.deducciones, format: "money" },
      { label: "Total neto pagado", value: totals.neto, format: "money", tone: "primary" },
    ],
    [
      { key: "codigo", label: "Código" },
      { key: "empleado", label: "Empleado" },
      { key: "cargo", label: "Cargo" },
      { key: "bruto", label: "Bruto", align: "right", format: "money" },
      { key: "deducciones", label: "Deducciones", align: "right", format: "money" },
      { key: "neto", label: "Neto", align: "right", format: "money" },
      { key: "notas", label: "Notas" },
    ],
    sections,
    totals,
    "Historial de planillas por periodo",
  );
}
