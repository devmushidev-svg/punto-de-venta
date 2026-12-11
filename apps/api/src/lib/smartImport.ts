/**
 * Importación inteligente desde Excel: acepta el archivo como lo tenga el
 * negocio (títulos, logo y filas vacías arriba, columnas con otros nombres u
 * otro orden). Busca la fila de encabezados, adivina qué columna es cada dato y
 * la pantalla deja corregirlo antes de guardar nada.
 */
import ExcelJS from "exceljs";
import { createProductCodeRegistry } from "./productLookup.js";
import { Prisma, type PrismaClient } from "@prisma/client";

export type SmartKind = "products" | "customers" | "suppliers";

type FieldDef = { key: string; label: string; required?: boolean; numeric?: boolean; synonyms: string[] };

/** Sinónimos ya normalizados (minúsculas, sin tildes ni signos). */
export const FIELDS: Record<SmartKind, FieldDef[]> = {
  products: [
    { key: "code", label: "Código", synonyms: ["codigo", "cod", "sku", "clave", "referencia", "ref", "codigo producto", "codigo articulo", "id", "item", "codigo interno"] },
    { key: "name", label: "Nombre", required: true, synonyms: ["descripcion", "nombre", "producto", "articulo", "detalle", "nombre producto", "descripcion producto", "nombre del producto", "concepto", "name"] },
    { key: "price", label: "Precio de venta", numeric: true, synonyms: ["precio", "precio venta", "precio de venta", "pvp", "precio publico", "precio al publico", "venta", "precio unitario", "p venta", "precio 1", "price"] },
    { key: "cost", label: "Costo", numeric: true, synonyms: ["costo", "costo unitario", "precio costo", "precio de costo", "compra", "precio compra", "precio de compra", "costo promedio", "cost"] },
    { key: "stock", label: "Existencia", numeric: true, synonyms: ["existencia", "existencias", "almacen", "stock", "cantidad", "inventario", "disponible", "unidades", "cant", "saldo", "exist"] },
    { key: "minStock", label: "Existencia mínima", numeric: true, synonyms: ["minimo", "existencia minima", "stock minimo", "min", "minstock"] },
    { key: "barcode", label: "Código de barras", synonyms: ["codigo de barras", "codigo barras", "cod barras", "barras", "ean", "upc", "barcode"] },
    { key: "category", label: "Categoría", synonyms: ["categoria", "departamento", "linea", "familia", "grupo", "rubro", "seccion", "category"] },
    { key: "unit", label: "Unidad", synonyms: ["unidad", "um", "u m", "medida", "unidad de medida", "presentacion", "unit"] },
    { key: "taxPercent", label: "ISV %", numeric: true, synonyms: ["isv", "impuesto", "iva", "tasa", "isv %", "taxpercent"] },
    { key: "productType", label: "Tipo (producto o servicio)", synonyms: ["tipo", "tipo producto", "producttype"] },
  ],
  customers: [
    { key: "code", label: "Código", synonyms: ["codigo", "cod", "clave", "codigo cliente", "id", "numero cliente"] },
    { key: "name", label: "Nombre", required: true, synonyms: ["nombre", "cliente", "razon social", "nombre cliente", "nombre del cliente", "nombre completo", "empresa", "name"] },
    { key: "phone", label: "Teléfono", synonyms: ["telefono", "tel", "celular", "movil", "whatsapp", "cel", "contacto", "phone"] },
    { key: "taxId", label: "RTN", synonyms: ["rtn", "nit", "ruc", "rfc", "identidad", "dni", "taxid"] },
    { key: "address", label: "Dirección", synonyms: ["direccion", "domicilio", "colonia", "ubicacion", "address"] },
    { key: "defaultPriceTier", label: "Lista de precios (1 a 4)", numeric: true, synonyms: ["lista de precios", "lista precios", "nivel de precio", "tarifa", "defaultpricetier"] },
  ],
  suppliers: [
    { key: "name", label: "Nombre", required: true, synonyms: ["nombre", "proveedor", "razon social", "nombre proveedor", "empresa", "name"] },
    { key: "phone", label: "Teléfono", synonyms: ["telefono", "tel", "celular", "movil", "whatsapp", "contacto", "phone"] },
    { key: "email", label: "Correo", synonyms: ["correo", "email", "e mail", "correo electronico", "mail"] },
    { key: "taxId", label: "RTN", synonyms: ["rtn", "nit", "ruc", "rfc", "taxid"] },
    { key: "address", label: "Dirección", synonyms: ["direccion", "domicilio", "ubicacion", "address"] },
  ],
};

/** Columnas de dinero o cantidad que nunca deben salir de un "total" (COSTO TOTAL, PRECIO TOTAL). */
const NO_TOTAL = new Set(["price", "cost", "stock", "minStock"]);

export type Mapping = Record<string, number | null>;
type Cell = string | number | null;

export function normalizeHeader(s: unknown): string {
  return String(s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9%]+/g, " ")
    .trim();
}

/** "L 1,250.00", "1.250,00", "  15 % " → número. Vacío o texto → null. */
export function parseNumber(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  let s = String(v ?? "").trim();
  if (!s) return null;
  s = s.replace(/lps?\.?|hnl|usd|\$|l\.?(?=\s*\d)|%/gi, "").replace(/\s+/g, "");
  if (!/\d/.test(s)) return null;
  const lastComma = s.lastIndexOf(",");
  const lastDot = s.lastIndexOf(".");
  if (lastComma > -1 && lastDot > -1) {
    // El separador que va al final es el decimal.
    s = lastComma > lastDot ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  } else if (lastComma > -1) {
    // "1,250" es mil doscientos cincuenta; "12,5" es doce y medio.
    s = /,\d{3}$/.test(s) ? s.replace(/,/g, "") : s.replace(",", ".");
  }
  const n = Number(s.replace(/[^0-9.-]/g, ""));
  return Number.isFinite(n) ? n : null;
}

function cellValue(v: ExcelJS.CellValue): Cell {
  if (v == null) return null;
  if (typeof v === "number") return v;
  if (typeof v === "string") return v.trim() || null;
  if (typeof v === "boolean") return v ? "1" : "0";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === "object") {
    if ("richText" in v && Array.isArray(v.richText)) return v.richText.map((t) => t.text).join("").trim() || null;
    if ("result" in v) return cellValue((v as { result?: ExcelJS.CellValue }).result ?? null);
    if ("text" in v) return String((v as { text?: unknown }).text ?? "").trim() || null;
  }
  return null;
}

/** La hoja con más datos, como matriz de valores (índice de columna desde 0). */
export async function loadGrid(buffer: Uint8Array): Promise<{ sheetName: string; rows: Cell[][] }> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(buffer) as never);
  let best: { sheetName: string; rows: Cell[][]; filled: number } | null = null;
  for (const ws of wb.worksheets) {
    const width = Math.min(ws.actualColumnCount || ws.columnCount, 60);
    const rows: Cell[][] = [];
    let filled = 0;
    for (let r = 1; r <= Math.min(ws.rowCount, 20000); r++) {
      const row = ws.getRow(r);
      const values: Cell[] = [];
      for (let c = 1; c <= width; c++) {
        const cell = row.getCell(c);
        // De una celda combinada solo cuenta la principal; las demás repetirían el título.
        const v = cell.isMerged && cell.master.address !== cell.address ? null : cellValue(cell.value);
        if (v !== null) filled++;
        values.push(v);
      }
      rows.push(values);
    }
    if (!best || filled > best.filled) best = { sheetName: ws.name, rows, filled };
  }
  return best ? { sheetName: best.sheetName, rows: best.rows } : { sheetName: "", rows: [] };
}

function headerScore(header: string, field: FieldDef): number {
  const h = normalizeHeader(header);
  if (!h) return 0;
  if (NO_TOTAL.has(field.key) && /\btotal\b/.test(h)) return 0;
  let best = 0;
  for (const syn of field.synonyms) {
    if (h === syn) best = Math.max(best, 100 + syn.length);
    else if (new RegExp(`(^| )${syn.replace(/[%]/g, "\\%")}( |$)`).test(h)) best = Math.max(best, 50 + syn.length);
  }
  return best;
}

/** Cada dato a la columna que mejor le corresponde; una columna, un dato. */
export function guessMapping(headers: Cell[], kind: SmartKind): Mapping {
  const candidates: { key: string; col: number; score: number }[] = [];
  for (const field of FIELDS[kind]) {
    headers.forEach((h, col) => {
      if (typeof h !== "string") return;
      const score = headerScore(h, field);
      if (score > 0) candidates.push({ key: field.key, col, score });
    });
  }
  candidates.sort((a, b) => b.score - a.score || a.col - b.col);
  const mapping: Mapping = Object.fromEntries(FIELDS[kind].map((f) => [f.key, null]));
  const usedCols = new Set<number>();
  for (const c of candidates) {
    if (mapping[c.key] !== null || usedCols.has(c.col)) continue;
    mapping[c.key] = c.col;
    usedCols.add(c.col);
  }
  return mapping;
}

/** La fila de encabezados: la de las primeras 40 que más datos reconoce (y trae el nombre). */
export function findHeaderRow(rows: Cell[][], kind: SmartKind): { index: number; mapping: Mapping } | null {
  let best: { index: number; mapping: Mapping; score: number } | null = null;
  for (let i = 0; i < Math.min(rows.length, 40); i++) {
    const mapping = guessMapping(rows[i], kind);
    if (mapping.name === null) continue;
    const score = Object.values(mapping).filter((v) => v !== null).length;
    if (score >= 2 && (!best || score > best.score)) best = { index: i, mapping, score };
  }
  return best ? { index: best.index, mapping: best.mapping } : null;
}

export type SmartRecord = Record<string, string | number | null> & { _row: number };

const text = (v: Cell): string => (v === null ? "" : typeof v === "number" ? String(v) : v.replace(/\s+/g, " ").trim());

/** Filas de datos debajo del encabezado, ya limpias. Salta vacías, totales y filas sin nombre. */
export function extractRecords(rows: Cell[][], headerIndex: number, mapping: Mapping, kind: SmartKind) {
  const records: SmartRecord[] = [];
  const skipped: { row: number; reason: string }[] = [];
  const mappedCols = Object.entries(mapping).filter(([, c]) => c !== null) as [string, number][];
  for (let i = headerIndex + 1; i < rows.length; i++) {
    const raw = rows[i];
    const rowNumber = i + 1;
    if (mappedCols.every(([, c]) => raw[c] === null || raw[c] === undefined || text(raw[c] ?? null) === "")) continue;
    const rec: SmartRecord = { _row: rowNumber };
    for (const field of FIELDS[kind]) {
      const col = mapping[field.key];
      const v = col === null || col === undefined ? null : raw[col] ?? null;
      rec[field.key] = field.numeric ? parseNumber(v) : text(v) || null;
    }
    const name = String(rec.name ?? "");
    if (/^(sub)?total(es)?\b/i.test(normalizeHeader(name)) || (!name && /^(sub)?total/i.test(normalizeHeader(rec.code)))) {
      skipped.push({ row: rowNumber, reason: "fila de totales" });
      continue;
    }
    if (!name) {
      skipped.push({ row: rowNumber, reason: "sin nombre" });
      continue;
    }
    records.push(rec);
  }
  return { records, skipped };
}

export async function analyzeExcel(buffer: Uint8Array, kind: SmartKind) {
  const { sheetName, rows } = await loadGrid(buffer);
  const header = findHeaderRow(rows, kind);
  const headerIndex = header?.index ?? 0;
  const headers = rows[headerIndex] ?? [];
  const mapping = header?.mapping ?? guessMapping(headers, kind);
  const { records, skipped } = extractRecords(rows, headerIndex, mapping, kind);
  const columns = headers
    .map((h, index) => ({
      index,
      letter: columnLetter(index),
      header: text(h),
      samples: rows.slice(headerIndex + 1, headerIndex + 40).map((r) => text(r[index] ?? null)).filter(Boolean).slice(0, 2),
    }))
    .filter((c) => c.header || c.samples.length);
  const codes = new Map<string, number>();
  for (const r of records) if (r.code) codes.set(String(r.code), (codes.get(String(r.code)) ?? 0) + 1);
  return {
    sheetName,
    headerRow: headerIndex + 1,
    headerFound: Boolean(header),
    fields: FIELDS[kind].map(({ key, label, required }) => ({ key, label, required: Boolean(required) })),
    columns,
    mapping,
    count: records.length,
    skipped: skipped.length,
    duplicateCodes: [...codes].filter(([, n]) => n > 1).map(([c]) => c).slice(0, 20),
    // Filas crudas para que la pantalla muestre la vista previa al cambiar columnas.
    sampleRows: rows.slice(headerIndex + 1).filter((r) => r.some((v) => v !== null)).slice(0, 6),
  };
}

function columnLetter(i: number): string {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

const UNITS: Record<string, string> = { unidad: "UND", und: "UND", u: "UND", unidades: "UND", pieza: "UND", pza: "UND", libra: "LB", libras: "LB", lb: "LB", lbs: "LB", kilo: "KG", kilos: "KG", kg: "KG", litro: "LT", litros: "LT", lt: "LT", galon: "GAL", gal: "GAL", caja: "CAJA", paquete: "PAQ", paq: "PAQ", docena: "DOC", yarda: "YD", yardas: "YD", metro: "MT", metros: "MT", botella: "BOT", bot: "BOT" };
const unitOf = (u: unknown): string | null => {
  const n = normalizeHeader(u);
  if (!n) return null;
  return UNITS[n] ?? n.toUpperCase().slice(0, 10);
};
const typeOf = (t: unknown): string | null => {
  const n = normalizeHeader(t);
  if (!n) return null;
  if (n.startsWith("serv")) return "SERVICIO";
  if (n.startsWith("insu")) return "INSUMO";
  if (n === "kit" || n.startsWith("combo")) return "KIT";
  return "PRODUCTO";
};

/** Solo los datos que traía el archivo: un campo que no venía no borra lo que ya estaba guardado. */
function present<T extends Record<string, unknown>>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined)) as Partial<T>;
}

const BATCH = 100;

export async function importSmartRecords(
  prisma: PrismaClient,
  orgId: string,
  kind: SmartKind,
  records: SmartRecord[],
  opts: { defaultTax: number },
): Promise<{ created: number; updated: number; errors: string[] }> {
  if (kind === "products") return importProducts(prisma, orgId, records, opts.defaultTax);
  if (kind === "customers") return importCustomers(prisma, orgId, records);
  return importSuppliers(prisma, orgId, records);
}

async function importProducts(prisma: PrismaClient, orgId: string, records: SmartRecord[], defaultTax: number) {
  const errors: string[] = [];
  const current = await prisma.product.findMany({
    where: { organizationId: orgId },
    select: { sku: true, name: true, barcode: true, quickCode: true, active: true },
  });
  const existing = new Set(current.map((p) => p.sku));
  // "abc-1" y "ABC-1" son el mismo producto para el escáner: se actualiza el que ya existe.
  const skuByLower = new Map(current.map((p) => [p.sku.trim().toLowerCase(), p.sku]));
  const codes = createProductCodeRegistry(current);
  const seen = new Set<string>();
  let auto = 1;
  const nextCode = () => {
    while (existing.has(`IMP-${String(auto).padStart(4, "0")}`) || seen.has(`IMP-${String(auto).padStart(4, "0")}`)) auto++;
    return `IMP-${String(auto).padStart(4, "0")}`;
  };
  const toCreate: Prisma.ProductCreateManyInput[] = [];
  const toUpdate: { sku: string; data: Record<string, unknown> }[] = [];
  for (const r of records) {
    const rawSku = String(r.code ?? "").slice(0, 60) || nextCode();
    const sku = skuByLower.get(rawSku.trim().toLowerCase()) ?? rawSku;
    if (seen.has(sku)) {
      errors.push(`Fila ${r._row}: el código ${sku} está repetido en el archivo; se usó la primera fila.`);
      continue;
    }
    seen.add(sku);
    const skuTakenBy = codes.claim(sku, sku, String(r.name));
    if (skuTakenBy) {
      errors.push(`Fila ${r._row}: el código ${sku} ya es el código de barras de «${skuTakenBy}»; no se importó.`);
      continue;
    }
    const tax = r.taxPercent === null ? null : Math.min(100, Math.max(0, Number(r.taxPercent) <= 1 && Number(r.taxPercent) > 0 ? Number(r.taxPercent) * 100 : Number(r.taxPercent)));
    const fields = present({
      name: String(r.name).slice(0, 200),
      price: r.price === null ? null : Math.max(0, Number(r.price)),
      cost: r.cost === null ? null : Math.max(0, Number(r.cost)),
      stock: r.stock === null ? null : Number(r.stock),
      minStock: r.minStock === null ? null : Math.max(0, Number(r.minStock)),
      barcode: r.barcode ? String(r.barcode).slice(0, 60) : null,
      category: r.category ? String(r.category).slice(0, 80) : null,
      unit: unitOf(r.unit),
      productType: typeOf(r.productType),
      taxPercent: tax,
    });
    if (fields.barcode) {
      const barcodeTakenBy = codes.claim(fields.barcode, sku, String(r.name));
      if (barcodeTakenBy) {
        errors.push(`Fila ${r._row}: el código de barras ${fields.barcode} ya lo usa «${barcodeTakenBy}»; no se asignó.`);
        delete fields.barcode;
      }
    }
    if (existing.has(sku)) toUpdate.push({ sku, data: fields });
    else
      toCreate.push({
        organizationId: orgId,
        sku,
        name: String(r.name).slice(0, 200),
        price: 0,
        cost: 0,
        stock: 0,
        minStock: 0,
        unit: "UND",
        productType: "PRODUCTO",
        taxPercent: defaultTax,
        taxName: "ISV",
        ...fields,
      } as Prisma.ProductCreateManyInput);
  }
  for (let i = 0; i < toCreate.length; i += BATCH) {
    await prisma.product.createMany({ data: toCreate.slice(i, i + BATCH), skipDuplicates: true });
  }
  // Una consulta por cada 100 productos (antes era una por producto: con la base en la nube,
  // 263 actualizaciones tardaban tanto que la respuesta se cortaba con "Failed to fetch").
  // Lo que no venía en el archivo (null) conserva su valor con COALESCE.
  for (let i = 0; i < toUpdate.length; i += BATCH) {
    const values = toUpdate.slice(i, i + BATCH).map(({ sku, data: d }) =>
      Prisma.sql`(${sku}::text, ${d.name ?? null}::text, ${d.price ?? null}::float8, ${d.cost ?? null}::float8, ${d.stock ?? null}::float8, ${d.minStock ?? null}::float8, ${d.barcode ?? null}::text, ${d.category ?? null}::text, ${d.unit ?? null}::text, ${d.productType ?? null}::text, ${d.taxPercent ?? null}::float8)`,
    );
    await prisma.$executeRaw`
      UPDATE "Product" AS p SET
        "name" = COALESCE(v.name, p."name"),
        "price" = COALESCE(v.price, p."price"),
        "cost" = COALESCE(v.cost, p."cost"),
        "stock" = COALESCE(v.stock, p."stock"),
        "minStock" = COALESCE(v.min_stock, p."minStock"),
        "barcode" = COALESCE(v.barcode, p."barcode"),
        "category" = COALESCE(v.category, p."category"),
        "unit" = COALESCE(v.unit, p."unit"),
        "productType" = COALESCE(v.product_type, p."productType"),
        "taxPercent" = COALESCE(v.tax, p."taxPercent"),
        "updatedAt" = NOW()
      FROM (VALUES ${Prisma.join(values)}) AS v(sku, name, price, cost, stock, min_stock, barcode, category, unit, product_type, tax)
      WHERE p."organizationId" = ${orgId} AND p."sku" = v.sku`;
  }
  return { created: toCreate.length, updated: toUpdate.length, errors };
}

async function importCustomers(prisma: PrismaClient, orgId: string, records: SmartRecord[]) {
  const errors: string[] = [];
  const all = await prisma.customer.findMany({ where: { organizationId: orgId }, select: { id: true, code: true, name: true } });
  // Antes todo cliente sin código quedaba con "0" y se buscaba por ese código: se pisaban entre sí.
  const byCode = new Map(all.filter((c) => c.code && c.code !== "0").map((c) => [c.code, c.id]));
  const byName = new Map(all.map((c) => [normalizeHeader(c.name), c.id]));
  let nextCode = Math.max(0, ...all.map((c) => Number(c.code)).filter(Number.isFinite)) + 1;
  let created = 0;
  let updated = 0;
  for (const r of records) {
    const code = r.code ? String(r.code).slice(0, 40) : null;
    const tier = r.defaultPriceTier === null ? null : Math.trunc(Number(r.defaultPriceTier));
    const fields = present({
      name: String(r.name).slice(0, 150),
      phone: r.phone ? String(r.phone).slice(0, 40) : null,
      taxId: r.taxId ? String(r.taxId).slice(0, 40) : null,
      address: r.address ? String(r.address).slice(0, 300) : null,
      defaultPriceTier: tier !== null && tier >= 1 && tier <= 4 ? tier : null,
    });
    const id = (code && byCode.get(code)) || byName.get(normalizeHeader(r.name));
    try {
      if (id) {
        await prisma.customer.update({ where: { id }, data: fields });
        updated++;
      } else {
        const c = await prisma.customer.create({
          data: { organizationId: orgId, code: code ?? String(nextCode++), name: String(r.name).slice(0, 150), ...fields },
        });
        byName.set(normalizeHeader(c.name), c.id);
        if (code) byCode.set(code, c.id);
        created++;
      }
    } catch (e) {
      errors.push(`Fila ${r._row}: ${e instanceof Error ? e.message.split("\n").pop() : "error"}`);
    }
  }
  return { created, updated, errors };
}

async function importSuppliers(prisma: PrismaClient, orgId: string, records: SmartRecord[]) {
  const errors: string[] = [];
  const all = await prisma.supplier.findMany({ where: { organizationId: orgId }, select: { id: true, name: true } });
  const byName = new Map(all.map((s) => [normalizeHeader(s.name), s.id]));
  let created = 0;
  let updated = 0;
  for (const r of records) {
    const fields = present({
      name: String(r.name).slice(0, 150),
      phone: r.phone ? String(r.phone).slice(0, 40) : null,
      email: r.email ? String(r.email).slice(0, 120) : null,
      taxId: r.taxId ? String(r.taxId).slice(0, 40) : null,
      address: r.address ? String(r.address).slice(0, 300) : null,
    });
    const id = byName.get(normalizeHeader(r.name));
    try {
      if (id) {
        await prisma.supplier.update({ where: { id }, data: fields });
        updated++;
      } else {
        const s = await prisma.supplier.create({ data: { organizationId: orgId, name: String(r.name).slice(0, 150), ...fields } });
        byName.set(normalizeHeader(s.name), s.id);
        created++;
      }
    } catch (e) {
      errors.push(`Fila ${r._row}: ${e instanceof Error ? e.message.split("\n").pop() : "error"}`);
    }
  }
  return { created, updated, errors };
}
