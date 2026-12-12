import { randomUUID, timingSafeEqual } from "node:crypto";
import {
  findNonScalarId,
  parseGzipJsonBody,
  isGenericTaxId,
  isValidEmail,
  taxIdKey,
  isAllowedLogoUrl,
  maxBodyBytesFor,
  MAX_BACKUP_IMPORT_BYTES,
  MAX_EXCEL_IMPORT_BYTES,
  MAX_TRANSFER_IMPORT_BYTES,
} from "./lib/requestGuards.js";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import type { Prisma } from "@prisma/client";
import {
  allocateDocumentNumber,
  allocateSaleInvoiceNumber,
  assertValidUnitPrice,
  lockAndAssertSaleStock,
  lockOrganizationSettings,
  lockRows,
  resolveSaleDate,
} from "./lib/saleIntegrity.js";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { createMiddleware } from "hono/factory";
import { HTTPException } from "hono/http-exception";
import { prisma } from "./lib/prisma.js";
import { checkSchema } from "./lib/schemaCheck.js";
import { reportError, sentryTunnelTarget, SENTRY_TUNNEL_MAX_BYTES } from "./lib/errorReport.js";
import { signToken, verifyToken, verifyPassword, hashPassword, normalizeUsername, passwordFingerprint, verifyPasswordResetToken, signTrustedDevice, verifyTrustedDevice, verifySetupToken } from "./lib/auth.js";
import { mailEnabled } from "./lib/mail.js";
import { sendRecoveryEmail } from "./lib/accessRecovery.js";
import {
  clearLoginFailures,
  clearLoginKeyFailures,
  clientIpFromHeaders,
  isLoginBlocked,
  isLoginKeyBlocked,
  accountLoginLimit,
  registerLoginFailure,
  registerLoginKeyFailure,
} from "./lib/loginRateLimit.js";
import { createOrganizationTrial, TrialInputError } from "./lib/trialSignup.js";
import type { JwtPayload } from "./lib/auth.js";
import {
  IMMEDIATE_SALE_TERMS,
  isCreditSaleTerm,
  isImmediateSaleTerm,
  normalizeSaleTerms,
  resolveAllowedSaleTerms,
  resolveSalePaid,
  saleDueDate,
} from "./lib/saleTerms.js";
import { planSaleReturn, ReturnError, splitCreditRefund } from "./lib/saleReturn.js";
import {
  assertKitSaleStock,
  decrementStockForKitSale,
  replaceProductKitLines,
  type KitLineInput,
} from "./lib/kit.js";
import { cashMovementDelta, isCashMovementCategory } from "./lib/cashMovementMath.js";
import { adjustProductStock, getDefaultLocationId, migrateOrgProductStocks, setLocationQtyDelta } from "./lib/productStockLocation.js";
import { normalizeVolumePricesPayload, resolveProductUnitPrice } from "./lib/volumePrice.js";
import { authorizedLinePrice } from "./lib/salePricing.js";
import { ensureSalePaymentColumns, normalizePaymentMethod, resolveSalePayment } from "./lib/salePayment.js";
import { DECLARED_ROUTES } from "./lib/authorizationManifest.js";
import { getProductMovements } from "./lib/productMovements.js";
import { filterExactPosProductMatches, matchesExactProductCode } from "./lib/productLookup.js";
import { buildSaleComprobantePdf, normalizeComprobantePaperFormat } from "./lib/saleComprobantePdf.js";
import { auditFinalizeDelta, shouldSnapshotSystemStock, summarizeInventoryAudit } from "./lib/inventoryAudit.js";
import {
  effectivePermissionList,
  parsePermissionsJson,
  PERMISSION_KEYS,
  sanitizePermissionsPayload,
  serializePermissionsPayload,
  userHasPermission,
  type PermissionKey,
} from "./lib/permissions.js";
import {
  applyTransferReceiveStock,
  applyTransferSendStock,
  applyTransferUndoSendStock,
  assertStockForTransferSend,
  validateTransferLineProducts,
} from "./lib/stockTransfer.js";
import {
  buildImportTemplateBuffer,
  importCustomersFromExcel,
  importProductsFromExcel,
  importSuppliersFromExcel,
  type ImportTemplateKind,
} from "./lib/excelImport.js";
import { mergeMasterFromBackup } from "./lib/backupImportMaster.js";
import {
  getSupabaseConfig,
  pullCloudEvents,
  pushPendingEvents,
  testSupabaseConnection,
} from "./lib/supabaseSync.js";
import { replaceFullOrganizationFromBackup } from "./lib/backupReplaceFull.js";
import { buildCashCloseReportHtml } from "./lib/cashCloseReportHtml.js";
import { buildStockTransferPrintHtml } from "./lib/stockTransferPrintHtml.js";
import { seedDemoData } from "./lib/demoSeeder.js";
import { assertProductionConfig } from "./lib/productionConfig.js";
import { analyzeExcel, extractRecords, importSmartRecords, loadGrid, type Mapping, type SmartKind } from "./lib/smartImport.js";
import { SellerError, activeSellers, addSeller, normalizeSellerName, readSellers, removeSeller, renameSeller, summarizeBySeller, writeSellers, type Seller } from "./lib/sellers.js";
import { AUDIT_ENTITY_LABELS, describeAuditEvent, ensureAuditTable, isAuditedRoute, loadAuditBefore, matchParams, writeAudit } from "./lib/audit.js";
import {
  getReportFilterOptions,
  REPORT_CATALOG,
  REPORT_MAP,
  runReport,
  type ReportFilters,
  type ReportId,
} from "./lib/reportsEngine.js";
import { buildReportExcelBuffer, buildReportPdfBuffer } from "./lib/reportsExport.js";
import {
  buildCustomersExcelBuffer,
  buildOrdersExcelBuffer,
  buildPayableReceiptPdfBuffer,
  buildPayablesExcelBuffer,
  buildPurchasePdfBuffer,
  buildPurchasesExcelBuffer,
  buildQuotePdfBuffer,
  buildQuotesExcelBuffer,
  buildReceivableReceiptPdfBuffer,
  buildReceivablesExcelBuffer,
  buildSupplierOrderPdfBuffer,
  buildSuppliersExcelBuffer,
} from "./lib/businessDocuments.js";

assertProductionConfig();

const PRODUCT_TYPES = ["PRODUCTO", "SERVICIO", "INSUMO", "KIT"] as const;



function contentLengthExceeds(c: { req: { header(name: string): string | undefined } }, maxBytes: number): boolean {
  const raw = c.req.header("content-length");
  if (!raw) return false;
  const length = Number(raw);
  return Number.isFinite(length) && length > maxBytes;
}

/** Product prices are stored and displayed as final prices (ISV included). */
function splitTaxIncluded(gross: number, taxPercent: number): { net: number; tax: number } {
  if (!Number.isFinite(gross) || !Number.isFinite(taxPercent) || taxPercent <= 0) {
    return { net: gross, tax: 0 };
  }
  const tax = gross * (taxPercent / (100 + taxPercent));
  return { net: gross - tax, tax };
}

const LOGO_UPLOAD_DIR = join(process.cwd(), "uploads", "logos");
const MAX_LOGO_BYTES = 600 * 1024;

function isValidProductType(pt: string): pt is (typeof PRODUCT_TYPES)[number] {
  return (PRODUCT_TYPES as readonly string[]).includes(pt);
}

const productIncludeKit = {
  supplier: { select: { id: true, name: true } },
  kitLines: {
    include: {
      component: { select: { id: true, sku: true, name: true, stock: true, unit: true } },
    },
  },
} as const;

// El cliente Prisma generado para SQLite no acepta `mode`; el entorno local usa
// `file:...` y `contains` ya se comporta como LIKE sin distinguir mayúsculas.
// En Postgres sí agregamos `mode: insensitive` para conservar esa experiencia.
type InsContains = { contains: string; mode?: "insensitive" };
type InsEquals = { equals: string; mode?: "insensitive" };
const isSqliteDatabase = (process.env.DATABASE_URL ?? "").trim().startsWith("file:");
const insContains = (value: string): InsContains =>
  isSqliteDatabase ? { contains: value } : { contains: value, mode: "insensitive" };
const insEquals = (value: string): InsEquals =>
  isSqliteDatabase ? { equals: value } : { equals: value, mode: "insensitive" };

type PageMeta = { page: number; pageSize: number; skip: number; take: number };

function parsePageParams(query: (name: string) => string | undefined, fallbackPageSize = 50): PageMeta {
  const rawPage = Number(query("page"));
  const rawPageSize = Number(query("pageSize") ?? query("limit"));
  const page = Number.isFinite(rawPage) ? Math.max(1, Math.trunc(rawPage)) : 1;
  const pageSize = Number.isFinite(rawPageSize) ? Math.min(200, Math.max(1, Math.trunc(rawPageSize))) : fallbackPageSize;
  return { page, pageSize, skip: (page - 1) * pageSize, take: pageSize };
}

function wantsPaginated(query: (name: string) => string | undefined): boolean {
  return query("paginated") === "1" || query("page") !== undefined || query("pageSize") !== undefined;
}

async function ensureDefaultBranchDevice(organizationId: string) {
  const branchCode = (process.env.BRANCH_CODE || "PRIN").trim().toUpperCase();
  const deviceCode = (process.env.DEVICE_CODE || "CAJA-01").trim().toUpperCase();
  const deviceName = (process.env.DEVICE_NAME || "Caja principal").trim();

  let branch = await prisma.branch.findFirst({ where: { organizationId, code: branchCode } });
  if (!branch) {
    branch = await prisma.branch.create({
      data: { organizationId, code: branchCode, name: "Tienda principal", isDefault: true },
    });
  }

  let device = await prisma.device.findFirst({ where: { organizationId, code: deviceCode } });
  if (!device) {
    device = await prisma.device.create({
      data: {
        organizationId,
        branchId: branch.id,
        code: deviceCode,
        name: deviceName,
        deviceType: "POS",
        mode: "LOCAL",
        invoiceSeries: deviceCode.replace(/[^A-Z0-9]/g, "").slice(-4) || "A",
        lastSeenAt: new Date(),
      },
    });
  } else {
    device = await prisma.device.update({
      where: { id: device.id },
      data: { lastSeenAt: new Date(), branchId: device.branchId ?? branch.id },
    });
  }

  return { branch, device };
}

type Variables = { jwt: JwtPayload };

export const app = new Hono<{ Variables: Variables }>();

const DEFAULT_CORS_ORIGINS = ["http://localhost:5173", "http://127.0.0.1:5173"];

function parseCorsOrigins(): string[] {
  const raw = process.env.CORS_ORIGINS?.trim();
  if (!raw) return DEFAULT_CORS_ORIGINS;
  const list = raw.split(",").map((s) => s.trim()).filter((origin) => origin && origin !== "*");
  return list.length ? list : DEFAULT_CORS_ORIGINS;
}

app.use(
  "*",
  cors({
    origin: parseCorsOrigins(),
    allowHeaders: ["Content-Type", "Authorization"],
    exposeHeaders: ["Vary"],
    allowMethods: ["GET", "POST", "PATCH", "DELETE", "PUT", "OPTIONS"],
    credentials: true,
  })
);

// Columnas nuevas de Sale (transferencia, efectivo recibido): se crean antes de la primera consulta.
app.use("*", async (c, next) => {
  if (c.req.method !== "OPTIONS") await ensureSalePaymentColumns().catch((e) => console.error("[columnas venta]", e));
  await next();
});

app.use("*", async (c, next) => {
  await next();
  c.header("X-Content-Type-Options", "nosniff");
  c.header("X-Frame-Options", "DENY");
  c.header("Referrer-Policy", "strict-origin-when-cross-origin");
  c.header("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
});

app.use("*", async (c, next) => {
  if (!["POST", "PATCH", "PUT", "DELETE"].includes(c.req.method)) return next();
  return bodyLimit({
    maxSize: maxBodyBytesFor(c.req.path),
    onError: (ctx) => ctx.json({ error: "La solicitud es demasiado grande.", code: "PAYLOAD_TOO_LARGE" }, 413),
  })(c, next);
});

/**
 * Cuerpo JSON malformado o que no es un objeto → 400. Antes `c.req.json()`
 * lanzaba dentro de cada ruta y el cliente recibia un 500 generico.
 * Un cuerpo vacio se deja pasar: varias acciones (enviar traslado, etc.) no mandan cuerpo.
 */
app.use("*", async (c, next) => {
  const method = c.req.method;
  const ct = c.req.header("content-type") ?? "";
  if (["POST", "PATCH", "PUT", "DELETE"].includes(method) && ct.includes("application/json")) {
    const text = await c.req.text();
    if (text.trim()) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        return c.json({ error: "El cuerpo de la solicitud no es JSON válido" }, 400);
      }
      if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
        return c.json({ error: "El cuerpo de la solicitud debe ser un objeto JSON" }, 400);
      }
      const badId = findNonScalarId(parsed);
      if (badId) return c.json({ error: `${badId} debe ser un identificador (texto)` }, 400);
    }
  }
  await next();
});

/** Errores conocidos → respuesta clara; el resto se registra y responde 500. */
app.onError(async (err, c) => {
  if (err instanceof HttpInputError) return c.json({ error: err.message }, 400);
  if (err instanceof SyntaxError) return c.json({ error: "El cuerpo de la solicitud no es JSON válido" }, 400);
  const code = (err as { code?: string }).code;
  if (code === "P2002") return c.json({ error: "Ya existe un registro con esos datos" }, 409);
  if (code === "P2025") return c.json({ error: "No encontrado" }, 404);
  if (code === "P2003") return c.json({ error: "El registro está en uso o hace referencia a datos inexistentes" }, 409);
  if (err.name === "PrismaClientValidationError") return c.json({ error: "Datos inválidos en la solicitud" }, 400);
  if ("getResponse" in err && typeof (err as { getResponse?: unknown }).getResponse === "function") {
    return (err as unknown as { getResponse: () => Response }).getResponse();
  }
  console.error("[api] error no controlado", c.req.method, c.req.path, err);
  await reportError(err, { method: c.req.method, path: c.req.path });
  return c.json({ error: "Error interno del servidor" }, 500);
});

// Railway y Docker usan esta ruta para decidir si el servicio esta sano. Antes
// respondia ok aunque la base estuviera caida y todo el sistema daba 500.
// "schema" dice si la base tiene todas las columnas que este código espera (ver lib/schemaCheck.ts).
// Se informa sin cambiar el código HTTP: una columna faltante rompe pantallas puntuales, no todo el servicio.
// Solo se publica cuántas faltan; los nombres quedan en el log del servidor.
/**
 * Túnel de Sentry para los errores de la web (ver sentryTunnelTarget). La ruta no dice
 * "sentry" a propósito: los bloqueadores de anuncios frenan las direcciones con esa palabra.
 */
app.post("/diag", async (c) => {
  const declared = Number(c.req.header("content-length") ?? 0);
  if (declared > SENTRY_TUNNEL_MAX_BYTES) return c.body(null, 413);
  const envelope = await c.req.text();
  if (envelope.length > SENTRY_TUNNEL_MAX_BYTES) return c.body(null, 413);
  const target = sentryTunnelTarget(envelope, process.env.SENTRY_DSN);
  if (!target) return c.body(null, 400);
  try {
    const res = await fetch(target, {
      method: "POST",
      headers: { "Content-Type": "application/x-sentry-envelope" },
      body: envelope,
      signal: AbortSignal.timeout(3000),
    });
    return c.body(null, res.ok ? 200 : 502);
  } catch {
    return c.body(null, 502);
  }
});

app.get("/health", async (c) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
  } catch {
    return c.json({ ok: false, db: "unreachable" }, 503);
  }
  try {
    const schema = await checkSchema();
    return c.json(
      schema.ok
        ? { ok: true, db: "ok", schema: "ok" }
        : { ok: true, db: "ok", schema: "desactualizado", missingColumns: schema.missing.length },
    );
  } catch {
    return c.json({ ok: true, db: "ok", schema: "sin-verificar" });
  }
});

let demoSeedPromise: Promise<void> | null = null;

function shouldAutoSeedDemoOnEmpty(): boolean {
  const raw = process.env.AUTO_SEED_DEMO_ON_EMPTY?.trim().toLowerCase();
  if (raw === "0" || raw === "false" || raw === "no") return false;
  if (raw === "1" || raw === "true" || raw === "yes") return true;
  return process.env.NODE_ENV !== "production";
}

async function ensureDemoSeedWhenEmpty(): Promise<boolean> {
  if (!shouldAutoSeedDemoOnEmpty()) return false;
  const count = await prisma.organization.count();
  if (count > 0) return false;

  demoSeedPromise ??= seedDemoData(prisma).finally(() => {
    demoSeedPromise = null;
  });
  await demoSeedPromise;
  return true;
}

app.get("/uploads/logos/:file", async (c) => {
  const file = c.req.param("file");
  if (!/^[a-zA-Z0-9._-]+$/.test(file)) return c.json({ error: "Nombre inválido" }, 400);
  const path = join(LOGO_UPLOAD_DIR, file);
  try {
    const buf = await readFile(path);
    const ext = file.split(".").pop()?.toLowerCase();
    const ct =
      ext === "png"
        ? "image/png"
        : ext === "jpg" || ext === "jpeg"
          ? "image/jpeg"
          : ext === "webp"
            ? "image/webp"
            : "application/octet-stream";
    return new Response(buf, { headers: { "Content-Type": ct, "Cache-Control": "public, max-age=86400" } });
  } catch {
    return c.json({ error: "No encontrado" }, 404);
  }
});

function slugifyOrgName(name: string): string {
  const base = name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return (base.slice(0, 48) || "org").replace(/^-+|-+$/g, "") || "org";
}

/** Comparacion en tiempo constante: `!==` filtra el secreto byte a byte. */
function secretosIguales(a: string, b: string) {
  const ba = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  // timingSafeEqual exige el mismo largo; comparar contra si mismo mantiene el costo fijo.
  if (ba.length !== bb.length) return timingSafeEqual(ba, ba) && false;
  return timingSafeEqual(ba, bb);
}

/** Primera organización sin JWT. Requiere `BOOTSTRAP_SECRET` y cabecera `X-Bootstrap-Secret`. */
app.post("/admin/bootstrap-org", async (c) => {
  const secret = process.env.BOOTSTRAP_SECRET?.trim();
  if (!secret) {
    return c.json({ error: "Bootstrap deshabilitado (defina BOOTSTRAP_SECRET en el servidor)." }, 503);
  }
  if (!secretosIguales((c.req.header("X-Bootstrap-Secret") || "").trim(), secret)) {
    return c.json({ error: "Secreto inválido" }, 401);
  }
  const body = await c.req.json<{ name?: string; slug?: string; adminUsername?: string; adminPassword?: string }>();
  const name = strOrEmpty(body.name);
  const adminUsername = normalizeUsername(body.adminUsername);
  const adminPassword = typeof body.adminPassword === "string" ? body.adminPassword : "";
  if (!name || !adminUsername || adminPassword.length < 6) {
    return c.json({ error: "name, adminUsername y adminPassword (mín. 6 caracteres) requeridos" }, 400);
  }
  const slug = (strOrEmpty(body.slug).toLowerCase() || slugifyOrgName(name)).slice(0, 48) || "org";
  const taken = await prisma.organization.findUnique({ where: { slug } });
  if (taken) return c.json({ error: "El slug ya existe" }, 409);
  const passwordHash = await hashPassword(adminPassword);
  const org = await prisma.organization.create({
    data: {
      slug,
      name,
      taxIdType: "RTN",
      country: "HN",
      currency: "HNL",
      currencySymbol: "L",
      language: "es",
    },
  });
  await prisma.organizationSettings.create({ data: { organizationId: org.id } });
  const user = await prisma.user.create({
    data: {
      organizationId: org.id,
      username: adminUsername,
      passwordHash,
      displayName: "Administrador",
      role: "admin",
    },
  });
  return c.json({ ok: true, organizationId: org.id, slug: org.slug, userId: user.id });
});

/** Alta pública de prueba gratis desde la landing. */
app.post("/auth/trials", async (c) => {
  c.header("Cache-Control", "private, no-store");
  const trialKey = `trial:${clientIpFromHeaders((name) => c.req.header(name))}`;
  if (await isLoginKeyBlocked(trialKey, 3)) {
    return c.json({ error: "Demasiadas pruebas creadas desde esta conexión. Intente más tarde." }, 429);
  }
  try {
    const trial = await createOrganizationTrial(prisma, await c.req.json().catch(() => null));
    await registerLoginKeyFailure(trialKey, 3); // cuenta altas exitosas: máximo 3 por IP en la ventana
    return c.json(trial, 201);
  } catch (err) {
    if (err instanceof TrialInputError) return c.json({ error: err.message }, 400);
    if ((err as { code?: string }).code === "P2002") {
      return c.json({ error: "Ya existe una prueba con ese correo." }, 409);
    }
    throw err;
  }
});

/**
 * Datos públicos de una empresa a partir de su enlace (/e/:codigo): solo nombre y logo,
 * para que la pantalla de entrada muestre de qué empresa se trata. No hay forma de listar
 * empresas: hay que conocer el código, que viene en el enlace que comparte el administrador.
 */
app.get("/auth/empresas/:slug", async (c) => {
  c.header("Cache-Control", "private, no-store");
  const ip = clientIpFromHeaders((name) => c.req.header(name));
  if (await isLoginBlocked(ip)) return c.json({ error: "Demasiados intentos. Intente más tarde." }, 429);
  const slug = normalizeLoginText(c.req.param("slug"), 80).toLowerCase();
  const org = slug
    ? await prisma.organization.findUnique({ where: { slug }, select: { slug: true, name: true, logoUrl: true } })
    : null;
  if (!org) {
    await registerLoginFailure(ip);
    return c.json({ error: "No hay ninguna empresa con ese enlace." }, 404);
  }
  return c.json(org);
});

/** Dirección de la app web para los enlaces de los correos: APP_PUBLIC_URL o el origen permitido que hizo la petición. */
function publicAppUrl(origin: string | undefined): string {
  const fromEnv = process.env.APP_PUBLIC_URL?.trim();
  if (fromEnv) return fromEnv;
  const allowed = parseCorsOrigins();
  return origin && allowed.includes(origin) ? origin : allowed[0]!;
}

/** «No sé el enlace de mi empresa» / «Olvidé mi contraseña»: se responde igual exista o no el correo. */
app.post("/auth/recuperar", async (c) => {
  c.header("Cache-Control", "private, no-store");
  if (!mailEnabled()) return c.json({ ok: false, emailEnabled: false });
  const key = `recover:${clientIpFromHeaders((name) => c.req.header(name))}`;
  if (await isLoginKeyBlocked(key, 5)) return c.json({ error: "Demasiadas solicitudes. Intente más tarde." }, 429);
  const body = (await c.req.json().catch(() => null)) as { email?: unknown; kind?: unknown } | null;
  const email = typeof body?.email === "string" ? body.email.trim().slice(0, 200) : "";
  const kind = body?.kind === "clave" ? "clave" : "enlace";
  if (!email.includes("@")) return c.json({ error: "Escriba un correo válido." }, 400);
  await registerLoginKeyFailure(key, 5); // cuenta solicitudes: máximo 5 por conexión en la ventana
  await sendRecoveryEmail(prisma, kind, email, publicAppUrl(c.req.header("Origin")));
  return c.json({ ok: true, emailEnabled: true });
});

/** Pone la contraseña nueva con el enlace del correo. Cierra las sesiones abiertas de ese usuario. */
app.post("/auth/restablecer", async (c) => {
  c.header("Cache-Control", "private, no-store");
  const body = (await c.req.json().catch(() => null)) as { token?: unknown; password?: unknown } | null;
  const parsed = typeof body?.token === "string" ? verifyPasswordResetToken(body.token) : null;
  const password = typeof body?.password === "string" ? body.password : "";
  const expired = { error: "El enlace venció o ya se usó. Pida uno nuevo desde la pantalla de entrada." };
  if (!parsed) return c.json(expired, 400);
  if (password.length < 6 || Buffer.byteLength(password) > 72) {
    return c.json({ error: "La contraseña debe tener al menos 6 caracteres." }, 400);
  }
  const user = await prisma.user.findUnique({
    where: { id: parsed.userId },
    select: { id: true, username: true, passwordHash: true, active: true, organization: { select: { slug: true } } },
  });
  if (!user || !user.active || passwordFingerprint(user.passwordHash) !== parsed.fingerprint) return c.json(expired, 400);
  await prisma.user.update({
    where: { id: user.id },
    data: { passwordHash: await hashPassword(password), permissionsRev: { increment: 1 } },
  });
  return c.json({ ok: true, username: user.username, organizationSlug: user.organization.slug });
});

const SUBSCRIPTION_EXPIRED_BODY = {
  error: "La prueba o el plan de esta empresa venció. Escríbanos para renovarlo.",
  code: "SUBSCRIPTION_EXPIRED" as const,
};
/** Empresas sin fila de prueba (las creadas a mano) no vencen. */
export const subscriptionExpired = (trial?: { expiresAt: Date } | null) =>
  Boolean(trial && trial.expiresAt.getTime() < Date.now());

export const PLAN_LIMITS: Record<string, { cajas: number; usuarios: number }> = {
  una_caja: { cajas: 1, usuarios: 3 },
  varias_cajas: { cajas: 3, usuarios: 8 },
};
const LIMIT_LABEL = { cajas: ["caja activa", "cajas activas"], usuarios: ["usuario activo", "usuarios activos"] };

/** Error si agregar o reactivar uno pasa el límite del plan; null si cabe. Empresas sin plan (creadas a mano) no tienen límite. */
async function planLimitError(organizationId: string, kind: "cajas" | "usuarios", excludeId?: string) {
  const trial = await prisma.organizationTrial.findUnique({ where: { organizationId }, select: { plan: true } });
  if (!trial) return null;
  const limit = (PLAN_LIMITS[trial.plan] ?? PLAN_LIMITS.una_caja)[kind];
  const where = { organizationId, active: true, ...(excludeId ? { id: { not: excludeId } } : {}) };
  const used = kind === "cajas" ? await prisma.device.count({ where }) : await prisma.user.count({ where });
  return used >= limit
    ? { error: `Su plan permite hasta ${limit} ${LIMIT_LABEL[kind][limit === 1 ? 0 : 1]}. Cambie a un plan mayor para agregar más.`, code: "PLAN_LIMIT" as const }
    : null;
}

/** Registra un pago: mueve el vencimiento y opcionalmente el plan de una empresa con prueba. Protegido con BOOTSTRAP_SECRET. */
app.post("/admin/subscriptions", async (c) => {
  const secret = process.env.BOOTSTRAP_SECRET?.trim();
  if (!secret) return c.json({ error: "Deshabilitado (defina BOOTSTRAP_SECRET en el servidor)." }, 503);
  if (!secretosIguales((c.req.header("X-Bootstrap-Secret") || "").trim(), secret)) {
    return c.json({ error: "Secreto inválido" }, 401);
  }
  const body = await c.req.json<{ slug?: unknown; paidUntil?: unknown; plan?: unknown }>().catch(() => ({}) as Record<string, unknown>);
  const slug = typeof body.slug === "string" ? body.slug.trim() : "";
  const plan = body.plan === undefined ? undefined : typeof body.plan === "string" && body.plan in PLAN_LIMITS ? body.plan : null;
  if (plan === null) return c.json({ error: `plan debe ser ${Object.keys(PLAN_LIMITS).join(" o ")}` }, 400);
  const paidUntil = typeof body.paidUntil === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.paidUntil)
    ? new Date(`${body.paidUntil}T23:59:59-06:00`) // fin del día en Honduras
    : null;
  if (!slug || !paidUntil || Number.isNaN(paidUntil.getTime())) {
    return c.json({ error: "slug y paidUntil (AAAA-MM-DD) requeridos" }, 400);
  }
  const org = await prisma.organization.findUnique({ where: { slug }, select: { id: true, trial: { select: { id: true } } } });
  if (!org?.trial) return c.json({ error: "Empresa sin prueba registrada" }, 404);
  const updated = await prisma.organizationTrial.update({
    where: { id: org.trial.id },
    data: { expiresAt: paidUntil, ...(plan ? { plan } : {}) },
    select: { expiresAt: true, plan: true },
  });
  return c.json({ ok: true, slug, ...updated });
});

const LOGIN_GENERIC_ERROR = "Usuario o contraseña inválidos";
const LOGIN_DUMMY_HASH = "$2a$10$7HcxKQf4J7wAJ3ImNmLk3uYkUmNSWHWVrHbWKw0JQxmtr8jKnFH2S"; // "invalid-login"

function normalizeLoginText(value: unknown, maxLength: number): string {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, maxLength);
}

function loginSubjectKey(ip: string, orgId: string, username: string): string {
  return `login:${ip}:${orgId}:${username}`;
}

/**
 * Computadoras de la tienda (con la marca de signTrustedDevice) nunca quedan bloqueadas por
 * intentos de otros: ni por la conexión compartida ni por alguien que pruebe contraseñas desde
 * otro lugar. Solo tienen su propio tope, por equipo y usuario, que una persona no alcanza.
 * Los equipos desconocidos siguen con los límites por conexión y por cuenta.
 */
const TRUSTED_DEVICE_MAX_FAILS = 30;
const LOGIN_BLOCKED_BODY = { error: "Demasiados intentos fallidos. Intente de nuevo más tarde." };

/** Tope de empresas a revisar cuando se entra sin enlace (cada una cuesta un bcrypt). */
const LOGIN_MAX_ORG_CANDIDATES = 8;

app.post("/auth/login", async (c) => {
  c.header("Cache-Control", "private, no-store");
  const loginIp = clientIpFromHeaders((name) => c.req.header(name));

  let body: {
    organizationSlug?: string;
    organizationId?: string;
    username?: string;
    password?: string;
    trustedDevice?: string;
  };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: LOGIN_GENERIC_ERROR }, 400);
  }
  const trustClaim = body && typeof body === "object" ? verifyTrustedDevice(body.trustedDevice) : null;
  if (!trustClaim && (await isLoginBlocked(loginIp))) return c.json(LOGIN_BLOCKED_BODY, 429);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    await registerLoginFailure(loginIp);
    return c.json({ error: LOGIN_GENERIC_ERROR }, 400);
  }
  let username = normalizeUsername(body.username);
  const password = typeof body.password === "string" ? body.password.slice(0, 256) : "";
  const organizationIdInput = normalizeLoginText(body.organizationId, 80);
  const organizationSlugInput = normalizeLoginText(body.organizationSlug, 80).toLowerCase();
  if (!username || !password) {
    await registerLoginFailure(loginIp);
    return c.json({ error: LOGIN_GENERIC_ERROR }, 401);
  }

  let orgId = organizationIdInput;
  if (!orgId && organizationSlugInput) {
    const org = await prisma.organization.findUnique({
      where: { slug: organizationSlugInput },
    });
    if (!org) {
      await verifyPassword(password, LOGIN_DUMMY_HASH);
      const blocked = await registerLoginFailure(loginIp);
      return blocked
        ? c.json({ error: "Demasiados intentos fallidos. Intente de nuevo más tarde." }, 429)
        : c.json({ error: LOGIN_GENERIC_ERROR }, 401);
    }
    orgId = org.id;
  }
  if (!orgId) {
    // Sin enlace de empresa (programa recién instalado, otra PC): la empresa sale del usuario y
    // la contraseña. Solo se entra si coinciden en UNA empresa; si el mismo usuario y clave están
    // en varias, se pide el enlace. Nunca se revela en qué empresas existe un usuario.
    await ensureDemoSeedWhenEmpty();
    // También vale el correo con el que se creó la empresa: entra su administrador.
    const byEmail = username.includes("@")
      ? [{ role: "admin", organization: { email: { equals: username, mode: "insensitive" as const } } }]
      : [];
    const candidates = await prisma.user.findMany({
      where: { active: true, OR: [{ username }, ...byEmail] },
      select: { organizationId: true, username: true, passwordHash: true },
      orderBy: { createdAt: "asc" },
      take: LOGIN_MAX_ORG_CANDIDATES,
    });
    const matches: { organizationId: string; username: string }[] = [];
    for (const cand of candidates) {
      if (matches.some((m) => m.organizationId === cand.organizationId)) continue;
      if (await verifyPassword(password, cand.passwordHash)) matches.push(cand);
    }
    if (candidates.length === 0) await verifyPassword(password, LOGIN_DUMMY_HASH);
    if (matches.length > 1) {
      return c.json(
        { error: "Ese usuario está en varias empresas. Pegue el enlace de su empresa para entrar.", code: "ORGANIZATION_REQUIRED" },
        409,
      );
    }
    if (matches.length === 0) {
      const blocked = await registerLoginFailure(loginIp);
      return blocked
        ? c.json({ error: "Demasiados intentos fallidos. Intente de nuevo más tarde." }, 429)
        : c.json({ error: LOGIN_GENERIC_ERROR }, 401);
    }
    orgId = matches[0].organizationId;
    username = matches[0].username;
  }

  const trusted = trustClaim !== null && trustClaim.orgId === orgId;
  // Una marca de otra empresa no vale aquí: ese equipo pasa por los límites normales.
  if (trustClaim && !trusted && (await isLoginBlocked(loginIp))) return c.json(LOGIN_BLOCKED_BODY, 429);
  const subjectKey = loginSubjectKey(loginIp, orgId, username);
  const accountKey = `account:${orgId}:${username}`;
  const deviceKey = trusted ? `device:${trustClaim.deviceId}:${username}` : "";
  if (trusted) {
    if (await isLoginKeyBlocked(deviceKey, TRUSTED_DEVICE_MAX_FAILS)) return c.json(LOGIN_BLOCKED_BODY, 429);
  } else if ((await isLoginKeyBlocked(subjectKey)) || (await isLoginKeyBlocked(accountKey, accountLoginLimit()))) {
    return c.json(LOGIN_BLOCKED_BODY, 429);
  }

  const user = await prisma.user.findFirst({
    where: { organizationId: orgId, username, active: true },
    include: { organization: { include: { trial: { select: { expiresAt: true } } } } },
  });
  const passwordOk = await verifyPassword(password, user?.passwordHash ?? LOGIN_DUMMY_HASH);
  if (!user || !passwordOk) {
    if (trusted) {
      // Los errores en las cajas de la tienda no suman al bloqueo de la conexión ni de la cuenta.
      const deviceLocked = await registerLoginKeyFailure(deviceKey, TRUSTED_DEVICE_MAX_FAILS);
      return deviceLocked ? c.json(LOGIN_BLOCKED_BODY, 429) : c.json({ error: LOGIN_GENERIC_ERROR }, 401);
    }
    const ipLocked = await registerLoginFailure(loginIp);
    const subjectLocked = await registerLoginKeyFailure(subjectKey);
    const accountLocked = await registerLoginKeyFailure(accountKey, accountLoginLimit());
    if (ipLocked || subjectLocked || accountLocked) {
      return c.json({ error: "Demasiados intentos fallidos. Intente de nuevo más tarde." }, 429);
    }
    return c.json({ error: LOGIN_GENERIC_ERROR }, 401);
  }

  if (trusted) {
    await clearLoginKeyFailures(deviceKey);
  } else {
    await clearLoginFailures(loginIp);
    await clearLoginKeyFailures(subjectKey);
    await clearLoginKeyFailures(accountKey);
  }
  if (subscriptionExpired(user.organization.trial)) return c.json(SUBSCRIPTION_EXPIRED_BODY, 402);

  return c.json(await sessionResponse(user, trustClaim && trusted ? trustClaim.deviceId : randomUUID()));
});

type SessionUser = {
  id: string;
  username: string;
  displayName: string;
  role: string;
  permissionsJson: string;
  permissionsRev: number;
  organizationId: string;
  organization: { id: string; slug: string; name: string; currencySymbol: string };
};

/** Lo que recibe el equipo al entrar: sesión, marca de equipo de la tienda y datos de trabajo. */
async function sessionResponse(user: SessionUser, deviceId: string) {
  const localContext = await ensureDefaultBranchDevice(user.organizationId);
  const effectivePermissions = effectivePermissionList(user.role, user.permissionsJson);
  await writeAudit(user.organizationId, user.id, { action: "Inició sesión", entityType: "sesion", summary: `Inició sesión como ${user.username}` });
  const token = signToken({
    sub: user.id,
    orgId: user.organizationId,
    role: user.role,
    permRev: user.permissionsRev,
    perms: effectivePermissions,
  });
  return {
    token,
    // Se renueva en cada entrada correcta: el equipo queda marcado como de la tienda un año más.
    trustedDevice: signTrustedDevice(user.organizationId, deviceId),
    user: {
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      role: user.role,
      effectivePermissions,
    },
    organization: {
      id: user.organization.id,
      slug: user.organization.slug,
      name: user.organization.name,
      currencySymbol: user.organization.currencySymbol,
    },
    branch: {
      id: localContext.branch.id,
      code: localContext.branch.code,
      name: localContext.branch.name,
    },
    device: {
      id: localContext.device.id,
      code: localContext.device.code,
      name: localContext.device.name,
      mode: localContext.device.mode,
      invoiceSeries: localContext.device.invoiceSeries,
    },
  };
}

/**
 * Entrada directa al terminar el alta en la página de ventas: cambia la llave de un solo uso
 * por una sesión normal. Una llave ya usada, vencida o ajena no sirve.
 */
app.post("/auth/setup-session", async (c) => {
  c.header("Cache-Control", "private, no-store");
  const ip = clientIpFromHeaders((name) => c.req.header(name));
  if (await isLoginBlocked(ip)) return c.json(LOGIN_BLOCKED_BODY, 429);
  const body = (await c.req.json().catch(() => null)) as { token?: unknown } | null;
  const claim = verifySetupToken(body?.token);
  const usedKey = claim ? `setup:${claim.nonce}` : "";
  if (!claim || (await isLoginKeyBlocked(usedKey, 1))) {
    await registerLoginFailure(ip);
    return c.json({ error: "El acceso directo ya se usó o venció. Entre con su correo y contraseña." }, 401);
  }
  await registerLoginKeyFailure(usedKey, 1); // queda gastada
  const user = await prisma.user.findFirst({
    where: { id: claim.userId, organizationId: claim.orgId, active: true },
    include: { organization: { include: { trial: { select: { expiresAt: true } } } } },
  });
  if (!user) return c.json({ error: "El acceso directo ya se usó o venció. Entre con su correo y contraseña." }, 401);
  if (subscriptionExpired(user.organization.trial)) return c.json(SUBSCRIPTION_EXPIRED_BODY, 402);
  return c.json(await sessionResponse(user, randomUUID()));
});

const PERM_STALE_BODY = {
  error: "La sesión cambió. Inicie sesión de nuevo.",
  code: "PERM_STALE" as const,
};

const requireAuth = createMiddleware<{ Variables: Variables }>(async (c, next) => {
  c.header("Vary", "Authorization", { append: true });
  c.header("Cache-Control", "private, no-store");
  const h = c.req.header("Authorization");
  const m = h?.match(/^Bearer\s+(.+)$/i);
  if (!m) return c.json({ error: "No autorizado" }, 401);
  let jwt: JwtPayload;
  try {
    jwt = verifyToken(m[1]);
  } catch {
    return c.json({ error: "Token inválido" }, 401);
  }
  const user = await prisma.user.findFirst({
    where: { id: jwt.sub, organizationId: jwt.orgId, active: true },
    select: {
      role: true, permissionsJson: true, permissionsRev: true,
      organization: { select: { trial: { select: { expiresAt: true } } } },
    },
  });
  if (!user || jwt.permRev !== user.permissionsRev || jwt.role !== user.role) {
    return c.json(PERM_STALE_BODY, 401);
  }
  if (subscriptionExpired(user.organization.trial)) return c.json(SUBSCRIPTION_EXPIRED_BODY, 402);
  c.set("jwt", { ...jwt, role: user.role, perms: effectivePermissionList(user.role, user.permissionsJson) });
  await next();
});

const requireAdmin = createMiddleware<{ Variables: Variables }>(async (c, next) => {
  if (c.get("jwt").role !== "admin") return c.json({ error: "Solo administradores" }, 403);
  await next();
});

function requirePermission(...required: PermissionKey[]) {
  return createMiddleware<{ Variables: Variables }>(async (c, next) => {
    const jwt = c.get("jwt");
    if (!required.every((key) => jwt.perms?.includes(key))) {
      return c.json({ error: "Sin permiso para esta operación" }, 403);
    }
    await next();
  });
}

function parseClientSaleDate(raw: unknown): Date | null {
  if (raw == null || raw === "") return null;
  if (typeof raw !== "string") return null;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return null;
  return d;
}

/** Al menos uno de los permisos vigentes de la cuenta. */
function requireAnyPermission(...required: PermissionKey[]) {
  return createMiddleware<{ Variables: Variables }>(async (c, next) => {
    const jwt = c.get("jwt");
    if (!required.some((key) => jwt.perms?.includes(key))) {
      return c.json({ error: "Sin permiso para esta operación" }, 403);
    }
    await next();
  });
}

const api = new Hono<{ Variables: Variables }>();
api.use("*", async (c, next) => {
  await next();
  c.header("Cache-Control", "private, no-store");
});
api.use("*", requireAuth);
/**
 * Niega por defecto: una ruta de /api que no este declarada en el manifiesto se
 * rechaza. Olvidarse de decidir quien puede llamarla falla cerrado.
 */
api.use("*", async (c, next) => {
  const matched = (c.req.matchedRoutes ?? []).filter((r) => r.method !== "ALL");
  const final = matched[matched.length - 1];
  if (final && !DECLARED_ROUTES.has(`${final.method} ${final.path}`)) {
    return c.json({ error: "Ruta sin autorizacion declarada en el manifiesto." }, 403);
  }
  await next();
});

/** Bitácora: tras cada operación exitosa que tenga regla en lib/audit.ts, anota quién, qué y cuándo. */
api.use("*", async (c, next) => {
  const matched = (c.req.matchedRoutes ?? []).filter((r) => r.method !== "ALL");
  const final = matched[matched.length - 1];
  const route = final ? `${final.method} ${final.path}` : "";
  if (c.req.method === "GET" || !isAuditedRoute(route)) return next();
  const jwt = c.get("jwt");
  const params = matchParams(final!.path, c.req.path);
  const isJson = (c.req.header("content-type") ?? "").includes("application/json");
  // Hono guarda el cuerpo leído: la ruta lo puede volver a leer.
  const body = isJson ? await c.req.json<Record<string, unknown>>().catch(() => ({})) : {};
  const before = await loadAuditBefore(route, params, jwt.orgId).catch(() => null);
  await next();
  if (c.res.status >= 400) return;
  const res = (c.res.headers.get("content-type") ?? "").includes("application/json")
    ? await c.res.clone().json().catch(() => ({}))
    : {};
  const entry = describeAuditEvent({ route, params, body: body ?? {}, res: res ?? {}, before: before as Record<string, unknown> | null });
  if (entry) await writeAudit(jwt.orgId, jwt.sub, entry);
});

/** Bitácora para el administrador: filtros por fecha (día de Honduras), usuario, tipo y texto. */
api.get("/audit", requireAdmin, async (c) => {
  const jwt = c.get("jwt");
  const q = c.req.query();
  const page = Math.max(1, Number(q.page) || 1);
  const pageSize = Math.min(200, Math.max(10, Number(q.pageSize) || 50));
  const where: Prisma.AuditLogWhereInput = { organizationId: jwt.orgId };
  // Una fecha mal escrita daba error 500 (Prisma no acepta "Invalid Date").
  const auditFrom = q.from ? hnDayStart(q.from) : null;
  const auditTo = q.to ? hnDayEnd(q.to) : null;
  if ((auditFrom && Number.isNaN(auditFrom.getTime())) || (auditTo && Number.isNaN(auditTo.getTime()))) {
    return c.json({ error: "Fecha inválida; use el formato AAAA-MM-DD" }, 400);
  }
  if (auditFrom || auditTo) where.createdAt = { ...(auditFrom ? { gte: auditFrom } : {}), ...(auditTo ? { lte: auditTo } : {}) };
  if (q.userId) where.userId = q.userId;
  if (q.entityType) where.entityType = q.entityType;
  if (q.q?.trim()) where.summary = { contains: q.q.trim(), mode: "insensitive" };
  try {
    await ensureAuditTable();
    const [total, rows, users] = await Promise.all([
      prisma.auditLog.count({ where }),
      prisma.auditLog.findMany({ where, orderBy: { createdAt: "desc" }, skip: (page - 1) * pageSize, take: pageSize }),
      prisma.user.findMany({ where: { organizationId: jwt.orgId }, select: { id: true, username: true, displayName: true } }),
    ]);
    const names = new Map(users.map((u) => [u.id, u.displayName || u.username]));
    return c.json({
      total,
      page,
      pageSize,
      entities: AUDIT_ENTITY_LABELS,
      users: users.map((u) => ({ id: u.id, name: u.displayName || u.username })),
      items: rows.map((r) => ({
        id: r.id,
        createdAt: r.createdAt,
        userId: r.userId,
        userName: r.userId ? names.get(r.userId) ?? "Usuario eliminado" : "Sistema",
        action: r.action,
        entityType: r.entityType,
        entityId: r.entityId,
        summary: r.summary,
      })),
    });
  } catch (e) {
    console.error("[bitacora] lectura:", e instanceof Error ? e.message : e);
    return c.json({ error: "No se pudo leer la bitácora. Intente de nuevo." }, 500);
  }
});

api.get("/auth/me", async (c) => {
  const jwt = c.get("jwt");
  const user = await prisma.user.findUnique({
    where: { id: jwt.sub },
    include: { organization: true },
  });
  if (!user) return c.json({ error: "Usuario no encontrado" }, 404);
  if (user.organizationId !== jwt.orgId) return c.json({ error: "No autorizado" }, 401);
  if (jwt.permRev !== undefined && user.permissionsRev !== jwt.permRev) {
    return c.json(PERM_STALE_BODY, 401);
  }
  const localContext = await ensureDefaultBranchDevice(user.organizationId);
  const effectivePermissions = effectivePermissionList(user.role, user.permissionsJson);
  return c.json({
    user: {
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      role: user.role,
      effectivePermissions,
    },
    organization: {
      id: user.organization.id,
      slug: user.organization.slug,
      name: user.organization.name,
      currencySymbol: user.organization.currencySymbol,
      country: user.organization.country,
    },
    branch: {
      id: localContext.branch.id,
      code: localContext.branch.code,
      name: localContext.branch.name,
    },
    device: {
      id: localContext.device.id,
      code: localContext.device.code,
      name: localContext.device.name,
      mode: localContext.device.mode,
      invoiceSeries: localContext.device.invoiceSeries,
    },
  });
});

api.get("/organizations", async (c) => {
  const jwt = c.get("jwt");
  const orgs = await prisma.organization.findMany({
    where: { id: jwt.orgId },
    select: { id: true, slug: true, name: true },
  });
  return c.json(orgs);
});

api.get("/organizations/current", async (c) => {
  const jwt = c.get("jwt");
  const org = await prisma.organization.findUnique({ where: { id: jwt.orgId } });
  if (!org) return c.json({ error: "No encontrado" }, 404);
  return c.json(org);
});

api.get("/branches", async (c) => {
  const jwt = c.get("jwt");
  await ensureDefaultBranchDevice(jwt.orgId);
  const rows = await prisma.branch.findMany({
    where: { organizationId: jwt.orgId },
    orderBy: [{ isDefault: "desc" }, { name: "asc" }],
  });
  return c.json(rows);
});

api.get("/devices", async (c) => {
  const jwt = c.get("jwt");
  await ensureDefaultBranchDevice(jwt.orgId);
  const rows = await prisma.device.findMany({
    where: { organizationId: jwt.orgId },
    include: { branch: { select: { id: true, code: true, name: true } } },
    orderBy: { name: "asc" },
  });
  return c.json(rows);
});

api.post("/devices/register", async (c) => {
  const jwt = c.get("jwt");
  const body = await c.req.json<{
    code?: string;
    name?: string;
    branchId?: string | null;
    mode?: string;
    invoiceSeries?: string;
  }>();
  const fallback = await ensureDefaultBranchDevice(jwt.orgId);
  const code = (strOrEmpty(body.code) || process.env.DEVICE_CODE || "CAJA-01").trim().toUpperCase();
  const name = (strOrEmpty(body.name) || strOrEmpty(body.code) || process.env.DEVICE_NAME || "Caja principal").trim();
  if (!code || !name) return c.json({ error: "code y name requeridos" }, 400);
  const branchId = body.branchId || fallback.branch.id;
  const branch = await prisma.branch.findFirst({ where: { id: branchId, organizationId: jwt.orgId } });
  if (!branch) return c.json({ error: "Sucursal no encontrada" }, 404);

  const existing = await prisma.device.findFirst({ where: { organizationId: jwt.orgId, code } });
  const data = {
    branchId: branch.id,
    name,
    mode: strOrEmpty(body.mode).toUpperCase() || "LOCAL",
    invoiceSeries: (strOrEmpty(body.invoiceSeries) || code.replace(/[^A-Z0-9]/g, "").slice(-4) || "A").trim().toUpperCase(),
    active: true,
    lastSeenAt: new Date(),
  };
  if (!existing?.active) {
    const limitError = await planLimitError(jwt.orgId, "cajas", existing?.id);
    if (limitError) return c.json(limitError, 403);
  }
  const device = existing
    ? await prisma.device.update({ where: { id: existing.id }, data })
    : await prisma.device.create({ data: { organizationId: jwt.orgId, code, ...data } });
  return c.json(device);
});

api.get("/sync/status", async (c) => {
  const jwt = c.get("jwt");
  const localContext = await ensureDefaultBranchDevice(jwt.orgId);
  const supabase = getSupabaseConfig();
  const [pendingEvents, failedEvents, reviewEvents, lastBatch, supabaseTest] = await Promise.all([
    prisma.syncEvent.count({ where: { organizationId: jwt.orgId, syncStatus: "PENDING" } }),
    prisma.syncEvent.count({ where: { organizationId: jwt.orgId, syncStatus: "FAILED" } }),
    prisma.syncEvent.count({ where: { organizationId: jwt.orgId, syncStatus: "REVIEW" } }),
    prisma.syncBatch.findFirst({ where: { organizationId: jwt.orgId }, orderBy: { startedAt: "desc" } }),
    testSupabaseConnection(),
  ]);
  return c.json({
    mode: localContext.device.mode,
    branch: { id: localContext.branch.id, code: localContext.branch.code, name: localContext.branch.name },
    device: {
      id: localContext.device.id,
      code: localContext.device.code,
      name: localContext.device.name,
      invoiceSeries: localContext.device.invoiceSeries,
    },
    pendingEvents,
    failedEvents,
    reviewEvents,
    lastBatch,
    cloudConfigured: supabase.configured,
    cloudConnected: supabaseTest.ok,
    cloudMessage: supabaseTest.message,
    storageBucket: supabase.bucket,
    syncTable: supabase.syncTable,
  });
});

api.get("/sync/test", async (c) => {
  return c.json(await testSupabaseConnection());
});

api.post("/sync/push", async (c) => {
  const jwt = c.get("jwt");
  const localContext = await ensureDefaultBranchDevice(jwt.orgId);
  const batch = await prisma.syncBatch.create({
    data: {
      organizationId: jwt.orgId,
      direction: "PUSH",
      status: "RUNNING",
      source: localContext.device.code,
      target: process.env.SUPABASE_URL || "SUPABASE_PENDING",
    },
  });
  try {
    const result = await pushPendingEvents(prisma, jwt.orgId);
    const done = await prisma.syncBatch.update({
      where: { id: batch.id },
      data: { status: "DONE", finishedAt: new Date() },
    });
    return c.json({ batch: done, ...result, message: "Cambios locales subidos a Supabase." });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Error de sincronizacion";
    const failed = await prisma.syncBatch.update({
      where: { id: batch.id },
      data: { status: "FAILED", finishedAt: new Date(), error: msg },
    });
    return c.json({ batch: failed, error: msg }, msg === "SUPABASE_NOT_CONFIGURED" ? 400 : 502);
  }
});

api.post("/sync/pull", async (c) => {
  const jwt = c.get("jwt");
  const localContext = await ensureDefaultBranchDevice(jwt.orgId);
  const batch = await prisma.syncBatch.create({
    data: {
      organizationId: jwt.orgId,
      direction: "PULL",
      status: "RUNNING",
      source: process.env.SUPABASE_URL || "SUPABASE_PENDING",
      target: localContext.device.code,
    },
  });
  try {
    const result = await pullCloudEvents(prisma, jwt.orgId, localContext.device.id);
    const done = await prisma.syncBatch.update({
      where: { id: batch.id },
      data: { status: "DONE", finishedAt: new Date() },
    });
    return c.json({ batch: done, ...result, message: "Cambios de Supabase revisados." });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Error de sincronizacion";
    const failed = await prisma.syncBatch.update({
      where: { id: batch.id },
      data: { status: "FAILED", finishedAt: new Date(), error: msg },
    });
    return c.json({ batch: failed, error: msg }, msg === "SUPABASE_NOT_CONFIGURED" ? 400 : 502);
  }
});

api.patch("/organizations/current", requireAdmin, async (c) => {
  const jwt = c.get("jwt");
  const body = await c.req.json<Record<string, unknown>>();
  const allowed = [
    "name",
    "slogan",
    "taxId",
    "taxIdType",
    "phone",
    "email",
    "website",
    "address",
    "city",
    "department",
    "zip",
    "recoveryEmail",
    "country",
    "currency",
    "currencySymbol",
    "language",
    "logoUrl",
  ] as const;
  const data: Record<string, string> = {};
  for (const k of allowed) {
    if (body[k] === undefined) continue;
    // Antes String(valor): un null quedaba guardado como el texto "null" y un 5 como "5".
    if (body[k] !== null && typeof body[k] !== "string") return c.json({ error: `${k} debe ser texto` }, 400);
    data[k] = typeof body[k] === "string" ? (body[k] as string).trim() : "";
  }
  if (data.name !== undefined && !data.name) return c.json({ error: "El nombre de la empresa es obligatorio" }, 400);
  if (data.currencySymbol !== undefined && !data.currencySymbol) return c.json({ error: "El símbolo de moneda es obligatorio" }, 400);
  for (const k of ["email", "recoveryEmail"] as const) {
    if (data[k] && !isValidEmail(data[k])) {
      return c.json({ error: `${k === "email" ? "Correo de la empresa" : "Correo de recuperación"} inválido. Ejemplo: tienda@gmail.com` }, 400);
    }
  }
  // El logo sale en la pantalla pública de entrada y en los documentos: imagen subida aquí o
  // dirección web de una imagen; nunca "javascript:", "data:text/html" ni comillas que rompan el HTML.
  if (data.logoUrl && !isAllowedLogoUrl(data.logoUrl)) {
    return c.json({ error: "Logo inválido: suba una imagen PNG o JPEG, o pegue una dirección que empiece con https://" }, 400);
  }
  const org = await prisma.organization.update({ where: { id: jwt.orgId }, data });
  return c.json(org);
});

api.post("/org/logo", requireAdmin, async (c) => {
  const jwt = c.get("jwt");
  const b = await c.req.parseBody();
  const file = b.file;
  if (!file || typeof file !== "object" || typeof (file as Blob).arrayBuffer !== "function") {
    return c.json({ error: "Archivo requerido (campo file)" }, 400);
  }
  const blob = file as Blob;
  const type = blob.type || "";
  const mime = type === "image/png" ? "image/png" : type === "image/jpeg" || type === "image/jpg" ? "image/jpeg" : null;
  if (!mime) return c.json({ error: "Use una imagen PNG o JPEG" }, 400);
  const buf = Buffer.from(await blob.arrayBuffer());
  // La pantalla lo achica antes de subirlo; esto es solo el tope.
  if (buf.length > MAX_LOGO_BYTES) return c.json({ error: "El logo es muy pesado (máximo 600 KB)" }, 400);
  // Se guarda incrustado en la base: Vercel no tiene disco donde escribir archivos
  // (antes daba "Error interno del servidor"). El PDF del comprobante ya lee data:image.
  const logoUrl = `data:${mime};base64,${buf.toString("base64")}`;
  const org = await prisma.organization.update({ where: { id: jwt.orgId }, data: { logoUrl } });
  return c.json({ logoUrl: org.logoUrl });
});

const userListSelect = {
  id: true,
  username: true,
  displayName: true,
  role: true,
  active: true,
  createdAt: true,
  permissionsJson: true,
} as const;

api.get("/users", requireAdmin, async (c) => {
  const jwt = c.get("jwt");
  const users = await prisma.user.findMany({
    where: { organizationId: jwt.orgId },
    select: userListSelect,
  });
  return c.json(users);
});

api.post("/users", requireAdmin, async (c) => {
  const jwt = c.get("jwt");
  const body = await c.req.json<{
    username?: string;
    password?: string;
    displayName?: string;
    role?: string;
    active?: boolean;
    permissionsJson?: string | Record<string, unknown>;
  }>();
  const rawUsername = strOrEmpty(body.username);
  const username = normalizeUsername(rawUsername);
  const password = typeof body.password === "string" ? body.password : "";
  const displayName = strOrEmpty(body.displayName);
  if (!rawUsername || !password || !displayName) {
    return c.json({ error: "Usuario, contraseña y nombre requeridos" }, 400);
  }
  // El login solo acepta este formato: un usuario creado con otro no podria entrar nunca.
  if (!username) {
    return c.json({ error: "Usuario inválido: use hasta 64 caracteres, con letras A–Z, números y . _ @ -" }, 400);
  }
  if (password.length < 6) return c.json({ error: "La contraseña debe tener al menos 6 caracteres" }, 400);
  const role = (body.role ?? "cajero").toLowerCase();
  if (!["admin", "cajero", "vendedor"].includes(role)) {
    return c.json({ error: "Rol inválido" }, 400);
  }
  let permJson = "{}";
  if (body.permissionsJson !== undefined) {
    const raw =
      typeof body.permissionsJson === "string"
        ? parsePermissionsJson(body.permissionsJson)
        : (body.permissionsJson as { allow?: string[]; deny?: string[] });
    permJson = serializePermissionsPayload(raw);
  }
  if (body.active !== false) {
    const limitError = await planLimitError(jwt.orgId, "usuarios");
    if (limitError) return c.json(limitError, 403);
  }
  try {
    const passwordHash = await hashPassword(password);
    const user = await prisma.user.create({
      data: {
        organizationId: jwt.orgId,
        username,
        passwordHash,
        displayName,
        role,
        active: body.active !== false,
        permissionsJson: permJson,
      },
      select: userListSelect,
    });
    return c.json(user, 201);
  } catch {
    return c.json({ error: "Usuario duplicado" }, 409);
  }
});

api.patch("/users/:id", requireAdmin, async (c) => {
  const jwt = c.get("jwt");
  const id = c.req.param("id");
  const body = await c.req.json<{
    displayName?: string;
    username?: string;
    role?: string;
    active?: boolean;
    password?: string;
    permissionsJson?: string | Record<string, unknown>;
  }>();
  const data: {
    displayName?: string;
    username?: string;
    role?: string;
    active?: boolean;
    passwordHash?: string;
    permissionsJson?: string;
  } = {};
  if (body.displayName !== undefined) data.displayName = String(body.displayName).trim();
  if (body.username !== undefined) {
    const username = normalizeUsername(body.username);
    if (!username || username.includes("@")) {
      return c.json({ error: "Usuario inválido: use letras, números, punto o guion, sin espacios." }, 400);
    }
    data.username = username;
  }
  if (body.role !== undefined) {
    const role = String(body.role).toLowerCase();
    if (!["admin", "cajero", "vendedor"].includes(role)) return c.json({ error: "Rol inválido" }, 400);
    data.role = role;
  }
  if (body.active !== undefined) data.active = Boolean(body.active);
  if (body.password && String(body.password).length > 0) {
    if (String(body.password).length < 6) return c.json({ error: "La contraseña debe tener al menos 6 caracteres" }, 400);
    data.passwordHash = await hashPassword(String(body.password));
  }
  if (data.active === true) {
    const limitError = await planLimitError(jwt.orgId, "usuarios", id);
    if (limitError) return c.json(limitError, 403);
  }
  if (id === jwt.sub && data.active === false) {
    return c.json({ error: "No puede desactivar su propio usuario." }, 400);
  }
  if (body.permissionsJson !== undefined) {
    const raw =
      typeof body.permissionsJson === "string"
        ? parsePermissionsJson(body.permissionsJson)
        : (body.permissionsJson as { allow?: string[]; deny?: string[] });
    data.permissionsJson = serializePermissionsPayload(raw);
  }
  return prisma.$transaction(async (tx) => {
    // Serializa cambios de administradores de una empresa antes de contar quién queda activo.
    await lockRows(tx, "Organization", [jwt.orgId]);
    const actor = await tx.user.findFirst({
      where: { id: jwt.sub, organizationId: jwt.orgId, active: true, role: "admin", permissionsRev: jwt.permRev },
      select: { id: true },
    });
    if (!actor) return c.json(PERM_STALE_BODY, 401);
    const existing = await tx.user.findFirst({ where: { id, organizationId: jwt.orgId } });
    if (!existing) return c.json({ error: "No encontrado" }, 404);
    if (data.username !== undefined && data.username !== existing.username) {
      const taken = await tx.user.findFirst({
        where: { organizationId: jwt.orgId, username: data.username, id: { not: id } },
        select: { id: true },
      });
      if (taken) return c.json({ error: `El usuario «${data.username.toLowerCase()}» ya existe en la empresa. Elija otro.` }, 409);
    }
    const losesAdmin =
      existing.role === "admin" && existing.active && ((data.role !== undefined && data.role !== "admin") || data.active === false);
    if (losesAdmin) {
      const otherAdmins = await tx.user.count({
        where: { organizationId: jwt.orgId, role: "admin", active: true, id: { not: id } },
      });
      if (otherAdmins === 0) return c.json({ error: "Debe quedar al menos un administrador activo en la empresa." }, 400);
    }

    const bumpPermRev =
      data.passwordHash !== undefined ||
      (data.active !== undefined && data.active !== existing.active) ||
      (data.role !== undefined && data.role !== existing.role) ||
      (data.permissionsJson !== undefined && data.permissionsJson !== serializePermissionsPayload(parsePermissionsJson(existing.permissionsJson)));
    const updated = await tx.user.update({
      where: { id },
      data: {
        ...data,
        ...(bumpPermRev ? { permissionsRev: { increment: 1 } } : {}),
      },
      select: userListSelect,
    });
    return c.json(updated);
  });
});

api.get("/products", async (c) => {
  const jwt = c.get("jwt");
  const code = c.req.query("code")?.trim();
  if (code) {
    const candidates = await prisma.product.findMany({
      where: {
        organizationId: jwt.orgId,
        active: true,
        productType: { not: "INSUMO" },
        OR: isSqliteDatabase
          ? [{ sku: insContains(code) }, { barcode: insContains(code) }, { quickCode: insContains(code) }]
          : [{ sku: insEquals(code) }, { barcode: insEquals(code) }, { quickCode: insEquals(code) }],
      },
      orderBy: { name: "asc" },
      take: isSqliteDatabase ? 200 : 25,
      include: { supplier: { select: { id: true, name: true } } },
    });
    return c.json(filterExactPosProductMatches(candidates, code));
  }
  const q = c.req.query("q")?.trim();
  const stock = c.req.query("stock")?.trim();
  const supplierId = c.req.query("supplierId")?.trim();
  const touch = c.req.query("touch")?.trim();
  const forPos = c.req.query("forPos")?.trim();
  const expiresBefore = c.req.query("expiresBefore")?.trim();
  const expiresAfter = c.req.query("expiresAfter")?.trim();

  const where: {
    organizationId: string;
    OR?: { name?: InsContains; sku?: InsContains; barcode?: InsContains; quickCode?: InsContains }[];
    stock?: { gt?: number; lte?: number };
    supplierId?: string;
    active?: boolean;
    productType?: { not: string };
    id?: { in: string[] };
    expiresAt?: { gte?: Date; lte?: Date };
  } = { organizationId: jwt.orgId };

  if (touch === "1" || forPos === "1") {
    where.active = true;
    where.productType = { not: "INSUMO" };
  }

  if (q) {
    const tokens = q
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean);
    if (tokens.length > 1) {
      where.OR = tokens.flatMap((token) => [
        { name: insContains(token) },
        { sku: insContains(token) },
        { barcode: insContains(token) },
        { quickCode: insContains(token) },
      ]);
    } else {
      const term = tokens[0] ?? q;
      where.OR = [
        { name: insContains(term) },
        { sku: insContains(term) },
        { barcode: insContains(term) },
        { quickCode: insContains(term) },
      ];
    }
  }
  if (stock === "with") where.stock = { gt: 0 };
  if (stock === "without") where.stock = { lte: 0 };
  if (stock === "low") {
    const cand = await prisma.product.findMany({
      where: { organizationId: jwt.orgId, active: true },
      select: { id: true, stock: true, minStock: true },
      take: 12000,
    });
    const ids = cand.filter((p) => p.stock <= p.minStock).map((p) => p.id);
    where.id = { in: ids.length ? ids : ["__none__"] };
  }
  if (supplierId) where.supplierId = supplierId;
  if (expiresBefore || expiresAfter) {
    const range: { gte?: Date; lte?: Date } = {};
    if (expiresAfter) range.gte = new Date(expiresAfter + "T00:00:00");
    if (expiresBefore) range.lte = new Date(expiresBefore + "T23:59:59.999");
    where.expiresAt = range;
  }

  const paginated = wantsPaginated((name) => c.req.query(name));
  if (paginated) {
    const page = parsePageParams((name) => c.req.query(name), 50);
    const [items, total] = await Promise.all([
      prisma.product.findMany({
        where,
        orderBy: { name: "asc" },
        skip: page.skip,
        take: page.take,
        include: { supplier: { select: { id: true, name: true } } },
      }),
      prisma.product.count({ where }),
    ]);
    return c.json({
      items,
      total,
      page: page.page,
      pageSize: page.pageSize,
      filters: { q: q ?? "", stock: stock ?? "", supplierId: supplierId ?? "", touch: touch ?? "", forPos: forPos ?? "" },
    });
  }

  const rawLimit = Number(c.req.query("limit"));
  const parsedLimit = Number.isFinite(rawLimit) ? Math.trunc(rawLimit) : 5000;
  const limit = Math.min(8000, Math.max(1, parsedLimit));
  const take = touch === "1" || forPos === "1" ? 500 : limit;

  const products = await prisma.product.findMany({
    where,
    orderBy: { name: "asc" },
    take,
    include: { supplier: { select: { id: true, name: true } } },
  });
  return c.json(products);
});

api.get("/products/stock-by-location", requireAdmin, async (c) => {
  const jwt = c.get("jwt");
  const productId = c.req.query("productId")?.trim();
  if (!productId) return c.json({ error: "productId requerido" }, 400);
  const rows = await prisma.productStock.findMany({
    where: { organizationId: jwt.orgId, productId },
    include: { location: { select: { id: true, code: true, name: true } } },
  });
  return c.json(rows);
});

api.get("/products/labels/preview", requireAdmin, async (c) => {
  const jwt = c.get("jwt");
  const ids = (c.req.query("ids") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (!ids.length) return c.json({ error: "ids requerido" }, 400);
  const products = await prisma.product.findMany({
    where: { organizationId: jwt.orgId, id: { in: ids.slice(0, 200) } },
    select: { sku: true, name: true, barcode: true, price: true },
  });
  const rows = products
    .map(
      (p) =>
 `<div class="lbl"><div class="bc">${escapeHtml(p.barcode ?? p.sku)}</div><strong>${escapeHtml(p.name)}</strong><div>${escapeHtml(p.sku)}</div><div>L ${p.price.toFixed(2)}</div></div>`
    )
    .join("");
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"/><style>
    body{font-family:system-ui,sans-serif;margin:12px}.lbl{border:1px solid #ccc;padding:8px;margin:8px;width:200px;display:inline-block;vertical-align:top}
    .bc{font-family:monospace;font-size:11px}</style></head><body>${rows}<script>window.onload=function(){window.print()}</script></body></html>`;
  c.header("Content-Type", "text/html; charset=utf-8");
  return c.body(html);
});

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

api.get("/products/:id/movements", async (c) => {
  const jwt = c.get("jwt");
  const id = c.req.param("id");
  const raw = Number(c.req.query("limit"));
  const limit = Number.isFinite(raw) ? Math.trunc(raw) : 80;
  const rows = await getProductMovements(prisma, jwt.orgId, id, limit);
  if (rows === null) return c.json({ error: "No encontrado" }, 404);
  return c.json({ movements: rows });
});

api.get("/products/:id", async (c) => {
  const jwt = c.get("jwt");
  const p = await prisma.product.findFirst({
    where: { id: c.req.param("id"), organizationId: jwt.orgId },
    include: productIncludeKit,
  });
  if (!p) return c.json({ error: "No encontrado" }, 404);
  return c.json(p);
});

/**
 * Un nombre de 5 MB se guardaba y viajaba en cada listado de productos de la caja.
 * Devuelve el mensaje de error o null.
 */
function productTextTooLong(body: Record<string, unknown>): string | null {
  const limits: [string, string, number][] = [
    ["name", "El nombre", 200],
    ["sku", "El SKU", 60],
    ["barcode", "El código de barras", 60],
    ["quickCode", "El código rápido", 30],
    ["description", "La descripción", 2000],
    ["category", "La categoría", 100],
    ["brand", "La marca", 100],
    ["location", "La ubicación", 100],
    ["unit", "La unidad", 20],
  ];
  for (const [key, label, max] of limits) {
    const v = body[key];
    if (typeof v === "string" && v.trim().length > max) return `${label} admite hasta ${max} caracteres.`;
  }
  return null;
}

/**
 * Un código (SKU, código de barras o código rápido) que ya usa otro producto
 * activo hacía que el escáner agregara el primero por orden alfabético, sin
 * avisar: se vendía el producto equivocado. Devuelve el mensaje de error o null.
 */
async function findProductCodeConflict(
  db: Prisma.TransactionClient | typeof prisma,
  orgId: string,
  codes: unknown[],
  excludeId?: string,
): Promise<string | null> {
  const list = [...new Set(codes.map((v) => (typeof v === "string" ? v.trim() : "")).filter(Boolean))];
  if (!list.length) return null;
  const hits = await db.product.findMany({
    where: {
      organizationId: orgId,
      active: true,
      ...(excludeId ? { id: { not: excludeId } } : {}),
      OR: list.flatMap((code) => [{ sku: insEquals(code) }, { barcode: insEquals(code) }, { quickCode: insEquals(code) }]),
    },
    select: { name: true, sku: true, barcode: true, quickCode: true },
    take: 10,
  });
  for (const code of list) {
    const hit = hits.find((product) => matchesExactProductCode(product, code));
    if (hit) return `El código «${code}» ya lo usa el producto «${hit.name}».`;
  }
  return null;
}

api.post("/products", requirePermission(PERMISSION_KEYS.PRODUCTS_EDIT), async (c) => {
  const jwt = c.get("jwt");
  const body = await c.req.json<{
    sku: string;
    name: string;
    description?: string;
    unit?: string;
    price: number;
    price2?: number;
    price3?: number;
    price4?: number;
    cost?: number;
    taxPercent?: number;
    taxName?: string;
    stock?: number;
    minStock?: number;
    category?: string;
    barcode?: string | null;
    quickCode?: string | null;
    location?: string | null;
    brand?: string | null;
    imageUrl?: string | null;
    productType?: string;
    supplierId?: string | null;
    esGranel?: boolean;
    volumePricesJson?: unknown;
    kitLines?: KitLineInput[];
    printOnKitchenOrder?: boolean;
    lotCode?: string | null;
    expiresAt?: string | null;
  }>();
  const sku = strOrEmpty(body.sku);
  if (!sku || !strOrEmpty(body.name)) return c.json({ error: "SKU y nombre requeridos" }, 400);
  const tooLong = productTextTooLong(body as Record<string, unknown>);
  if (tooLong) return c.json({ error: tooLong }, 400);
  const productType = (body.productType ?? "PRODUCTO").toUpperCase();
  if (!isValidProductType(productType)) {
    return c.json({ error: "Tipo de producto inválido" }, 400);
  }
  if (productType === "KIT" && (!body.kitLines || body.kitLines.length === 0)) {
    return c.json({ error: "Un kit debe incluir al menos un producto (tipo PRODUCTO)" }, 400);
  }
  // Antes `Number(body.price) || 0`: un precio "abc" o negativo se guardaba como 0 o negativo sin avisar.
  const priceIn = optionalNonNegative(body.price, "El precio");
  const price2In = optionalNonNegative(body.price2, "El precio 2");
  const price3In = optionalNonNegative(body.price3, "El precio 3");
  const price4In = optionalNonNegative(body.price4, "El precio 4");
  const costIn = optionalNonNegative(body.cost, "El costo");
  const stockIn = optionalNonNegative(body.stock, "El stock");
  const minStockIn = optionalNonNegative(body.minStock, "El stock mínimo");
  const taxIn = optionalNonNegative(body.taxPercent, "El impuesto");
  if (taxIn != null && taxIn > 100) return c.json({ error: "El impuesto debe estar entre 0 y 100" }, 400);
  const codeConflict = await findProductCodeConflict(prisma, jwt.orgId, [sku, body.barcode, body.quickCode]);
  if (codeConflict) return c.json({ error: codeConflict }, 409);
  const localContext = await ensureDefaultBranchDevice(jwt.orgId);
  const productSettings = await prisma.organizationSettings.findUnique({ where: { organizationId: jwt.orgId }, select: { generalJson: true } });
  const productGeneral = JSON.parse(productSettings?.generalJson || "{}") as Record<string, unknown>;
  const productPosBehavior = productGeneral.posBehavior as Record<string, unknown> | undefined;
  const defaultTaxPercent = typeof productPosBehavior?.defaultTaxPercent === "number"
    ? Math.min(100, Math.max(0, productPosBehavior.defaultTaxPercent))
    : 15;
  try {
    const p = await prisma.$transaction(async (tx) => {
      const row = await tx.product.create({
        data: {
          organizationId: jwt.orgId,
          branchId: localContext.branch.id,
          sku,
          name: body.name.trim(),
          description: body.description,
          unit: body.unit ?? "UND",
          price: priceIn ?? 0,
          price2: price2In ?? null,
          price3: price3In ?? null,
          price4: price4In ?? null,
          cost: costIn ?? 0,
          taxPercent: taxIn ?? defaultTaxPercent,
          taxName: body.taxName ?? "ISV",
          stock: productType === "KIT" ? 0 : stockIn ?? 0,
          minStock: minStockIn ?? 0,
          category: body.category,
          barcode: body.barcode ?? undefined,
          quickCode: body.quickCode ?? undefined,
          location: body.location ?? undefined,
          brand: body.brand ?? undefined,
          imageUrl: body.imageUrl ?? undefined,
          productType,
          supplierId: body.supplierId || null,
          esGranel: Boolean(body.esGranel),
          printOnKitchenOrder: body.printOnKitchenOrder !== false,
          volumePricesJson: normalizeVolumePricesPayload(body.volumePricesJson ?? []),
          syncStatus: "PENDING",
          originDeviceId: localContext.device.id,
          lotCode: strOrEmpty(body.lotCode) ? String(body.lotCode).trim() : null,
          expiresAt:
            body.expiresAt && String(body.expiresAt).trim()
              ? new Date(String(body.expiresAt).trim() + "T12:00:00")
              : null,
        },
      });
      if (productType === "KIT") {
        await replaceProductKitLines(tx, row.id, jwt.orgId, body.kitLines, "KIT");
      }
      await tx.syncEvent.create({
        data: {
          organizationId: jwt.orgId,
          branchId: localContext.branch.id,
          deviceId: localContext.device.id,
          originDeviceId: localContext.device.id,
          entityType: "Product",
          entityId: row.id,
          action: "CREATE",
          syncStatus: "PENDING",
          payloadJson: JSON.stringify({ id: row.id }),
        },
      });
      return tx.product.findUnique({
        where: { id: row.id },
        include: productIncludeKit,
      });
    });
    return c.json(p, 201);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (msg === "KIT_EMPTY" || msg === "KIT_BAD_LINE") {
      return c.json({ error: "El kit debe incluir al menos un producto con cantidad válida" }, 400);
    }
    if (msg === "KIT_BAD_COMPONENT") {
      return c.json({ error: "Solo productos tipo PRODUCTO pueden ser componentes de un kit" }, 400);
    }
    if (msg === "KIT_COMPONENT_NOT_FOUND") return c.json({ error: "Componente no encontrado" }, 400);
    if (msg === "KIT_SELF_REF") return c.json({ error: "Un kit no puede incluirse a sí mismo" }, 400);
    if (msg === "KIT_DUP_COMPONENT") return c.json({ error: "No repita el mismo producto en el kit" }, 400);
    return c.json({ error: "SKU duplicado" }, 409);
  }
});

api.patch("/products/:id", requirePermission(PERMISSION_KEYS.PRODUCTS_EDIT), async (c) => {
  const jwt = c.get("jwt");
  const id = c.req.param("id");
  const body = await c.req.json<Record<string, unknown>>();
  const data: Record<string, unknown> = {};
  const num = ["price", "price2", "price3", "price4", "cost", "taxPercent", "stock", "minStock"];
  const str = [
    "sku",
    "name",
    "description",
    "unit",
    "taxName",
    "category",
    "active",
    "barcode",
    "quickCode",
    "location",
    "brand",
    "imageUrl",
    "productType",
    "lotCode",
  ];
  // Antes Number(null) = 0: borrar el "precio 2" lo dejaba en L 0 (venta gratis con esa lista).
  for (const k of num) {
    const v = optionalNonNegative(body[k], k);
    if (v === undefined) continue;
    if (v === null && !["price2", "price3", "price4"].includes(k)) throw new HttpInputError(`${k} es obligatorio`);
    data[k] = v;
  }
  if (typeof data.taxPercent === "number" && data.taxPercent > 100) return c.json({ error: "El impuesto debe estar entre 0 y 100" }, 400);
  for (const k of str) if (body[k] !== undefined) data[k] = body[k];
  if (body.expiresAt !== undefined) {
    const raw = body.expiresAt;
    data.expiresAt =
      raw === null || raw === ""
        ? null
        : new Date(String(raw).trim() + "T12:00:00");
  }
  if (body.active !== undefined) data.active = Boolean(body.active);
  if (body.esGranel !== undefined) data.esGranel = Boolean(body.esGranel);
  if (body.printOnKitchenOrder !== undefined) data.printOnKitchenOrder = Boolean(body.printOnKitchenOrder);
  if (body.supplierId !== undefined) data.supplierId = body.supplierId === "" ? null : body.supplierId;
  if (body.volumePricesJson !== undefined) {
    data.volumePricesJson = normalizeVolumePricesPayload(body.volumePricesJson);
  }
  if (data.productType) {
    const pt = String(data.productType).toUpperCase();
    if (!isValidProductType(pt)) return c.json({ error: "Tipo inválido" }, 400);
    data.productType = pt;
    if (pt === "KIT") data.stock = 0;
  }
  if (data.sku !== undefined && (typeof data.sku !== "string" || !data.sku.trim())) {
    return c.json({ error: "El SKU es obligatorio" }, 400);
  }
  if (data.name !== undefined && (typeof data.name !== "string" || !data.name.trim())) {
    return c.json({ error: "El nombre es obligatorio" }, 400);
  }
  const tooLongPatch = productTextTooLong(data);
  if (tooLongPatch) return c.json({ error: tooLongPatch }, 400);
  if (["sku", "barcode", "quickCode", "active"].some((k) => data[k] !== undefined)) {
    const current = await prisma.product.findFirst({
      where: { id, organizationId: jwt.orgId },
      select: { sku: true, barcode: true, quickCode: true, active: true },
    });
    if (!current) return c.json({ error: "No encontrado" }, 404);
    const pick = (k: "sku" | "barcode" | "quickCode") => (data[k] !== undefined ? data[k] : current[k]);
    const stillActive = data.active !== undefined ? data.active === true : current.active;
    if (stillActive) {
      const conflict = await findProductCodeConflict(prisma, jwt.orgId, [pick("sku"), pick("barcode"), pick("quickCode")], id);
      if (conflict) return c.json({ error: conflict }, 409);
    }
  }
  const localContext = await ensureDefaultBranchDevice(jwt.orgId);
  data.branchId = data.branchId ?? localContext.branch.id;
  data.originDeviceId = localContext.device.id;
  data.syncStatus = "PENDING";
  data.version = { increment: 1 };
  const kitLinesBody = body.kitLines as KitLineInput[] | undefined;
  try {
    const updated = await prisma.$transaction(async (tx) => {
      if (typeof data.stock === "number") {
        await lockRows(tx, "Product", [id]);
        const previous = await tx.product.findFirst({ where: { id, organizationId: jwt.orgId }, select: { stock: true } });
        if (!previous) return null;
        const targetStock = data.stock;
        const quantityChange = targetStock - previous.stock;
        const locations = await tx.productStock.findMany({ where: { productId: id }, select: { locationId: true, qty: true } });
        if (locations.length) {
          const locationDelta = targetStock - locations.reduce((sum, location) => sum + location.qty, 0);
          if (locationDelta !== 0) {
            const locationId = await getDefaultLocationId(tx, jwt.orgId);
            const current = locations.find((location) => location.locationId === locationId)?.qty ?? 0;
            if (current + locationDelta < -0.00001) throw new Error("CATALOG_STOCK_REQUIRES_LOCATION_ADJUSTMENT");
            await setLocationQtyDelta(tx, jwt.orgId, id, locationId, locationDelta);
          }
        }
        if (quantityChange !== 0) {
          await recordStockAdjustment(tx, jwt.orgId, jwt.sub, "Edición de existencia desde el catálogo", null, [
            { productId: id, qtyDelta: quantityChange },
          ]);
        }
      }
      const u = await tx.product.updateMany({ where: { id, organizationId: jwt.orgId }, data });
      if (u.count === 0) return null;
      const fresh = await tx.product.findUnique({ where: { id } });
      if (!fresh) return null;
      if (fresh.productType !== "KIT") {
        await tx.productKitLine.deleteMany({ where: { kitProductId: id } });
      } else if (kitLinesBody !== undefined) {
        await replaceProductKitLines(tx, id, jwt.orgId, kitLinesBody, "KIT");
      }
      if (fresh.productType === "KIT") {
        const n = await tx.productKitLine.count({ where: { kitProductId: id } });
        if (n === 0) throw new Error("KIT_EMPTY");
      }
      await tx.syncEvent.create({
        data: {
          organizationId: jwt.orgId,
          branchId: localContext.branch.id,
          deviceId: localContext.device.id,
          originDeviceId: localContext.device.id,
          entityType: "Product",
          entityId: id,
          action: "UPDATE",
          syncStatus: "PENDING",
          payloadJson: JSON.stringify({ id }),
        },
      });
      return tx.product.findUnique({
        where: { id },
        include: productIncludeKit,
      });
    });
    if (!updated) return c.json({ error: "No encontrado" }, 404);
    return c.json(updated);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (msg === "CATALOG_STOCK_REQUIRES_LOCATION_ADJUSTMENT") {
      return c.json({ error: "La reducción supera la existencia de la bodega principal. Revise las existencias por bodega." }, 400);
    }
    if (msg === "KIT_EMPTY" || msg === "KIT_BAD_LINE") {
      return c.json({ error: "El kit debe incluir al menos un producto con cantidad válida" }, 400);
    }
    if (msg === "KIT_BAD_COMPONENT") {
      return c.json({ error: "Solo productos tipo PRODUCTO pueden ser componentes de un kit" }, 400);
    }
    if (msg === "KIT_COMPONENT_NOT_FOUND") return c.json({ error: "Componente no encontrado" }, 400);
    if (msg === "KIT_SELF_REF") return c.json({ error: "Un kit no puede incluirse a sí mismo" }, 400);
    if (msg === "KIT_DUP_COMPONENT") return c.json({ error: "No repita el mismo producto en el kit" }, 400);
    throw e;
  }
});

api.delete("/products/:id", requireAdmin, async (c) => {
  const jwt = c.get("jwt");
  const id = c.req.param("id");
  const product = await prisma.product.findFirst({ where: { id, organizationId: jwt.orgId }, select: { id: true } });
  if (!product) return c.json({ error: "No encontrado" }, 404);
  try {
    await prisma.product.delete({ where: { id } });
    return c.json({ ok: true });
  } catch (e) {
    // Con ventas, compras o traslados la base no deja borrarlo (antes: 500).
    // Se desactiva para que salga del catalogo sin perder el historial.
    if ((e as { code?: string })?.code === "P2003") {
      await prisma.product.update({ where: { id }, data: { active: false } });
      return c.json({ ok: true, deactivated: true, message: "El producto tiene historial; se desactivó en lugar de eliminarse." });
    }
    throw e;
  }
});

api.get("/customers", async (c) => {
  const jwt = c.get("jwt");
  const list = await prisma.customer.findMany({
    where: { organizationId: jwt.orgId },
    orderBy: { name: "asc" },
    take: 5000,
  });
  return c.json(list);
});

api.get("/customers/export.xlsx", async (c) => {
  const jwt = c.get("jwt");
  const [customers, org] = await Promise.all([
    prisma.customer.findMany({
      where: { organizationId: jwt.orgId },
      orderBy: { name: "asc" },
      take: 5000,
    }),
    prisma.organization.findUnique({ where: { id: jwt.orgId } }),
  ]);
  const buf = await buildCustomersExcelBuffer(
    { name: org?.name ?? "Empresa", currencySymbol: org?.currencySymbol },
    customers,
  );
  return new Response(new Uint8Array(buf), {
    status: 200,
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="clientes.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
});

api.get("/customers/:id", async (c) => {
  const jwt = c.get("jwt");
  const id = c.req.param("id");
  const cust = await prisma.customer.findFirst({
    where: { id, organizationId: jwt.orgId },
  });
  if (!cust) return c.json({ error: "No encontrado" }, 404);
  return c.json(cust);
});

api.post("/customers", async (c) => {
  const jwt = c.get("jwt");
  const body = await c.req.json<{
    code?: string;
    name: string;
    address?: string;
    phone?: string;
    taxId?: string;
    notes?: string;
    defaultPriceTier?: number | null;
    creditLimit?: number;
    defaultTerms?: string;
    taxExempt?: boolean;
    active?: boolean;
  }>();
  if (!strOrEmpty(body.name)) return c.json({ error: "Nombre requerido" }, 400);
  if (strOrEmpty(body.name).length > 150) return c.json({ error: "El nombre admite hasta 150 caracteres" }, 400);
  const tier =
    body.defaultPriceTier == null
      ? null
      : Math.min(4, Math.max(1, Math.trunc(Number(body.defaultPriceTier))));
  const creditLimit = parseCreditLimit(body.creditLimit);
  if (creditLimit === null) return c.json({ error: "El límite de crédito debe ser un número mayor o igual a cero." }, 400);
  const custDup = await findTaxIdOwner("customer", jwt.orgId, body.taxId);
  if (custDup) return c.json({ error: duplicateTaxIdError("customer", custDup.name) }, 409);
  const defaultTerms = body.defaultTerms ? normalizeSaleTerms(body.defaultTerms) : "CONTADO";
  const cust = await prisma.customer.create({
    data: {
      organizationId: jwt.orgId,
      code: body.code ?? "0",
      name: body.name.trim(),
      address: body.address,
      phone: body.phone,
      taxId: body.taxId,
      notes: body.notes,
      defaultPriceTier: tier,
      creditLimit,
      defaultTerms,
      taxExempt: Boolean(body.taxExempt),
      active: body.active !== false,
    },
  });
  return c.json(cust, 201);
});

/** Límite de crédito: número mayor o igual a cero. Antes un negativo se guardaba como 0 sin avisar. */
function parseCreditLimit(raw: unknown): number | null {
  if (raw == null || raw === "") return 0;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** Otro cliente o proveedor de la empresa con el mismo RTN (sin contar guiones ni espacios). */
async function findTaxIdOwner(kind: "customer" | "supplier", orgId: string, raw: unknown, exceptId?: string) {
  const key = taxIdKey(raw);
  if (isGenericTaxId(key)) return null;
  const where = { organizationId: orgId, taxId: { contains: key.slice(-4) }, ...(exceptId ? { id: { not: exceptId } } : {}) };
  const select = { id: true, name: true, taxId: true };
  const rows = kind === "customer" ? await prisma.customer.findMany({ where, select }) : await prisma.supplier.findMany({ where, select });
  return rows.find((r) => taxIdKey(r.taxId) === key) ?? null;
}

function duplicateTaxIdError(kind: "customer" | "supplier", name: string) {
  return `Ya existe ${kind === "customer" ? "un cliente" : "un proveedor"} con ese RTN: «${name}».`;
}

async function restoreStockForSaleLine(
  tx: Prisma.TransactionClient,
  orgId: string,
  line: { productId: string; qty: number }
) {
  const prod = await tx.product.findUnique({ where: { id: line.productId } });
  if (!prod) throw new Error("PRODUCT_NOT_FOUND");
  if (prod.productType === "SERVICIO") return;
  if (prod.productType === "KIT") {
    const kitLines = await tx.productKitLine.findMany({ where: { kitProductId: prod.id } });
    for (const kl of kitLines) {
      await adjustProductStock(tx, orgId, kl.componentProductId, line.qty * kl.qty);
    }
    return;
  }
  await adjustProductStock(tx, orgId, line.productId, line.qty);
}

api.patch("/customers/:id", async (c) => {
  const jwt = c.get("jwt");
  const id = c.req.param("id");
  const body = await c.req.json<Record<string, unknown>>();
  const data: Record<string, unknown> = {};
  for (const k of ["code", "name", "address", "phone", "taxId", "notes"]) {
    if (body[k] === undefined) continue;
    if (body[k] !== null && typeof body[k] !== "string") return c.json({ error: `${k} debe ser texto` }, 400);
    data[k] = body[k];
  }
  if (data.name !== undefined && !strOrEmpty(data.name)) return c.json({ error: "Nombre requerido" }, 400);
  if (strOrEmpty(data.name).length > 150) return c.json({ error: "El nombre admite hasta 150 caracteres" }, 400);
  if (data.taxId) {
    const dup = await findTaxIdOwner("customer", jwt.orgId, data.taxId, id);
    if (dup) return c.json({ error: duplicateTaxIdError("customer", dup.name) }, 409);
  }
  if (body.defaultPriceTier !== undefined) {
    const t = body.defaultPriceTier;
    if (t !== null && !Number.isFinite(Number(t))) return c.json({ error: "Lista de precios inválida" }, 400);
    data.defaultPriceTier =
      t === null ? null : Math.min(4, Math.max(1, Math.trunc(Number(t))));
  }
  if (body.creditLimit !== undefined) {
    const cl = Number(body.creditLimit);
    if (!Number.isFinite(cl) || cl < 0) return c.json({ error: "Límite de crédito inválido" }, 400);
    data.creditLimit = cl;
  }
  if (body.defaultTerms !== undefined) {
    data.defaultTerms = normalizeSaleTerms(String(body.defaultTerms || "CONTADO"));
  }
  if (body.taxExempt !== undefined) data.taxExempt = Boolean(body.taxExempt);
  if (body.active !== undefined) data.active = Boolean(body.active);
  const r = await prisma.customer.updateMany({ where: { id, organizationId: jwt.orgId }, data });
  if (r.count === 0) return c.json({ error: "No encontrado" }, 404);
  return c.json(await prisma.customer.findUnique({ where: { id } }));
});

api.delete("/customers/:id", requireAdmin, async (c) => {
  const jwt = c.get("jwt");
  const id = c.req.param("id");
  const cust = await prisma.customer.findFirst({ where: { id, organizationId: jwt.orgId } });
  if (!cust) return c.json({ error: "No encontrado" }, 404);
  if (/^consumidor(\s+final)?$/i.test(cust.name.trim())) {
    return c.json({ error: "No se puede eliminar Consumidor final." }, 400);
  }
  const [salesCount, quotesCount] = await Promise.all([
    prisma.sale.count({ where: { organizationId: jwt.orgId, customerId: id, deletedAt: undefined } }),
    prisma.quote.count({ where: { organizationId: jwt.orgId, customerId: id } }),
  ]);
  if (salesCount > 0 || quotesCount > 0) {
    await prisma.customer.update({ where: { id }, data: { active: false } });
    return c.json({
      ok: true,
      deactivated: true,
      message: "El cliente tiene historial de ventas o cotizaciones; se desactivó en lugar de eliminarse.",
    });
  }
  await prisma.customer.delete({ where: { id } });
  return c.json({ ok: true });
});

api.get("/suppliers", async (c) => {
  const jwt = c.get("jwt");
  return c.json(
    await prisma.supplier.findMany({
      where: { organizationId: jwt.orgId },
      orderBy: { name: "asc" },
      take: 2000,
    })
  );
});

api.get("/suppliers/export.xlsx", async (c) => {
  const jwt = c.get("jwt");
  const [suppliers, org] = await Promise.all([
    prisma.supplier.findMany({
      where: { organizationId: jwt.orgId },
      orderBy: { name: "asc" },
      take: 2000,
    }),
    prisma.organization.findUnique({ where: { id: jwt.orgId } }),
  ]);
  const buf = await buildSuppliersExcelBuffer(
    { name: org?.name ?? "Empresa", currencySymbol: org?.currencySymbol },
    suppliers,
  );
  return new Response(new Uint8Array(buf), {
    status: 200,
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="proveedores.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
});

api.post("/suppliers", requireAdmin, async (c) => {
  const jwt = c.get("jwt");
  const body = await c.req.json<{
    name: string;
    phone?: string;
    email?: string;
    taxId?: string;
    address?: string;
    creditLimit?: number;
    defaultTerms?: string;
    active?: boolean;
  }>();
  if (!strOrEmpty(body.name)) return c.json({ error: "Nombre requerido" }, 400);
  if (strOrEmpty(body.name).length > 150) return c.json({ error: "El nombre admite hasta 150 caracteres" }, 400);
  const creditLimit = parseCreditLimit(body.creditLimit);
  if (creditLimit === null) return c.json({ error: "El límite de crédito debe ser un número mayor o igual a cero." }, 400);
  const supEmail = strOrEmpty(body.email);
  if (supEmail && !isValidEmail(supEmail)) return c.json({ error: "Correo inválido. Ejemplo: ventas@proveedor.com" }, 400);
  const supDup = await findTaxIdOwner("supplier", jwt.orgId, body.taxId);
  if (supDup) return c.json({ error: duplicateTaxIdError("supplier", supDup.name) }, 409);
  const defaultTerms = body.defaultTerms ? normalizeSaleTerms(body.defaultTerms) : "CONTADO";
  const s = await prisma.supplier.create({
    data: {
      organizationId: jwt.orgId,
      name: body.name.trim(),
      phone: body.phone,
      email: supEmail || null,
      taxId: body.taxId,
      address: body.address,
      creditLimit,
      defaultTerms,
      active: body.active !== false,
    },
  });
  return c.json(s, 201);
});

api.patch("/suppliers/:id", requireAdmin, async (c) => {
  const jwt = c.get("jwt");
  const id = c.req.param("id");
  const body = await c.req.json<Record<string, unknown>>();
  const data: Record<string, unknown> = {};
  for (const k of ["name", "phone", "email", "taxId", "address"]) {
    if (body[k] === undefined) continue;
    if (body[k] !== null && typeof body[k] !== "string") return c.json({ error: `${k} debe ser texto` }, 400);
    data[k] = body[k];
  }
  if (typeof data.email === "string") {
    data.email = data.email.trim() || null;
    if (data.email && !isValidEmail(data.email as string)) return c.json({ error: "Correo inválido. Ejemplo: ventas@proveedor.com" }, 400);
  }
  if (data.taxId) {
    const dup = await findTaxIdOwner("supplier", jwt.orgId, data.taxId, id);
    if (dup) return c.json({ error: duplicateTaxIdError("supplier", dup.name) }, 409);
  }
  if (data.name !== undefined && !strOrEmpty(data.name)) return c.json({ error: "Nombre requerido" }, 400);
  if (strOrEmpty(data.name).length > 150) return c.json({ error: "El nombre admite hasta 150 caracteres" }, 400);
  if (data.name !== undefined) data.name = strOrEmpty(data.name);
  if (body.creditLimit !== undefined) {
    const cl = Number(body.creditLimit);
    if (!Number.isFinite(cl) || cl < 0) return c.json({ error: "Límite de crédito inválido" }, 400);
    data.creditLimit = cl;
  }
  if (body.defaultTerms !== undefined) {
    data.defaultTerms = normalizeSaleTerms(String(body.defaultTerms || "CONTADO"));
  }
  if (body.active !== undefined) data.active = Boolean(body.active);
  const r = await prisma.supplier.updateMany({ where: { id, organizationId: jwt.orgId }, data });
  if (r.count === 0) return c.json({ error: "No encontrado" }, 404);
  return c.json(await prisma.supplier.findUnique({ where: { id } }));
});

api.delete("/suppliers/:id", requireAdmin, async (c) => {
  const jwt = c.get("jwt");
  const id = c.req.param("id");
  const sup = await prisma.supplier.findFirst({ where: { id, organizationId: jwt.orgId } });
  if (!sup) return c.json({ error: "No encontrado" }, 404);
  const [purchasesCount, ordersCount, productsCount] = await Promise.all([
    prisma.purchase.count({ where: { organizationId: jwt.orgId, supplierId: id, deletedAt: undefined } }),
    prisma.supplierOrder.count({ where: { organizationId: jwt.orgId, supplierId: id } }),
    prisma.product.count({ where: { organizationId: jwt.orgId, supplierId: id } }),
  ]);
  if (purchasesCount > 0 || ordersCount > 0 || productsCount > 0) {
    await prisma.supplier.update({ where: { id }, data: { active: false } });
    return c.json({
      ok: true,
      deactivated: true,
      message: "El proveedor tiene historial o productos asociados; se desactivó en lugar de eliminarse.",
    });
  }
  await prisma.supplier.delete({ where: { id } });
  return c.json({ ok: true });
});

/** Fecha límite de autorización SAR (solo fecha YYYY-MM-DD, fin de día local). */
function endOfYmdDate(ymd: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd.trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (y < 1900 || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const end = new Date(y, mo - 1, d, 23, 59, 59, 999);
  return Number.isNaN(end.getTime()) ? null : end;
}

function assertSarRangeValidUntil(invParsed: Record<string, unknown>, saleDate: Date) {
  const sar = invParsed.sar as Record<string, unknown> | undefined;
  if (!sar || typeof sar !== "object") return;
  // La fecha límite es de la autorización SAR (CAI y rango). Con la numeración SAR
  // apagada la fecha vieja que quedó guardada bloqueaba todas las ventas.
  if (sar.autoNumber !== true) return;
  const raw = sar.rangeValidUntil;
  if (typeof raw !== "string" || !raw.trim()) return;
  const limit = endOfYmdDate(raw);
  if (!limit) return;
  if (saleDate.getTime() > limit.getTime()) throw new Error("SAR_AUTH_EXPIRED");
}

const cashCalendar = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Tegucigalpa",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  timeZoneName: "longOffset",
});

/** Día YYYY-MM-DD en Honduras. El servidor de Vercel corre en UTC: getDate() o toISOString()
 *  ponían las ventas de después de las 6 p. m. en el día siguiente. */
export function hnYmd(d: Date): string {
  const { year, month, day } = Object.fromEntries(cashCalendar.formatToParts(d).map(({ type, value }) => [type, value]));
  return `${year}-${month}-${day}`;
}

function currentDayStart(): Date {
  const { year, month, day, timeZoneName } = Object.fromEntries(
    cashCalendar.formatToParts(new Date()).map(({ type, value }) => [type, value]),
  );
  return new Date(`${year}-${month}-${day}T00:00:00${timeZoneName.slice(3)}`);
}

async function requireOpenCashSession(
  db: Prisma.TransactionClient,
  orgId: string,
  userId: string,
  requestedSessionId?: string | null,
  allowAnyOpenForAdmin = false,
) {
  // La caja sigue abierta hasta que el cajero la cierra, aunque pase la medianoche: antes se
  // cerraba sola al cambiar el día y un negocio que trabaja de noche perdía su turno.
  const dayScope = { closedAt: null };
  // Sin selector explicito, el admin cobra en SU caja si la tiene abierta.
  // Antes tomaba la primera caja abierta de la empresa: sus ventas caian en la
  // caja del cajero y el cierre del cajero no cuadraba.
  if (allowAnyOpenForAdmin && !requestedSessionId) {
    const own = await db.cashSession.findFirst({ where: { organizationId: orgId, userId, ...dayScope } });
    if (own) return own;
  }
  const session = await db.cashSession.findFirst({
    // El administrador puede registrar movimientos en cualquier caja vigente
    // de la empresa. Si la UI todavía no alcanzó a enviar el selector, usamos
    // la primera caja abierta del día en vez de bloquear la venta.
    where: allowAnyOpenForAdmin
      ? {
          organizationId: orgId,
          ...dayScope,
          ...(requestedSessionId ? { id: requestedSessionId } : {}),
        }
      : { organizationId: orgId, userId, ...dayScope },
  });
  if (!session) throw new Error("CASH_SESSION_REQUIRED");
  return session;
}

function isAdminJwt(jwt: JwtPayload) {
  return jwt.role === "admin";
}

async function requireSaleCashSession(tx: Prisma.TransactionClient, jwt: JwtPayload, requestedId?: string | null) {
  const own = await requireOpenCashSession(tx, jwt.orgId, jwt.sub);
  if (!requestedId || requestedId === own.id) return own;
  if (!isAdminJwt(jwt)) throw new Error("CASH_SESSION_REQUIRED");
  return requireOpenCashSession(tx, jwt.orgId, jwt.sub, requestedId, true);
}

/** Numero >= 0 opcional: undefined = no viene; null = borrar; otro = validar. */
function optionalNonNegative(raw: unknown, field: string): number | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null || raw === "") return null;
  const n = Number(raw);
  if (typeof raw === "boolean" || !Number.isFinite(n) || n < 0) throw new HttpInputError(`${field} debe ser un número mayor o igual a cero`);
  return n;
}

/** Fecha opcional enviada por el cliente: invalida → 400 (antes llegaba a Prisma como Invalid Date y daba 500). */
function optionalDate(raw: unknown, field: string): Date | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null || raw === "") return null;
  const d = new Date(String(raw));
  if (Number.isNaN(d.getTime())) throw new HttpInputError(`${field}: fecha inválida`);
  return d;
}

/** Texto recortado o "" si no es string (un `name: 5` ya no revienta con `.trim is not a function`). */
function strOrEmpty(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

class HttpInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "HttpInputError";
  }
}

/** Permiso efectivo leido de la BD (no del token, que puede tener permisos viejos). */
async function jwtUserHasPermission(jwt: JwtPayload, key: PermissionKey): Promise<boolean> {
  const row = await prisma.user.findFirst({
    where: { id: jwt.sub, organizationId: jwt.orgId },
    select: { role: true, permissionsJson: true },
  });
  return !!row && userHasPermission(row.role, row.permissionsJson, key);
}

function saleDateErrorResponse(c: { json: (b: unknown, s: 400) => Response }, e: unknown): Response {
  const msg = e instanceof Error ? e.message : "";
  if (msg === "SALE_DATE_FUTURE") return c.json({ error: "La fecha de la venta no puede estar en el futuro" }, 400);
  if (msg === "SALE_DATE_TOO_OLD") {
    return c.json({ error: "Solo un administrador puede registrar ventas con más de 7 días de antigüedad" }, 400);
  }
  throw e;
}

api.post("/sales", async (c) => {
  const jwt = c.get("jwt");
  const body = await c.req.json<{
    customerId?: string | null;
    terms?: string;
    notes?: string;
    sellerName?: string;
    priceTier?: number;
    paid?: number;
    /** Número de la transferencia (obligatorio si terms es TRANSFERENCIA). */
    paymentReference?: string;
    /** Efectivo que entregó el cliente, para imprimir EFECTIVO y CAMBIO. */
    amountTendered?: number;
    /** Venta exonerada de ISV (SAR Honduras). */
    taxExempt?: boolean;
    exemptOrderNumber?: string | null;
    exemptConstancyNumber?: string | null;
    exemptSagNumber?: string | null;
    /** ISO 8601; si se omite se usa la fecha/hora del servidor. */
    saleDate?: string;
    /** Clave de idempotencia para ventas reenviadas tras estar offline. */
    clientRef?: string;
    cashSessionId?: string | null;
    /** Clave de un administrador que autoriza precio o descuento especial sin cerrar sesión. */
    adminPassword?: string;
    lines: { productId: string; qty: number; unitPrice?: number; discountPercent?: number }[];
  }>();
  if (!Array.isArray(body.lines) || !body.lines.length) return c.json({ error: "Agregue líneas" }, 400);
  if (body.lines.some((line) => !Number.isFinite(Number(line.qty)) || Number(line.qty) <= 0)) {
    return c.json({ error: "Todas las líneas deben tener una cantidad mayor que cero" }, 400);
  }

  const saleInclude = {
    lines: { include: { product: true } },
    customer: true,
    user: { select: { id: true, displayName: true, username: true } },
  } as const;
  const clientRef = typeof body.clientRef === "string" && body.clientRef.trim() ? body.clientRef.trim() : null;
  if (clientRef) {
    const existing = await prisma.sale.findFirst({
      where: { clientRef, organizationId: jwt.orgId },
      include: saleInclude,
    });
    if (existing) return c.json(existing, 201); // idempotente: ya se proceso este reenvio
  }

  const terms = normalizeSaleTerms(body.terms ?? "CONTADO");
  const priceTier = Math.min(4, Math.max(1, body.priceTier ?? 1));
  const taxExempt = Boolean(body.taxExempt);
  const exemptOrderNumber = taxExempt ? strOrEmpty(body.exemptOrderNumber).slice(0, 80) || null : null;
  const exemptConstancyNumber = taxExempt ? strOrEmpty(body.exemptConstancyNumber).slice(0, 80) || null : null;
  const exemptSagNumber = taxExempt ? strOrEmpty(body.exemptSagNumber).slice(0, 80) || null : null;
  if (taxExempt && !exemptOrderNumber && !exemptConstancyNumber) {
    return c.json(
      { error: "En una venta exonerada indique al menos el N° de Orden de Compra Exenta o Constancia de Registro Exonerado." },
      400,
    );
  }
  /** Apartarse del precio de catalogo o aplicar descuento exige `sales.price_override`; admin siempre puede. */
  let canOverride = await jwtUserHasPermission(jwt, PERMISSION_KEYS.SALES_PRICE_OVERRIDE);
  // Sin permiso propio, un administrador puede autorizarlo escribiendo su clave en la caja.
  let priceApprovedBy: { id: string; name: string } | null = null;
  if (!canOverride && typeof body.adminPassword === "string" && body.adminPassword) {
    priceApprovedBy = await adminApprover(jwt, body.adminPassword);
    if (!priceApprovedBy) return c.json({ error: "La clave de administrador no es correcta.", code: "ADMIN_PASSWORD_INVALID" }, 403);
    canOverride = true;
  }
  const sellerName = normalizeSellerName(body.sellerName) || null;
  let saleDateResolved: Date;
  try {
    saleDateResolved = resolveSaleDate(parseClientSaleDate(body.saleDate), isAdminJwt(jwt));
  } catch (e) {
    return saleDateErrorResponse(c, e);
  }
  const bodyCustomerId = typeof body.customerId === "string" && body.customerId.trim() ? body.customerId.trim() : null;
  if (bodyCustomerId && !(await prisma.customer.findFirst({ where: { id: bodyCustomerId, organizationId: jwt.orgId }, select: { id: true } }))) {
    return c.json({ error: "Cliente no encontrado" }, 400);
  }
  const localContext = await ensureDefaultBranchDevice(jwt.orgId);
  const stPos = await prisma.organizationSettings.findUnique({ where: { organizationId: jwt.orgId } });
  const genPos = JSON.parse(stPos?.generalJson || "{}") as Record<string, unknown>;
  const posBeh = genPos.posBehavior as Record<string, unknown> | undefined;
  const allowOversell = posBeh?.warnOutOfStock === true;
  if (posBeh?.requireSeller === true && !sellerName) {
    return c.json({ error: "Elija el vendedor que atendió la venta.", code: "SELLER_REQUIRED" }, 400);
  }
  const allowedSaleTerms = resolveAllowedSaleTerms(posBeh);
  const creditRequiresCustomer = posBeh?.creditRequiresCustomer !== false;
  const creditRequiresInitialPayment = posBeh?.creditRequiresInitialPayment === true;
  if (!allowedSaleTerms.includes(terms)) {
    return c.json({ error: "Este tipo de venta no está permitido en configuración" }, 400);
  }
  if (terms === "TRANSFERENCIA" && !String(body.paymentReference ?? "").trim()) {
    return c.json({ error: "Escriba el número de la transferencia.", code: "PAYMENT_REFERENCE_REQUIRED" }, 400);
  }

  if (isCreditSaleTerm(terms)) {
    const cid = typeof body.customerId === "string" ? body.customerId.trim() : "";
    if (creditRequiresCustomer && !cid) {
      return c.json({ error: "Las ventas a crédito requieren un cliente registrado" }, 400);
    }
    const cust = cid ? await prisma.customer.findFirst({
      where: { id: cid, organizationId: jwt.orgId },
    }) : null;
    if (creditRequiresCustomer && !cust) return c.json({ error: "Cliente no encontrado" }, 400);
    if (creditRequiresCustomer && cust && /consumidor\s*final/i.test(cust.name)) {
      return c.json({ error: "Para vender a crédito elija el cliente que va a pagar, no Consumidor final" }, 400);
    }
    if (creditRequiresInitialPayment && !(Number(body.paid) > 0)) {
      return c.json({ error: "Esta empresa exige un abono inicial para las ventas a plazo" }, 400);
    }
  }

  try {
  const result = await prisma.$transaction(async (tx) => {
    let subtotal = 0;
    let tax = 0;
    const saleLines: { productId: string; qty: number; unitPrice: number; unitCost: number; discountPercent: number; taxPercent: number; lineTotal: number }[] = [];

    const normalizedLines = body.lines.map((line) => ({ ...line, qty: Number(line.qty) }));
    if (normalizedLines.some((line) => !Number.isFinite(line.qty) || line.qty <= 0)) throw new Error("INVALID_QTY");
    const lockedProducts = await lockAndAssertSaleStock(tx, jwt.orgId, normalizedLines, allowOversell);

    for (const line of normalizedLines) {
      const product = lockedProducts.get(line.productId);
      if (!product) throw new Error("PRODUCT_NOT_FOUND");
      // La búsqueda ya ocultaba los desactivados, pero un borrador o preventa guardados los vendía igual.
      if (product.active === false) throw new Error("PRODUCT_INACTIVE");
      const { unitPrice, discountPercent } = authorizedLinePrice({
        product,
        qty: line.qty,
        priceTier,
        requestedUnitPrice: line.unitPrice,
        requestedDiscountPercent: line.discountPercent,
        canOverride,
      });
      assertValidUnitPrice(unitPrice);
      const grossLine = unitPrice * line.qty * (1 - discountPercent / 100);
      let effectiveUnitPrice = unitPrice;
      let taxPercent = product.taxPercent;
      let lineTotal = grossLine;
      if (taxExempt) {
        const stripped = splitTaxIncluded(grossLine, product.taxPercent);
        lineTotal = Math.round(stripped.net * 100) / 100;
        effectiveUnitPrice =
          product.taxPercent > 0 ? Math.round((unitPrice / (1 + product.taxPercent / 100)) * 10000) / 10000 : unitPrice;
        taxPercent = 0;
        subtotal += lineTotal;
      } else {
        const split = splitTaxIncluded(grossLine, taxPercent);
        subtotal += split.net;
        tax += split.tax;
      }
      saleLines.push({
        productId: product.id,
        qty: line.qty,
        unitPrice: effectiveUnitPrice,
        unitCost: Number(product.cost) || 0,
        discountPercent,
        taxPercent,
        lineTotal,
      });
    }

    const total = subtotal + tax;
    const paid = resolveSalePaid(total, terms, body.paid);
    if (isCreditSaleTerm(terms) && bodyCustomerId && !isAdminJwt(jwt) && !priceApprovedBy) {
      const custLimit = await tx.customer.findFirst({
        where: { id: bodyCustomerId, organizationId: jwt.orgId },
        select: { creditLimit: true, name: true },
      });
      if (custLimit && custLimit.creditLimit > 0) {
        const openSales = await tx.sale.findMany({
          where: { organizationId: jwt.orgId, customerId: bodyCustomerId },
          select: { terms: true, total: true, paid: true, receivableSurcharges: { select: { amount: true } } },
        });
        let currentBalance = 0;
        for (const os of openSales) {
          if (!isCreditSaleTerm(os.terms)) continue;
          const sur = os.receivableSurcharges.reduce((a, x) => a + x.amount, 0);
          currentBalance += Math.max(0, os.total + sur - os.paid);
        }
        const projected = currentBalance + Math.max(0, total - paid);
        if (projected > custLimit.creditLimit + 0.009) {
          throw new HttpInputError(
            `El cliente ${custLimit.name} excede su límite de crédito (${custLimit.creditLimit.toFixed(2)}). Saldo proyectado: ${projected.toFixed(2)}.`,
          );
        }
      }
    }
    const payment = resolveSalePayment(terms, total, body);
    const { id: cashSessionId } = await requireSaleCashSession(tx, jwt, body.cashSessionId);

    const stSet = await tx.organizationSettings.findUnique({ where: { organizationId: jwt.orgId } });
    assertSarRangeValidUntil(JSON.parse(stSet?.invoiceJson || "{}") as Record<string, unknown>, saleDateResolved);
    const invoiceNumber = await allocateSaleInvoiceNumber(tx, jwt.orgId, localContext);

    const sale = await tx.sale.create({
      data: {
        organizationId: jwt.orgId,
        branchId: localContext.branch.id,
        deviceId: localContext.device.id,
        originDeviceId: localContext.device.id,
        userId: jwt.sub,
        customerId: bodyCustomerId,
        invoiceNumber,
        terms,
        notes: body.notes,
        sellerName,
        priceTier,
        subtotal,
        tax,
        total,
        paid,
        ...payment,
        taxExempt,
        exemptOrderNumber,
        exemptConstancyNumber,
        exemptSagNumber,
        cashSessionId,
        saleDate: saleDateResolved,
        dueDate: saleDueDate(terms, saleDateResolved),
        clientRef,
        syncStatus: "PENDING",
        lines: { create: saleLines },
      },
      include: saleInclude,
    });

    for (const line of saleLines) {
      const prod = await tx.product.findUnique({ where: { id: line.productId } });
      if (prod?.productType === "SERVICIO") continue;
      if (prod?.productType === "KIT") {
        await decrementStockForKitSale(tx, jwt.orgId, prod.id, line.qty);
        continue;
      }
      await adjustProductStock(tx, jwt.orgId, line.productId, -line.qty);
    }

    await tx.syncEvent.create({
      data: {
        organizationId: jwt.orgId,
        branchId: localContext.branch.id,
        deviceId: localContext.device.id,
        originDeviceId: localContext.device.id,
        entityType: "Sale",
        entityId: sale.id,
        action: "CREATE",
        syncStatus: "PENDING",
        payloadJson: JSON.stringify({ id: sale.id, invoiceNumber }),
      },
    });

    return sale;
  });

  if (priceApprovedBy) {
    await writeAudit(jwt.orgId, priceApprovedBy.id, {
      action: "Autorizó precio especial",
      entityType: "venta",
      entityId: result.id,
      summary: `${priceApprovedBy.name} autorizó con su clave un precio o descuento especial en la venta ${result.invoiceNumber ?? result.id}`,
    });
  }
  return c.json(result, 201);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (msg === "PRODUCT_NOT_FOUND") return c.json({ error: "Producto no encontrado" }, 400);
    if (msg === "PRODUCT_INACTIVE") {
      return c.json({ error: "Un producto está desactivado. Actívelo en Productos o quítelo de la venta.", code: "PRODUCT_INACTIVE" }, 400);
    }
    if (msg === "INVALID_QTY") return c.json({ error: "Todas las líneas deben tener una cantidad mayor que cero" }, 400);
    if (msg === "PRICE_OVERRIDE_FORBIDDEN")
      return c.json({ error: "No tiene permiso para vender a un precio distinto del catalogo ni aplicar descuentos." }, 403);
    if (msg === "INSUFFICIENT_STOCK") return c.json({ error: "Stock insuficiente" }, 400);
    if (msg === "CASH_SESSION_REQUIRED") return c.json({ error: "Abra su caja del día antes de registrar la venta.", code: "CASH_SESSION_REQUIRED" }, 400);
    if (msg === "KIT_EMPTY") return c.json({ error: "El kit no tiene componentes configurados" }, 400);
    if (msg === "KIT_BAD_COMPONENT") return c.json({ error: "Error en componentes del kit" }, 400);
    if (msg === "INSUMO_NOT_SALEABLE") return c.json({ error: "Los insumos no se venden en POS" }, 400);
    if (msg === "INVALID_PRICE") return c.json({ error: "El precio de cada línea debe ser un número mayor o igual a cero" }, 400);
    if (msg === "SAR_RANGE_EXHAUSTED") {
      return c.json({ error: "Rango de facturación SAR agotado; actualice configuración" }, 400);
    }
    if (msg === "SAR_AUTH_EXPIRED") {
      return c.json(
        { error: "Fecha de venta posterior al límite de autorización SAR; revise configuración o la fecha del documento" },
        400
      );
    }
    // Idempotencia ante carrera: dos reenvíos casi simultáneos chocan en clientRef único → devolver la ya creada.
    if (clientRef && typeof e === "object" && e !== null && (e as { code?: string }).code === "P2002") {
      const existing = await prisma.sale.findFirst({
        where: { clientRef, organizationId: jwt.orgId },
        include: saleInclude,
      });
      if (existing) return c.json(existing, 201);
    }
    throw e;
  }
});

/** Devuelve el administrador activo dueño de esa clave, o null. Sirve para autorizar sin cerrar sesión. */
/**
 * Administrador cuya clave se escribió, o null. Cada usuario tiene un tope de intentos fallidos
 * (el mismo del login): sin él, una sesión de cajero podía probar claves de administrador sin fin.
 */
async function adminApprover(jwt: { orgId: string; sub: string }, password: unknown): Promise<{ id: string; name: string } | null> {
  if (typeof password !== "string" || !password) return null;
  const attemptsKey = `adminpw:${jwt.orgId}:${jwt.sub}`;
  if (await isLoginKeyBlocked(attemptsKey)) {
    throw new HTTPException(429, {
      res: Response.json({ error: "Demasiadas claves de administrador incorrectas. Espere unos 15 minutos." }, { status: 429 }),
    });
  }
  const admins = await prisma.user.findMany({
    where: { organizationId: jwt.orgId, role: "admin", active: true },
    select: { id: true, displayName: true, username: true, passwordHash: true },
  });
  for (const admin of admins) {
    if (await verifyPassword(password, admin.passwordHash)) {
      await clearLoginKeyFailures(attemptsKey);
      return { id: admin.id, name: admin.displayName || admin.username };
    }
  }
  await registerLoginKeyFailure(attemptsKey);
  return null;
}

// --- Vendedores (caja compartida: quién atendió cada venta) --------------------

async function loadSellerList(orgId: string) {
  const st = await prisma.organizationSettings.findUnique({ where: { organizationId: orgId }, select: { generalJson: true } });
  return { generalJson: st?.generalJson ?? "{}", list: readSellers(st?.generalJson) };
}

async function saveSellerList(orgId: string, generalJson: string, list: Seller[]) {
  const next = writeSellers(generalJson, list);
  await prisma.organizationSettings.upsert({
    where: { organizationId: orgId },
    create: { organizationId: orgId, generalJson: next },
    update: { generalJson: next },
  });
}

/** Cambiar la lista: administrador, o cualquier usuario que escriba la clave de un administrador. */
async function sellerEditor(jwt: JwtPayload, adminPassword: unknown): Promise<{ ok: true; authorizedBy: string | null } | { ok: false }> {
  if (jwt.role === "admin") return { ok: true, authorizedBy: null };
  const approver = await adminApprover(jwt, adminPassword);
  return approver ? { ok: true, authorizedBy: approver.name } : { ok: false };
}

const sellerDenied = { error: "Pida al administrador que escriba su clave para cambiar los vendedores.", code: "ADMIN_PASSWORD_REQUIRED" };

type SellerBody = { name?: string; adminPassword?: string };

api.get("/sellers", async (c) => {
  const { list } = await loadSellerList(c.get("jwt").orgId);
  return c.json({ sellers: activeSellers(list) });
});

api.post("/sellers", async (c) => {
  const jwt = c.get("jwt");
  const body = await c.req.json<SellerBody>().catch((): SellerBody => ({}));
  const editor = await sellerEditor(jwt, body.adminPassword);
  if (!editor.ok) return c.json(sellerDenied, 403);
  try {
    const { generalJson, list } = await loadSellerList(jwt.orgId);
    const r = addSeller(list, body.name, randomUUID());
    await saveSellerList(jwt.orgId, generalJson, r.list);
    return c.json({ seller: r.seller, sellers: activeSellers(r.list), authorizedBy: editor.authorizedBy }, 201);
  } catch (e) {
    if (e instanceof SellerError) return c.json({ error: e.message }, 400);
    throw e;
  }
});

api.patch("/sellers/:id", async (c) => {
  const jwt = c.get("jwt");
  const body = await c.req.json<SellerBody>().catch((): SellerBody => ({}));
  const editor = await sellerEditor(jwt, body.adminPassword);
  if (!editor.ok) return c.json(sellerDenied, 403);
  try {
    const { generalJson, list } = await loadSellerList(jwt.orgId);
    const r = renameSeller(list, c.req.param("id"), body.name);
    await saveSellerList(jwt.orgId, generalJson, r.list);
    // Las ventas pasadas pasan al nombre nuevo, para que el reporte no lo cuente como dos personas.
    if (r.oldName !== r.seller.name) {
      await prisma.sale.updateMany({ where: { organizationId: jwt.orgId, sellerName: r.oldName }, data: { sellerName: r.seller.name } });
    }
    return c.json({ seller: r.seller, oldName: r.oldName, sellers: activeSellers(r.list), authorizedBy: editor.authorizedBy });
  } catch (e) {
    if (e instanceof SellerError) return c.json({ error: e.message }, 400);
    throw e;
  }
});

api.delete("/sellers/:id", async (c) => {
  const jwt = c.get("jwt");
  const body = await c.req.json<SellerBody>().catch((): SellerBody => ({}));
  const editor = await sellerEditor(jwt, body.adminPassword);
  if (!editor.ok) return c.json(sellerDenied, 403);
  try {
    const { generalJson, list } = await loadSellerList(jwt.orgId);
    const r = removeSeller(list, c.req.param("id"));
    await saveSellerList(jwt.orgId, generalJson, r.list);
    return c.json({ seller: r.seller, sellers: activeSellers(r.list), authorizedBy: editor.authorizedBy });
  } catch (e) {
    if (e instanceof SellerError) return c.json({ error: e.message }, 400);
    throw e;
  }
});

/** Ventas por vendedor en el rango (días de Honduras): cantidad y total de cada uno. */
api.get("/reports/sales-by-seller", requirePermission(PERMISSION_KEYS.REPORTS_VIEW), async (c) => {
  const jwt = c.get("jwt");
  const from = c.req.query("from")?.trim();
  const to = c.req.query("to")?.trim();
  const where: Prisma.SaleWhereInput = { organizationId: jwt.orgId };
  if (from || to) where.saleDate = { ...(from ? { gte: hnDayStart(from) } : {}), ...(to ? { lte: hnDayEnd(to) } : {}) };
  const groups = await prisma.sale.groupBy({ by: ["sellerName", "status"], where, _count: { _all: true }, _sum: { total: true } });
  return c.json({
    rows: summarizeBySeller(
      groups.map((g) => ({
        sellerName: g.sellerName,
        // Una devolución resta del total del vendedor, pero no cuenta como venta.
        count: g.status === "DEVOLUCION" ? 0 : g._count._all,
        total: g._sum.total ?? 0,
      })),
    ),
  });
});

api.get("/sales", async (c) => {
  const jwt = c.get("jwt");
  const from = c.req.query("from")?.trim();
  const to = c.req.query("to")?.trim();
  const q = c.req.query("q")?.trim();
  const customerId = c.req.query("customerId")?.trim();
  const terms = c.req.query("terms")?.trim();
  const termsGroup = c.req.query("termsGroup")?.trim();
  /** Nombre exacto del vendedor, o "__none__" para las ventas sin vendedor. */
  const seller = c.req.query("seller")?.trim();

  const immediateTerms = IMMEDIATE_SALE_TERMS;

  const where: Prisma.SaleWhereInput = { organizationId: jwt.orgId };

  if (from || to) {
    where.saleDate = {};
    if (from) where.saleDate.gte = hnDayStart(from);
    if (to) {
      where.saleDate.lte = hnDayEnd(to);
    }
  }
  if (q) {
    const search = insContains(q);
    where.OR = [{ invoiceNumber: search }, { customer: { name: search } }, { customer: { taxId: search } }];
  }
  if (customerId) where.customerId = customerId;
  if (seller === "__none__") where.AND = [{ OR: [{ sellerName: null }, { sellerName: "" }] }];
  else if (seller) where.sellerName = seller;
  if (termsGroup === "credit") {
    // Incluye CREDITO, plazos fijos y cualquier "N DIAS" (no es contado/tarjeta/efectivo).
    where.NOT = { terms: { in: [...immediateTerms] } };
  } else if (termsGroup === "cash" || termsGroup === "immediate") {
    where.terms = { in: [...immediateTerms] };
  } else if (terms) {
    where.terms = terms;
  }

  const paginated = wantsPaginated((name) => c.req.query(name));
  if (paginated) {
    const page = parsePageParams((name) => c.req.query(name), 50);
    const [items, total] = await Promise.all([
      prisma.sale.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: page.skip,
        take: page.take,
        include: {
          customer: true,
          user: { select: { id: true, displayName: true, username: true } },
          lines: { include: { product: true } },
        },
      }),
      prisma.sale.count({ where }),
    ]);
    return c.json({
      items,
      total,
      page: page.page,
      pageSize: page.pageSize,
      filters: {
        from: from ?? "",
        to: to ?? "",
        q: q ?? "",
        customerId: customerId ?? "",
        terms: terms ?? "",
        termsGroup: termsGroup ?? "",
      },
    });
  }

  const sales = await prisma.sale.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: 500,
    include: {
      customer: true,
      user: { select: { id: true, displayName: true, username: true } },
      lines: { include: { product: true } },
    },
  });
  return c.json(sales);
});

/**
 * Bitacora de ventas eliminadas. Va declarada ANTES de `/sales/:id`, porque
 * Hono resuelve en orden de registro y el parametro se comeria "eliminadas".
 * Pasar `deletedAt` explicito desactiva el filtro de lib/prisma.ts.
 */
api.get("/sales/eliminadas", requireAdmin, async (c) => {
  const jwt = c.get("jwt");
  const sales = await prisma.sale.findMany({
    where: { organizationId: jwt.orgId, deletedAt: { not: null } },
    select: {
      id: true,
      invoiceNumber: true,
      total: true,
      terms: true,
      saleDate: true,
      deletedAt: true,
      deletedReason: true,
      customer: { select: { name: true } },
      user: { select: { displayName: true, username: true } },
      deletedBy: { select: { displayName: true, username: true } },
      _count: { select: { lines: true } },
    },
    orderBy: { deletedAt: "desc" },
    take: 500,
  });
  return c.json(sales);
});

api.get("/sales/:id", async (c) => {
  const jwt = c.get("jwt");
  const s = await prisma.sale.findFirst({
    where: { id: c.req.param("id"), organizationId: jwt.orgId },
    include: {
      customer: true,
      user: { select: { id: true, displayName: true, username: true } },
      lines: { include: { product: true } },
    },
  });
  if (!s) return c.json({ error: "No encontrado" }, 404);
  // Lo ya devuelto, para mostrar cuánto queda por devolver de cada producto.
  const returns = await prisma.sale.findMany({
    where: { organizationId: jwt.orgId, returnOfSaleId: s.id },
    select: { id: true, total: true, saleDate: true, notes: true, lines: { select: { productId: true, qty: true } } },
    orderBy: { saleDate: "asc" },
  });
  const returnOf = s.returnOfSaleId
    ? await prisma.sale.findFirst({
        where: { id: s.returnOfSaleId, organizationId: jwt.orgId },
        select: { id: true, invoiceNumber: true },
      })
    : null;
  return c.json({ ...s, returns, returnOf });
});

api.patch("/sales/:id", requireAdmin, async (c) => {
  const jwt = c.get("jwt");
  const saleId = c.req.param("id");
  const body = await c.req.json<{
    customerId?: string | null;
    terms?: string;
    notes?: string;
    sellerName?: string | null;
    priceTier?: number;
    paid?: number;
    paymentReference?: string;
    amountTendered?: number;
    taxExempt?: boolean;
    exemptOrderNumber?: string | null;
    exemptConstancyNumber?: string | null;
    exemptSagNumber?: string | null;
    saleDate?: string;
    adminPassword?: string;
    lines: { productId: string; qty: number; unitPrice?: number; discountPercent?: number }[];
  }>();
  // Editar cambiaría lo que ya se devolvió (inventario y dinero); se revisa antes que el resto.
  const editTarget = await prisma.sale.findFirst({ where: { id: saleId, organizationId: jwt.orgId }, select: { status: true } });
  if (
    editTarget?.status === "DEVOLUCION" ||
    (await prisma.sale.count({ where: { organizationId: jwt.orgId, returnOfSaleId: saleId } })) > 0
  ) {
    return c.json({ error: "Una venta con devoluciones (o una devolución) no se puede editar." }, 400);
  }
  if (!Array.isArray(body.lines) || !body.lines.length) return c.json({ error: "Agregue líneas" }, 400);
  if (body.lines.some((line) => !Number.isFinite(Number(line.qty)) || Number(line.qty) <= 0)) {
    return c.json({ error: "Todas las líneas deben tener una cantidad mayor que cero" }, 400);
  }

  const terms = normalizeSaleTerms(body.terms ?? "CONTADO");
  const priceTier = Math.min(4, Math.max(1, body.priceTier ?? 1));
  let saleDatePatch: Date | null = parseClientSaleDate(body.saleDate);
  try {
    if (saleDatePatch) saleDatePatch = resolveSaleDate(saleDatePatch, true);
  } catch (e) {
    return saleDateErrorResponse(c, e);
  }
  const patchCustomerId = typeof body.customerId === "string" && body.customerId.trim() ? body.customerId.trim() : null;
  if (patchCustomerId && !(await prisma.customer.findFirst({ where: { id: patchCustomerId, organizationId: jwt.orgId }, select: { id: true } }))) {
    return c.json({ error: "Cliente no encontrado" }, 400);
  }
  const stPosPatch = await prisma.organizationSettings.findUnique({ where: { organizationId: jwt.orgId } });
  const genPosPatch = JSON.parse(stPosPatch?.generalJson || "{}") as Record<string, unknown>;
  const posBehPatch = genPosPatch.posBehavior as Record<string, unknown> | undefined;
  const allowedSaleTermsPatch = resolveAllowedSaleTerms(posBehPatch);
  const requireAdminPasswordForSaleChanges = posBehPatch?.requireAdminPasswordForSaleChanges !== false;
  if (requireAdminPasswordForSaleChanges) {
    if (!(await adminApprover(jwt, body.adminPassword))) return c.json({ error: "Se requiere la contraseña de un administrador para editar la factura" }, 403);
  }
  const creditRequiresCustomerPatch = posBehPatch?.creditRequiresCustomer !== false;
  const creditRequiresInitialPaymentPatch = posBehPatch?.creditRequiresInitialPayment === true;
  if (!allowedSaleTermsPatch.includes(terms)) {
    return c.json({ error: "Este tipo de venta no está permitido en configuración" }, 400);
  }
  const previousPayment = await prisma.sale.findFirst({
    where: { id: saleId, organizationId: jwt.orgId },
    select: { paymentReference: true, amountTendered: true },
  });
  const paymentInput = {
    paymentReference: body.paymentReference ?? previousPayment?.paymentReference ?? undefined,
    amountTendered: body.amountTendered ?? previousPayment?.amountTendered ?? undefined,
  };
  if (terms === "TRANSFERENCIA" && !String(paymentInput.paymentReference ?? "").trim()) {
    return c.json({ error: "Escriba el número de la transferencia.", code: "PAYMENT_REFERENCE_REQUIRED" }, 400);
  }

  if (isCreditSaleTerm(terms)) {
    const cid = typeof body.customerId === "string" ? body.customerId.trim() : "";
    if (creditRequiresCustomerPatch && !cid) {
      return c.json({ error: "Las ventas a crédito requieren un cliente registrado" }, 400);
    }
    const cust = cid ? await prisma.customer.findFirst({
      where: { id: cid, organizationId: jwt.orgId },
    }) : null;
    if (creditRequiresCustomerPatch && !cust) return c.json({ error: "Cliente no encontrado" }, 400);
    if (creditRequiresCustomerPatch && cust && /consumidor\s*final/i.test(cust.name)) {
      return c.json({ error: "Para vender a crédito elija el cliente que va a pagar, no Consumidor final" }, 400);
    }
    if (creditRequiresInitialPaymentPatch && !(Number(body.paid) > 0)) {
      return c.json({ error: "Esta empresa exige un abono inicial para las ventas a plazo" }, 400);
    }
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      await lockRows(tx, "Sale", [saleId]);
      const existing = await tx.sale.findFirst({
        where: { id: saleId, organizationId: jwt.orgId },
        include: { lines: true, receivableSurcharges: true },
      });
      if (!existing) throw new Error("SALE_NOT_FOUND");
      if (existing.receivableSurcharges.length > 0) throw new Error("SALE_HAS_SURCHARGES");
      // Productos viejos y nuevos bloqueados antes de devolver y volver a descontar.
      await lockRows(tx, "Product", [...existing.lines.map((l) => l.productId), ...body.lines.map((l) => l.productId)]);

      const stRetainSet = await tx.organizationSettings.findUnique({ where: { organizationId: jwt.orgId } });
      const genRetain = JSON.parse(stRetainSet?.generalJson || "{}") as Record<string, unknown>;
      const posRetain = genRetain.posBehavior as Record<string, unknown> | undefined;
      const retainInventoryOnSaleEdit = posRetain?.retainInventoryOnSaleEdit === true;
      const allowOversell = posRetain?.warnOutOfStock === true;

      if (!retainInventoryOnSaleEdit) {
        for (const oldLine of existing.lines) {
          await restoreStockForSaleLine(tx, jwt.orgId, { productId: oldLine.productId, qty: oldLine.qty });
        }
      }

      let subtotal = 0;
      let tax = 0;
      const saleLines: {
        productId: string;
        qty: number;
        unitPrice: number;
        unitCost: number;
        discountPercent: number;
        taxPercent: number;
        lineTotal: number;
      }[] = [];

      const patchLines = body.lines.map((line) => ({ ...line, qty: Number(line.qty) }));
      if (patchLines.some((line) => !Number.isFinite(line.qty) || line.qty <= 0)) throw new Error("INVALID_QTY");
      // Stock validado con la cantidad sumada por producto (despues de devolver las lineas viejas).
      const patchProducts = await lockAndAssertSaleStock(tx, jwt.orgId, patchLines, allowOversell || retainInventoryOnSaleEdit);
      const patchTaxExempt = body.taxExempt !== undefined ? Boolean(body.taxExempt) : existing.taxExempt;
      const patchExemptOrder = patchTaxExempt
        ? body.exemptOrderNumber !== undefined
          ? strOrEmpty(body.exemptOrderNumber).slice(0, 80) || null
          : existing.exemptOrderNumber
        : null;
      const patchExemptConstancy = patchTaxExempt
        ? body.exemptConstancyNumber !== undefined
          ? strOrEmpty(body.exemptConstancyNumber).slice(0, 80) || null
          : existing.exemptConstancyNumber
        : null;
      const patchExemptSag = patchTaxExempt
        ? body.exemptSagNumber !== undefined
          ? strOrEmpty(body.exemptSagNumber).slice(0, 80) || null
          : existing.exemptSagNumber
        : null;
      for (const line of patchLines) {
        const product = patchProducts.get(line.productId);
        if (!product) throw new Error("PRODUCT_NOT_FOUND");
        const unitPrice = line.unitPrice ?? resolveProductUnitPrice(product, line.qty, priceTier);
        assertValidUnitPrice(unitPrice);
        const discountPercent = Math.min(100, Math.max(0, Number(line.discountPercent ?? 0) || 0));
        const grossLine = unitPrice * line.qty * (1 - discountPercent / 100);
        let taxPercent = product.taxPercent;
        let lineTotal = grossLine;
        if (patchTaxExempt) {
          const stripped = splitTaxIncluded(grossLine, product.taxPercent);
          lineTotal = Math.round(stripped.net * 100) / 100;
          taxPercent = 0;
          subtotal += lineTotal;
        } else {
          const split = splitTaxIncluded(grossLine, taxPercent);
          subtotal += split.net;
          tax += split.tax;
        }
        saleLines.push({
          productId: product.id,
          qty: line.qty,
          unitPrice,
          unitCost: Number(product.cost) || 0,
          discountPercent,
          taxPercent,
          lineTotal,
        });
      }

      const total = subtotal + tax;
      const paidSeed = body.paid ?? existing.paid;
      const paid = resolveSalePaid(total, terms, paidSeed);
      const payment = resolveSalePayment(terms, total, paymentInput);
      // El cobro de una venta vive en una caja. Si esa caja ya se cerro, cambiar
      // lo cobrado reescribe un cierre ya contado; si no tenia caja (credito que
      // pasa a contado) el efectivo nuevo debe entrar en una caja abierta.
      let cashSessionPatch: string | undefined;
      if (Math.abs(paid - existing.paid) > 0.005) {
        if (existing.cashSessionId) {
          const sess = await tx.cashSession.findUnique({ where: { id: existing.cashSessionId }, select: { closedAt: true } });
          if (sess?.closedAt) throw new Error("CASH_SESSION_CLOSED");
        } else if (paid > existing.paid) {
          cashSessionPatch = (await requireOpenCashSession(tx, jwt.orgId, jwt.sub, undefined, isAdminJwt(jwt))).id;
        }
      }

      const stSetPatch = await tx.organizationSettings.findUnique({ where: { organizationId: jwt.orgId } });
      const invParsedPatch = JSON.parse(stSetPatch?.invoiceJson || "{}") as Record<string, unknown>;
      const finalSaleDate = saleDatePatch ?? existing.saleDate;
      assertSarRangeValidUntil(invParsedPatch, finalSaleDate);

      const sellerPatch =
        body.sellerName === undefined
          ? undefined
          : body.sellerName === null || body.sellerName === ""
            ? null
            : String(body.sellerName).trim().slice(0, 120) || null;

      await tx.saleLine.deleteMany({ where: { saleId: existing.id } });
      await tx.sale.update({
        where: { id: existing.id },
        data: {
          customerId: patchCustomerId,
          terms,
          notes: body.notes,
          ...(cashSessionPatch ? { cashSessionId: cashSessionPatch } : {}),
          ...(sellerPatch !== undefined ? { sellerName: sellerPatch } : {}),
          priceTier,
          subtotal,
          tax,
          total,
          paid,
          ...payment,
          taxExempt: patchTaxExempt,
          exemptOrderNumber: patchExemptOrder,
          exemptConstancyNumber: patchExemptConstancy,
          exemptSagNumber: patchExemptSag,
          ...(saleDatePatch ? { saleDate: saleDatePatch } : {}),
          dueDate: saleDueDate(terms, finalSaleDate),
          lines: { create: saleLines },
        },
      });

      if (!retainInventoryOnSaleEdit) {
        for (const line of saleLines) {
          const prod = await tx.product.findUnique({ where: { id: line.productId } });
          if (prod?.productType === "SERVICIO") continue;
          if (prod?.productType === "KIT") {
            await decrementStockForKitSale(tx, jwt.orgId, prod.id, line.qty);
            continue;
          }
          await adjustProductStock(tx, jwt.orgId, line.productId, -line.qty);
        }
      }

      return tx.sale.findUnique({
        where: { id: existing.id },
        include: {
          lines: { include: { product: true } },
          customer: true,
          user: { select: { id: true, displayName: true, username: true } },
        },
      });
    });

    return c.json(result);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (msg === "SALE_NOT_FOUND") return c.json({ error: "Venta no encontrada" }, 404);
    if (msg === "SALE_HAS_SURCHARGES") {
      return c.json({ error: "No se puede editar una venta con recargos en cuentas por cobrar" }, 400);
    }
    if (msg === "CASH_SESSION_CLOSED") {
      return c.json({ error: "La caja de esta venta ya fue cerrada: no se puede cambiar el monto cobrado." }, 400);
    }
    if (msg === "CASH_SESSION_REQUIRED") return c.json({ error: "Abra una caja para registrar el cobro." }, 400);
    if (msg === "INVALID_PRICE") return c.json({ error: "El precio de cada línea debe ser un número mayor o igual a cero" }, 400);
    if (msg === "PRODUCT_NOT_FOUND") return c.json({ error: "Producto no encontrado" }, 400);
    if (msg === "INVALID_QTY") return c.json({ error: "Todas las líneas deben tener una cantidad mayor que cero" }, 400);
    if (msg === "INSUFFICIENT_STOCK") return c.json({ error: "Stock insuficiente" }, 400);
    if (msg === "KIT_EMPTY") return c.json({ error: "El kit no tiene componentes configurados" }, 400);
    if (msg === "KIT_BAD_COMPONENT") return c.json({ error: "Error en componentes del kit" }, 400);
    if (msg === "INSUMO_NOT_SALEABLE") return c.json({ error: "Los insumos no se venden en POS" }, 400);
    if (msg === "SAR_AUTH_EXPIRED") {
      return c.json(
        { error: "Fecha de venta posterior al límite de autorización SAR; revise configuración o la fecha del documento" },
        400
      );
    }
    throw e;
  }
});

/**
 * Eliminar una venta NO la borra de la base: queda con `deletedAt`, quien la
 * elimino y el motivo, y la consulta la esconde de listados, reportes y caja
 * (ver lib/prisma.ts). El motivo es obligatorio: una bitacora que dice "se
 * elimino" sin decir por que no sirve para auditar nada.
 *
 * El inventario vuelve: si la venta no ocurrio, la mercancia no salio.
 */
api.delete("/sales/:id", requirePermission(PERMISSION_KEYS.SALES_DELETE), async (c) => {
  const jwt = c.get("jwt");
  const saleId = c.req.param("id");
  const body = await c.req.json<{ reason?: string; adminPassword?: string }>().catch(() => ({ reason: undefined, adminPassword: undefined }));
  const reason = (body.reason ?? "").trim();
  if (reason.length < 4) {
    return c.json({ error: "Indique el motivo de la eliminación (mínimo 4 caracteres)." }, 400);
  }
  if (!(await adminApprover(jwt, body.adminPassword))) {
    const error = body.adminPassword
      ? "Contraseña de administrador incorrecta."
      : "Se requiere la contraseña de un administrador para eliminar la venta.";
    return c.json({ error }, 403);
  }

  try {
    const resultado = await prisma.$transaction(async (tx) => {
      // Dos eliminaciones simultaneas devolvian el inventario dos veces.
      await lockRows(tx, "Sale", [saleId]);
      const venta = await tx.sale.findFirst({
        where: { id: saleId, organizationId: jwt.orgId },
        include: { lines: true, receivableSurcharges: true, _count: { select: { receivablePayments: true } } },
      });
      if (!venta) throw new Error("SALE_NOT_FOUND");
      // Una devolución no se borra (dejaría el dinero sin volver a sacar el inventario), y una
      // venta con devoluciones tampoco (devolvería otra vez lo ya devuelto al inventario).
      if (venta.status === "DEVOLUCION") throw new Error("RETURN_NOT_DELETABLE");
      if (await tx.sale.count({ where: { organizationId: jwt.orgId, returnOfSaleId: venta.id } })) throw new Error("SALE_HAS_RETURNS");
      const saleSettings = await tx.organizationSettings.findUnique({ where: { organizationId: jwt.orgId }, select: { generalJson: true } });
      const saleGeneral = JSON.parse(saleSettings?.generalJson || "{}") as Record<string, unknown>;
      const salePosBehavior = saleGeneral.posBehavior as Record<string, unknown> | undefined;
      if (salePosBehavior?.returnsRequireInvoice !== false && !venta.invoiceNumber) {
        throw new Error("RETURN_REQUIRES_INVOICE");
      }
      if (venta.receivableSurcharges.length > 0) throw new Error("SALE_HAS_SURCHARGES");
      // Antes se eliminaba igual: el abono quedaba sumando en la caja y el cliente
      // sin registro de que se le devolvió. Primero se anulan los abonos.
      if (venta._count.receivablePayments > 0) throw new Error("SALE_HAS_PAYMENTS");

      for (const linea of venta.lines) {
        await restoreStockForSaleLine(tx, jwt.orgId, { productId: linea.productId, qty: linea.qty });
      }

      return tx.sale.update({
        where: { id: venta.id },
        data: {
          deletedAt: new Date(),
          deletedById: jwt.sub,
          deletedReason: reason.slice(0, 300),
        },
        select: { id: true, invoiceNumber: true, total: true, deletedAt: true, deletedReason: true },
      });
    });
    return c.json({ ...resultado, inventarioDevuelto: true });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (msg === "SALE_NOT_FOUND") return c.json({ error: "Venta no encontrada" }, 404);
    if (msg === "RETURN_NOT_DELETABLE") return c.json({ error: "Una devolución no se puede eliminar." }, 400);
    if (msg === "SALE_HAS_RETURNS") return c.json({ error: "No se puede eliminar una venta que tiene devoluciones." }, 400);
    if (msg === "SALE_HAS_SURCHARGES") {
      return c.json(
        { error: "No se puede eliminar una venta con recargos en cuentas por cobrar. Quite los recargos primero." },
        400
      );
    }
    if (msg === "SALE_HAS_PAYMENTS") {
      return c.json(
        { error: "No se puede eliminar una venta que ya tiene abonos. Anule primero los abonos en Cuentas por cobrar." },
        400
      );
    }
    if (msg === "PRODUCT_NOT_FOUND") {
      return c.json({ error: "Un producto de la venta ya no existe; no se puede devolver su inventario." }, 400);
    }
    throw e;
  }
});

/**
 * Devolución parcial: el cliente devuelve parte de lo que compró. Se guarda como una venta en
 * negativo (status "DEVOLUCION") que apunta a la original: reportes, ganancias y cierre de caja
 * la restan solos. El inventario vuelve. El dinero sale como se cobró: efectivo de la caja abierta,
 * o tarjeta/transferencia fuera de la gaveta; a crédito, primero baja lo que el cliente debe.
 */
api.post("/sales/:id/returns", requirePermission(PERMISSION_KEYS.SALES_DELETE), async (c) => {
  const jwt = c.get("jwt");
  const saleId = c.req.param("id");
  const body = await c.req
    .json<{ lines?: { saleLineId: string; qty: number }[]; reason?: string; adminPassword?: string }>()
    .catch(() => ({}) as { lines?: undefined; reason?: undefined; adminPassword?: undefined });
  const reason = strOrEmpty(body.reason);
  if (reason.length < 4) return c.json({ error: "Indique el motivo de la devolución (mínimo 4 caracteres)." }, 400);
  if (!Array.isArray(body.lines)) return c.json({ error: "Indique qué productos se devuelven." }, 400);
  if (!(await adminApprover(jwt, body.adminPassword))) {
    const error = body.adminPassword
      ? "Contraseña de administrador incorrecta."
      : "Se requiere la contraseña de un administrador para registrar la devolución.";
    return c.json({ error }, 403);
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      // Dos devoluciones simultáneas de la misma venta podían pasar las dos el tope de cantidad.
      await lockRows(tx, "Sale", [saleId]);
      const venta = await tx.sale.findFirst({
        where: { id: saleId, organizationId: jwt.orgId },
        include: { lines: { include: { product: { select: { name: true } } } }, receivableSurcharges: true },
      });
      if (!venta) throw new Error("SALE_NOT_FOUND");
      if (venta.status === "DEVOLUCION") throw new ReturnError("Una devolución no se puede devolver otra vez.");
      const settings = await tx.organizationSettings.findUnique({ where: { organizationId: jwt.orgId }, select: { generalJson: true } });
      const posBehavior = (JSON.parse(settings?.generalJson || "{}") as Record<string, unknown>).posBehavior as
        | Record<string, unknown>
        | undefined;
      if (posBehavior?.returnsRequireInvoice !== false && !venta.invoiceNumber) throw new Error("RETURN_REQUIRES_INVOICE");

      const previous = await tx.saleLine.findMany({
        where: { sale: { organizationId: jwt.orgId, returnOfSaleId: venta.id } },
        select: { productId: true, qty: true },
      });
      const names = new Map(venta.lines.map((l) => [l.productId, l.product.name]));
      const plan = planSaleReturn(venta, previous, body.lines ?? [], (id) => names.get(id) ?? "producto");

      const session = await requireSaleCashSession(tx, jwt);
      const credit = isCreditSaleTerm(venta.terms);
      const balance = venta.total + venta.receivableSurcharges.reduce((a, x) => a + x.amount, 0) - venta.paid;
      const { creditApplied, cashRefund } = credit
        ? splitCreditRefund(plan.amount, balance)
        : { creditApplied: 0, cashRefund: plan.amount };
      const terms = normalizeSaleTerms(venta.terms);
      // Solo el efectivo sale de la gaveta: tarjeta y transferencia se devuelven por su medio.
      const drawerOut = credit || !["TARJETA", "TRANSFERENCIA", "DEPOSITO", "CHEQUE"].includes(terms) ? cashRefund : 0;
      if (drawerOut > 0) {
        const { efectivoCajaSugerido } = await buildCashDiaryForSession(jwt.orgId, session.userId, session, new Date(), tx);
        if (efectivoCajaSugerido + 0.005 < drawerOut) throw new Error("CASH_INSUFFICIENT");
      }

      const ref = venta.invoiceNumber ?? venta.id.slice(0, 8);
      const devolucion = await tx.sale.create({
        data: {
          organizationId: jwt.orgId,
          userId: jwt.sub,
          customerId: venta.customerId,
          branchId: venta.branchId,
          deviceId: venta.deviceId,
          sellerName: venta.sellerName,
          cashSessionId: session.id,
          terms: venta.terms,
          status: "DEVOLUCION",
          returnOfSaleId: venta.id,
          priceTier: venta.priceTier,
          taxExempt: venta.taxExempt,
          notes: `Devolución de ${ref}: ${reason.slice(0, 280)}`,
          subtotal: -plan.subtotal,
          tax: -plan.tax,
          discount: -plan.discount,
          total: -plan.amount,
          // Pagada por completo: no deja saldo pendiente en cuentas por cobrar.
          paid: -plan.amount,
          lines: { create: plan.lines },
        },
        include: { lines: true },
      });

      for (const l of plan.lines) {
        await restoreStockForSaleLine(tx, jwt.orgId, { productId: l.productId, qty: -l.qty });
      }
      if (creditApplied > 0) {
        await tx.sale.update({ where: { id: venta.id }, data: { paid: { increment: creditApplied } } });
        await tx.receivablePayment.create({
          data: {
            organizationId: jwt.orgId,
            saleId: venta.id,
            userId: jwt.sub,
            amount: creditApplied,
            paymentMethod: "DEVOLUCION",
            notes: `Productos devueltos (${reason.slice(0, 200)})`,
          },
        });
      }
      // A crédito el efectivo no pasa por la venta: sale como movimiento de caja.
      if (credit && cashRefund > 0) {
        await tx.cashMovement.create({
          data: {
            organizationId: jwt.orgId,
            sessionId: session.id,
            userId: jwt.sub,
            category: "DEVOLUCION",
            amount: cashRefund,
            note: `Devolución de ${ref}`,
          },
        });
      }
      return { devolucion, amount: plan.amount, creditApplied, cashRefund, refundMethod: credit ? "CREDITO" : terms };
    });
    return c.json(result, 201);
  } catch (e) {
    if (e instanceof ReturnError) return c.json({ error: e.message }, 400);
    const msg = e instanceof Error ? e.message : "";
    if (msg === "SALE_NOT_FOUND") return c.json({ error: "Venta no encontrada" }, 404);
    if (msg === "RETURN_REQUIRES_INVOICE") return c.json({ error: "La devolución requiere una factura con número de documento" }, 400);
    if (msg === "CASH_SESSION_REQUIRED") return c.json({ error: "Abra la caja para registrar la devolución." }, 400);
    if (msg === "CASH_INSUFFICIENT") return c.json({ error: "No hay suficiente efectivo en la caja para devolver ese monto." }, 400);
    if (msg === "PRODUCT_NOT_FOUND") return c.json({ error: "Un producto de la venta ya no existe; no se puede devolver al inventario." }, 400);
    throw e;
  }
});

api.get("/sales/:saleId/comprobante.pdf", async (c) => {
  const jwt = c.get("jwt");
  const saleId = c.req.param("saleId");
  const sale = await prisma.sale.findFirst({
    where: { id: saleId, organizationId: jwt.orgId },
    include: {
      customer: true,
      user: { select: { id: true, displayName: true, username: true } },
      lines: { include: { product: true } },
    },
  });
  if (!sale) return c.json({ error: "No encontrado" }, 404);
  const org = await prisma.organization.findUnique({ where: { id: jwt.orgId } });
  if (!org) return c.json({ error: "Organización no encontrada" }, 404);
  let settings = await prisma.organizationSettings.findUnique({ where: { organizationId: jwt.orgId } });
  if (!settings) {
    settings = await prisma.organizationSettings.create({ data: { organizationId: jwt.orgId } });
  }
  const invoice = JSON.parse(settings.invoiceJson || "{}") as Record<string, unknown>;
  const rawFormat = c.req.query("format")?.trim();
  const formatOverride =
    rawFormat === "letter" || rawFormat === "half_letter" || rawFormat === "preprinted"
      ? normalizeComprobantePaperFormat(rawFormat)
      : undefined;
  const returnOf = sale.returnOfSaleId
    ? await prisma.sale.findFirst({ where: { id: sale.returnOfSaleId, organizationId: jwt.orgId }, select: { invoiceNumber: true } })
    : null;
  const buf = await buildSaleComprobantePdf(org, { ...sale, returnOfInvoiceNumber: returnOf?.invoiceNumber ?? null }, invoice, formatOverride);
  const raw = (sale.status === "DEVOLUCION" ? `devolucion-${sale.id.slice(0, 8)}` : (sale.invoiceNumber ?? sale.id.slice(0, 8))).replace(/[^\w.\-]+/g, "_");
  const fname = `comprobante-${raw}.pdf`;
  c.header("Content-Type", "application/pdf");
  c.header("Content-Disposition", `attachment; filename="${fname}"`);
  return c.body(new Uint8Array(buf));
});

api.post("/purchases", requirePermission(PERMISSION_KEYS.PURCHASES_RECORD), async (c) => {
  const jwt = c.get("jwt");
  const body = await c.req.json<{
    supplierId?: string | null;
    reference?: string;
    terms?: string;
    status?: "RECIBIDA" | "SIN_RECIBIR";
    notes?: string;
    paid?: number;
    lines: { productId: string; qty: number; unitCost: number; taxPercent?: number }[];
  }>();
  if (!Array.isArray(body.lines) || !body.lines.length) return c.json({ error: "Agregue líneas" }, 400);
  // Antes una cantidad negativa bajaba el inventario y un costo invalido quedaba como costo del producto.
  for (const line of body.lines) {
    const qty = Number(line.qty);
    const unitCost = Number(line.unitCost);
    const taxPct = line.taxPercent === undefined || line.taxPercent === null ? 0 : Number(line.taxPercent);
    if (!Number.isFinite(qty) || qty <= 0) return c.json({ error: "Todas las líneas deben tener una cantidad mayor que cero" }, 400);
    if (!Number.isFinite(unitCost) || unitCost < 0) return c.json({ error: "El costo de cada línea debe ser mayor o igual a cero" }, 400);
    if (!Number.isFinite(taxPct) || taxPct < 0 || taxPct > 100) return c.json({ error: "Impuesto inválido" }, 400);
  }

  const terms = (body.terms ?? "CONTADO").toUpperCase();
  if (terms !== "CONTADO" && terms !== "CREDITO") return c.json({ error: "Términos de compra inválidos (CONTADO o CREDITO)" }, 400);
  const status: "RECIBIDA" | "SIN_RECIBIR" = body.status === "SIN_RECIBIR" ? "SIN_RECIBIR" : "RECIBIDA";
  if (body.paid !== undefined && body.paid !== null && (!Number.isFinite(Number(body.paid)) || Number(body.paid) < 0)) {
    return c.json({ error: "Monto pagado inválido" }, 400);
  }
  const purchaseSupplierId = typeof body.supplierId === "string" && body.supplierId.trim() ? body.supplierId.trim() : null;
  if (purchaseSupplierId && !(await prisma.supplier.findFirst({ where: { id: purchaseSupplierId, organizationId: jwt.orgId }, select: { id: true } }))) {
    return c.json({ error: "Proveedor no encontrado" }, 400);
  }

  try {
  const purchase = await prisma.$transaction(async (tx) => {
    let subtotal = 0;
    let tax = 0;
    const linesData: { productId: string; qty: number; unitCost: number; taxPercent: number; lineTotal: number }[] = [];

    for (const line of body.lines) {
      const product = await tx.product.findFirst({
        where: { id: line.productId, organizationId: jwt.orgId },
      });
      if (!product) throw new Error("PRODUCT_NOT_FOUND");
      if (product.productType === "KIT") throw new Error("KIT_NOT_PURCHASABLE");
      const unitCost = Number(line.unitCost);
      const taxPercent = line.taxPercent ?? product.taxPercent;
      line.qty = Number(line.qty);
      const base = unitCost * line.qty;
      const lineTax = base * (taxPercent / 100);
      const lineTotal = base + lineTax;
      subtotal += base;
      tax += lineTax;
      linesData.push({ productId: product.id, qty: line.qty, unitCost, taxPercent, lineTotal });
    }

    const total = subtotal + tax;
    let paid =
      status === "SIN_RECIBIR"
        ? 0
        : body.paid !== undefined && body.paid !== null
          ? Number(body.paid)
          : terms === "CONTADO"
            ? total
            : 0;
    if (paid > total) paid = total;
    if (status === "RECIBIDA" && terms === "CONTADO" && paid < total) paid = total;
    const session =
      status === "RECIBIDA" && paid > 0
        ? await requireOpenCashSession(tx, jwt.orgId, jwt.sub, undefined, isAdminJwt(jwt))
        : null;

    const p = await tx.purchase.create({
      data: {
        organizationId: jwt.orgId,
        userId: jwt.sub,
        supplierId: purchaseSupplierId,
        reference: body.reference?.trim() || null,
        terms,
        status,
        notes: body.notes?.trim() || null,
        subtotal,
        tax,
        total,
        paid,
        lines: { create: linesData },
      },
      include: { lines: { include: { product: true } }, supplier: true },
    });

    if (status === "RECIBIDA") {
      if (session) {
        await tx.cashMovement.create({
          data: {
            organizationId: jwt.orgId,
            sessionId: session.id,
            userId: jwt.sub,
            category: "GASTO",
            amount: paid,
            note: `Pago de compra ${p.reference || p.id}`,
          },
        });
      }

      for (const line of linesData) {
        await adjustProductStock(tx, jwt.orgId, line.productId, line.qty);
        await tx.product.update({
          where: { id: line.productId },
          data: { cost: line.unitCost },
        });
      }
    }

    return p;
  });

  return c.json(purchase, 201);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (msg === "PRODUCT_NOT_FOUND") return c.json({ error: "Producto no encontrado" }, 400);
    if (msg === "KIT_NOT_PURCHASABLE") {
      return c.json({ error: "Un combo (KIT) no se ingresa por compra; use los productos componentes." }, 400);
    }
    if (msg === "RETURN_REQUIRES_INVOICE") return c.json({ error: "La devolución requiere una factura con número de documento" }, 400);
    if (msg === "CASH_SESSION_REQUIRED") return c.json({ error: "Abra una caja antes de registrar compras pagadas." }, 400);
    throw e;
  }
});

api.get(
  "/purchases",
  requireAnyPermission(PERMISSION_KEYS.PURCHASES_RECORD, PERMISSION_KEYS.PURCHASES_VIEW),
  async (c) => {
    const jwt = c.get("jwt");
    return c.json(
      await prisma.purchase.findMany({
        where: { organizationId: jwt.orgId },
        orderBy: { createdAt: "desc" },
        take: 250,
        include: { supplier: true, lines: { include: { product: true } } },
      })
    );
  }
);

api.get(
  "/purchases/export.xlsx",
  requireAnyPermission(PERMISSION_KEYS.PURCHASES_RECORD, PERMISSION_KEYS.PURCHASES_VIEW),
  async (c) => {
    const jwt = c.get("jwt");
    const [purchases, org] = await Promise.all([
      prisma.purchase.findMany({
        where: { organizationId: jwt.orgId },
        orderBy: { purchaseDate: "desc" },
        take: 1000,
        include: { supplier: true },
      }),
      prisma.organization.findUnique({ where: { id: jwt.orgId } }),
    ]);
    const buf = await buildPurchasesExcelBuffer(
      { name: org?.name ?? "Empresa", currencySymbol: org?.currencySymbol },
      purchases,
    );
    return new Response(new Uint8Array(buf), {
      status: 200,
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="compras.xlsx"`,
        "Cache-Control": "no-store",
      },
    });
  }
);

api.get(
  "/purchases/:id/pdf",
  requireAnyPermission(PERMISSION_KEYS.PURCHASES_RECORD, PERMISSION_KEYS.PURCHASES_VIEW),
  async (c) => {
    const jwt = c.get("jwt");
    const id = c.req.param("id");
    const [purchase, org] = await Promise.all([
      prisma.purchase.findFirst({
        where: { id, organizationId: jwt.orgId },
        include: { supplier: true, lines: { include: { product: true } } },
      }),
      prisma.organization.findUnique({ where: { id: jwt.orgId } }),
    ]);
    if (!purchase) return c.json({ error: "Compra no encontrada" }, 404);
    const buf = await buildPurchasePdfBuffer(
      {
        name: org?.name ?? "Empresa",
        slogan: org?.slogan,
        taxId: org?.taxId,
        taxIdType: org?.taxIdType,
        phone: org?.phone,
        email: org?.email,
        address: org?.address,
        city: org?.city,
        currencySymbol: org?.currencySymbol,
        logoUrl: org?.logoUrl,
      },
      purchase,
    );
    const raw = (purchase.reference ?? purchase.id.slice(0, 8)).replace(/[^\w.\-]+/g, "_");
    return new Response(new Uint8Array(buf), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="compra-${raw}.pdf"`,
        "Cache-Control": "no-store",
      },
    });
  }
);

api.patch("/purchases/:id", requirePermission(PERMISSION_KEYS.PURCHASES_RECORD), async (c) => {
  const jwt = c.get("jwt");
  const id = c.req.param("id");
  const body = await c.req.json<{
    supplierId?: string | null;
    reference?: string | null;
    terms?: string;
    notes?: string | null;
    lines: { productId: string; qty: number; unitCost: number; taxPercent?: number }[];
  }>();
  if (!Array.isArray(body.lines) || !body.lines.length) return c.json({ error: "Agregue líneas" }, 400);
  const existing = await prisma.purchase.findFirst({ where: { id, organizationId: jwt.orgId } });
  if (!existing) return c.json({ error: "Compra no encontrada" }, 404);
  if (existing.status !== "SIN_RECIBIR") {
    return c.json({ error: "Solo se pueden editar compras en estado SIN RECIBIR." }, 400);
  }
  for (const line of body.lines) {
    if (!Number.isFinite(Number(line.qty)) || Number(line.qty) <= 0) return c.json({ error: "Cantidad inválida" }, 400);
    if (!Number.isFinite(Number(line.unitCost)) || Number(line.unitCost) < 0) return c.json({ error: "Costo inválido" }, 400);
  }
  const terms = (body.terms ?? existing.terms ?? "CONTADO").toUpperCase();
  if (terms !== "CONTADO" && terms !== "CREDITO") return c.json({ error: "Términos inválidos" }, 400);
  const supId = body.supplierId === undefined ? existing.supplierId : body.supplierId?.trim() || null;
  if (supId && !(await prisma.supplier.findFirst({ where: { id: supId, organizationId: jwt.orgId }, select: { id: true } }))) {
    return c.json({ error: "Proveedor no encontrado" }, 400);
  }

  try {
    const updated = await prisma.$transaction(async (tx) => {
      let subtotal = 0;
      let tax = 0;
      const linesData: { productId: string; qty: number; unitCost: number; taxPercent: number; lineTotal: number }[] = [];
      for (const line of body.lines) {
        const product = await tx.product.findFirst({ where: { id: line.productId, organizationId: jwt.orgId } });
        if (!product) throw new Error("PRODUCT_NOT_FOUND");
        if (product.productType === "KIT") throw new Error("KIT_NOT_PURCHASABLE");
        const qty = Number(line.qty);
        const unitCost = Number(line.unitCost);
        const taxPercent = line.taxPercent ?? product.taxPercent;
        const base = unitCost * qty;
        const lineTax = base * (taxPercent / 100);
        subtotal += base;
        tax += lineTax;
        linesData.push({ productId: product.id, qty, unitCost, taxPercent, lineTotal: base + lineTax });
      }
      await tx.purchaseLine.deleteMany({ where: { purchaseId: id } });
      return tx.purchase.update({
        where: { id },
        data: {
          supplierId: supId,
          reference: body.reference !== undefined ? body.reference?.trim() || null : existing.reference,
          terms,
          notes: body.notes !== undefined ? body.notes?.trim() || null : existing.notes,
          subtotal,
          tax,
          total: subtotal + tax,
          lines: { create: linesData },
        },
        include: { supplier: true, lines: { include: { product: true } } },
      });
    });
    return c.json(updated);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (msg === "PRODUCT_NOT_FOUND") return c.json({ error: "Producto no encontrado" }, 400);
    if (msg === "KIT_NOT_PURCHASABLE") return c.json({ error: "Un combo (KIT) no se ingresa por compra" }, 400);
    throw e;
  }
});

api.post("/purchases/:id/receive", requirePermission(PERMISSION_KEYS.PURCHASES_RECORD), async (c) => {
  const jwt = c.get("jwt");
  const id = c.req.param("id");
  const body = (await c.req.json().catch(() => ({}))) as { paid?: number; reference?: string; terms?: string };

  try {
    const received = await prisma.$transaction(async (tx) => {
      await lockRows(tx, "Purchase", [id]);
      const p = await tx.purchase.findFirst({
        where: { id, organizationId: jwt.orgId },
        include: { lines: true },
      });
      if (!p) throw new Error("PURCHASE_NOT_FOUND");
      if (p.status !== "SIN_RECIBIR") throw new Error("ALREADY_RECEIVED");

      const terms = (body.terms ?? p.terms ?? "CONTADO").toUpperCase();
      let paid =
        body.paid !== undefined && body.paid !== null && Number.isFinite(Number(body.paid))
          ? Math.max(0, Number(body.paid))
          : terms === "CONTADO"
            ? p.total
            : 0;
      if (paid > p.total) paid = p.total;
      if (terms === "CONTADO" && paid < p.total) paid = p.total;

      const session =
        paid > 0 ? await requireOpenCashSession(tx, jwt.orgId, jwt.sub, undefined, isAdminJwt(jwt)) : null;

      const updated = await tx.purchase.update({
        where: { id: p.id },
        data: {
          status: "RECIBIDA",
          terms,
          paid,
          reference: body.reference !== undefined ? body.reference.trim() || null : p.reference,
        },
        include: { supplier: true, lines: { include: { product: true } } },
      });

      if (session) {
        await tx.cashMovement.create({
          data: {
            organizationId: jwt.orgId,
            sessionId: session.id,
            userId: jwt.sub,
            category: "GASTO",
            amount: paid,
            note: `Pago de compra ${updated.reference || updated.id}`,
          },
        });
      }

      for (const line of p.lines) {
        await adjustProductStock(tx, jwt.orgId, line.productId, line.qty);
        await tx.product.update({
          where: { id: line.productId },
          data: { cost: line.unitCost },
        });
      }

      return updated;
    });
    return c.json(received);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (msg === "PURCHASE_NOT_FOUND") return c.json({ error: "Compra no encontrada" }, 404);
    if (msg === "ALREADY_RECEIVED") return c.json({ error: "Esta compra ya fue recibida." }, 400);
    if (msg === "CASH_SESSION_REQUIRED") return c.json({ error: "Abra una caja antes de finalizar compras pagadas." }, 400);
    throw e;
  }
});

api.post("/purchases/:id/duplicate", requirePermission(PERMISSION_KEYS.PURCHASES_RECORD), async (c) => {
  const jwt = c.get("jwt");
  const id = c.req.param("id");
  const src = await prisma.purchase.findFirst({
    where: { id, organizationId: jwt.orgId },
    include: { lines: true },
  });
  if (!src) return c.json({ error: "Compra no encontrada" }, 404);
  const dup = await prisma.purchase.create({
    data: {
      organizationId: jwt.orgId,
      userId: jwt.sub,
      supplierId: src.supplierId,
      reference: src.reference ? `${src.reference} (copia)` : null,
      terms: src.terms,
      status: "SIN_RECIBIR",
      notes: src.notes,
      subtotal: src.subtotal,
      tax: src.tax,
      total: src.total,
      paid: 0,
      lines: {
        create: src.lines.map((l) => ({
          productId: l.productId,
          qty: l.qty,
          unitCost: l.unitCost,
          taxPercent: l.taxPercent,
          lineTotal: l.lineTotal,
        })),
      },
    },
    include: { supplier: true, lines: { include: { product: true } } },
  });
  return c.json(dup, 201);
});

api.delete("/purchases/:id", requirePermission(PERMISSION_KEYS.PURCHASES_RECORD), async (c) => {
  const jwt = c.get("jwt");
  const id = c.req.param("id");
  try {
    await prisma.$transaction(async (tx) => {
      await lockRows(tx, "Purchase", [id]);
      const p = await tx.purchase.findFirst({
        where: { id, organizationId: jwt.orgId },
        include: { lines: true, payableSurcharges: { select: { id: true } } },
      });
      if (!p) throw new Error("PURCHASE_NOT_FOUND");
      if (p.status === "SIN_RECIBIR") {
        await tx.purchase.delete({ where: { id: p.id } });
        return;
      }
      if (!isAdminJwt(jwt)) throw new Error("ADMIN_REQUIRED");
      if (p.payableSurcharges.length > 0) throw new Error("HAS_SURCHARGES");
      for (const l of p.lines) {
        await adjustProductStock(tx, jwt.orgId, l.productId, -l.qty);
      }
      await tx.purchase.update({
        where: { id: p.id },
        data: { deletedAt: new Date() },
      });
    });
    return c.json({ ok: true });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (msg === "PURCHASE_NOT_FOUND") return c.json({ error: "Compra no encontrada" }, 404);
    if (msg === "ADMIN_REQUIRED") return c.json({ error: "Solo un administrador puede eliminar compras ya recibidas." }, 403);
    if (msg === "HAS_SURCHARGES") return c.json({ error: "No se puede eliminar una compra con recargos registrados." }, 400);
    throw e;
  }
});

api.post("/purchases/:id/update-prices", requirePermission(PERMISSION_KEYS.PRODUCTS_EDIT), async (c) => {
  const jwt = c.get("jwt");
  const id = c.req.param("id");
  const body = await c.req.json<{
    items: { productId: string; price: number; price2?: number | null; price3?: number | null; price4?: number | null }[];
  }>();
  const p = await prisma.purchase.findFirst({ where: { id, organizationId: jwt.orgId }, select: { id: true } });
  if (!p) return c.json({ error: "Compra no encontrada" }, 404);
  if (!Array.isArray(body.items) || body.items.length === 0) return c.json({ error: "Indique al menos un producto" }, 400);
  // Un precio negativo lanzaba INVALID_PRICE sin atrapar: respondía 500.
  const badPrice = (v: unknown, required: boolean) =>
    v === undefined || v === null ? required : !Number.isFinite(Number(v)) || Number(v) < 0;
  if (body.items.some((item) => badPrice(item.price, true) || badPrice(item.price2, false) || badPrice(item.price3, false) || badPrice(item.price4, false))) {
    return c.json({ error: "Los precios deben ser números mayores o iguales a cero." }, 400);
  }

  let updatedCount = 0;
  await prisma.$transaction(async (tx) => {
    for (const item of body.items) {
      const price = Number(item.price);
      if (!Number.isFinite(price) || price < 0) throw new Error("INVALID_PRICE");
      const opt = (v: number | null | undefined) => {
        if (v === undefined) return undefined;
        if (v === null) return null;
        const n = Number(v);
        if (!Number.isFinite(n) || n < 0) throw new Error("INVALID_PRICE");
        return n;
      };
      const r = await tx.product.updateMany({
        where: { id: item.productId, organizationId: jwt.orgId },
        data: {
          price,
          ...(item.price2 !== undefined ? { price2: opt(item.price2) } : {}),
          ...(item.price3 !== undefined ? { price3: opt(item.price3) } : {}),
          ...(item.price4 !== undefined ? { price4: opt(item.price4) } : {}),
        },
      });
      updatedCount += r.count;
    }
  });
  return c.json({ ok: true, updatedCount });
});

api.post("/cash-sessions/open", async (c) => {
  const jwt = c.get("jwt");
  const body = await c.req.json<{ openingCash?: number; rememberOpeningCash?: boolean }>()
    .catch((): { openingCash?: number; rememberOpeningCash?: boolean } => ({}));
  const { openingCash, rememberOpeningCash } = body ?? {};
  if (typeof openingCash !== "number" || !Number.isFinite(openingCash) || openingCash < 0 ||
      !Number.isSafeInteger(Math.round(openingCash * 100)) || Number(openingCash.toFixed(2)) !== openingCash) {
    return c.json({ error: "Indique el fondo inicial de caja con un máximo de dos decimales." }, 400);
  }
  if (rememberOpeningCash !== undefined && typeof rememberOpeningCash !== "boolean") {
    return c.json({ error: "La opción de recordar el fondo inicial no es válida." }, 400);
  }

  const result = await prisma.$transaction(async (tx) => {
    // Sin una caja todavía, la fila de usuario serializa las aperturas del mismo cajero.
    await lockRows(tx, "User", [jwt.sub]);
    // Una caja abierta (de hoy o de antes) se sigue usando hasta que el cajero la cierre.
    // Antes se cerraba sola al día siguiente dando por bueno el efectivo, sin contarlo.
    const open = await tx.cashSession.findFirst({
      where: { organizationId: jwt.orgId, userId: jwt.sub, closedAt: null },
      orderBy: { openedAt: "desc" },
    });
    if (open) return { session: open, created: false };
    const session = await tx.cashSession.create({
      data: { organizationId: jwt.orgId, userId: jwt.sub, openingCash },
    });
    if (rememberOpeningCash !== undefined) {
      await tx.user.update({
        where: { id: jwt.sub, organizationId: jwt.orgId },
        data: { rememberedOpeningCash: rememberOpeningCash ? openingCash : null },
      });
    }
    return { session, created: true };
  });
  return c.json(result.session, result.created ? 201 : 200);
});

api.get("/cash-sessions/opening-preference", async (c) => {
  const jwt = c.get("jwt");
  const user = await prisma.user.findFirst({
    where: { id: jwt.sub, organizationId: jwt.orgId },
    select: { rememberedOpeningCash: true },
  });
  return c.json({ rememberedOpeningCash: user?.rememberedOpeningCash ?? null });
});

// El administrador puede elegir en qué caja abierta registrar un cobro.
// Los demás usuarios solo reciben su propio turno.
api.get("/cash-sessions/open", async (c) => {
  const jwt = c.get("jwt");
  const sessions = await prisma.cashSession.findMany({
    where: {
      organizationId: jwt.orgId,
      closedAt: null,
      ...(isAdminJwt(jwt) ? {} : { userId: jwt.sub }),
    },
    include: { user: { select: { id: true, displayName: true, username: true } } },
    orderBy: { openedAt: "asc" },
  });
  return c.json(sessions);
});

api.get("/cash-sessions/current", async (c) => {
  const jwt = c.get("jwt");
  const session = await prisma.cashSession.findFirst({
    where: { organizationId: jwt.orgId, userId: jwt.sub, closedAt: null },
  });
  return c.json(session);
});

api.post("/cash-sessions/:id/close", async (c) => {
  const jwt = c.get("jwt");
  const id = c.req.param("id");
  const body = await c.req.json<{ closingCash?: number; notes?: string }>();
  const session = await prisma.cashSession.findFirst({
    where: { id, organizationId: jwt.orgId, userId: jwt.sub, closedAt: null },
  });
  if (!session) return c.json({ error: "Sesión no encontrada o ya cerrada" }, 404);
  if (typeof body.closingCash !== "number" || !Number.isFinite(body.closingCash) || body.closingCash < 0) {
    return c.json({ error: "Debe indicar el efectivo contado al cierre (mayor o igual a cero)" }, 400);
  }
  const closedAt = new Date();
  const diary = await buildCashDiaryForSession(jwt.orgId, jwt.sub, session, closedAt);
  const updated = await prisma.cashSession.update({
    where: { id },
    data: {
      closedAt,
      closingCash: body.closingCash,
      expectedCash: diary.efectivoCajaSugerido,
      notes: body.notes,
    },
  });
  return c.json({
    ...updated,
    cashDifference: updated.closingCash !== null && updated.expectedCash !== null ? updated.closingCash - updated.expectedCash : null,
  });
});

const emptyCashDiary = () => ({
  session: null as null,
  saleCount: 0,
  contadoTotal: 0,
  tarjetaTotal: 0,
  transferenciaTotal: 0,
  otrosNoEfectivoTotal: 0,
  efectivoVentasTotal: 0,
  creditoTotal: 0,
  creditoCobrado: 0,
  creditoPendiente: 0,
  ventasTotal: 0,
  gastosSesion: 0,
  movementNet: 0,
  movements: [] as {
    id: string;
    category: string;
    amount: number;
    hasVoucher: boolean;
    note: string | null;
    createdAt: Date;
  }[],
  efectivoCajaSugerido: 0,
  cashDifference: null as number | null,
  sales: [] as {
    id: string;
    total: number;
    paid: number;
    terms: string;
    saleDate: Date;
    invoiceNumber: string | null;
  }[],
});

const RECEIVABLE_PAYMENT_NOTE_PREFIX = "Abono CxC ";

function receivablePaymentNote(sale: { id: string; invoiceNumber: string | null }) {
  return RECEIVABLE_PAYMENT_NOTE_PREFIX + (sale.invoiceNumber ?? sale.id);
}

async function buildCashDiaryForSession(
  orgId: string,
  userId: string,
  session: {
    id: string;
    openedAt: Date;
    closedAt: Date | null;
    openingCash: number;
    closingCash: number | null;
    expectedCash?: number | null;
  },
  end: Date,
  db: Prisma.TransactionClient = prisma,
) {
  const sales = await db.sale.findMany({
    where: {
      organizationId: orgId,
      OR: [
        { cashSessionId: session.id },
        { cashSessionId: null, userId, saleDate: { gte: session.openedAt, lte: end } },
      ],
    },
    select: { id: true, total: true, paid: true, terms: true, saleDate: true, invoiceNumber: true, status: true },
    orderBy: { saleDate: "asc" },
  });

  let contadoTotal = 0;
  let tarjetaTotal = 0;
  let transferenciaTotal = 0;
  let otrosNoEfectivoTotal = 0;
  let efectivoVentasTotal = 0;
  let creditoTotal = 0;
  let creditoCobrado = 0;
  let cobradoEfectivoCredito = 0;

  // Sale.paid acumula los abonos posteriores. El diario registra cada uno
  // en la caja donde se recibió y conserva aquí únicamente el pago inicial.
  const creditSales = sales.filter((sale) => isCreditSaleTerm(sale.terms));
  const [subsequentPayments, nonCashRecPayments] =
    creditSales.length === 0
      ? [[], []]
      : await Promise.all([
          db.cashMovement.groupBy({
            by: ["note"],
            where: {
              organizationId: orgId,
              category: "PAGO_ABONO",
              note: { in: creditSales.map(receivablePaymentNote) },
            },
            _sum: { amount: true },
          }),
          db.receivablePayment.groupBy({
            by: ["saleId"],
            where: {
              organizationId: orgId,
              saleId: { in: creditSales.map((s) => s.id) },
              cashMovementId: null,
            },
            _sum: { amount: true },
          }),
        ]);
  const paidAfterSale = new Map(subsequentPayments.map((payment) => [payment.note, payment._sum.amount ?? 0]));
  const nonCashAfterSale = new Map(nonCashRecPayments.map((p) => [p.saleId, p._sum.amount ?? 0]));

  for (const s of sales) {
    if (isImmediateSaleTerm(s.terms)) {
      contadoTotal += s.total;
      const t = normalizeSaleTerms(s.terms);
      // Tarjeta y transferencia no entran a la gaveta: no suman al efectivo esperado del cierre.
      if (t === "TARJETA") tarjetaTotal += s.total;
      else if (t === "TRANSFERENCIA") transferenciaTotal += s.total;
      else if (t === "DEPOSITO" || t === "CHEQUE") otrosNoEfectivoTotal += s.total;
      else efectivoVentasTotal += s.total;
    } else if (isCreditSaleTerm(s.terms)) {
      creditoTotal += s.total;
      creditoCobrado += s.paid;
      const afterCash = paidAfterSale.get(receivablePaymentNote(s)) ?? 0;
      const afterNonCash = nonCashAfterSale.get(s.id) ?? 0;
      cobradoEfectivoCredito += Math.max(0, s.paid - afterCash - afterNonCash);
    } else {
      contadoTotal += s.total;
      efectivoVentasTotal += s.total;
    }
  }

  const ventasTotal = sales.reduce((acc, s) => acc + s.total, 0);

  const gastosAgg = await db.expense.aggregate({
    where: {
      organizationId: orgId,
      userId,
      paymentMethod: "EFECTIVO",
      fromCashMovement: false,
      expenseDate: { gte: session.openedAt, lte: end },
    },
    _sum: { amount: true },
  });
  const gastosSesion = gastosAgg._sum.amount ?? 0;

  const movements = await db.cashMovement.findMany({
    where: { sessionId: session.id },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      category: true,
      amount: true,
      hasVoucher: true,
      note: true,
      linkedExpenseId: true,
      linkedAdvanceId: true,
      createdAt: true,
    },
  });
  const movementNet = movements.reduce((acc, m) => acc + cashMovementDelta(m.category, m.amount), 0);

  const efectivoCajaSugerido =
    session.openingCash + efectivoVentasTotal + cobradoEfectivoCredito - gastosSesion + movementNet;

  return {
    session: {
      id: session.id,
      openedAt: session.openedAt,
      closedAt: session.closedAt,
      openingCash: session.openingCash,
      closingCash: session.closingCash,
      expectedCash: session.expectedCash ?? null,
    },
    // Las devoluciones restan en los montos, pero no cuentan como una venta más.
    saleCount: sales.filter((s) => s.status !== "DEVOLUCION").length,
    contadoTotal,
    tarjetaTotal,
    transferenciaTotal,
    otrosNoEfectivoTotal,
    efectivoVentasTotal,
    creditoTotal,
    creditoCobrado,
    creditoPendiente: creditoTotal - creditoCobrado,
    ventasTotal,
    gastosSesion,
    movementNet,
    movements,
    efectivoCajaSugerido,
    cashDifference:
      session.closingCash !== null
        ? session.closingCash - (session.expectedCash ?? efectivoCajaSugerido)
        : null,
    sales,
  };
}

api.get("/cash-sessions/current/diary", async (c) => {
  const jwt = c.get("jwt");
  const session = await prisma.cashSession.findFirst({
    where: { organizationId: jwt.orgId, userId: jwt.sub, closedAt: null },
  });
  if (!session) {
    return c.json(emptyCashDiary());
  }
  const payload = await buildCashDiaryForSession(jwt.orgId, jwt.sub, session, new Date());
  return c.json(payload);
});

api.get("/cash-sessions/:id/diary", async (c) => {
  const jwt = c.get("jwt");
  const id = c.req.param("id");
  const session = await prisma.cashSession.findFirst({
    where: { id, organizationId: jwt.orgId, userId: jwt.sub },
  });
  if (!session) return c.json({ error: "No encontrado" }, 404);
  const end = session.closedAt ?? new Date();
  const payload = await buildCashDiaryForSession(jwt.orgId, jwt.sub, session, end);
  return c.json(payload);
});

/** Día calendario de Honduras (UTC−6, sin horario de verano). Las ventas guardan el momento real: filtrar en UTC corría las de la noche al día siguiente. */
export function hnDayStart(ymd: string): Date {
  return /^\d{4}-\d{2}-\d{2}$/.test(ymd) ? new Date(`${ymd}T00:00:00-06:00`) : new Date(ymd);
}
export function hnDayEnd(ymd: string): Date {
  if (/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return new Date(`${ymd}T23:59:59.999-06:00`);
  const d = new Date(ymd);
  d.setHours(23, 59, 59, 999);
  return d;
}

export function dayBounds(d: Date): { start: Date; end: Date } {
  const { year, month, day } = Object.fromEntries(cashCalendar.formatToParts(d).map(({ type, value }) => [type, value]));
  const ymd = `${year}-${month}-${day}`;
  return { start: hnDayStart(ymd), end: hnDayEnd(ymd) };
}

api.get("/cash-diary", async (c) => {
  const jwt = c.get("jwt");
  const targetUserId = c.req.query("userId")?.trim() || jwt.sub;
  if (targetUserId !== jwt.sub) {
    const me = await prisma.user.findFirst({
      where: { id: jwt.sub, organizationId: jwt.orgId },
      select: { role: true },
    });
    if (me?.role !== "admin") return c.json({ error: "Solo administradores" }, 403);
  }
  const dateStr = c.req.query("date")?.trim();
  const day = dateStr ? new Date(dateStr + "T12:00:00") : new Date();
  const { start, end } = dayBounds(day);
  const session = await prisma.cashSession.findFirst({
    where: {
      organizationId: jwt.orgId,
      userId: targetUserId,
      openedAt: { lte: end },
      OR: [{ closedAt: null }, { closedAt: { gte: start } }],
    },
    orderBy: { openedAt: "desc" },
  });
  if (!session) return c.json(emptyCashDiary());
  const endTime =
    session.closedAt && session.closedAt <= end && session.closedAt >= session.openedAt
      ? session.closedAt
      : new Date(Math.min(end.getTime(), Date.now()));
  const payload = await buildCashDiaryForSession(jwt.orgId, targetUserId, session, endTime);
  return c.json(payload);
});

api.get("/cash-diary/admin-summary", requireAdmin, async (c) => {
  const jwt = c.get("jwt");
  const dateStr = c.req.query("date")?.trim() || hnYmd(new Date());
  const { start, end } = dayBounds(new Date(dateStr + "T12:00:00"));
  const sessions = await prisma.cashSession.findMany({
    where: {
      organizationId: jwt.orgId,
      openedAt: { gte: start, lte: end },
    },
    include: { user: { select: { id: true, displayName: true, username: true } } },
    orderBy: { openedAt: "asc" },
  });
  const rows: unknown[] = [];
  let sumVentas = 0;
  let sumEfectivo = 0;
  for (const s of sessions) {
    const endT = s.closedAt ?? new Date();
    const d = await buildCashDiaryForSession(jwt.orgId, s.userId, s, endT);
    sumVentas += d.ventasTotal;
    sumEfectivo += d.efectivoCajaSugerido;
    rows.push({
      sessionId: s.id,
      user: s.user,
      openedAt: s.openedAt,
      closedAt: s.closedAt,
      ventasTotal: d.ventasTotal,
      efectivoCajaSugerido: d.efectivoCajaSugerido,
      saleCount: d.saleCount,
    });
  }
  return c.json({ date: dateStr, sessions: rows, totals: { ventasTotal: sumVentas, efectivoCajaSugerido: sumEfectivo } });
});

api.get("/cash-diary/close-report.html", async (c) => {
  const jwt = c.get("jwt");
  const targetUserId = c.req.query("userId")?.trim() || jwt.sub;
  if (targetUserId !== jwt.sub) {
    const me = await prisma.user.findFirst({
      where: { id: jwt.sub, organizationId: jwt.orgId },
      select: { role: true },
    });
    if (me?.role !== "admin") return c.json({ error: "Solo administradores" }, 403);
  }
  const dateStr = c.req.query("date")?.trim() || hnYmd(new Date());
  const day = new Date(dateStr + "T12:00:00");
  const { start, end } = dayBounds(day);
  const session = await prisma.cashSession.findFirst({
    where: {
      organizationId: jwt.orgId,
      userId: targetUserId,
      openedAt: { lte: end },
      OR: [{ closedAt: null }, { closedAt: { gte: start } }],
    },
    orderBy: { openedAt: "desc" },
  });
  const diary = session
    ? await buildCashDiaryForSession(
        jwt.orgId,
        targetUserId,
        session,
        session.closedAt && session.closedAt <= end && session.closedAt >= session.openedAt
          ? session.closedAt
          : new Date(Math.min(end.getTime(), Date.now()))
      )
    : emptyCashDiary();

  const [org, targetUser] = await Promise.all([
    prisma.organization.findUnique({ where: { id: jwt.orgId }, select: { name: true, currencySymbol: true } }),
    prisma.user.findFirst({
      where: { id: targetUserId, organizationId: jwt.orgId },
      select: { displayName: true, username: true },
    }),
  ]);
  const userLabel = targetUser ? `${targetUser.displayName} (${targetUser.username})` : targetUserId;
  const autoPrint = c.req.query("print") === "1";
  const format = c.req.query("format") === "thermal" ? "thermal" : "letter";
  const html = buildCashCloseReportHtml({
    orgName: org?.name ?? "Organización",
    dateStr,
    userDisplay: userLabel,
    currencySymbol: org?.currencySymbol?.trim() || "L",
    diary,
    autoPrint,
    format,
  });
  return c.html(html);
});

api.post("/cash-movements", async (c) => {
  const jwt = c.get("jwt");
  const body = await c.req.json<{
    sessionId: string;
    category: string;
    amount: number;
    hasVoucher?: boolean;
    note?: string;
  }>();
  if (!body.sessionId || !isCashMovementCategory(body.category)) {
    return c.json({ error: "Sesión y categoría válida requeridas" }, 400);
  }
  const amt = Number(body.amount);
  if (!Number.isFinite(amt) || amt <= 0) return c.json({ error: "Monto inválido" }, 400);
  const note = typeof body.note === "string" ? body.note.trim().slice(0, 500) || null : null;
  if (note?.startsWith(RECEIVABLE_PAYMENT_NOTE_PREFIX)) {
    return c.json({ error: "Esta referencia la asigna el sistema a los abonos de clientes." }, 400);
  }
  const sess = await prisma.cashSession.findFirst({
    where: { id: body.sessionId, organizationId: jwt.orgId, userId: jwt.sub, closedAt: null },
  });
  if (!sess) return c.json({ error: "Sesión no encontrada o cerrada" }, 404);
  if (body.category === "RETIRO" || body.category === "GASTO") {
    // Un retiro mayor al efectivo deja el esperado en negativo y el cierre no cuadra.
    const { efectivoCajaSugerido } = await buildCashDiaryForSession(jwt.orgId, jwt.sub, sess, new Date());
    if (efectivoCajaSugerido + cashMovementDelta(body.category, amt) < 0) {
      const hay = efectivoCajaSugerido.toLocaleString("es-HN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      return c.json({ error: `No hay suficiente efectivo en caja: hay L ${hay}.` }, 400);
    }
  }
  const row = await prisma.cashMovement.create({
    data: {
      organizationId: jwt.orgId,
      sessionId: sess.id,
      userId: jwt.sub,
      category: body.category,
      amount: amt,
      hasVoucher: !!body.hasVoucher,
      note,
    },
  });
  return c.json(row, 201);
});

api.patch("/cash-movements/:id", requireAdmin, async (c) => {
  const jwt = c.get("jwt");
  const id = c.req.param("id");
  const body = await c.req.json<{ category?: string; note?: string | null }>();
  const row = await prisma.cashMovement.findFirst({ where: { id, organizationId: jwt.orgId } });
  if (!row) return c.json({ error: "No encontrado" }, 404);
  if (row.category === "PAGO_ABONO" && row.note?.startsWith(RECEIVABLE_PAYMENT_NOTE_PREFIX)) {
    return c.json({ error: "El diario conserva la referencia de los abonos de clientes." }, 400);
  }
  const data: { category?: string; note?: string | null } = {};
  if (body.category !== undefined) {
    if (!isCashMovementCategory(body.category)) return c.json({ error: "Categoría inválida" }, 400);
    data.category = body.category;
  }
  if (body.note !== undefined) {
    data.note = body.note === null || body.note === "" ? null : String(body.note).trim().slice(0, 500) || null;
    if (data.note?.startsWith(RECEIVABLE_PAYMENT_NOTE_PREFIX)) {
      return c.json({ error: "Esta referencia la asigna el sistema a los abonos de clientes." }, 400);
    }
  }
  if (data.category === undefined && data.note === undefined) {
    return c.json({ error: "Sin cambios" }, 400);
  }
  const updated = await prisma.cashMovement.update({ where: { id }, data });
  return c.json(updated);
});

api.post("/cash-movements/:id/to-expense", requireAdmin, async (c) => {
  const jwt = c.get("jwt");
  const id = c.req.param("id");
  const body = await c.req.json<{
    category?: string;
    bookId?: string | null;
    categoryId?: string | null;
    notes?: string | null;
  }>();
  const mov = await prisma.cashMovement.findFirst({ where: { id, organizationId: jwt.orgId } });
  if (!mov) return c.json({ error: "Movimiento no encontrado" }, 404);
  if (mov.linkedExpenseId) return c.json({ error: "Este movimiento ya fue registrado en Gastos." }, 409);
  if (mov.linkedAdvanceId) return c.json({ error: "Este movimiento ya fue registrado como adelanto de planilla." }, 409);
  if (mov.category !== "GASTO" && mov.category !== "RETIRO") {
    return c.json({ error: "Solo los movimientos de tipo Gasto o Retiro pueden enviarse a Gastos." }, 400);
  }

  let categoryName = strOrEmpty(body.category) || "Gasto de caja";
  let bookId: string | null = strOrEmpty(body.bookId) || null;
  let categoryId: string | null = strOrEmpty(body.categoryId) || null;
  if (categoryId) {
    const ec = await prisma.expenseCategory.findFirst({
      where: { id: categoryId, book: { organizationId: jwt.orgId } },
    });
    if (!ec) return c.json({ error: "Categoría de gasto no encontrada" }, 400);
    categoryName = ec.name;
    bookId = ec.bookId;
  }
  if (bookId) {
    const b = await prisma.expenseBook.findFirst({ where: { id: bookId, organizationId: jwt.orgId } });
    if (!b) return c.json({ error: "Libro de gastos no encontrado" }, 400);
  }

  const notes = strOrEmpty(body.notes) || mov.note || "Registrado desde Diario Digital";
  const result = await prisma.$transaction(async (tx) => {
    const expense = await tx.expense.create({
      data: {
        organizationId: jwt.orgId,
        userId: mov.userId,
        category: categoryName,
        amount: mov.amount,
        paymentMethod: "EFECTIVO",
        fromCashMovement: true,
        expenseDate: mov.createdAt,
        notes,
        bookId,
        categoryId,
      },
      include: expenseInclude,
    });
    const movement = await tx.cashMovement.update({
      where: { id: mov.id },
      data: { linkedExpenseId: expense.id },
    });
    return { expense, movement };
  });
  return c.json(result, 201);
});

api.post("/admin/migrate-product-stock", requireAdmin, async (c) => {
  const jwt = c.get("jwt");
  const r = await prisma.$transaction((tx) => migrateOrgProductStocks(tx, jwt.orgId));
  return c.json({ ok: true, ...r });
});

api.post("/auth/verify-password", async (c) => {
  const jwt = c.get("jwt");
  const body = await c.req.json<{ password: string }>();
  const pw = typeof body.password === "string" ? body.password : "";
  if (!pw) return c.json({ ok: false }, 400);
  // Sin límite, quien tenga el equipo con la pantalla bloqueada podía probar claves sin parar.
  const attemptsKey = `verify-password:${jwt.orgId}:${jwt.sub}`;
  if (await isLoginKeyBlocked(attemptsKey)) {
    return c.json({ ok: false, error: "Demasiadas contraseñas incorrectas. Espere unos 15 minutos." }, 429);
  }
  const user = await prisma.user.findFirst({
    where: { id: jwt.sub, organizationId: jwt.orgId },
  });
  if (!user || !(await verifyPassword(pw, user.passwordHash))) {
    await registerLoginKeyFailure(attemptsKey);
    return c.json({ ok: false }, 401);
  }
  await clearLoginKeyFailures(attemptsKey);
  return c.json({ ok: true });
});

api.post("/auth/verify-admin-password", async (c) => {
  const jwt = c.get("jwt");
  const body = await c.req.json<{ password?: string }>();
  return (await adminApprover(jwt, body.password)) ? c.json({ ok: true }) : c.json({ ok: false }, 401);
});

/** Totales por dia para la tendencia del inicio. Agrupa en JS: son pocos dias. */
api.get("/reports/sales-daily", requirePermission(PERMISSION_KEYS.REPORTS_VIEW), async (c) => {
  const jwt = c.get("jwt");
  const raw = Number(c.req.query("days"));
  const days = Number.isFinite(raw) ? Math.min(90, Math.max(2, Math.trunc(raw))) : 14;
  // Honduras no cambia de horario: cada día dura 24 h exactas desde la medianoche de allá.
  const DAY_MS = 24 * 60 * 60 * 1000;
  const start = new Date(currentDayStart().getTime() - (days - 1) * DAY_MS);
  const sales = await prisma.sale.findMany({
    where: { organizationId: jwt.orgId, saleDate: { gte: start } },
    select: { saleDate: true, total: true, status: true },
  });
  const buckets = new Map<string, { total: number; count: number }>();
  for (let i = 0; i < days; i++) {
    buckets.set(hnYmd(new Date(start.getTime() + i * DAY_MS + DAY_MS / 2)), { total: 0, count: 0 });
  }
  for (const s of sales) {
    const key = hnYmd(new Date(s.saleDate));
    const b = buckets.get(key);
    if (b) {
      b.total += s.total;
      if (s.status !== "DEVOLUCION") b.count += 1;
    }
  }
  return c.json({
    days: [...buckets.entries()].map(([date, v]) => ({ date, total: v.total, count: v.count })),
  });
});

api.get("/reports/sales-summary", requirePermission(PERMISSION_KEYS.REPORTS_VIEW), async (c) => {
  const jwt = c.get("jwt");
  const from = c.req.query("from");
  const to = c.req.query("to");
  const where: { organizationId: string; saleDate?: { gte?: Date; lte?: Date } } = { organizationId: jwt.orgId };
  if (from || to) {
    where.saleDate = {};
    if (from) where.saleDate.gte = hnDayStart(from);
    if (to) {
      where.saleDate.lte = hnDayEnd(to);
    }
  }
  const [agg, count] = await Promise.all([
    prisma.sale.aggregate({ where, _sum: { total: true, tax: true, subtotal: true } }),
    // Las devoluciones restan en los montos, pero no son una venta más.
    prisma.sale.count({ where: { ...where, status: { not: "DEVOLUCION" } } }),
  ]);
  return c.json({
    count,
    subtotal: agg._sum.subtotal ?? 0,
    tax: agg._sum.tax ?? 0,
    total: agg._sum.total ?? 0,
  });
});

api.get("/reports/inventory", requirePermission(PERMISSION_KEYS.REPORTS_VIEW), async (c) => {
  const jwt = c.get("jwt");
  const products = await prisma.product.findMany({
    where: { organizationId: jwt.orgId, active: true },
    select: { id: true, sku: true, name: true, stock: true, cost: true, price: true, minStock: true },
  });
  const value = products.reduce((s, p) => s + p.stock * p.cost, 0);
  const low = products.filter((p) => p.stock <= p.minStock);
  return c.json({ products, stockValueAtCost: value, lowStock: low });
});

api.get("/reports/top-products", requirePermission(PERMISSION_KEYS.REPORTS_VIEW), async (c) => {
  const jwt = c.get("jwt");
  const from = c.req.query("from")?.trim();
  const to = c.req.query("to")?.trim();
  const limit = Math.min(100, Math.max(1, Number(c.req.query("limit")) || 20));
  const saleWhere: { organizationId: string; saleDate?: { gte?: Date; lte?: Date } } = { organizationId: jwt.orgId };
  if (from || to) {
    saleWhere.saleDate = {};
    if (from) saleWhere.saleDate.gte = hnDayStart(from);
    if (to) {
      saleWhere.saleDate.lte = hnDayEnd(to);
    }
  }
  const grouped = await prisma.saleLine.groupBy({
    by: ["productId"],
    where: { sale: saleWhere },
    _sum: { qty: true, lineTotal: true },
    orderBy: { _sum: { lineTotal: "desc" } },
    take: limit,
  });
  const ids = grouped.map((g) => g.productId);
  const products = await prisma.product.findMany({
    where: { id: { in: ids }, organizationId: jwt.orgId },
    select: { id: true, sku: true, name: true },
  });
  const nameById = new Map(products.map((p) => [p.id, p]));
  const rows = grouped.map((g) => {
    const p = nameById.get(g.productId);
    return {
      productId: g.productId,
      sku: p?.sku ?? "",
      name: p?.name ?? "—",
      qty: g._sum.qty ?? 0,
      lineTotal: g._sum.lineTotal ?? 0,
    };
  });
  return c.json({ rows });
});

api.get("/reports/expenses-summary", requirePermission(PERMISSION_KEYS.EXPENSES_VIEW), async (c) => {
  const jwt = c.get("jwt");
  const from = c.req.query("from")?.trim();
  const to = c.req.query("to")?.trim();
  const where: { organizationId: string; expenseDate?: { gte?: Date; lte?: Date } } = { organizationId: jwt.orgId };
  if (from || to) {
    where.expenseDate = {};
    if (from) where.expenseDate.gte = new Date(from);
    if (to) {
      const end = new Date(to);
      end.setHours(23, 59, 59, 999);
      where.expenseDate.lte = end;
    }
  }
  const [agg, byCategory] = await Promise.all([
    prisma.expense.aggregate({
      where,
      _sum: { amount: true },
      _count: true,
    }),
    prisma.expense.groupBy({
      by: ["category"],
      where,
      _sum: { amount: true },
      _count: true,
    }),
  ]);
  const categories = byCategory
    .map((r) => ({
      category: r.category,
      total: r._sum.amount ?? 0,
      count: r._count,
    }))
    .sort((a, b) => b.total - a.total);
  return c.json({
    count: agg._count,
    total: agg._sum.amount ?? 0,
    byCategory: categories,
  });
});

api.get("/reports/payroll-summary", requirePermission(PERMISSION_KEYS.PAYROLL_VIEW), async (c) => {
  const jwt = c.get("jwt");
  const periods = await prisma.payrollPeriod.findMany({
    where: { organizationId: jwt.orgId },
    orderBy: [{ year: "desc" }, { month: "desc" }],
    take: 48,
    include: { lines: true },
  });
  const rows = periods.map((p) => ({
    id: p.id,
    year: p.year,
    month: p.month,
    status: p.status,
    lineCount: p.lines.length,
    totalGross: p.lines.reduce((s, l) => s + l.gross, 0),
    totalDeductions: p.lines.reduce((s, l) => s + l.deductions, 0),
    totalNet: p.lines.reduce((s, l) => s + l.net, 0),
  }));
  return c.json({ periods: rows });
});

function parseReportFiltersFromQuery(get: (name: string) => string | undefined): ReportFilters {
  const clean = (k: string) => {
    const v = get(k)?.trim();
    return v ? v : undefined;
  };
  const rawExp = get("expiringDays");
  const expNum = rawExp !== undefined && rawExp.trim() !== "" ? Number(rawExp) : undefined;
  return {
    from: clean("from"),
    to: clean("to"),
    term: clean("term"),
    seller: clean("seller"),
    userId: clean("userId"),
    customerId: clean("customerId"),
    supplierId: clean("supplierId"),
    category: clean("category"),
    brand: clean("brand"),
    location: clean("location"),
    productId: clean("productId"),
    expiringDays: expNum !== undefined && Number.isFinite(expNum) ? Math.min(365, Math.max(0, Math.trunc(expNum))) : undefined,
  };
}

async function checkReportAccess(jwt: { sub: string; orgId: string }, reportId: string) {
  const def = REPORT_MAP.get(reportId as ReportId);
  if (!def) return { error: "Reporte no encontrado", status: 404 as const };
  if (def.permission !== PERMISSION_KEYS.REPORTS_VIEW) {
    const u = await prisma.user.findFirst({
      where: { id: jwt.sub, organizationId: jwt.orgId, active: true },
      select: { role: true, permissionsJson: true },
    });
    if (!u || !userHasPermission(u.role, u.permissionsJson, def.permission)) {
      return { error: "No tiene permiso para consultar este reporte", status: 403 as const };
    }
  }
  return { def };
}

api.get("/reports/catalog", requirePermission(PERMISSION_KEYS.REPORTS_VIEW), async (c) => {
  const jwt = c.get("jwt");
  const [u, options] = await Promise.all([
    prisma.user.findFirst({
      where: { id: jwt.sub, organizationId: jwt.orgId, active: true },
      select: { role: true, permissionsJson: true },
    }),
    getReportFilterOptions(prisma, jwt.orgId),
  ]);
  const reports = REPORT_CATALOG.filter((r) => u && userHasPermission(u.role, u.permissionsJson, r.permission));
  return c.json({ reports, options });
});

api.get("/reports/run/:reportId", requirePermission(PERMISSION_KEYS.REPORTS_VIEW), async (c) => {
  const jwt = c.get("jwt");
  const reportId = c.req.param("reportId");
  const access = await checkReportAccess(jwt, reportId);
  if ("error" in access) return c.json({ error: access.error }, access.status);
  const filters = parseReportFiltersFromQuery((k) => c.req.query(k));
  const result = await runReport(prisma, jwt.orgId, access.def.id, filters);
  return c.json(result);
});

api.get("/reports/run/:reportId/excel", requirePermission(PERMISSION_KEYS.REPORTS_VIEW), async (c) => {
  const jwt = c.get("jwt");
  const reportId = c.req.param("reportId");
  const access = await checkReportAccess(jwt, reportId);
  if ("error" in access) return c.json({ error: access.error }, access.status);
  const filters = parseReportFiltersFromQuery((k) => c.req.query(k));
  const [result, org] = await Promise.all([
    runReport(prisma, jwt.orgId, access.def.id, filters),
    prisma.organization.findUnique({ where: { id: jwt.orgId } }),
  ]);
  const buf = await buildReportExcelBuffer(result, {
    name: org?.name ?? "Empresa",
    slogan: org?.slogan,
    taxId: org?.taxId,
    taxIdType: org?.taxIdType,
    phone: org?.phone,
    email: org?.email,
    address: org?.address,
    city: org?.city,
    currencySymbol: org?.currencySymbol,
    logoUrl: org?.logoUrl,
  });
  return new Response(new Uint8Array(buf), {
    status: 200,
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="reporte-${access.def.id}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
});

api.get("/reports/run/:reportId/pdf", requirePermission(PERMISSION_KEYS.REPORTS_VIEW), async (c) => {
  const jwt = c.get("jwt");
  const reportId = c.req.param("reportId");
  const access = await checkReportAccess(jwt, reportId);
  if ("error" in access) return c.json({ error: access.error }, access.status);
  const filters = parseReportFiltersFromQuery((k) => c.req.query(k));
  const [result, org] = await Promise.all([
    runReport(prisma, jwt.orgId, access.def.id, filters),
    prisma.organization.findUnique({ where: { id: jwt.orgId } }),
  ]);
  const buf = await buildReportPdfBuffer(result, {
    name: org?.name ?? "Empresa",
    slogan: org?.slogan,
    taxId: org?.taxId,
    taxIdType: org?.taxIdType,
    phone: org?.phone,
    email: org?.email,
    address: org?.address,
    city: org?.city,
    currencySymbol: org?.currencySymbol,
    logoUrl: org?.logoUrl,
  });
  return new Response(new Uint8Array(buf), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="reporte-${access.def.id}.pdf"`,
      "Cache-Control": "no-store",
    },
  });
});

api.get("/accounts/receivable", requirePermission(PERMISSION_KEYS.ACCOUNTS_RECEIVABLE), async (c) => {
  const jwt = c.get("jwt");
  const sales = await prisma.sale.findMany({
    where: { organizationId: jwt.orgId },
    include: {
      customer: true,
      receivableSurcharges: true,
      _count: { select: { receivablePayments: true } },
    },
    orderBy: { saleDate: "desc" },
    take: 800,
  });
  const rows = sales
    .filter((s) => isCreditSaleTerm(s.terms))
    .map((s) => {
      const surchargesTotal = s.receivableSurcharges.reduce((a, x) => a + x.amount, 0);
      return {
        saleId: s.id,
        invoiceNumber: s.invoiceNumber,
        customer: s.customer,
        total: s.total,
        surchargesTotal,
        paid: s.paid,
        balance: s.total + surchargesTotal - s.paid,
        dueDate: s.dueDate,
        saleDate: s.saleDate,
        paymentsCount: s._count.receivablePayments,
      };
    })
    .filter((r) => r.balance > 0.009);
  return c.json(rows);
});

api.get("/accounts/receivable/export.xlsx", requirePermission(PERMISSION_KEYS.ACCOUNTS_RECEIVABLE), async (c) => {
  const jwt = c.get("jwt");
  const [sales, org] = await Promise.all([
    prisma.sale.findMany({
      where: { organizationId: jwt.orgId },
      include: { customer: true, receivableSurcharges: true },
      orderBy: { saleDate: "desc" },
      take: 1500,
    }),
    prisma.organization.findUnique({ where: { id: jwt.orgId } }),
  ]);
  const rows = sales
    .filter((s) => isCreditSaleTerm(s.terms))
    .map((s) => {
      const surchargesTotal = s.receivableSurcharges.reduce((a, x) => a + x.amount, 0);
      return {
        invoiceNumber: s.invoiceNumber,
        saleDate: s.saleDate,
        dueDate: s.dueDate,
        customerName: s.customer?.name ?? "Sin cliente",
        total: s.total,
        surchargesTotal,
        paid: s.paid,
        balance: s.total + surchargesTotal - s.paid,
      };
    })
    .filter((r) => r.balance > 0.009);
  const buf = await buildReceivablesExcelBuffer(
    { name: org?.name ?? "Empresa", currencySymbol: org?.currencySymbol },
    rows,
  );
  return new Response(new Uint8Array(buf), {
    status: 200,
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="cuentas-por-cobrar.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
});

api.get("/accounts/receivable/:saleId/payments", requirePermission(PERMISSION_KEYS.ACCOUNTS_RECEIVABLE), async (c) => {
  const jwt = c.get("jwt");
  const saleId = c.req.param("saleId");
  const sale = await prisma.sale.findFirst({ where: { id: saleId, organizationId: jwt.orgId }, select: { id: true } });
  if (!sale) return c.json({ error: "Venta no encontrada" }, 404);
  const payments = await prisma.receivablePayment.findMany({
    where: { saleId, organizationId: jwt.orgId },
    include: { user: { select: { id: true, displayName: true, username: true } } },
    orderBy: { paymentDate: "desc" },
  });
  return c.json(payments);
});

api.patch("/accounts/receivable/payments/:paymentId", requirePermission(PERMISSION_KEYS.ACCOUNTS_RECEIVABLE), async (c) => {
  const jwt = c.get("jwt");
  const paymentId = c.req.param("paymentId");
  const body = await c.req.json<{
    amount?: number;
    paymentMethod?: string;
    reference?: string | null;
    bankName?: string | null;
    checkNumber?: string | null;
    notes?: string | null;
  }>();
  try {
    const updated = await prisma.$transaction(async (tx) => {
      const existing = await tx.receivablePayment.findFirst({
        where: { id: paymentId, organizationId: jwt.orgId },
        include: { sale: { include: { receivableSurcharges: true } } },
      });
      if (!existing) throw new Error("PAYMENT_NOT_FOUND");
      if (existing.paymentMethod === "DEVOLUCION") throw new Error("RETURN_PAYMENT_LOCKED");
      await lockRows(tx, "Sale", [existing.saleId]);
      const freshSale = await tx.sale.findFirst({
        where: { id: existing.saleId, organizationId: jwt.orgId },
        include: { receivableSurcharges: true },
      });
      if (!freshSale) throw new Error("SALE_NOT_FOUND");

      const nextAmount = body.amount !== undefined ? Number(body.amount) : existing.amount;
      if (!Number.isFinite(nextAmount) || nextAmount <= 0) throw new Error("INVALID_AMOUNT");
      const delta = nextAmount - existing.amount;
      const maxBalance = freshSale.total + freshSale.receivableSurcharges.reduce((a, x) => a + x.amount, 0) - freshSale.paid;
      if (delta > maxBalance + 0.005) throw new Error("EXCEEDS_BALANCE");

      const nextMethod = body.paymentMethod !== undefined ? normalizePaymentMethod(body.paymentMethod) : existing.paymentMethod;
      if (Math.abs(delta) > 0.0001) {
        await tx.sale.update({
          where: { id: freshSale.id },
          data: { paid: Math.max(0, freshSale.paid + delta) },
        });
      }
      let nextCashMovementId = existing.cashMovementId;
      if (existing.cashMovementId && nextMethod !== "EFECTIVO") {
        await tx.cashMovement.deleteMany({ where: { id: existing.cashMovementId, organizationId: jwt.orgId } });
        nextCashMovementId = null;
      } else if (existing.cashMovementId && Math.abs(delta) > 0.0001) {
        await tx.cashMovement.updateMany({
          where: { id: existing.cashMovementId, organizationId: jwt.orgId },
          data: { amount: nextAmount },
        });
      }
      return tx.receivablePayment.update({
        where: { id: existing.id },
        data: {
          amount: nextAmount,
          paymentMethod: nextMethod,
          cashMovementId: nextCashMovementId,
          reference: body.reference !== undefined ? strOrEmpty(body.reference).slice(0, 80) || null : existing.reference,
          bankName: body.bankName !== undefined ? strOrEmpty(body.bankName).slice(0, 80) || null : existing.bankName,
          checkNumber: body.checkNumber !== undefined ? strOrEmpty(body.checkNumber).slice(0, 60) || null : existing.checkNumber,
          notes: body.notes !== undefined ? strOrEmpty(body.notes).slice(0, 300) || null : existing.notes,
        },
        include: { user: { select: { id: true, displayName: true, username: true } } },
      });
    });
    return c.json(updated);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (msg === "PAYMENT_NOT_FOUND") return c.json({ error: "Abono no encontrado" }, 404);
    if (msg === "RETURN_PAYMENT_LOCKED") {
      return c.json({ error: "Este abono viene de una devolución de productos y no se puede modificar." }, 400);
    }
    if (msg === "SALE_NOT_FOUND") return c.json({ error: "Venta no encontrada" }, 404);
    if (msg === "INVALID_AMOUNT") return c.json({ error: "Monto inválido" }, 400);
    if (msg === "EXCEEDS_BALANCE") return c.json({ error: "El nuevo monto excede el saldo pendiente" }, 400);
    throw e;
  }
});

api.delete("/accounts/receivable/payments/:paymentId", requirePermission(PERMISSION_KEYS.ACCOUNTS_RECEIVABLE), async (c) => {
  const jwt = c.get("jwt");
  const paymentId = c.req.param("paymentId");
  try {
    await prisma.$transaction(async (tx) => {
      const existing = await tx.receivablePayment.findFirst({
        where: { id: paymentId, organizationId: jwt.orgId },
      });
      if (!existing) throw new Error("PAYMENT_NOT_FOUND");
      if (existing.paymentMethod === "DEVOLUCION") throw new Error("RETURN_PAYMENT_LOCKED");
      await lockRows(tx, "Sale", [existing.saleId]);
      const freshSale = await tx.sale.findFirst({ where: { id: existing.saleId, organizationId: jwt.orgId } });
      if (freshSale) {
        await tx.sale.update({
          where: { id: freshSale.id },
          data: { paid: Math.max(0, freshSale.paid - existing.amount) },
        });
      }
      if (existing.cashMovementId) {
        await tx.cashMovement.deleteMany({ where: { id: existing.cashMovementId, organizationId: jwt.orgId } });
      }
      await tx.receivablePayment.delete({ where: { id: existing.id } });
    });
    return c.json({ ok: true });
  } catch (e) {
    if (e instanceof Error && e.message === "PAYMENT_NOT_FOUND") return c.json({ error: "Abono no encontrado" }, 404);
    if (e instanceof Error && e.message === "RETURN_PAYMENT_LOCKED") {
      return c.json({ error: "Este abono viene de una devolución de productos y no se puede modificar." }, 400);
    }
    throw e;
  }
});

api.get("/accounts/receivable/payments/:paymentId/pdf", requirePermission(PERMISSION_KEYS.ACCOUNTS_RECEIVABLE), async (c) => {
  const jwt = c.get("jwt");
  const paymentId = c.req.param("paymentId");
  const [p, org] = await Promise.all([
    prisma.receivablePayment.findFirst({
      where: { id: paymentId, organizationId: jwt.orgId },
      include: {
        user: { select: { displayName: true, username: true } },
        sale: { include: { customer: true, receivableSurcharges: true } },
      },
    }),
    prisma.organization.findUnique({ where: { id: jwt.orgId } }),
  ]);
  if (!p) return c.json({ error: "Recibo no encontrado" }, 404);
  const surcharges = p.sale.receivableSurcharges.reduce((a, x) => a + x.amount, 0);
  const balance = Math.max(0, p.sale.total + surcharges - p.sale.paid);
  const buf = await buildReceivableReceiptPdfBuffer(
    {
      name: org?.name ?? "Empresa",
      slogan: org?.slogan,
      taxId: org?.taxId,
      taxIdType: org?.taxIdType,
      phone: org?.phone,
      email: org?.email,
      address: org?.address,
      city: org?.city,
      currencySymbol: org?.currencySymbol,
      logoUrl: org?.logoUrl,
    },
    {
      receiptNumber: p.receiptNumber ?? p.id.slice(0, 8),
      paymentDate: p.paymentDate,
      paymentMethod: p.paymentMethod,
      amount: p.amount,
      reference: p.reference,
      bankName: p.bankName,
      checkNumber: p.checkNumber,
      notes: p.notes,
      userDisplay: p.user?.displayName || p.user?.username || null,
      invoiceNumber: p.sale.invoiceNumber ?? p.sale.id.slice(0, 8),
      saleTotal: p.sale.total,
      saleSurcharges: surcharges,
      salePaidAfter: p.sale.paid,
      saleBalanceAfter: balance,
      customer: p.sale.customer,
    },
  );
  const raw = (p.receiptNumber ?? p.id.slice(0, 8)).replace(/[^\w.\-]+/g, "_");
  return new Response(new Uint8Array(buf), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="recibo-${raw}.pdf"`,
      "Cache-Control": "no-store",
    },
  });
});

api.post("/accounts/receivable/:saleId/surcharge", requirePermission(PERMISSION_KEYS.ACCOUNTS_RECEIVABLE), async (c) => {
  const jwt = c.get("jwt");
  const saleId = c.req.param("saleId");
  const body = await c.req.json<{ amount: number; note?: string | null }>();
  const amount = Number(body.amount);
  if (!amount || amount <= 0 || !Number.isFinite(amount)) return c.json({ error: "Monto inválido" }, 400);
  const sale = await prisma.sale.findFirst({
    where: { id: saleId, organizationId: jwt.orgId },
  });
  if (!sale || !isCreditSaleTerm(sale.terms)) return c.json({ error: "Venta no encontrada" }, 404);
  const note = typeof body.note === "string" ? body.note.trim().slice(0, 500) : null;
  const row = await prisma.receivableSurcharge.create({
    data: { saleId, amount, note: note || null, userId: jwt.sub },
  });
  return c.json(row);
});

api.post("/accounts/receivable/:saleId/pay", requirePermission(PERMISSION_KEYS.ACCOUNTS_RECEIVABLE), async (c) => {
  const jwt = c.get("jwt");
  const saleId = c.req.param("saleId");
  const body = await c.req.json<{
    amount: number;
    paymentMethod?: string;
    reference?: string | null;
    bankName?: string | null;
    checkNumber?: string | null;
    notes?: string | null;
    registerCashMovement?: boolean;
  }>();
  const amount = Number(body.amount);
  if (!Number.isFinite(amount) || amount <= 0) return c.json({ error: "Monto inválido" }, 400);
  const paymentMethod = normalizePaymentMethod(body.paymentMethod);
  const reference = strOrEmpty(body.reference).slice(0, 80) || null;
  const bankName = strOrEmpty(body.bankName).slice(0, 80) || null;
  const checkNumber = strOrEmpty(body.checkNumber).slice(0, 60) || null;
  const notes = strOrEmpty(body.notes).slice(0, 300) || null;

  const sale = await prisma.sale.findFirst({
    where: { id: saleId, organizationId: jwt.orgId },
    include: { receivableSurcharges: true },
  });
  if (!sale || !isCreditSaleTerm(sale.terms)) return c.json({ error: "Venta no encontrada" }, 404);
  try {
    const out = await prisma.$transaction(async (tx) => {
      await lockRows(tx, "Sale", [saleId]);
      const fresh = await tx.sale.findFirst({
        where: { id: saleId, organizationId: jwt.orgId },
        include: { receivableSurcharges: true },
      });
      if (!fresh) throw new Error("SALE_NOT_FOUND");
      const balance = fresh.total + fresh.receivableSurcharges.reduce((a, x) => a + x.amount, 0) - fresh.paid;
      if (amount > balance + 0.005) throw new Error("EXCEEDS_BALANCE");

      const sess =
        paymentMethod === "EFECTIVO"
          ? await requireOpenCashSession(tx, jwt.orgId, jwt.sub, undefined, isAdminJwt(jwt))
          : null;

      const u = await tx.sale.update({
        where: { id: saleId },
        data: { paid: { increment: amount } },
      });
      let cmId: string | null = null;
      if (sess) {
        const cm = await tx.cashMovement.create({
          data: {
            organizationId: jwt.orgId,
            sessionId: sess.id,
            userId: jwt.sub,
            category: "PAGO_ABONO",
            amount,
            note: receivablePaymentNote(sale),
          },
        });
        cmId = cm.id;
      }
      const receiptNumber = await allocateDocumentNumber(tx, jwt.orgId, "RECEIVABLE_RECEIPT", "REC-", 5, () =>
        tx.receivablePayment.count({ where: { organizationId: jwt.orgId } }),
      );
      const payment = await tx.receivablePayment.create({
        data: {
          organizationId: jwt.orgId,
          saleId: fresh.id,
          userId: jwt.sub,
          cashSessionId: sess?.id ?? null,
          cashMovementId: cmId,
          receiptNumber,
          amount,
          paymentMethod,
          reference,
          bankName,
          checkNumber,
          notes,
        },
        include: { user: { select: { id: true, displayName: true, username: true } } },
      });
      return { ...u, payment };
    });
    return c.json(out);
  } catch (e) {
    if (e instanceof Error && e.message === "CASH_SESSION_REQUIRED") {
      return c.json({ error: "Abra una caja antes de registrar abonos en efectivo (o seleccione otra forma de pago)." }, 400);
    }
    if (e instanceof Error && e.message === "EXCEEDS_BALANCE") return c.json({ error: "Excede saldo" }, 400);
    if (e instanceof Error && e.message === "SALE_NOT_FOUND") return c.json({ error: "Venta no encontrada" }, 404);
    throw e;
  }
});

api.get("/accounts/payable", requirePermission(PERMISSION_KEYS.ACCOUNTS_PAYABLE), async (c) => {
  const jwt = c.get("jwt");
  const purchases = await prisma.purchase.findMany({
    where: { organizationId: jwt.orgId, terms: "CREDITO", status: { not: "SIN_RECIBIR" } },
    include: {
      supplier: true,
      payableSurcharges: true,
      _count: { select: { payablePayments: true } },
    },
    orderBy: { purchaseDate: "desc" },
  });
  const rows = purchases
    .map((p) => {
      const surchargesTotal = p.payableSurcharges.reduce((a, x) => a + x.amount, 0);
      return {
        purchaseId: p.id,
        reference: p.reference,
        supplier: p.supplier,
        total: p.total,
        surchargesTotal,
        paid: p.paid,
        balance: p.total + surchargesTotal - p.paid,
        purchaseDate: p.purchaseDate,
        paymentsCount: p._count.payablePayments,
      };
    })
    .filter((r) => r.balance > 0.009);
  return c.json(rows);
});

api.get("/accounts/payable/export.xlsx", requirePermission(PERMISSION_KEYS.ACCOUNTS_PAYABLE), async (c) => {
  const jwt = c.get("jwt");
  const [purchases, org] = await Promise.all([
    prisma.purchase.findMany({
      where: { organizationId: jwt.orgId, terms: "CREDITO", status: { not: "SIN_RECIBIR" } },
      include: { supplier: true, payableSurcharges: true },
      orderBy: { purchaseDate: "desc" },
      take: 1500,
    }),
    prisma.organization.findUnique({ where: { id: jwt.orgId } }),
  ]);
  const rows = purchases
    .map((p) => {
      const surchargesTotal = p.payableSurcharges.reduce((a, x) => a + x.amount, 0);
      return {
        reference: p.reference,
        purchaseDate: p.purchaseDate,
        supplierName: p.supplier?.name ?? "Sin proveedor",
        total: p.total,
        surchargesTotal,
        paid: p.paid,
        balance: p.total + surchargesTotal - p.paid,
      };
    })
    .filter((r) => r.balance > 0.009);
  const buf = await buildPayablesExcelBuffer(
    { name: org?.name ?? "Empresa", currencySymbol: org?.currencySymbol },
    rows,
  );
  return new Response(new Uint8Array(buf), {
    status: 200,
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="cuentas-por-pagar.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
});

api.get("/accounts/payable/:purchaseId/payments", requirePermission(PERMISSION_KEYS.ACCOUNTS_PAYABLE), async (c) => {
  const jwt = c.get("jwt");
  const purchaseId = c.req.param("purchaseId");
  const purchase = await prisma.purchase.findFirst({ where: { id: purchaseId, organizationId: jwt.orgId }, select: { id: true } });
  if (!purchase) return c.json({ error: "Compra no encontrada" }, 404);
  const payments = await prisma.payablePayment.findMany({
    where: { purchaseId, organizationId: jwt.orgId },
    include: { user: { select: { id: true, displayName: true, username: true } } },
    orderBy: { paymentDate: "desc" },
  });
  return c.json(payments);
});

api.patch("/accounts/payable/payments/:paymentId", requirePermission(PERMISSION_KEYS.ACCOUNTS_PAYABLE), async (c) => {
  const jwt = c.get("jwt");
  const paymentId = c.req.param("paymentId");
  const body = await c.req.json<{
    amount?: number;
    paymentMethod?: string;
    reference?: string | null;
    bankName?: string | null;
    checkNumber?: string | null;
    notes?: string | null;
  }>();
  try {
    const updated = await prisma.$transaction(async (tx) => {
      const existing = await tx.payablePayment.findFirst({
        where: { id: paymentId, organizationId: jwt.orgId },
      });
      if (!existing) throw new Error("PAYMENT_NOT_FOUND");
      await lockRows(tx, "Purchase", [existing.purchaseId]);
      const fresh = await tx.purchase.findFirst({
        where: { id: existing.purchaseId, organizationId: jwt.orgId },
        include: { payableSurcharges: true },
      });
      if (!fresh) throw new Error("PURCHASE_NOT_FOUND");

      const nextAmount = body.amount !== undefined ? Number(body.amount) : existing.amount;
      if (!Number.isFinite(nextAmount) || nextAmount <= 0) throw new Error("INVALID_AMOUNT");
      const delta = nextAmount - existing.amount;
      const maxBalance = fresh.total + fresh.payableSurcharges.reduce((a, x) => a + x.amount, 0) - fresh.paid;
      if (delta > maxBalance + 0.005) throw new Error("EXCEEDS_BALANCE");

      const nextMethod = body.paymentMethod !== undefined ? normalizePaymentMethod(body.paymentMethod) : existing.paymentMethod;
      if (Math.abs(delta) > 0.0001) {
        await tx.purchase.update({
          where: { id: fresh.id },
          data: { paid: Math.max(0, fresh.paid + delta) },
        });
      }
      let nextCashMovementId = existing.cashMovementId;
      if (existing.cashMovementId && nextMethod !== "EFECTIVO") {
        await tx.cashMovement.deleteMany({ where: { id: existing.cashMovementId, organizationId: jwt.orgId } });
        nextCashMovementId = null;
      } else if (existing.cashMovementId && Math.abs(delta) > 0.0001) {
        await tx.cashMovement.updateMany({
          where: { id: existing.cashMovementId, organizationId: jwt.orgId },
          data: { amount: nextAmount },
        });
      }
      return tx.payablePayment.update({
        where: { id: existing.id },
        data: {
          amount: nextAmount,
          paymentMethod: nextMethod,
          cashMovementId: nextCashMovementId,
          reference: body.reference !== undefined ? strOrEmpty(body.reference).slice(0, 80) || null : existing.reference,
          bankName: body.bankName !== undefined ? strOrEmpty(body.bankName).slice(0, 80) || null : existing.bankName,
          checkNumber: body.checkNumber !== undefined ? strOrEmpty(body.checkNumber).slice(0, 60) || null : existing.checkNumber,
          notes: body.notes !== undefined ? strOrEmpty(body.notes).slice(0, 300) || null : existing.notes,
        },
        include: { user: { select: { id: true, displayName: true, username: true } } },
      });
    });
    return c.json(updated);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (msg === "PAYMENT_NOT_FOUND") return c.json({ error: "Pago no encontrado" }, 404);
    if (msg === "PURCHASE_NOT_FOUND") return c.json({ error: "Compra no encontrada" }, 404);
    if (msg === "INVALID_AMOUNT") return c.json({ error: "Monto inválido" }, 400);
    if (msg === "EXCEEDS_BALANCE") return c.json({ error: "El nuevo monto excede el saldo pendiente" }, 400);
    throw e;
  }
});

api.delete("/accounts/payable/payments/:paymentId", requirePermission(PERMISSION_KEYS.ACCOUNTS_PAYABLE), async (c) => {
  const jwt = c.get("jwt");
  const paymentId = c.req.param("paymentId");
  try {
    await prisma.$transaction(async (tx) => {
      const existing = await tx.payablePayment.findFirst({
        where: { id: paymentId, organizationId: jwt.orgId },
      });
      if (!existing) throw new Error("PAYMENT_NOT_FOUND");
      await lockRows(tx, "Purchase", [existing.purchaseId]);
      const fresh = await tx.purchase.findFirst({ where: { id: existing.purchaseId, organizationId: jwt.orgId } });
      if (fresh) {
        await tx.purchase.update({
          where: { id: fresh.id },
          data: { paid: Math.max(0, fresh.paid - existing.amount) },
        });
      }
      if (existing.cashMovementId) {
        await tx.cashMovement.deleteMany({ where: { id: existing.cashMovementId, organizationId: jwt.orgId } });
      }
      await tx.payablePayment.delete({ where: { id: existing.id } });
    });
    return c.json({ ok: true });
  } catch (e) {
    if (e instanceof Error && e.message === "PAYMENT_NOT_FOUND") return c.json({ error: "Pago no encontrado" }, 404);
    throw e;
  }
});

api.get("/accounts/payable/payments/:paymentId/pdf", requirePermission(PERMISSION_KEYS.ACCOUNTS_PAYABLE), async (c) => {
  const jwt = c.get("jwt");
  const paymentId = c.req.param("paymentId");
  const [p, org] = await Promise.all([
    prisma.payablePayment.findFirst({
      where: { id: paymentId, organizationId: jwt.orgId },
      include: {
        user: { select: { displayName: true, username: true } },
        purchase: { include: { supplier: true, payableSurcharges: true } },
      },
    }),
    prisma.organization.findUnique({ where: { id: jwt.orgId } }),
  ]);
  if (!p) return c.json({ error: "Comprobante no encontrado" }, 404);
  const surcharges = p.purchase.payableSurcharges.reduce((a, x) => a + x.amount, 0);
  const balance = Math.max(0, p.purchase.total + surcharges - p.purchase.paid);
  const buf = await buildPayableReceiptPdfBuffer(
    {
      name: org?.name ?? "Empresa",
      slogan: org?.slogan,
      taxId: org?.taxId,
      taxIdType: org?.taxIdType,
      phone: org?.phone,
      email: org?.email,
      address: org?.address,
      city: org?.city,
      currencySymbol: org?.currencySymbol,
      logoUrl: org?.logoUrl,
    },
    {
      receiptNumber: p.receiptNumber ?? p.id.slice(0, 8),
      paymentDate: p.paymentDate,
      paymentMethod: p.paymentMethod,
      amount: p.amount,
      reference: p.reference,
      bankName: p.bankName,
      checkNumber: p.checkNumber,
      notes: p.notes,
      userDisplay: p.user?.displayName || p.user?.username || null,
      purchaseRef: p.purchase.reference ?? p.purchase.id.slice(0, 8),
      purchaseTotal: p.purchase.total,
      purchaseSurcharges: surcharges,
      purchasePaidAfter: p.purchase.paid,
      purchaseBalanceAfter: balance,
      supplier: p.purchase.supplier,
    },
  );
  const raw = (p.receiptNumber ?? p.id.slice(0, 8)).replace(/[^\w.\-]+/g, "_");
  return new Response(new Uint8Array(buf), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="pago-${raw}.pdf"`,
      "Cache-Control": "no-store",
    },
  });
});

api.post("/accounts/payable/:purchaseId/surcharge", requirePermission(PERMISSION_KEYS.ACCOUNTS_PAYABLE), async (c) => {
  const jwt = c.get("jwt");
  const purchaseId = c.req.param("purchaseId");
  const body = await c.req.json<{ amount: number; note?: string | null }>();
  const amount = Number(body.amount);
  if (!amount || amount <= 0 || !Number.isFinite(amount)) return c.json({ error: "Monto inválido" }, 400);
  const purchase = await prisma.purchase.findFirst({
    where: { id: purchaseId, organizationId: jwt.orgId, terms: "CREDITO" },
  });
  if (!purchase) return c.json({ error: "Compra no encontrada" }, 404);
  const note = typeof body.note === "string" ? body.note.trim().slice(0, 500) : null;
  const row = await prisma.payableSurcharge.create({
    data: { purchaseId, amount, note: note || null, userId: jwt.sub },
  });
  return c.json(row);
});

api.post("/accounts/payable/:purchaseId/pay", requirePermission(PERMISSION_KEYS.ACCOUNTS_PAYABLE), async (c) => {
  const jwt = c.get("jwt");
  const purchaseId = c.req.param("purchaseId");
  const body = await c.req.json<{
    amount: number;
    paymentMethod?: string;
    reference?: string | null;
    bankName?: string | null;
    checkNumber?: string | null;
    notes?: string | null;
    registerCashMovement?: boolean;
  }>();
  const amount = Number(body.amount);
  if (!Number.isFinite(amount) || amount <= 0) return c.json({ error: "Monto inválido" }, 400);
  const paymentMethod = normalizePaymentMethod(body.paymentMethod);
  const reference = strOrEmpty(body.reference).slice(0, 80) || null;
  const bankName = strOrEmpty(body.bankName).slice(0, 80) || null;
  const checkNumber = strOrEmpty(body.checkNumber).slice(0, 60) || null;
  const notes = strOrEmpty(body.notes).slice(0, 300) || null;

  const purchase = await prisma.purchase.findFirst({
    where: { id: purchaseId, organizationId: jwt.orgId, terms: "CREDITO" },
    include: { payableSurcharges: true },
  });
  if (!purchase) return c.json({ error: "Compra no encontrada" }, 404);
  try {
    const out = await prisma.$transaction(async (tx) => {
      await lockRows(tx, "Purchase", [purchaseId]);
      const fresh = await tx.purchase.findFirst({
        where: { id: purchaseId, organizationId: jwt.orgId },
        include: { payableSurcharges: true },
      });
      if (!fresh) throw new Error("PURCHASE_NOT_FOUND");
      const balance = fresh.total + fresh.payableSurcharges.reduce((a, x) => a + x.amount, 0) - fresh.paid;
      if (amount > balance + 0.005) throw new Error("EXCEEDS_BALANCE");

      const sess =
        paymentMethod === "EFECTIVO"
          ? await requireOpenCashSession(tx, jwt.orgId, jwt.sub, undefined, isAdminJwt(jwt))
          : null;

      const u = await tx.purchase.update({
        where: { id: purchaseId },
        data: { paid: { increment: amount } },
      });
      let cmId: string | null = null;
      if (sess) {
        const cm = await tx.cashMovement.create({
          data: {
            organizationId: jwt.orgId,
            sessionId: sess.id,
            userId: jwt.sub,
            category: "GASTO",
            amount,
            note: `Pago CxP compra ${purchase.reference ?? purchaseId}`,
          },
        });
        cmId = cm.id;
      }
      const receiptNumber = await allocateDocumentNumber(tx, jwt.orgId, "PAYABLE_RECEIPT", "PAG-", 5, () =>
        tx.payablePayment.count({ where: { organizationId: jwt.orgId } }),
      );
      const payment = await tx.payablePayment.create({
        data: {
          organizationId: jwt.orgId,
          purchaseId: fresh.id,
          userId: jwt.sub,
          cashSessionId: sess?.id ?? null,
          cashMovementId: cmId,
          receiptNumber,
          amount,
          paymentMethod,
          reference,
          bankName,
          checkNumber,
          notes,
        },
        include: { user: { select: { id: true, displayName: true, username: true } } },
      });
      return { ...u, payment };
    });
    return c.json(out);
  } catch (e) {
    if (e instanceof Error && e.message === "CASH_SESSION_REQUIRED") {
      return c.json({ error: "Abra una caja antes de registrar pagos en efectivo (o seleccione otra forma de pago)." }, 400);
    }
    if (e instanceof Error && e.message === "EXCEEDS_BALANCE") return c.json({ error: "Excede saldo" }, 400);
    if (e instanceof Error && e.message === "PURCHASE_NOT_FOUND") return c.json({ error: "Compra no encontrada" }, 404);
    throw e;
  }
});

api.get("/quotes", async (c) => {
  const jwt = c.get("jwt");
  return c.json(
    await prisma.quote.findMany({
      where: { organizationId: jwt.orgId },
      orderBy: { createdAt: "desc" },
      take: 300,
      include: { customer: true, lines: { include: { product: true } } },
    })
  );
});

api.get("/quotes/export.xlsx", async (c) => {
  const jwt = c.get("jwt");
  const [quotes, org] = await Promise.all([
    prisma.quote.findMany({
      where: { organizationId: jwt.orgId },
      orderBy: { createdAt: "desc" },
      take: 1000,
      include: { customer: true },
    }),
    prisma.organization.findUnique({ where: { id: jwt.orgId } }),
  ]);
  const buf = await buildQuotesExcelBuffer(
    { name: org?.name ?? "Empresa", currencySymbol: org?.currencySymbol },
    quotes,
  );
  return new Response(new Uint8Array(buf), {
    status: 200,
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="cotizaciones.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
});

api.get("/quotes/:id", async (c) => {
  const jwt = c.get("jwt");
  const q = await prisma.quote.findFirst({
    where: { id: c.req.param("id"), organizationId: jwt.orgId },
    include: { customer: true, lines: { include: { product: true } } },
  });
  if (!q) return c.json({ error: "No encontrado" }, 404);
  return c.json(q);
});

api.get("/quotes/:id/pdf", async (c) => {
  const jwt = c.get("jwt");
  const [q, org] = await Promise.all([
    prisma.quote.findFirst({
      where: { id: c.req.param("id"), organizationId: jwt.orgId },
      include: { customer: true, lines: { include: { product: true } } },
    }),
    prisma.organization.findUnique({ where: { id: jwt.orgId } }),
  ]);
  if (!q) return c.json({ error: "No encontrado" }, 404);
  const buf = await buildQuotePdfBuffer(
    {
      name: org?.name ?? "Empresa",
      slogan: org?.slogan,
      taxId: org?.taxId,
      taxIdType: org?.taxIdType,
      phone: org?.phone,
      email: org?.email,
      address: org?.address,
      city: org?.city,
      currencySymbol: org?.currencySymbol,
      logoUrl: org?.logoUrl,
    },
    q,
  );
  const raw = (q.quoteNumber ?? q.id.slice(0, 8)).replace(/[^\w.\-]+/g, "_");
  return new Response(new Uint8Array(buf), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="cotizacion-${raw}.pdf"`,
      "Cache-Control": "no-store",
    },
  });
});

api.post("/quotes", async (c) => {
  const jwt = c.get("jwt");
  const body = await c.req.json<{
    customerId?: string | null;
    notes?: string;
    validUntil?: string | null;
    serviceLabel?: string | null;
    priceTier?: number;
    lines: { productId: string; qty: number; unitPrice?: number; discountPercent?: number }[];
  }>();
  if (!Array.isArray(body.lines) || !body.lines.length) return c.json({ error: "Agregue líneas" }, 400);
  const priceTier = Math.min(4, Math.max(1, Number(body.priceTier) || 1));
  const serviceLabel =
    body.serviceLabel === undefined || body.serviceLabel === null
      ? null
      : String(body.serviceLabel).trim().slice(0, 120) || null;

  let quote;
  try {
  quote = await prisma.$transaction(async (tx) => {
    let subtotal = 0;
    let tax = 0;
    const linesData: { productId: string; qty: number; unitPrice: number; discountPercent: number; taxPercent: number; lineTotal: number }[] = [];

    for (const line of body.lines) {
      line.qty = Number(line.qty);
      if (!Number.isFinite(line.qty) || line.qty <= 0) throw new Error("INVALID_QTY");
      const product = await tx.product.findFirst({
        where: { id: line.productId, organizationId: jwt.orgId },
      });
      if (!product) throw new Error("PRODUCT_NOT_FOUND");
      if (product.productType === "INSUMO") throw new Error("INSUMO_NOT_SALEABLE");
      const { unitPrice, discountPercent } = authorizedLinePrice({
        product,
        qty: line.qty,
        priceTier,
        requestedUnitPrice: line.unitPrice,
        requestedDiscountPercent: line.discountPercent,
        canOverride:
          jwt.role === "admin" || (jwt.perms?.includes(PERMISSION_KEYS.SALES_PRICE_OVERRIDE) ?? false),
      });
      assertValidUnitPrice(unitPrice);
      const lineTotal = unitPrice * line.qty * (1 - discountPercent / 100);
      const taxPercent = product.taxPercent;
      const split = splitTaxIncluded(lineTotal, taxPercent);
      subtotal += split.net;
      tax += split.tax;
      linesData.push({ productId: product.id, qty: line.qty, unitPrice, discountPercent, taxPercent, lineTotal });
    }

    const total = subtotal + tax;
    const quoteCustomerId = typeof body.customerId === "string" && body.customerId.trim() ? body.customerId.trim() : null;
    if (quoteCustomerId && !(await tx.customer.findFirst({ where: { id: quoteCustomerId, organizationId: jwt.orgId }, select: { id: true } }))) {
      throw new Error("CUSTOMER_NOT_FOUND");
    }
    const quoteNumber = await allocateDocumentNumber(tx, jwt.orgId, "QUOTE", "COT-", 5, () =>
      tx.quote.count({ where: { organizationId: jwt.orgId } })
    );
    return tx.quote.create({
      data: {
        organizationId: jwt.orgId,
        userId: jwt.sub,
        customerId: quoteCustomerId,
        quoteNumber,
        priceTier,
        subtotal,
        tax,
        total,
        notes: body.notes,
        validUntil: body.validUntil ? new Date(body.validUntil) : null,
        serviceLabel,
        lines: { create: linesData },
      },
      include: { lines: { include: { product: true } }, customer: true },
    });
  });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (msg === "PRICE_OVERRIDE_FORBIDDEN")
      return c.json({ error: "No tiene permiso para cotizar a un precio distinto del catalogo." }, 403);
    if (msg === "PRODUCT_NOT_FOUND") return c.json({ error: "Producto no encontrado" }, 400);
    if (msg === "INSUMO_NOT_SALEABLE") return c.json({ error: "Los insumos no se incluyen en cotizaciones" }, 400);
    if (msg === "INVALID_QTY") return c.json({ error: "Todas las líneas deben tener una cantidad mayor que cero" }, 400);
    if (msg === "INVALID_PRICE") return c.json({ error: "El precio de cada línea debe ser mayor o igual a cero" }, 400);
    if (msg === "CUSTOMER_NOT_FOUND") return c.json({ error: "Cliente no encontrado" }, 400);
    throw e;
  }

  return c.json(quote, 201);
});

api.patch("/quotes/:id", async (c) => {
  const jwt = c.get("jwt");
  const id = c.req.param("id");
  const body = await c.req.json<{
    customerId?: string | null;
    notes?: string | null;
    validUntil?: string | null;
    serviceLabel?: string | null;
    priceTier?: number;
    lines: { productId: string; qty: number; unitPrice?: number; discountPercent?: number }[];
  }>();
  if (!Array.isArray(body.lines) || !body.lines.length) return c.json({ error: "Agregue líneas" }, 400);
  const serviceLabelPatch =
    body.serviceLabel === undefined
      ? undefined
      : body.serviceLabel === null || body.serviceLabel === ""
        ? null
        : String(body.serviceLabel).trim().slice(0, 120) || null;

  const existing = await prisma.quote.findFirst({
    where: { id, organizationId: jwt.orgId },
  });
  if (!existing) return c.json({ error: "No encontrado" }, 404);
  if (existing.status === "CONVERTIDA") return c.json({ error: "No se puede editar una cotización ya convertida" }, 400);
  const priceTier = Math.min(4, Math.max(1, Number(body.priceTier ?? existing.priceTier) || 1));

  let updated;
  try {
    updated = await prisma.$transaction(async (tx) => {
      let subtotal = 0;
      let tax = 0;
      const linesData: { productId: string; qty: number; unitPrice: number; discountPercent: number; taxPercent: number; lineTotal: number }[] =
        [];

      const quoteCanOverride = await jwtUserHasPermission(jwt, PERMISSION_KEYS.SALES_PRICE_OVERRIDE);
      for (const line of body.lines) {
        line.qty = Number(line.qty);
        if (!Number.isFinite(line.qty) || line.qty <= 0) throw new Error("INVALID_QTY");
        const product = await tx.product.findFirst({
          where: { id: line.productId, organizationId: jwt.orgId },
        });
        if (!product) throw new Error("PRODUCT_NOT_FOUND");
        if (product.productType === "INSUMO") throw new Error("INSUMO_NOT_SALEABLE");
        const { unitPrice, discountPercent } = authorizedLinePrice({
          product,
          qty: line.qty,
          priceTier,
          requestedUnitPrice: line.unitPrice,
          requestedDiscountPercent: line.discountPercent,
          canOverride: quoteCanOverride,
        });
        assertValidUnitPrice(unitPrice);
        const lineTotal = unitPrice * line.qty * (1 - discountPercent / 100);
        const taxPercent = product.taxPercent;
        const split = splitTaxIncluded(lineTotal, taxPercent);
        subtotal += split.net;
        tax += split.tax;
        linesData.push({ productId: product.id, qty: line.qty, unitPrice, discountPercent, taxPercent, lineTotal });
      }

      const total = subtotal + tax;
      await tx.quoteLine.deleteMany({ where: { quoteId: id } });

      const data: {
        priceTier: number;
        subtotal: number;
        tax: number;
        total: number;
        notes?: string | null;
        validUntil?: Date | null;
        customerId?: string | null;
        serviceLabel?: string | null;
      } = {
        priceTier,
        subtotal,
        tax,
        total,
      };
      if (body.notes !== undefined) {
        data.notes = body.notes === null || body.notes === "" ? null : body.notes;
      }
      if (body.validUntil !== undefined) {
        data.validUntil = body.validUntil ? new Date(body.validUntil) : null;
      }
      if (body.customerId !== undefined) {
        data.customerId = strOrEmpty(body.customerId) || null;
        if (data.customerId && !(await tx.customer.findFirst({ where: { id: data.customerId, organizationId: jwt.orgId }, select: { id: true } }))) {
          throw new Error("CUSTOMER_NOT_FOUND");
        }
      }
      if (serviceLabelPatch !== undefined) {
        data.serviceLabel = serviceLabelPatch;
      }

      await tx.quote.update({
        where: { id },
        data: {
          ...data,
          lines: { create: linesData },
        },
      });

      return tx.quote.findFirst({
        where: { id },
        include: { customer: true, lines: { include: { product: true } } },
      });
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (msg === "PRODUCT_NOT_FOUND") return c.json({ error: "Producto no encontrado" }, 400);
    if (msg === "INSUMO_NOT_SALEABLE") return c.json({ error: "Los insumos no se incluyen en cotizaciones" }, 400);
    if (msg === "INVALID_QTY") return c.json({ error: "Todas las líneas deben tener una cantidad mayor que cero" }, 400);
    if (msg === "INVALID_PRICE") return c.json({ error: "El precio de cada línea debe ser mayor o igual a cero" }, 400);
    if (msg === "PRICE_OVERRIDE_FORBIDDEN")
      return c.json({ error: "No tiene permiso para cotizar a un precio distinto del catalogo." }, 403);
    if (msg === "CUSTOMER_NOT_FOUND") return c.json({ error: "Cliente no encontrado" }, 400);
    throw e;
  }

  return c.json(updated);
});

api.post("/quotes/:id/duplicate", async (c) => {
  const jwt = c.get("jwt");
  const id = c.req.param("id");
  const src = await prisma.quote.findFirst({
    where: { id, organizationId: jwt.orgId },
    include: { lines: true },
  });
  if (!src) return c.json({ error: "Cotización no encontrada" }, 404);
  const dup = await prisma.$transaction(async (tx) => {
    const quoteNumber = await allocateDocumentNumber(tx, jwt.orgId, "QUOTE", "COT-", 5, () =>
      tx.quote.count({ where: { organizationId: jwt.orgId } })
    );
    return tx.quote.create({
      data: {
        organizationId: jwt.orgId,
        userId: jwt.sub,
        customerId: src.customerId,
        quoteNumber,
        priceTier: src.priceTier,
        status: "BORRADOR",
        validUntil: src.validUntil,
        subtotal: src.subtotal,
        tax: src.tax,
        total: src.total,
        notes: src.notes,
        serviceLabel: src.serviceLabel,
        lines: {
          create: src.lines.map((l) => ({
            productId: l.productId,
            qty: l.qty,
            unitPrice: l.unitPrice,
            discountPercent: l.discountPercent ?? 0,
            taxPercent: l.taxPercent,
            lineTotal: l.lineTotal,
          })),
        },
      },
      include: { customer: true, lines: { include: { product: true } } },
    });
  });
  return c.json(dup, 201);
});

api.delete("/quotes/:id", async (c) => {
  const jwt = c.get("jwt");
  const id = c.req.param("id");
  const q = await prisma.quote.findFirst({ where: { id, organizationId: jwt.orgId } });
  if (!q) return c.json({ error: "Cotización no encontrada" }, 404);
  if (q.status === "CONVERTIDA") {
    return c.json({ error: "No se puede eliminar una cotización ya convertida en venta." }, 400);
  }
  await prisma.quote.delete({ where: { id: q.id } });
  return c.json({ ok: true });
});

api.post("/quotes/:id/convert-to-sale", async (c) => {
  const jwt = c.get("jwt");
  const id = c.req.param("id");
  const convertBody = (await c.req.json().catch(() => ({}))) as {
    terms?: string;
    paid?: number;
    customerId?: string | null;
    paymentReference?: string;
    amountTendered?: number;
  };
  const terms = normalizeSaleTerms(convertBody.terms ?? "CONTADO");
  if (terms === "TRANSFERENCIA" && !String(convertBody.paymentReference ?? "").trim()) {
    return c.json({ error: "Escriba el número de la transferencia.", code: "PAYMENT_REFERENCE_REQUIRED" }, 400);
  }
  const quote = await prisma.quote.findFirst({
    where: { id, organizationId: jwt.orgId },
    include: { lines: true },
  });
  if (!quote) return c.json({ error: "No encontrado" }, 404);
  if (quote.status === "CONVERTIDA") return c.json({ error: "Ya convertida" }, 400);

  const bodyCust =
    typeof convertBody.customerId === "string" && convertBody.customerId.trim()
      ? convertBody.customerId.trim()
      : null;
  const resolvedCustomerId = bodyCust ?? quote.customerId;
  if (resolvedCustomerId) {
    const cust = await prisma.customer.findFirst({
      where: { id: resolvedCustomerId, organizationId: jwt.orgId },
      select: { id: true },
    });
    if (!cust) return c.json({ error: "Cliente no encontrado" }, 400);
  }
  if (isCreditSaleTerm(terms) && !resolvedCustomerId) {
    return c.json(
      { error: "Las ventas a crédito requieren un cliente (asígnelo a la cotización o envíe customerId)" },
      400
    );
  }

  const localContext = await ensureDefaultBranchDevice(jwt.orgId);
  try {
  // Igual que la venta normal: con "Permitir vender aunque exceda la existencia"
  // activado, convertir una cotización o preventa tampoco exige existencia.
  const convertSettings = await prisma.organizationSettings.findUnique({ where: { organizationId: jwt.orgId }, select: { generalJson: true } });
  const convertPosBehavior = (JSON.parse(convertSettings?.generalJson || "{}") as { posBehavior?: { warnOutOfStock?: unknown } }).posBehavior;
  const convertAllowOversell = convertPosBehavior?.warnOutOfStock === true;
  const sale = await prisma.$transaction(async (tx) => {
    // Bloquear la cotizacion: dos clics en "convertir" ya no crean dos ventas
    // ni descuentan el inventario dos veces.
    await lockRows(tx, "Quote", [quote.id]);
    const fresh = await tx.quote.findFirst({ where: { id: quote.id, organizationId: jwt.orgId }, include: { lines: true } });
    if (!fresh) throw new Error("QUOTE_NOT_FOUND");
    if (fresh.status === "CONVERTIDA") throw new Error("QUOTE_ALREADY_CONVERTED");
    if (fresh.lines.length === 0 || fresh.lines.some((l) => !(l.qty > 0) || !(l.unitPrice >= 0))) throw new Error("PRODUCT_NOT_FOUND");

    const lockedConvertProducts = await lockAndAssertSaleStock(tx, jwt.orgId, fresh.lines, convertAllowOversell);
    // Igual que en POST /sales: un producto desactivado después de cotizar no se vende.
    if (fresh.lines.some((l) => lockedConvertProducts.get(l.productId)?.active === false)) throw new Error("PRODUCT_INACTIVE");
    let subtotal = 0;
    let tax = 0;
    const saleLines: { productId: string; qty: number; unitPrice: number; unitCost: number; discountPercent: number; taxPercent: number; lineTotal: number }[] = [];
    for (const l of fresh.lines) {
      const disc = Math.min(100, Math.max(0, Number(l.discountPercent ?? 0) || 0));
      const lineTotal = l.unitPrice * l.qty * (1 - disc / 100);
      const split = splitTaxIncluded(lineTotal, l.taxPercent);
      subtotal += split.net;
      tax += split.tax;
      saleLines.push({
        productId: l.productId,
        qty: l.qty,
        unitPrice: l.unitPrice,
        unitCost: Number(lockedConvertProducts.get(l.productId)?.cost) || 0,
        discountPercent: disc,
        taxPercent: l.taxPercent,
        lineTotal,
      });
    }
    const total = subtotal + tax;
    const paid = resolveSalePaid(total, terms, convertBody.paid);
    const payment = resolveSalePayment(terms, total, convertBody);
    const { id: cashSessionId } = await requireSaleCashSession(tx, jwt);
    const saleDate = new Date();
    const stSet = await tx.organizationSettings.findUnique({ where: { organizationId: jwt.orgId } });
    assertSarRangeValidUntil(JSON.parse(stSet?.invoiceJson || "{}") as Record<string, unknown>, saleDate);
    // Antes: `count + 1`, que repetia numeros y chocaba con la serie normal.
    const invoiceNumber = await allocateSaleInvoiceNumber(tx, jwt.orgId, localContext);
    const s = await tx.sale.create({
      data: {
        organizationId: jwt.orgId,
        branchId: localContext.branch.id,
        deviceId: localContext.device.id,
        originDeviceId: localContext.device.id,
        userId: jwt.sub,
        customerId: resolvedCustomerId,
        invoiceNumber,
        terms,
        notes: `Desde cotización ${fresh.quoteNumber}`,
        priceTier: 1,
        subtotal,
        tax,
        total,
        paid,
        ...payment,
        cashSessionId,
        saleDate,
        dueDate: saleDueDate(terms, saleDate),
        syncStatus: "PENDING",
        lines: { create: saleLines },
      },
    });
    for (const line of saleLines) {
      const prod = await tx.product.findUnique({ where: { id: line.productId } });
      if (prod?.productType === "SERVICIO") continue;
      if (prod?.productType === "KIT") {
        await decrementStockForKitSale(tx, jwt.orgId, prod.id, line.qty);
        continue;
      }
      await adjustProductStock(tx, jwt.orgId, line.productId, -line.qty);
    }
    await tx.quote.update({ where: { id: fresh.id }, data: { status: "CONVERTIDA" } });
    return tx.sale.findUnique({
      where: { id: s.id },
      include: {
        lines: { include: { product: true } },
        customer: true,
        user: { select: { id: true, displayName: true, username: true } },
      },
    });
  });
  return c.json(sale);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (msg === "QUOTE_ALREADY_CONVERTED") return c.json({ error: "Ya convertida" }, 400);
    if (msg === "QUOTE_NOT_FOUND") return c.json({ error: "No encontrado" }, 404);
    if (msg === "PRODUCT_INACTIVE") {
      return c.json({ error: "Un producto de la cotización está desactivado. Actívelo en Productos o quítelo antes de convertir.", code: "PRODUCT_INACTIVE" }, 400);
    }
    if (msg === "INSUFFICIENT_STOCK") return c.json({ error: "Stock insuficiente" }, 400);
    if (msg === "CASH_SESSION_REQUIRED") return c.json({ error: "Abra su caja del día antes de generar la factura.", code: "CASH_SESSION_REQUIRED" }, 400);
    if (msg === "SAR_RANGE_EXHAUSTED") return c.json({ error: "Rango de facturación SAR agotado; actualice configuración" }, 400);
    if (msg === "SAR_AUTH_EXPIRED") return c.json({ error: "Autorización SAR vencida; revise configuración" }, 400);
    if (["PRODUCT_NOT_FOUND", "INSUMO_NOT_SALEABLE", "KIT_EMPTY", "KIT_BAD_COMPONENT"].includes(msg)) {
      return c.json({ error: "No se pudo convertir (stock o datos)" }, 400);
    }
    throw e;
  }
});

api.get("/orders", async (c) => {
  const jwt = c.get("jwt");
  return c.json(
    await prisma.supplierOrder.findMany({
      where: { organizationId: jwt.orgId },
      orderBy: { createdAt: "desc" },
      take: 300,
      include: { supplier: true, lines: { include: { product: true } } },
    })
  );
});

api.get("/orders/suggested", async (c) => {
  const jwt = c.get("jwt");
  const supplierId = c.req.query("supplierId")?.trim() || null;
  const allLowStock = c.req.query("all") === "1";

  const products = await prisma.product.findMany({
    where: { organizationId: jwt.orgId, active: true, productType: "PRODUCTO" },
    select: { id: true, sku: true, name: true, stock: true, minStock: true, cost: true, supplierId: true, unit: true },
    orderBy: { name: "asc" },
    take: 2000,
  });

  const lowStock = products.filter((p) => p.stock <= p.minStock);
  if (!supplierId || allLowStock) {
    return c.json({
      items: lowStock.map((p) => ({
        productId: p.id,
        sku: p.sku,
        name: p.name,
        stock: p.stock,
        minStock: p.minStock,
        suggestedQty: Math.max(1, Math.ceil(Math.max(p.minStock - p.stock, p.minStock, 1))),
        unitPrice: p.cost,
      })),
    });
  }

  const pastLines = await prisma.purchaseLine.findMany({
    where: { purchase: { organizationId: jwt.orgId, supplierId, deletedAt: null, status: { not: "SIN_RECIBIR" } } },
    select: { productId: true, unitCost: true },
    orderBy: { purchase: { purchaseDate: "desc" } },
    take: 1500,
  });
  const lastCostByProd = new Map<string, number>();
  for (const pl of pastLines) {
    if (!lastCostByProd.has(pl.productId)) lastCostByProd.set(pl.productId, pl.unitCost);
  }
  const matched = lowStock.filter((p) => p.supplierId === supplierId || lastCostByProd.has(p.id));
  return c.json({
    items: matched.map((p) => ({
      productId: p.id,
      sku: p.sku,
      name: p.name,
      stock: p.stock,
      minStock: p.minStock,
      suggestedQty: Math.max(1, Math.ceil(Math.max(p.minStock - p.stock, p.minStock, 1))),
      unitPrice: lastCostByProd.get(p.id) ?? p.cost,
    })),
    totalLowStockCount: lowStock.length,
  });
});

api.get("/orders/export.xlsx", async (c) => {
  const jwt = c.get("jwt");
  const [orders, org] = await Promise.all([
    prisma.supplierOrder.findMany({
      where: { organizationId: jwt.orgId },
      orderBy: { createdAt: "desc" },
      take: 1000,
      include: { supplier: true, lines: { include: { product: { select: { cost: true } } } } },
    }),
    prisma.organization.findUnique({ where: { id: jwt.orgId } }),
  ]);
  const buf = await buildOrdersExcelBuffer(
    { name: org?.name ?? "Empresa", currencySymbol: org?.currencySymbol },
    orders,
  );
  return new Response(new Uint8Array(buf), {
    status: 200,
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="pedidos-proveedor.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
});

api.get("/orders/:id/pdf", async (c) => {
  const jwt = c.get("jwt");
  const [order, org] = await Promise.all([
    prisma.supplierOrder.findFirst({
      where: { id: c.req.param("id"), organizationId: jwt.orgId },
      include: { supplier: true, lines: { include: { product: true } } },
    }),
    prisma.organization.findUnique({ where: { id: jwt.orgId } }),
  ]);
  if (!order) return c.json({ error: "Pedido no encontrado" }, 404);
  const buf = await buildSupplierOrderPdfBuffer(
    {
      name: org?.name ?? "Empresa",
      slogan: org?.slogan,
      taxId: org?.taxId,
      taxIdType: org?.taxIdType,
      phone: org?.phone,
      email: org?.email,
      address: org?.address,
      city: org?.city,
      currencySymbol: org?.currencySymbol,
      logoUrl: org?.logoUrl,
    },
    order,
  );
  const raw = (order.orderNumber ?? order.id.slice(0, 8)).replace(/[^\w.\-]+/g, "_");
  return new Response(new Uint8Array(buf), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="pedido-${raw}.pdf"`,
      "Cache-Control": "no-store",
    },
  });
});

api.post("/orders", async (c) => {
  const jwt = c.get("jwt");
  const body = await c.req.json<{
    supplierId?: string | null;
    expectedDate?: string | null;
    notes?: string;
    lines: { productId: string; qty: number; unitPrice?: number | null; notes?: string }[];
  }>();
  if (!Array.isArray(body.lines) || !body.lines.length) return c.json({ error: "Agregue líneas" }, 400);
  const orderProductIds = [...new Set(body.lines.map((l) => l.productId))];
  const ownProducts = await prisma.product.count({ where: { id: { in: orderProductIds }, organizationId: jwt.orgId } });
  if (ownProducts !== orderProductIds.length) return c.json({ error: "Producto no encontrado" }, 400);
  if (body.lines.some((l) => !Number.isFinite(Number(l.qty)) || Number(l.qty) <= 0)) {
    return c.json({ error: "Todas las líneas deben tener una cantidad mayor que cero" }, 400);
  }
  if (body.lines.some((l) => l.unitPrice != null && (!Number.isFinite(Number(l.unitPrice)) || Number(l.unitPrice) < 0))) {
    return c.json({ error: "Precio inválido" }, 400);
  }
  const orderSupplierId = typeof body.supplierId === "string" && body.supplierId.trim() ? body.supplierId.trim() : null;
  if (orderSupplierId && !(await prisma.supplier.findFirst({ where: { id: orderSupplierId, organizationId: jwt.orgId }, select: { id: true } }))) {
    return c.json({ error: "Proveedor no encontrado" }, 400);
  }
  const order = await prisma.$transaction(async (tx) => tx.supplierOrder.create({
    data: {
      organizationId: jwt.orgId,
      userId: jwt.sub,
      supplierId: orderSupplierId,
      orderNumber: await allocateDocumentNumber(tx, jwt.orgId, "SUPPLIER_ORDER", "PED-", 5, () =>
        tx.supplierOrder.count({ where: { organizationId: jwt.orgId } })
      ),
      expectedDate: body.expectedDate ? new Date(body.expectedDate) : null,
      notes: body.notes,
      lines: {
        create: body.lines.map((l) => ({
          productId: l.productId,
          qty: Number(l.qty),
          unitPrice: l.unitPrice ?? null,
          notes: l.notes,
        })),
      },
    },
    include: { lines: { include: { product: true } }, supplier: true },
  }));
  return c.json(order, 201);
});

api.patch("/orders/:id", async (c) => {
  const jwt = c.get("jwt");
  const id = c.req.param("id");
  const body = await c.req.json<{
    supplierId?: string | null;
    expectedDate?: string | null;
    notes?: string | null;
    lines: { productId: string; qty: number; unitPrice?: number | null; notes?: string }[];
  }>();
  const existing = await prisma.supplierOrder.findFirst({ where: { id, organizationId: jwt.orgId } });
  if (!existing) return c.json({ error: "Pedido no encontrado" }, 404);
  if (existing.status === "RECIBIDO" || existing.status === "CANCELADO") {
    return c.json({ error: "Solo se pueden editar pedidos en estado PENDIENTE o ENVIADO." }, 400);
  }
  if (!Array.isArray(body.lines) || !body.lines.length) return c.json({ error: "Agregue líneas" }, 400);
  const prodIds = [...new Set(body.lines.map((l) => l.productId))];
  const ownProducts = await prisma.product.count({ where: { id: { in: prodIds }, organizationId: jwt.orgId } });
  if (ownProducts !== prodIds.length) return c.json({ error: "Producto no encontrado" }, 400);
  if (body.lines.some((l) => !Number.isFinite(Number(l.qty)) || Number(l.qty) <= 0)) {
    return c.json({ error: "Todas las líneas deben tener una cantidad mayor que cero" }, 400);
  }
  const supId = body.supplierId === undefined ? existing.supplierId : body.supplierId?.trim() || null;
  if (supId && !(await prisma.supplier.findFirst({ where: { id: supId, organizationId: jwt.orgId }, select: { id: true } }))) {
    return c.json({ error: "Proveedor no encontrado" }, 400);
  }
  const updated = await prisma.$transaction(async (tx) => {
    await tx.supplierOrderLine.deleteMany({ where: { orderId: id } });
    return tx.supplierOrder.update({
      where: { id },
      data: {
        supplierId: supId,
        expectedDate: body.expectedDate !== undefined ? (body.expectedDate ? new Date(body.expectedDate) : null) : existing.expectedDate,
        notes: body.notes !== undefined ? body.notes?.trim() || null : existing.notes,
        lines: {
          create: body.lines.map((l) => ({
            productId: l.productId,
            qty: Number(l.qty),
            unitPrice: l.unitPrice ?? null,
            notes: l.notes,
          })),
        },
      },
      include: { supplier: true, lines: { include: { product: true } } },
    });
  });
  return c.json(updated);
});

api.post("/orders/:id/duplicate", async (c) => {
  const jwt = c.get("jwt");
  const id = c.req.param("id");
  const src = await prisma.supplierOrder.findFirst({
    where: { id, organizationId: jwt.orgId },
    include: { lines: true },
  });
  if (!src) return c.json({ error: "Pedido no encontrado" }, 404);
  const dup = await prisma.$transaction(async (tx) =>
    tx.supplierOrder.create({
      data: {
        organizationId: jwt.orgId,
        userId: jwt.sub,
        supplierId: src.supplierId,
        orderNumber: await allocateDocumentNumber(tx, jwt.orgId, "SUPPLIER_ORDER", "PED-", 5, () =>
          tx.supplierOrder.count({ where: { organizationId: jwt.orgId } })
        ),
        status: "PENDIENTE",
        expectedDate: src.expectedDate,
        notes: src.notes,
        lines: {
          create: src.lines.map((l) => ({
            productId: l.productId,
            qty: l.qty,
            unitPrice: l.unitPrice,
            notes: l.notes,
          })),
        },
      },
      include: { supplier: true, lines: { include: { product: true } } },
    }),
  );
  return c.json(dup, 201);
});

api.delete("/orders/:id", async (c) => {
  const jwt = c.get("jwt");
  const id = c.req.param("id");
  const order = await prisma.supplierOrder.findFirst({ where: { id, organizationId: jwt.orgId } });
  if (!order) return c.json({ error: "Pedido no encontrado" }, 404);
  if (order.status === "RECIBIDO") {
    return c.json({ error: "No se puede eliminar un pedido ya recibido." }, 400);
  }
  await prisma.supplierOrder.delete({ where: { id: order.id } });
  return c.json({ ok: true });
});

api.post("/orders/:id/convert-to-purchase", requirePermission(PERMISSION_KEYS.PURCHASES_RECORD), async (c) => {
  const jwt = c.get("jwt");
  const id = c.req.param("id");
  const body = (await c.req.json().catch(() => ({}))) as {
    reference?: string;
    terms?: string;
    status?: "RECIBIDA" | "SIN_RECIBIR";
    paid?: number;
    notes?: string;
  };
  const terms = (body.terms ?? "CONTADO").toUpperCase();
  if (terms !== "CONTADO" && terms !== "CREDITO") return c.json({ error: "Términos inválidos (CONTADO o CREDITO)" }, 400);
  const status: "RECIBIDA" | "SIN_RECIBIR" = body.status === "SIN_RECIBIR" ? "SIN_RECIBIR" : "RECIBIDA";

  try {
    const purchase = await prisma.$transaction(async (tx) => {
      // Dos clics en "Recibir" (o "Compra" sobre un pedido ya recibido) creaban
      // dos compras y sumaban el inventario dos veces.
      await lockRows(tx, "SupplierOrder", [id]);
      const order = await tx.supplierOrder.findFirst({
        where: { id, organizationId: jwt.orgId },
        include: { lines: { include: { product: true } } },
      });
      if (!order) throw new Error("ORDER_NOT_FOUND");
      if (order.status === "CANCELADO") throw new Error("ORDER_CANCELLED");
      if (order.status === "RECIBIDO") throw new Error("ORDER_ALREADY_RECEIVED");
      if (order.lines.length === 0) throw new Error("ORDER_EMPTY");

      let subtotal = 0;
      let tax = 0;
      const linesData: { productId: string; qty: number; unitCost: number; taxPercent: number; lineTotal: number }[] = [];
      for (const l of order.lines) {
        if (l.product.productType === "KIT") throw new Error("KIT_NOT_PURCHASABLE");
        const unitCost = l.unitPrice != null ? Number(l.unitPrice) : Number(l.product.cost) || 0;
        const taxPercent = l.product.taxPercent;
        const base = unitCost * l.qty;
        const lineTax = base * (taxPercent / 100);
        subtotal += base;
        tax += lineTax;
        linesData.push({ productId: l.productId, qty: l.qty, unitCost, taxPercent, lineTotal: base + lineTax });
      }
      const total = subtotal + tax;
      let paid =
        status === "SIN_RECIBIR"
          ? 0
          : body.paid !== undefined && body.paid !== null && Number.isFinite(Number(body.paid))
            ? Math.max(0, Number(body.paid))
            : terms === "CONTADO"
              ? total
              : 0;
      if (paid > total) paid = total;
      if (status === "RECIBIDA" && terms === "CONTADO" && paid < total) paid = total;

      const session =
        status === "RECIBIDA" && paid > 0
          ? await requireOpenCashSession(tx, jwt.orgId, jwt.sub, undefined, isAdminJwt(jwt))
          : null;

      const p = await tx.purchase.create({
        data: {
          organizationId: jwt.orgId,
          userId: jwt.sub,
          supplierId: order.supplierId,
          reference: body.reference?.trim() || order.orderNumber || null,
          terms,
          status,
          notes: body.notes?.trim() || `Desde pedido ${order.orderNumber ?? order.id.slice(0, 8)}`,
          subtotal,
          tax,
          total,
          paid,
          lines: { create: linesData },
        },
        include: { supplier: true, lines: { include: { product: true } } },
      });

      if (status === "RECIBIDA") {
        if (session) {
          await tx.cashMovement.create({
            data: {
              organizationId: jwt.orgId,
              sessionId: session.id,
              userId: jwt.sub,
              category: "GASTO",
              amount: paid,
              note: `Pago de compra ${p.reference || p.id}`,
            },
          });
        }
        for (const l of linesData) {
          await adjustProductStock(tx, jwt.orgId, l.productId, l.qty);
          await tx.product.update({ where: { id: l.productId }, data: { cost: l.unitCost } });
        }
      }

      await tx.supplierOrder.update({
        where: { id: order.id },
        data: { status: status === "RECIBIDA" ? "RECIBIDO" : "ENVIADO" },
      });
      return p;
    });
    return c.json(purchase, 201);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (msg === "ORDER_NOT_FOUND") return c.json({ error: "Pedido no encontrado" }, 404);
    if (msg === "ORDER_CANCELLED") return c.json({ error: "No se puede convertir un pedido cancelado." }, 400);
    if (msg === "ORDER_ALREADY_RECEIVED") {
      return c.json({ error: "Este pedido ya se ingresó como compra recibida. Para repetirlo use «Duplicar»." }, 400);
    }
    if (msg === "ORDER_EMPTY") return c.json({ error: "El pedido no tiene líneas." }, 400);
    if (msg === "KIT_NOT_PURCHASABLE") return c.json({ error: "Un combo (KIT) no se ingresa por compra." }, 400);
    if (msg === "CASH_SESSION_REQUIRED") return c.json({ error: "Abra una caja antes de registrar compras pagadas." }, 400);
    throw e;
  }
});

api.patch("/orders/:id/status", async (c) => {
  const jwt = c.get("jwt");
  const id = c.req.param("id");
  const body = await c.req.json<{ status: string }>();
  const ORDER_STATUSES = ["PENDIENTE", "ENVIADO", "RECIBIDO", "CANCELADO"];
  if (!ORDER_STATUSES.includes(String(body.status))) return c.json({ error: "Estado inválido" }, 400);
  const r = await prisma.supplierOrder.updateMany({
    where: { id, organizationId: jwt.orgId },
    data: { status: body.status },
  });
  if (r.count === 0) return c.json({ error: "No encontrado" }, 404);
  return c.json(await prisma.supplierOrder.findUnique({ where: { id }, include: { lines: true } }));
});

function mergeTransferLines(lines: { productId: string; qty: number }[]): { productId: string; qty: number }[] {
  const m = new Map<string, number>();
  for (const l of lines) {
    const q = Number(l.qty);
    if (!Number.isFinite(q)) continue;
    m.set(l.productId, (m.get(l.productId) ?? 0) + q);
  }
  return [...m.entries()].map(([productId, qty]) => ({ productId, qty }));
}

const transferInclude = {
  fromLocation: true,
  toLocation: true,
  user: { select: { id: true, displayName: true, username: true } },
  lines: { include: { product: true } },
} as const;

api.get("/stock-locations", async (c) => {
  const jwt = c.get("jwt");
  const list = await prisma.stockLocation.findMany({
    where: { organizationId: jwt.orgId },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
  });
  return c.json(list);
});

api.post("/stock-locations", requireAdmin, async (c) => {
  const jwt = c.get("jwt");
  const body = await c.req.json<{ code: string; name: string; sortOrder?: number }>();
  const code = strOrEmpty(body.code).toUpperCase();
  if (!code || !strOrEmpty(body.name)) return c.json({ error: "Código y nombre requeridos" }, 400);
  try {
    const row = await prisma.stockLocation.create({
      data: {
        organizationId: jwt.orgId,
        code,
        name: body.name.trim(),
        sortOrder: body.sortOrder ?? 0,
      },
    });
    return c.json(row, 201);
  } catch {
    return c.json({ error: "Código de ubicación duplicado" }, 409);
  }
});

api.patch("/stock-locations/:id", requireAdmin, async (c) => {
  const jwt = c.get("jwt");
  const id = c.req.param("id");
  const body = await c.req.json<{ name?: string; active?: boolean; sortOrder?: number }>();
  const data: Record<string, unknown> = {};
  if (body.name !== undefined) data.name = body.name;
  if (body.active !== undefined) data.active = Boolean(body.active);
  if (body.sortOrder !== undefined) data.sortOrder = Number(body.sortOrder);
  const r = await prisma.stockLocation.updateMany({ where: { id, organizationId: jwt.orgId }, data });
  if (r.count === 0) return c.json({ error: "No encontrado" }, 404);
  return c.json(await prisma.stockLocation.findUnique({ where: { id } }));
});

api.get("/stock-transfers", requirePermission(PERMISSION_KEYS.INVENTORY_TRANSFERS), async (c) => {
  const jwt = c.get("jwt");
  const list = await prisma.stockTransfer.findMany({
    where: { organizationId: jwt.orgId },
    orderBy: { createdAt: "desc" },
    take: 200,
    include: transferInclude,
  });
  return c.json(list);
});

api.get("/stock-transfers/:id/print.html", requirePermission(PERMISSION_KEYS.INVENTORY_TRANSFERS), async (c) => {
  const jwt = c.get("jwt");
  const id = c.req.param("id");
  const row = await prisma.stockTransfer.findFirst({
    where: { id, organizationId: jwt.orgId },
    include: transferInclude,
  });
  if (!row) return c.json({ error: "No encontrado" }, 404);
  const org = await prisma.organization.findUnique({ where: { id: jwt.orgId }, select: { name: true } });
  const autoPrint = c.req.query("print") === "1";
  const html = buildStockTransferPrintHtml({
    orgName: org?.name ?? "",
    transferNumber: row.transferNumber,
    status: row.status,
    fromName: `${row.fromLocation.code} — ${row.fromLocation.name}`,
    toName: `${row.toLocation.code} — ${row.toLocation.name}`,
    notes: row.notes,
    lines: row.lines.map((l) => ({
      product: { sku: l.product.sku, name: l.product.name, unit: l.product.unit },
      qty: l.qty,
    })),
    autoPrint,
  });
  return c.html(html);
});

api.get("/stock-transfers/:id", requirePermission(PERMISSION_KEYS.INVENTORY_TRANSFERS), async (c) => {
  const jwt = c.get("jwt");
  const row = await prisma.stockTransfer.findFirst({
    where: { id: c.req.param("id"), organizationId: jwt.orgId },
    include: transferInclude,
  });
  if (!row) return c.json({ error: "No encontrado" }, 404);
  return c.json(row);
});

api.post("/stock-transfers", requirePermission(PERMISSION_KEYS.INVENTORY_TRANSFERS), async (c) => {
  const jwt = c.get("jwt");
  const body = await c.req.json<{
    fromLocationId: string;
    toLocationId: string;
    notes?: string;
    lines: { productId: string; qty: number }[];
  }>();
  if (!Array.isArray(body.lines) || !body.lines.length) return c.json({ error: "Agregue líneas al traslado" }, 400);
  if (body.fromLocationId === body.toLocationId) {
    return c.json({ error: "Origen y destino deben ser distintos" }, 400);
  }
  const merged = mergeTransferLines(body.lines);
  try {
    const t = await prisma.$transaction(async (tx) => {
      const fromLoc = await tx.stockLocation.findFirst({
        where: { id: body.fromLocationId, organizationId: jwt.orgId, active: true },
      });
      const toLoc = await tx.stockLocation.findFirst({
        where: { id: body.toLocationId, organizationId: jwt.orgId, active: true },
      });
      if (!fromLoc || !toLoc) throw new Error("TRANSFER_LOC_NOT_FOUND");
      await validateTransferLineProducts(tx, jwt.orgId, merged);
      const transferNumber = await allocateDocumentNumber(tx, jwt.orgId, "STOCK_TRANSFER", "TR-", 5, () =>
        tx.stockTransfer.count({ where: { organizationId: jwt.orgId } })
      );
      return tx.stockTransfer.create({
        data: {
          organizationId: jwt.orgId,
          userId: jwt.sub,
          transferNumber,
          fromLocationId: body.fromLocationId,
          toLocationId: body.toLocationId,
          notes: strOrEmpty(body.notes) || null,
          status: "BORRADOR",
          lines: { create: merged.map((l) => ({ productId: l.productId, qty: l.qty })) },
        },
        include: transferInclude,
      });
    });
    return c.json(t, 201);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (msg === "TRANSFER_LOC_NOT_FOUND") return c.json({ error: "Ubicación no válida" }, 400);
    if (msg === "TRANSFER_NO_LINES") return c.json({ error: "Sin líneas" }, 400);
    if (msg === "TRANSFER_BAD_QTY") return c.json({ error: "Cantidad inválida" }, 400);
    if (msg === "TRANSFER_PRODUCT_NOT_FOUND") return c.json({ error: "Producto no encontrado" }, 400);
    if (msg === "TRANSFER_BAD_PRODUCT_TYPE") {
      return c.json({ error: "No se trasladan kits ni servicios" }, 400);
    }
    throw e;
  }
});

api.post("/stock-transfers/:id/send", requirePermission(PERMISSION_KEYS.INVENTORY_TRANSFERS), async (c) => {
  const jwt = c.get("jwt");
  const id = c.req.param("id");
  try {
    const updated = await prisma.$transaction(async (tx) => {
      // Estado decidido con la fila bloqueada: dos "recibir" o "recibir"+"anular"
      // simultaneos duplicaban el inventario.
      await lockRows(tx, "StockTransfer", [id]);
      const tr = await tx.stockTransfer.findFirst({
        where: { id, organizationId: jwt.orgId },
        include: { lines: true },
      });
      if (!tr) return null;
      if (tr.status !== "BORRADOR") throw new Error("TRANSFER_BAD_STATUS");
      await assertStockForTransferSend(
        tx,
        jwt.orgId,
        tr.fromLocationId,
        tr.lines.map((l) => ({ productId: l.productId, qty: l.qty }))
      );
      await applyTransferSendStock(
        tx,
        jwt.orgId,
        tr.fromLocationId,
        tr.lines.map((l) => ({ productId: l.productId, qty: l.qty }))
      );
      await tx.stockTransfer.update({
        where: { id },
        data: { status: "ENVIADA", sentAt: new Date() },
      });
      return tx.stockTransfer.findUnique({ where: { id }, include: transferInclude });
    });
    if (!updated) return c.json({ error: "No encontrado" }, 404);
    return c.json(updated);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (msg === "TRANSFER_BAD_STATUS") return c.json({ error: "Solo se puede enviar un traslado en borrador" }, 400);
    if (msg === "INSUFFICIENT_STOCK") return c.json({ error: "Stock insuficiente para enviar" }, 400);
    if (msg === "TRANSFER_PRODUCT_NOT_FOUND") return c.json({ error: "Producto no encontrado" }, 400);
    throw e;
  }
});

api.post("/stock-transfers/:id/receive", requirePermission(PERMISSION_KEYS.INVENTORY_TRANSFERS), async (c) => {
  const jwt = c.get("jwt");
  const id = c.req.param("id");
  try {
    const updated = await prisma.$transaction(async (tx) => {
      // Estado decidido con la fila bloqueada: dos "recibir" o "recibir"+"anular"
      // simultaneos duplicaban el inventario.
      await lockRows(tx, "StockTransfer", [id]);
      const tr = await tx.stockTransfer.findFirst({
        where: { id, organizationId: jwt.orgId },
        include: { lines: true },
      });
      if (!tr) return null;
      if (tr.status !== "ENVIADA") throw new Error("TRANSFER_BAD_STATUS");
      await applyTransferReceiveStock(
        tx,
        jwt.orgId,
        tr.toLocationId,
        tr.lines.map((l) => ({ productId: l.productId, qty: l.qty }))
      );
      await tx.stockTransfer.update({
        where: { id },
        data: { status: "RECIBIDA", receivedAt: new Date() },
      });
      return tx.stockTransfer.findUnique({ where: { id }, include: transferInclude });
    });
    if (!updated) return c.json({ error: "No encontrado" }, 404);
    return c.json(updated);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (msg === "TRANSFER_BAD_STATUS") {
      return c.json({ error: "Solo se puede recibir un traslado enviado" }, 400);
    }
    throw e;
  }
});

api.post("/stock-transfers/:id/cancel", requirePermission(PERMISSION_KEYS.INVENTORY_TRANSFERS), async (c) => {
  const jwt = c.get("jwt");
  const id = c.req.param("id");
  try {
    const updated = await prisma.$transaction(async (tx) => {
      // Estado decidido con la fila bloqueada: dos "recibir" o "recibir"+"anular"
      // simultaneos duplicaban el inventario.
      await lockRows(tx, "StockTransfer", [id]);
      const tr = await tx.stockTransfer.findFirst({
        where: { id, organizationId: jwt.orgId },
        include: { lines: true },
      });
      if (!tr) return null;
      if (tr.status === "RECIBIDA" || tr.status === "ANULADA") throw new Error("TRANSFER_NO_CANCEL");
      if (tr.status === "ENVIADA") {
        await applyTransferUndoSendStock(
          tx,
          jwt.orgId,
          tr.fromLocationId,
          tr.lines.map((l) => ({ productId: l.productId, qty: l.qty }))
        );
      }
      await tx.stockTransfer.update({
        where: { id },
        data: { status: "ANULADA" },
      });
      return tx.stockTransfer.findUnique({ where: { id }, include: transferInclude });
    });
    if (!updated) return c.json({ error: "No encontrado" }, 404);
    return c.json(updated);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (msg === "TRANSFER_NO_CANCEL") return c.json({ error: "No se puede anular este traslado" }, 400);
    throw e;
  }
});

api.get("/stock-transfers/:id/export-file", requirePermission(PERMISSION_KEYS.INVENTORY_TRANSFERS), async (c) => {
  const jwt = c.get("jwt");
  const id = c.req.param("id");
  const tr = await prisma.stockTransfer.findFirst({
    where: { id, organizationId: jwt.orgId },
    include: {
      fromLocation: { select: { code: true } },
      toLocation: { select: { code: true } },
      lines: { include: { product: { select: { sku: true } } } },
    },
  });
  if (!tr) return c.json({ error: "No encontrado" }, 404);
  const payload = {
    version: 1 as const,
    exportType: "punto-flow-stock-transfer" as const,
    fromLocationCode: tr.fromLocation.code,
    toLocationCode: tr.toLocation.code,
    notes: tr.notes,
    lines: tr.lines.map((l) => ({ sku: l.product.sku, qty: l.qty })),
  };
  c.header("Content-Type", "application/json; charset=utf-8");
  c.header("Content-Disposition", `attachment; filename="traslado-${tr.transferNumber ?? id}.json"`);
  return c.body(JSON.stringify(payload, null, 2));
});

api.post("/stock-transfers/import-file", requirePermission(PERMISSION_KEYS.INVENTORY_TRANSFERS), async (c) => {
  if (contentLengthExceeds(c, MAX_TRANSFER_IMPORT_BYTES)) {
    return c.json({ error: "El archivo de traslado excede el límite de 2 MB." }, 413);
  }
  const jwt = c.get("jwt");
  const body = await c.req.json<{
    version?: number;
    exportType?: string;
    fromLocationCode: string;
    toLocationCode: string;
    notes?: string | null;
    lines: { sku: string; qty: number }[];
  }>();
  if (body.exportType !== "punto-flow-stock-transfer" || body.version !== 1) {
    return c.json({ error: "Formato de archivo no reconocido" }, 400);
  }
  if (!Array.isArray(body.lines) || !body.lines.length) return c.json({ error: "Sin líneas" }, 400);
  const fromCode = strOrEmpty(body.fromLocationCode);
  const toCode = strOrEmpty(body.toLocationCode);
  if (!fromCode || !toCode || fromCode === toCode) {
    return c.json({ error: "Códigos de ubicación inválidos" }, 400);
  }
  try {
    const t = await prisma.$transaction(async (tx) => {
      const fromLoc = await tx.stockLocation.findFirst({
        where: { organizationId: jwt.orgId, code: fromCode, active: true },
      });
      const toLoc = await tx.stockLocation.findFirst({
        where: { organizationId: jwt.orgId, code: toCode, active: true },
      });
      if (!fromLoc || !toLoc) throw new Error("TRANSFER_LOC_NOT_FOUND");
      const merged: { productId: string; qty: number }[] = [];
      for (const line of body.lines) {
        const sku = line.sku?.trim();
        const qty = Number(line.qty);
        if (!sku || !Number.isFinite(qty) || qty <= 0) throw new Error("TRANSFER_BAD_QTY");
        const p = await tx.product.findFirst({
          where: { organizationId: jwt.orgId, sku, active: true },
        });
        if (!p) throw new Error("TRANSFER_PRODUCT_NOT_FOUND");
        merged.push({ productId: p.id, qty });
      }
      const linesNorm = mergeTransferLines(merged);
      await validateTransferLineProducts(tx, jwt.orgId, linesNorm);
      const transferNumber = await allocateDocumentNumber(tx, jwt.orgId, "STOCK_TRANSFER", "TR-", 5, () =>
        tx.stockTransfer.count({ where: { organizationId: jwt.orgId } })
      );
      return tx.stockTransfer.create({
        data: {
          organizationId: jwt.orgId,
          userId: jwt.sub,
          transferNumber,
          fromLocationId: fromLoc.id,
          toLocationId: toLoc.id,
          notes: typeof body.notes === "string" ? body.notes.trim().slice(0, 500) || null : null,
          status: "BORRADOR",
          lines: { create: linesNorm.map((l) => ({ productId: l.productId, qty: l.qty })) },
        },
        include: transferInclude,
      });
    });
    return c.json(t, 201);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (msg === "TRANSFER_LOC_NOT_FOUND") return c.json({ error: "Ubicación no válida" }, 400);
    if (msg === "TRANSFER_BAD_QTY") return c.json({ error: "Cantidad o SKU inválido" }, 400);
    if (msg === "TRANSFER_PRODUCT_NOT_FOUND") return c.json({ error: "Producto no encontrado" }, 400);
    if (msg === "TRANSFER_BAD_PRODUCT_TYPE") {
      return c.json({ error: "No se trasladan kits ni servicios" }, 400);
    }
    throw e;
  }
});

const adjustmentInclude = {
  user: { select: { id: true, displayName: true, username: true } },
  lines: { include: { product: { select: { id: true, sku: true, name: true } } } },
} as const;

async function recordStockAdjustment(
  tx: Prisma.TransactionClient,
  organizationId: string,
  userId: string,
  reason: string,
  notes: string | null,
  lines: { productId: string; qtyDelta: number }[],
) {
  const adjustmentNumber = await allocateDocumentNumber(tx, organizationId, "STOCK_ADJUSTMENT", "ADJ-", 5, () =>
    tx.stockAdjustment.count({ where: { organizationId } })
  );
  return tx.stockAdjustment.create({
    data: { organizationId, userId, reason, notes, adjustmentNumber, lines: { create: lines } },
  });
}

api.get("/stock-adjustments", requireAdmin, async (c) => {
  const jwt = c.get("jwt");
  const list = await prisma.stockAdjustment.findMany({
    where: { organizationId: jwt.orgId },
    orderBy: { createdAt: "desc" },
    take: 150,
    include: adjustmentInclude,
  });
  return c.json(list);
});

api.post("/stock-adjustments", requireAdmin, async (c) => {
  const jwt = c.get("jwt");
  const body = await c.req.json<{
    reason: string;
    notes?: string;
    lines: { productId: string; qtyDelta: number }[];
  }>();
  if (!strOrEmpty(body.reason)) return c.json({ error: "Indique el motivo del ajuste" }, 400);
  if (!Array.isArray(body.lines) || !body.lines.length) return c.json({ error: "Agregue al menos una línea" }, 400);
  try {
    const adj = await prisma.$transaction(async (tx) => {
      // Cambio sumado por producto y filas bloqueadas: dos lineas de -5 con
      // stock 6 dejaban el producto en -4.
      await lockRows(tx, "Product", body.lines.map((l) => l.productId));
      const deltas = new Map<string, number>();
      for (const line of body.lines) {
        const d = Number(line.qtyDelta);
        if (!Number.isFinite(d) || d === 0) throw new Error("ADJ_BAD_QTY");
        deltas.set(line.productId, (deltas.get(line.productId) ?? 0) + d);
      }
      for (const [productId, d] of deltas) {
        const p = await tx.product.findFirst({
          where: { id: productId, organizationId: jwt.orgId },
        });
        if (!p) throw new Error("PRODUCT_NOT_FOUND");
        if (p.stock + d < -0.00001) throw new Error("INSUFFICIENT_STOCK");
      }
      const created = await recordStockAdjustment(
        tx, jwt.orgId, jwt.sub, body.reason.trim(), strOrEmpty(body.notes) || null,
        body.lines.map((line) => ({ productId: line.productId, qtyDelta: Number(line.qtyDelta) })),
      );
      for (const line of body.lines) {
        await adjustProductStock(tx, jwt.orgId, line.productId, Number(line.qtyDelta));
      }
      return tx.stockAdjustment.findUnique({
        where: { id: created.id },
        include: adjustmentInclude,
      });
    });
    return c.json(adj, 201);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (msg === "ADJ_BAD_QTY") {
      return c.json({ error: "Cada línea necesita un cambio numérico distinto de cero" }, 400);
    }
    if (msg === "PRODUCT_NOT_FOUND") return c.json({ error: "Producto no encontrado" }, 400);
    if (msg === "INSUFFICIENT_STOCK") {
      return c.json({ error: "El ajuste dejaría existencia negativa en algún producto" }, 400);
    }
    throw e;
  }
});

const inventoryAuditInclude = {
  user: { select: { id: true, displayName: true, username: true } },
  lines: {
    include: {
      product: {
        select: {
          id: true,
          sku: true,
          barcode: true,
          name: true,
          category: true,
          location: true,
          unit: true,
          stock: true,
          cost: true,
          price: true,
        },
      },
    },
    orderBy: { product: { name: "asc" as const } },
  },
} as const;

api.get("/inventory-audits", requireAdmin, async (c) => {
  const jwt = c.get("jwt");
  const list = await prisma.inventoryAudit.findMany({
    where: { organizationId: jwt.orgId },
    orderBy: { createdAt: "desc" },
    take: 80,
    include: {
      user: { select: { id: true, displayName: true, username: true } },
      lines: { select: { systemStock: true, countedStock: true, unitCost: true } },
    },
  });
  return c.json(
    list.map((a) => ({
      id: a.id,
      auditNumber: a.auditNumber,
      title: a.title,
      categoryFilter: a.categoryFilter,
      status: a.status,
      notes: a.notes,
      adjustmentId: a.adjustmentId,
      createdAt: a.createdAt,
      finalizedAt: a.finalizedAt,
      user: a.user,
      summary: summarizeInventoryAudit(a.lines),
    })),
  );
});

api.get("/inventory-audits/:id", requireAdmin, async (c) => {
  const jwt = c.get("jwt");
  const id = c.req.param("id");
  const audit = await prisma.inventoryAudit.findFirst({
    where: { id, organizationId: jwt.orgId },
    include: inventoryAuditInclude,
  });
  if (!audit) return c.json({ error: "Auditoría no encontrada" }, 404);
  return c.json({
    ...audit,
    summary: summarizeInventoryAudit(audit.lines),
  });
});

api.post("/inventory-audits", requireAdmin, async (c) => {
  const jwt = c.get("jwt");
  const body = await c.req.json<{
    title?: string;
    categoryFilter?: string | null;
    notes?: string | null;
  }>();
  const categoryFilter = strOrEmpty(body.categoryFilter) || null;
  const products = await prisma.product.findMany({
    where: {
      organizationId: jwt.orgId,
      active: true,
      deletedAt: null,
      productType: "PRODUCTO",
      ...(categoryFilter ? { category: categoryFilter } : {}),
    },
    orderBy: { name: "asc" },
    select: { id: true, stock: true, cost: true },
  });
  if (products.length === 0) {
    return c.json({ error: "No hay productos inventariables activos para esta selección." }, 400);
  }
  const title =
    strOrEmpty(body.title).slice(0, 140) ||
    (categoryFilter ? `Conteo físico · ${categoryFilter}` : `Conteo físico · ${new Date().toLocaleDateString("es-HN")}`);

  const created = await prisma.$transaction(async (tx) => {
    const auditNumber = await allocateDocumentNumber(tx, jwt.orgId, "INVENTORY_AUDIT", "AUD-", 5, () =>
      tx.inventoryAudit.count({ where: { organizationId: jwt.orgId } }),
    );
    return tx.inventoryAudit.create({
      data: {
        organizationId: jwt.orgId,
        userId: jwt.sub,
        auditNumber,
        title,
        categoryFilter,
        status: "EN_PROCESO",
        notes: strOrEmpty(body.notes).slice(0, 500) || null,
        lines: {
          create: products.map((p) => ({
            productId: p.id,
            systemStock: p.stock,
            countedStock: null,
            unitCost: p.cost,
          })),
        },
      },
      include: inventoryAuditInclude,
    });
  });
  return c.json({ ...created, summary: summarizeInventoryAudit(created.lines) }, 201);
});

api.patch("/inventory-audits/:id/lines", requireAdmin, async (c) => {
  const jwt = c.get("jwt");
  const id = c.req.param("id");
  const body = await c.req.json<{
    mode?: "set" | "increment";
    lines: { lineId?: string; productId?: string; countedStock: number | null; notes?: string | null }[];
  }>();
  if (!Array.isArray(body.lines) || body.lines.length === 0) {
    return c.json({ error: "Envíe al menos una línea para actualizar." }, 400);
  }
  const audit = await prisma.inventoryAudit.findFirst({
    where: { id, organizationId: jwt.orgId },
    include: { lines: { select: { id: true, productId: true, countedStock: true } } },
  });
  if (!audit) return c.json({ error: "Auditoría no encontrada" }, 404);
  if (audit.status !== "EN_PROCESO") {
    return c.json({ error: "Solo se pueden editar conteos de una auditoría en proceso." }, 400);
  }

  const byLineId = new Map(audit.lines.map((l) => [l.id, l]));
  const byProductId = new Map(audit.lines.map((l) => [l.productId, l]));
  const mode = body.mode === "increment" ? "increment" : "set";

  try {
    await prisma.$transaction(async (tx) => {
      // Existencia del sistema en el momento de contar: lo que se venda después no se vuelve a contar.
      const touched = body.lines
        .map((item) => (item.lineId ? byLineId.get(item.lineId) : item.productId ? byProductId.get(item.productId) : undefined))
        .filter((l): l is NonNullable<typeof l> => Boolean(l));
      const stockNow = new Map(
        (
          await tx.product.findMany({
            where: { id: { in: touched.map((l) => l.productId) }, organizationId: jwt.orgId },
            select: { id: true, stock: true },
          })
        ).map((p) => [p.id, p.stock]),
      );
      for (const item of body.lines) {
        const existing = item.lineId ? byLineId.get(item.lineId) : item.productId ? byProductId.get(item.productId) : undefined;
        if (!existing) continue;
        let nextCount: number | null;
        if (item.countedStock === null) {
          nextCount = null;
        } else {
          const num = Number(item.countedStock);
          if (!Number.isFinite(num) || (mode === "set" && num < 0)) {
            throw new Error("AUDIT_BAD_COUNT");
          }
          nextCount = mode === "increment" ? Math.max(0, Math.round(((existing.countedStock ?? 0) + num) * 10000) / 10000) : num;
        }
        const snapshot = shouldSnapshotSystemStock(mode, existing.countedStock, nextCount)
          ? stockNow.get(existing.productId)
          : undefined;
        await tx.inventoryAuditLine.update({
          where: { id: existing.id },
          data: {
            countedStock: nextCount,
            ...(snapshot !== undefined ? { systemStock: snapshot } : {}),
            ...(item.notes !== undefined ? { notes: strOrEmpty(item.notes).slice(0, 300) || null } : {}),
          },
        });
      }
    });
  } catch (e) {
    if (e instanceof Error && e.message === "AUDIT_BAD_COUNT") {
      return c.json({ error: "Cantidad contada inválida (debe ser 0 o mayor)." }, 400);
    }
    throw e;
  }

  const refreshed = await prisma.inventoryAudit.findFirst({
    where: { id, organizationId: jwt.orgId },
    include: inventoryAuditInclude,
  });
  if (!refreshed) return c.json({ error: "Auditoría no encontrada" }, 404);
  return c.json({ ...refreshed, summary: summarizeInventoryAudit(refreshed.lines) });
});

api.post("/inventory-audits/:id/zero-uncounted", requireAdmin, async (c) => {
  const jwt = c.get("jwt");
  const id = c.req.param("id");
  const audit = await prisma.inventoryAudit.findFirst({ where: { id, organizationId: jwt.orgId } });
  if (!audit) return c.json({ error: "Auditoría no encontrada" }, 404);
  if (audit.status !== "EN_PROCESO") {
    return c.json({ error: "La auditoría ya no está en proceso." }, 400);
  }
  // Cada línea guarda la existencia del sistema de este momento, igual que un conteo escrito a mano.
  // Una sola sentencia: un conteo completo puede tener miles de líneas.
  const count = await prisma.$executeRaw`
    UPDATE "InventoryAuditLine" AS l
    SET "countedStock" = 0, "systemStock" = p."stock"
    FROM "Product" AS p
    WHERE p."id" = l."productId" AND l."auditId" = ${id} AND l."countedStock" IS NULL`;
  const updated = { count };
  const refreshed = await prisma.inventoryAudit.findFirst({
    where: { id, organizationId: jwt.orgId },
    include: inventoryAuditInclude,
  });
  return c.json({
    updatedCount: updated.count,
    audit: refreshed ? { ...refreshed, summary: summarizeInventoryAudit(refreshed.lines) } : null,
  });
});

api.post("/inventory-audits/:id/finalize", requireAdmin, async (c) => {
  const jwt = c.get("jwt");
  const id = c.req.param("id");
  try {
    const result = await prisma.$transaction(async (tx) => {
      await lockRows(tx, "InventoryAudit", [id]);
      const audit = await tx.inventoryAudit.findFirst({
        where: { id, organizationId: jwt.orgId },
        include: { lines: true },
      });
      if (!audit) throw new Error("AUDIT_NOT_FOUND");
      if (audit.status !== "EN_PROCESO") throw new Error("AUDIT_ALREADY_CLOSED");

      const counted = audit.lines.filter((l) => l.countedStock !== null);
      if (counted.length === 0) throw new Error("AUDIT_NO_COUNTED");

      await lockRows(tx, "Product", counted.map((l) => l.productId));
      const products = await tx.product.findMany({
        where: { id: { in: counted.map((l) => l.productId) }, organizationId: jwt.orgId },
        select: { id: true, stock: true, cost: true },
      });
      const stockMap = new Map(products.map((p) => [p.id, p]));

      const adjLines: { productId: string; qtyDelta: number }[] = [];
      for (const line of counted) {
        const prod = stockMap.get(line.productId);
        if (!prod || line.countedStock === null) continue;
        // systemStock es la existencia de cuando se contó; antes se pisaba con la de ahora y lo
        // vendido con el conteo abierto volvía al inventario.
        const delta = auditFinalizeDelta(line.countedStock, line.systemStock, prod.stock);
        if (Math.abs(delta) > 1e-6) {
          adjLines.push({ productId: line.productId, qtyDelta: delta });
        }
      }

      let adjustmentId: string | null = null;
      if (adjLines.length > 0) {
        const createdAdj = await recordStockAdjustment(
          tx,
          jwt.orgId,
          jwt.sub,
          `Auditoría física ${audit.auditNumber ?? audit.title}`,
          audit.notes ?? null,
          adjLines,
        );
        adjustmentId = createdAdj.id;
        for (const l of adjLines) {
          await adjustProductStock(tx, jwt.orgId, l.productId, l.qtyDelta);
        }
      }

      const finalized = await tx.inventoryAudit.update({
        where: { id: audit.id },
        data: {
          status: "FINALIZADA",
          finalizedAt: new Date(),
          adjustmentId,
        },
        include: inventoryAuditInclude,
      });
      return {
        audit: { ...finalized, summary: summarizeInventoryAudit(finalized.lines) },
        adjustedCount: adjLines.length,
      };
    });
    return c.json(result);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (msg === "AUDIT_NOT_FOUND") return c.json({ error: "Auditoría no encontrada" }, 404);
    if (msg === "AUDIT_ALREADY_CLOSED") return c.json({ error: "Esta auditoría ya fue finalizada." }, 400);
    if (msg === "AUDIT_NO_COUNTED") {
      return c.json({ error: "Cuente al menos un producto (o use 'Poner sin contar en 0') antes de finalizar." }, 400);
    }
    throw e;
  }
});

api.delete("/inventory-audits/:id", requireAdmin, async (c) => {
  const jwt = c.get("jwt");
  const id = c.req.param("id");
  const audit = await prisma.inventoryAudit.findFirst({ where: { id, organizationId: jwt.orgId } });
  if (!audit) return c.json({ error: "Auditoría no encontrada" }, 404);
  if (audit.status === "FINALIZADA") {
    return c.json({ error: "No se puede eliminar una auditoría finalizada." }, 400);
  }
  await prisma.inventoryAudit.delete({ where: { id } });
  return c.json({ ok: true });
});

const employeeSelect = {
  id: true,
  employeeCode: true,
  name: true,
  idDocument: true,
  phone: true,
  email: true,
  position: true,
  hireDate: true,
  active: true,
  notes: true,
  createdAt: true,
  updatedAt: true,
} as const;

api.get("/employees", requireAdmin, async (c) => {
  const jwt = c.get("jwt");
  const list = await prisma.employee.findMany({
    where: { organizationId: jwt.orgId },
    orderBy: { name: "asc" },
    select: employeeSelect,
  });
  return c.json(list);
});

api.post("/employees", requireAdmin, async (c) => {
  const jwt = c.get("jwt");
  const body = await c.req.json<{
    name: string;
    employeeCode?: string | null;
    idDocument?: string | null;
    phone?: string | null;
    email?: string | null;
    position?: string | null;
    hireDate?: string | null;
    notes?: string | null;
    active?: boolean;
  }>();
  if (!strOrEmpty(body.name)) return c.json({ error: "Indique el nombre" }, 400);
  if (strOrEmpty(body.email) && !isValidEmail(strOrEmpty(body.email))) return c.json({ error: "Correo inválido. Ejemplo: nombre@gmail.com" }, 400);
  const code = strOrEmpty(body.employeeCode) || null;
  if (code) {
    const dup = await prisma.employee.findFirst({
      where: { organizationId: jwt.orgId, employeeCode: code },
    });
    if (dup) return c.json({ error: "Ya existe un empleado con ese código" }, 400);
  }
  const row = await prisma.employee.create({
    data: {
      organizationId: jwt.orgId,
      name: body.name.trim(),
      employeeCode: code,
      idDocument: strOrEmpty(body.idDocument) || null,
      phone: strOrEmpty(body.phone) || null,
      email: strOrEmpty(body.email) || null,
      position: strOrEmpty(body.position) || null,
      hireDate: optionalDate(body.hireDate, "Fecha de ingreso") ?? null,
      notes: strOrEmpty(body.notes) || null,
      active: body.active !== false,
    },
    select: employeeSelect,
  });
  return c.json(row, 201);
});

api.patch("/employees/:id", requireAdmin, async (c) => {
  const jwt = c.get("jwt");
  const id = c.req.param("id");
  const body = await c.req.json<{
    name?: string;
    employeeCode?: string | null;
    idDocument?: string | null;
    phone?: string | null;
    email?: string | null;
    position?: string | null;
    hireDate?: string | null;
    notes?: string | null;
    active?: boolean;
  }>();
  if (body.email !== undefined && strOrEmpty(body.email) && !isValidEmail(strOrEmpty(body.email))) {
    return c.json({ error: "Correo inválido. Ejemplo: nombre@gmail.com" }, 400);
  }
  const cur = await prisma.employee.findFirst({ where: { id, organizationId: jwt.orgId } });
  if (!cur) return c.json({ error: "No encontrado" }, 404);
  const code = body.employeeCode !== undefined ? (strOrEmpty(body.employeeCode) || null) : undefined;
  if (code) {
    const dup = await prisma.employee.findFirst({
      where: { organizationId: jwt.orgId, employeeCode: code, NOT: { id } },
    });
    if (dup) return c.json({ error: "Ya existe un empleado con ese código" }, 400);
  }
  const row = await prisma.employee.update({
    where: { id },
    data: {
      ...(body.name !== undefined ? { name: strOrEmpty(body.name) || cur.name } : {}),
      ...(code !== undefined ? { employeeCode: code } : {}),
      ...(body.idDocument !== undefined ? { idDocument: strOrEmpty(body.idDocument) || null } : {}),
      ...(body.phone !== undefined ? { phone: strOrEmpty(body.phone) || null } : {}),
      ...(body.email !== undefined ? { email: strOrEmpty(body.email) || null } : {}),
      ...(body.position !== undefined ? { position: strOrEmpty(body.position) || null } : {}),
      ...(body.hireDate !== undefined
        ? { hireDate: optionalDate(body.hireDate, "Fecha de ingreso") ?? null }
        : {}),
      ...(body.notes !== undefined ? { notes: strOrEmpty(body.notes) || null } : {}),
      ...(body.active !== undefined ? { active: body.active } : {}),
    },
    select: employeeSelect,
  });
  return c.json(row);
});

const expenseInclude = {
  user: { select: { id: true, displayName: true, username: true } },
  book: { select: { id: true, name: true } },
  expenseCategory: { select: { id: true, name: true } },
} as const;

api.get("/expense-books", requireAnyPermission(PERMISSION_KEYS.EXPENSES_VIEW, PERMISSION_KEYS.EXPENSES_RECORD), async (c) => {
  const jwt = c.get("jwt");
  const list = await prisma.expenseBook.findMany({
    where: { organizationId: jwt.orgId },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    include: { categories: { orderBy: [{ sortOrder: "asc" }, { name: "asc" }] } },
  });
  return c.json(list);
});

api.post("/expense-books", requireAdmin, async (c) => {
  const jwt = c.get("jwt");
  const body = await c.req.json<{ name: string; sortOrder?: number }>();
  const name = strOrEmpty(body.name);
  if (!name) return c.json({ error: "Nombre requerido" }, 400);
  const row = await prisma.expenseBook.create({
    data: {
      organizationId: jwt.orgId,
      name,
      sortOrder: body.sortOrder != null ? Math.trunc(Number(body.sortOrder)) : 0,
    },
    include: { categories: true },
  });
  return c.json(row, 201);
});

api.patch("/expense-books/:id", requireAdmin, async (c) => {
  const jwt = c.get("jwt");
  const id = c.req.param("id");
  const body = await c.req.json<{ name?: string; sortOrder?: number }>();
  const cur = await prisma.expenseBook.findFirst({ where: { id, organizationId: jwt.orgId } });
  if (!cur) return c.json({ error: "No encontrado" }, 404);
  const row = await prisma.expenseBook.update({
    where: { id },
    data: {
      ...(body.name !== undefined ? { name: strOrEmpty(body.name) || cur.name } : {}),
      ...(body.sortOrder !== undefined ? { sortOrder: Math.trunc(Number(body.sortOrder)) } : {}),
    },
    include: { categories: true },
  });
  return c.json(row);
});

api.post("/expense-books/:bookId/categories", requireAdmin, async (c) => {
  const jwt = c.get("jwt");
  const bookId = c.req.param("bookId");
  const book = await prisma.expenseBook.findFirst({ where: { id: bookId, organizationId: jwt.orgId } });
  if (!book) return c.json({ error: "Libro no encontrado" }, 404);
  const body = await c.req.json<{ name: string; sortOrder?: number }>();
  const name = strOrEmpty(body.name);
  if (!name) return c.json({ error: "Nombre requerido" }, 400);
  const row = await prisma.expenseCategory.create({
    data: {
      bookId,
      name,
      sortOrder: body.sortOrder != null ? Math.trunc(Number(body.sortOrder)) : 0,
    },
  });
  return c.json(row, 201);
});

api.get("/expenses", requireAnyPermission(PERMISSION_KEYS.EXPENSES_VIEW, PERMISSION_KEYS.EXPENSES_RECORD), async (c) => {
  const jwt = c.get("jwt");
  const from = c.req.query("from");
  const to = c.req.query("to");
  const category = c.req.query("category");
  const where: {
    organizationId: string;
    expenseDate?: { gte?: Date; lte?: Date };
    category?: string;
  } = { organizationId: jwt.orgId };
  if (from) {
    const d = new Date(from);
    if (!Number.isNaN(d.getTime())) where.expenseDate = { ...where.expenseDate, gte: d };
  }
  if (to) {
    const d = new Date(to);
    if (!Number.isNaN(d.getTime())) where.expenseDate = { ...where.expenseDate, lte: d };
  }
  if (category?.trim()) where.category = category.trim();
  const list = await prisma.expense.findMany({
    where,
    orderBy: { expenseDate: "desc" },
    take: 500,
    include: expenseInclude,
  });
  return c.json(list);
});

api.post("/expenses", requirePermission(PERMISSION_KEYS.EXPENSES_RECORD), async (c) => {
  const jwt = c.get("jwt");
  const body = await c.req.json<{
    category: string;
    amount: number;
    expenseDate?: string;
    notes?: string | null;
    bookId?: string | null;
    categoryId?: string | null;
    paymentMethod?: string;
    paymentReference?: string | null;
  }>();
  let categoryName = strOrEmpty(body.category) ?? "";
  let bookId: string | null = strOrEmpty(body.bookId) || null;
  let categoryId: string | null = strOrEmpty(body.categoryId) || null;
  if (categoryId) {
    const ec = await prisma.expenseCategory.findFirst({
      where: { id: categoryId, book: { organizationId: jwt.orgId } },
    });
    if (!ec) return c.json({ error: "Categoría no encontrada" }, 400);
    categoryName = ec.name;
    bookId = ec.bookId;
  }
  if (!categoryName) return c.json({ error: "Indique la categoría" }, 400);
  if (bookId) {
    const b = await prisma.expenseBook.findFirst({ where: { id: bookId, organizationId: jwt.orgId } });
    if (!b) return c.json({ error: "Libro no encontrado" }, 400);
  }
  const amount = Number(body.amount);
  if (!Number.isFinite(amount) || amount <= 0) return c.json({ error: "Monto inválido" }, 400);
  const paymentMethod = normalizePaymentMethod(body.paymentMethod);
  const paymentReference = strOrEmpty(body.paymentReference).slice(0, 80) || null;
  try {
    const row = await prisma.$transaction(async (tx) => {
      if (paymentMethod === "EFECTIVO") {
        await requireOpenCashSession(tx, jwt.orgId, jwt.sub, undefined, isAdminJwt(jwt));
      }
      return tx.expense.create({
        data: {
          organizationId: jwt.orgId,
          userId: jwt.sub,
          category: categoryName,
          amount,
          paymentMethod,
          paymentReference,
          expenseDate: optionalDate(body.expenseDate, "Fecha del gasto") ?? new Date(),
          notes: strOrEmpty(body.notes) || null,
          bookId,
          categoryId,
        },
        include: expenseInclude,
      });
    });
    return c.json(row, 201);
  } catch (e) {
    if (e instanceof Error && e.message === "CASH_SESSION_REQUIRED") {
      return c.json({ error: "Abra una caja antes de registrar gastos en efectivo (o cambie la forma de pago)." }, 400);
    }
    throw e;
  }
});

type PayrollLineBody = {
  employeeId: string;
  gross: number;
  deductions?: number;
  net: number;
  notes?: string | null;
  deductionItems?: { concept: string; amount: number }[];
};

type ResolvedPayrollLine = {
  employeeId: string;
  gross: number;
  deductions: number;
  net: number;
  notes: string | null;
  deductionCreates: { concept: string; amount: number; sortOrder: number }[];
};

function resolvePayrollLineBody(L: PayrollLineBody): ResolvedPayrollLine {
  const g = Number(L.gross);
  const rawItems = Array.isArray(L.deductionItems) ? L.deductionItems : [];
  const deductionCreates = rawItems
    .map((x, idx) => {
      const concept = typeof x.concept === "string" ? x.concept.trim().slice(0, 80) : "";
      const amount = Number(x.amount);
      return { concept, amount, sortOrder: idx };
    })
    .filter((x) => x.concept.length > 0 && Number.isFinite(x.amount) && x.amount >= 0);

  if (deductionCreates.length > 0) {
    const d = deductionCreates.reduce((s, x) => s + x.amount, 0);
    const n = g - d;
    if (!Number.isFinite(g) || g < 0 || !Number.isFinite(n) || n < -0.0001) throw new Error("PAYROLL_BAD_NUM");
    return {
      employeeId: L.employeeId,
      gross: g,
      deductions: d,
      net: n,
      notes: typeof L.notes === "string" ? L.notes.trim().slice(0, 500) || null : null,
      deductionCreates,
    };
  }

  const d = Number(L.deductions ?? 0);
  const n = Number(L.net);
  if (!Number.isFinite(g) || !Number.isFinite(d) || !Number.isFinite(n)) throw new Error("PAYROLL_BAD_NUM");
  // Antes se aceptaba bruto negativo o un neto que no cuadra (bruto 1000, deducciones 100, neto 5000).
  if (g < 0 || d < 0 || n < -0.0001 || Math.abs(g - d - n) > 0.01) throw new Error("PAYROLL_BAD_NUM");
  return {
    employeeId: L.employeeId,
    gross: g,
    deductions: d,
    net: n,
    notes: typeof L.notes === "string" ? L.notes.trim().slice(0, 500) || null : null,
    deductionCreates: [],
  };
}

const payrollPeriodInclude = {
  user: { select: { id: true, displayName: true, username: true } },
  lines: {
    include: {
      employee: { select: { id: true, name: true, employeeCode: true } },
      deductionItems: { orderBy: { sortOrder: "asc" as const } },
    },
  },
} as const;

const employeeAdvanceInclude = {
  employee: { select: { id: true, name: true, employeeCode: true, position: true } },
  user: { select: { id: true, displayName: true, username: true } },
  payrollPeriod: { select: { id: true, year: true, month: true, status: true } },
} as const;

api.get("/employee-advances", requireAdmin, async (c) => {
  const jwt = c.get("jwt");
  const status = c.req.query("status")?.trim().toUpperCase();
  const employeeId = c.req.query("employeeId")?.trim();
  const list = await prisma.employeeAdvance.findMany({
    where: {
      organizationId: jwt.orgId,
      ...(status === "PENDIENTE" || status === "DESCONTADO" ? { status } : {}),
      ...(employeeId ? { employeeId } : {}),
    },
    orderBy: { advanceDate: "desc" },
    take: 200,
    include: employeeAdvanceInclude,
  });
  return c.json(list);
});

api.post("/employee-advances", requireAdmin, async (c) => {
  const jwt = c.get("jwt");
  const body = await c.req.json<{
    employeeId: string;
    amount?: number;
    paymentMethod?: string;
    notes?: string | null;
    advanceDate?: string;
    cashMovementId?: string | null;
    recordInCash?: boolean;
  }>();
  const employeeId = strOrEmpty(body.employeeId);
  if (!employeeId) return c.json({ error: "Seleccione un empleado" }, 400);
  const emp = await prisma.employee.findFirst({
    where: { id: employeeId, organizationId: jwt.orgId },
    select: { id: true, name: true, active: true },
  });
  if (!emp) return c.json({ error: "Empleado no encontrado" }, 404);

  const cashMovementId = strOrEmpty(body.cashMovementId) || null;
  if (cashMovementId) {
    const mov = await prisma.cashMovement.findFirst({
      where: { id: cashMovementId, organizationId: jwt.orgId },
    });
    if (!mov) return c.json({ error: "Movimiento de caja no encontrado" }, 404);
    if (mov.linkedAdvanceId) return c.json({ error: "Este movimiento ya fue registrado como adelanto." }, 409);
    if (mov.linkedExpenseId) return c.json({ error: "Este movimiento ya fue registrado en Gastos." }, 409);
    if (mov.category !== "GASTO" && mov.category !== "RETIRO") {
      return c.json({ error: "Solo los movimientos de tipo Gasto o Retiro pueden convertirse en adelanto." }, 400);
    }
    const adv = await prisma.$transaction(async (tx) => {
      const created = await tx.employeeAdvance.create({
        data: {
          organizationId: jwt.orgId,
          employeeId: emp.id,
          userId: jwt.sub,
          cashMovementId: mov.id,
          amount: mov.amount,
          paymentMethod: "EFECTIVO",
          status: "PENDIENTE",
          notes: strOrEmpty(body.notes) || mov.note || "Adelanto desde Diario Digital",
          advanceDate: mov.createdAt,
        },
        include: employeeAdvanceInclude,
      });
      await tx.cashMovement.update({
        where: { id: mov.id },
        data: { linkedAdvanceId: created.id },
      });
      return created;
    });
    return c.json(adv, 201);
  }

  const amount = Number(body.amount);
  if (!Number.isFinite(amount) || amount <= 0) return c.json({ error: "Monto inválido" }, 400);
  const paymentMethod = normalizePaymentMethod(body.paymentMethod);
  const advanceDate = optionalDate(body.advanceDate, "Fecha del adelanto") ?? new Date();
  const notes = strOrEmpty(body.notes).slice(0, 500) || null;

  try {
    const created = await prisma.$transaction(async (tx) => {
      let createdMovementId: string | null = null;
      if (body.recordInCash && paymentMethod === "EFECTIVO") {
        const sess = await tx.cashSession.findFirst({
          where: { organizationId: jwt.orgId, userId: jwt.sub, closedAt: null },
        });
        if (!sess) throw new Error("CASH_SESSION_REQUIRED");
        const { efectivoCajaSugerido } = await buildCashDiaryForSession(jwt.orgId, jwt.sub, sess, new Date(), tx);
        if (efectivoCajaSugerido - amount < -0.0001) throw new Error("CASH_INSUFFICIENT");
        const mov = await tx.cashMovement.create({
          data: {
            organizationId: jwt.orgId,
            sessionId: sess.id,
            userId: jwt.sub,
            category: "RETIRO",
            amount,
            hasVoucher: false,
            note: `Adelanto sueldo: ${emp.name}${notes ? ` · ${notes}` : ""}`.slice(0, 500),
          },
        });
        createdMovementId = mov.id;
      }
      const adv = await tx.employeeAdvance.create({
        data: {
          organizationId: jwt.orgId,
          employeeId: emp.id,
          userId: jwt.sub,
          cashMovementId: createdMovementId,
          amount,
          paymentMethod,
          status: "PENDIENTE",
          notes,
          advanceDate,
        },
        include: employeeAdvanceInclude,
      });
      if (createdMovementId) {
        await tx.cashMovement.update({
          where: { id: createdMovementId },
          data: { linkedAdvanceId: adv.id },
        });
      }
      return adv;
    });
    return c.json(created, 201);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (msg === "CASH_SESSION_REQUIRED") {
      return c.json({ error: "No tiene una caja abierta hoy para descontar el efectivo." }, 400);
    }
    if (msg === "CASH_INSUFFICIENT") {
      return c.json({ error: "No hay suficiente efectivo en su caja abierta para este adelanto." }, 400);
    }
    throw e;
  }
});

api.delete("/employee-advances/:id", requireAdmin, async (c) => {
  const jwt = c.get("jwt");
  const id = c.req.param("id");
  const adv = await prisma.employeeAdvance.findFirst({ where: { id, organizationId: jwt.orgId } });
  if (!adv) return c.json({ error: "Adelanto no encontrado" }, 404);
  if (adv.status !== "PENDIENTE") {
    return c.json({ error: "No se puede eliminar un adelanto ya descontado en planilla." }, 400);
  }
  await prisma.$transaction(async (tx) => {
    if (adv.cashMovementId) {
      await tx.cashMovement.updateMany({
        where: { id: adv.cashMovementId, organizationId: jwt.orgId, linkedAdvanceId: adv.id },
        data: { linkedAdvanceId: null },
      });
    }
    await tx.employeeAdvance.delete({ where: { id: adv.id } });
  });
  return c.json({ ok: true });
});

api.get("/payroll-periods", requirePermission(PERMISSION_KEYS.PAYROLL_VIEW), async (c) => {
  const jwt = c.get("jwt");
  const list = await prisma.payrollPeriod.findMany({
    where: { organizationId: jwt.orgId },
    orderBy: [{ year: "desc" }, { month: "desc" }],
    take: 60,
    include: {
      user: { select: { id: true, displayName: true, username: true } },
      _count: { select: { lines: true } },
    },
  });
  return c.json(list);
});

api.get("/payroll-periods/:id", requirePermission(PERMISSION_KEYS.PAYROLL_VIEW), async (c) => {
  const jwt = c.get("jwt");
  const id = c.req.param("id");
  const row = await prisma.payrollPeriod.findFirst({
    where: { id, organizationId: jwt.orgId },
    include: payrollPeriodInclude,
  });
  if (!row) return c.json({ error: "No encontrado" }, 404);
  return c.json(row);
});

api.post("/payroll-periods", requireAdmin, async (c) => {
  const jwt = c.get("jwt");
  const body = await c.req.json<{
    year: number;
    month: number;
    notes?: string | null;
    lines: PayrollLineBody[];
    advanceIds?: string[];
  }>();
  const year = Math.floor(Number(body.year));
  const month = Math.floor(Number(body.month));
  if (year < 2000 || year > 2100 || month < 1 || month > 12) {
    return c.json({ error: "Año o mes inválido" }, 400);
  }
  if (!Array.isArray(body.lines) || !body.lines.length) return c.json({ error: "Agregue al menos una línea de planilla" }, 400);
  const advanceIds = Array.isArray(body.advanceIds)
    ? body.advanceIds.filter((id): id is string => typeof id === "string" && id.trim().length > 0)
    : [];
  try {
    const created = await prisma.$transaction(async (tx) => {
      const exists = await tx.payrollPeriod.findUnique({
        where: {
          organizationId_year_month: { organizationId: jwt.orgId, year, month },
        },
      });
      if (exists) throw new Error("PAYROLL_DUP");
      for (const L of body.lines) {
        const emp = await tx.employee.findFirst({
          where: { id: L.employeeId, organizationId: jwt.orgId, active: true },
        });
        if (!emp) throw new Error("EMP_NOT_FOUND");
        resolvePayrollLineBody(L);
      }
      const period = await tx.payrollPeriod.create({
        data: {
          organizationId: jwt.orgId,
          userId: jwt.sub,
          year,
          month,
          notes: strOrEmpty(body.notes) || null,
          lines: {
            create: body.lines.map((L) => {
              const r = resolvePayrollLineBody(L);
              return {
                employeeId: r.employeeId,
                gross: r.gross,
                deductions: r.deductions,
                net: r.net,
                notes: r.notes,
                ...(r.deductionCreates.length > 0
                  ? {
                      deductionItems: {
                        create: r.deductionCreates.map((x) => ({
                          concept: x.concept,
                          amount: x.amount,
                          sortOrder: x.sortOrder,
                        })),
                      },
                    }
                  : {}),
              };
            }),
          },
        },
        include: payrollPeriodInclude,
      });
      if (advanceIds.length > 0) {
        await tx.employeeAdvance.updateMany({
          where: {
            id: { in: advanceIds },
            organizationId: jwt.orgId,
            status: "PENDIENTE",
          },
          data: {
            status: "DESCONTADO",
            payrollPeriodId: period.id,
          },
        });
      }
      return period;
    });
    return c.json(created, 201);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (msg === "PAYROLL_DUP") return c.json({ error: "Ya existe planilla para ese mes" }, 409);
    if (msg === "EMP_NOT_FOUND") return c.json({ error: "Empleado no encontrado o inactivo" }, 400);
    if (msg === "PAYROLL_BAD_NUM") {
      return c.json({ error: "Montos inválidos: bruto y deducciones no pueden ser negativos y el neto debe ser bruto − deducciones" }, 400);
    }
    throw e;
  }
});

api.patch("/payroll-periods/:id", requireAdmin, async (c) => {
  const jwt = c.get("jwt");
  const id = c.req.param("id");
  const body = await c.req.json<{
    status?: string;
    notes?: string | null;
    lines?: PayrollLineBody[];
  }>();
  const cur = await prisma.payrollPeriod.findFirst({ where: { id, organizationId: jwt.orgId } });
  if (!cur) return c.json({ error: "No encontrado" }, 404);
  if (cur.status === "CERRADA" && body.lines) {
    return c.json({ error: "No se puede editar líneas de una planilla cerrada" }, 400);
  }
  try {
    const updated = await prisma.$transaction(async (tx) => {
      if (body.lines && cur.status === "BORRADOR") {
        for (const L of body.lines) {
          const emp = await tx.employee.findFirst({
            where: { id: L.employeeId, organizationId: jwt.orgId, active: true },
          });
          if (!emp) throw new Error("EMP_NOT_FOUND");
          resolvePayrollLineBody(L);
        }
        await tx.payrollLine.deleteMany({ where: { periodId: id } });
        for (const L of body.lines) {
          const r = resolvePayrollLineBody(L);
          await tx.payrollLine.create({
            data: {
              periodId: id,
              employeeId: r.employeeId,
              gross: r.gross,
              deductions: r.deductions,
              net: r.net,
              notes: r.notes,
              ...(r.deductionCreates.length > 0
                ? {
                    deductionItems: {
                      create: r.deductionCreates.map((x) => ({
                        concept: x.concept,
                        amount: x.amount,
                        sortOrder: x.sortOrder,
                      })),
                    },
                  }
                : {}),
            },
          });
        }
      }
      return tx.payrollPeriod.update({
        where: { id },
        data: {
          ...(body.status === "CERRADA" || body.status === "BORRADOR" ? { status: body.status } : {}),
          ...(body.notes !== undefined ? { notes: strOrEmpty(body.notes) || null } : {}),
        },
        include: payrollPeriodInclude,
      });
    });
    return c.json(updated);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (msg === "EMP_NOT_FOUND") return c.json({ error: "Empleado no encontrado o inactivo" }, 400);
    if (msg === "PAYROLL_BAD_NUM") {
      return c.json({ error: "Montos inválidos: bruto y deducciones no pueden ser negativos y el neto debe ser bruto − deducciones" }, 400);
    }
    throw e;
  }
});

api.get("/settings", async (c) => {
  const jwt = c.get("jwt");
  const s = await prisma.organizationSettings.findUnique({ where: { organizationId: jwt.orgId } });
  return c.json({
    general: JSON.parse(s?.generalJson || "{}"),
    invoice: JSON.parse(s?.invoiceJson || "{}"),
  });
});

api.patch("/settings", requireAdmin, async (c) => {
  const jwt = c.get("jwt");
  const body = await c.req.json<{ general?: Record<string, unknown>; invoice?: Record<string, unknown> }>();
  const isObject = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === "object" && !Array.isArray(value);
  if ([body.general, body.invoice].some((value) => value !== undefined && !isObject(value))) {
    return c.json({ error: "La configuración debe ser un objeto JSON." }, 400);
  }
  const sarPatch = body.invoice?.sar;
  if (sarPatch !== undefined && !isObject(sarPatch)) {
    return c.json({ error: "La configuración fiscal debe ser un objeto JSON." }, 400);
  }
  const updated = await prisma.$transaction(async (tx) => {
    const where = { organizationId: jwt.orgId };
    let current = await tx.organizationSettings.findUnique({ where });
    if (!current) {
      await tx.organizationSettings.createMany({ data: where, skipDuplicates: true });
    }
    await lockOrganizationSettings(tx, jwt.orgId);
    current = await tx.organizationSettings.findUniqueOrThrow({ where });
    const general = JSON.parse(current.generalJson) as Record<string, unknown>;
    const previousInvoice = JSON.parse(current.invoiceJson) as Record<string, unknown>;
    const invoice = { ...previousInvoice, ...body.invoice };
    if (isObject(sarPatch)) {
      const previousSar = isObject(previousInvoice.sar) ? previousInvoice.sar : {};
      const sar = { ...previousSar, ...sarPatch };
      if (sarPatch.rangeEnd !== undefined && sarPatch.rangeEnd !== null &&
          (typeof sarPatch.rangeEnd !== "number" || !Number.isSafeInteger(sarPatch.rangeEnd) || sarPatch.rangeEnd < 1 || sarPatch.rangeEnd > 99999999)) {
        throw new HttpInputError("El fin del rango fiscal debe ser un entero entre 1 y 99999999.");
      }
      if (sarPatch.nextNum !== undefined) {
        if (typeof sar.nextNum !== "number" || !Number.isSafeInteger(sar.nextNum) || sar.nextNum < 1 || sar.nextNum > 99999999) {
          throw new HttpInputError("El siguiente número fiscal debe ser un entero entre 1 y 99999999.");
        }
        if (String(sar.series ?? "").trim() === String(previousSar.series ?? "").trim() &&
            sar.nextNum < Number(previousSar.nextNum ?? 1)) {
          throw new HttpInputError("El siguiente número fiscal ya avanzó. Recarga Configuración antes de editarlo.");
        }
      }
      invoice.sar = sar;
    }
    return tx.organizationSettings.update({
      where,
      data: {
        generalJson: JSON.stringify({ ...general, ...body.general }),
        invoiceJson: JSON.stringify(invoice),
      },
    });
  });
  return c.json({
    general: JSON.parse(updated.generalJson),
    invoice: JSON.parse(updated.invoiceJson),
  });
});

function parseIdList(raw: string | null | undefined): string[] {
  if (!raw?.trim()) return [];
  try {
    const v = JSON.parse(raw) as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/**
 * Favoritos de venta tactil, por usuario. Antes se guardaban en
 * `organizationSettings` y cualquier cajero le cambiaba la pantalla a todos.
 * Quien nunca los configuro hereda una vez la lista vieja de la empresa, para
 * que nadie pierda lo que ya tenia.
 */
api.get("/settings/touch-favorites", async (c) => {
  const jwt = c.get("jwt");
  const row = await prisma.user.findFirst({
    where: { id: jwt.sub, organizationId: jwt.orgId },
    select: { touchFavoritesJson: true },
  });
  if (row?.touchFavoritesJson != null) {
    return c.json({ productIds: parseIdList(row.touchFavoritesJson), heredado: false });
  }
  const st = await prisma.organizationSettings.findUnique({ where: { organizationId: jwt.orgId } });
  const general = JSON.parse(st?.generalJson || "{}") as Record<string, unknown>;
  const legado = general.touchFavoriteProductIds;
  const ids = Array.isArray(legado) ? legado.filter((x): x is string => typeof x === "string") : [];
  return c.json({ productIds: ids, heredado: ids.length > 0 });
});

api.post("/settings/touch-favorites", async (c) => {
  const jwt = c.get("jwt");
  const body = await c.req.json<{ productIds: string[] }>();
  const ids = [
    ...new Set(Array.isArray(body.productIds) ? body.productIds.filter((x) => typeof x === "string") : []),
  ].slice(0, 200);
  const r = await prisma.user.updateMany({
    where: { id: jwt.sub, organizationId: jwt.orgId },
    data: { touchFavoritesJson: JSON.stringify(ids) },
  });
  if (r.count === 0) return c.json({ error: "Usuario no encontrado" }, 404);
  return c.json({ productIds: ids });
});

api.get("/backup/export", requireAdmin, async (c) => {
  const jwt = c.get("jwt");
  const orgId = jwt.orgId;
  const [
    org,
    users,
    products,
    customers,
    suppliers,
    sales,
    purchases,
    quotes,
    orders,
    settings,
    stockLocations,
    stockTransfers,
    stockAdjustments,
    employees,
    expenses,
    payrollPeriods,
    cashSessions,
    cashMovements,
    productStocks,
    expenseBooks,
    receivablePayments,
    payablePayments,
    inventoryAudits,
    employeeAdvances,
  ] = await Promise.all([
    prisma.organization.findUnique({ where: { id: orgId } }),
    prisma.user.findMany({
      where: { organizationId: orgId },
      select: {
        id: true,
        username: true,
        displayName: true,
        role: true,
        active: true,
        createdAt: true,
        permissionsJson: true,
        permissionsRev: true,
        rememberedOpeningCash: true,
        passwordHash: true,
      },
    }),
    prisma.product.findMany({ where: { organizationId: orgId }, include: { kitLines: true } }),
    prisma.customer.findMany({ where: { organizationId: orgId } }),
    prisma.supplier.findMany({ where: { organizationId: orgId } }),
    prisma.sale.findMany({
      // El respaldo incluye también las ventas anuladas y su bitácora.
      where: { organizationId: orgId, deletedAt: undefined },
      include: { lines: true, receivableSurcharges: true },
    }),
    prisma.purchase.findMany({
      where: { organizationId: orgId },
      include: { lines: true, payableSurcharges: true },
    }),
    prisma.quote.findMany({ where: { organizationId: orgId }, include: { lines: true } }),
    prisma.supplierOrder.findMany({ where: { organizationId: orgId }, include: { lines: true } }),
    prisma.organizationSettings.findUnique({ where: { organizationId: orgId } }),
    prisma.stockLocation.findMany({ where: { organizationId: orgId } }),
    prisma.stockTransfer.findMany({ where: { organizationId: orgId }, include: { lines: true } }),
    prisma.stockAdjustment.findMany({ where: { organizationId: orgId }, include: { lines: true } }),
    prisma.employee.findMany({ where: { organizationId: orgId } }),
    prisma.expense.findMany({ where: { organizationId: orgId } }),
    prisma.payrollPeriod.findMany({
      where: { organizationId: orgId },
      include: { lines: { include: { deductionItems: true } } },
    }),
    prisma.cashSession.findMany({ where: { organizationId: orgId } }),
    prisma.cashMovement.findMany({ where: { organizationId: orgId } }),
    prisma.productStock.findMany({ where: { organizationId: orgId } }),
    prisma.expenseBook.findMany({
      where: { organizationId: orgId },
      include: { categories: true },
    }),
    prisma.receivablePayment.findMany({ where: { organizationId: orgId } }),
    prisma.payablePayment.findMany({ where: { organizationId: orgId } }),
    prisma.inventoryAudit.findMany({ where: { organizationId: orgId }, include: { lines: true } }),
    prisma.employeeAdvance.findMany({ where: { organizationId: orgId } }),
  ]);
  const payload = {
    exportedAt: new Date().toISOString(),
    organization: org,
    users,
    products,
    customers,
    suppliers,
    sales,
    purchases,
    quotes,
    orders,
    settings,
    stockLocations,
    stockTransfers,
    stockAdjustments,
    employees,
    expenses,
    payrollPeriods,
    cashSessions,
    cashMovements,
    productStocks,
    expenseBooks,
    receivablePayments,
    payablePayments,
    inventoryAudits,
    employeeAdvances,
  };
  // Comprimido: Vercel no entrega respuestas de más de 4.5 MB (error 500) y un respaldo
  // ocupa unas diez veces menos en gzip. Sin sangría, que solo agregaba tamaño.
  c.header("Content-Type", "application/gzip");
  c.header("Content-Disposition", `attachment; filename="punto-flow-backup-${org?.slug ?? "data"}.json.gz"`);
  c.header("Cache-Control", "no-store");
  return c.body(new Uint8Array(gzipSync(Buffer.from(JSON.stringify(payload)))));
});

api.post("/backup/import", requireAdmin, async (c) => {
  if (contentLengthExceeds(c, MAX_BACKUP_IMPORT_BYTES)) {
    return c.json({ error: "El respaldo excede el límite de 40 MB." }, 413);
  }
  const jwt = c.get("jwt");
  type BackupImportBody = { payload?: unknown; confirm?: string; typedOrgName?: string; ackExport?: boolean };
  let body: BackupImportBody;
  if ((c.req.header("content-type") ?? "").includes("application/gzip")) {
    const unzipped = parseGzipJsonBody(new Uint8Array(await c.req.arrayBuffer()), MAX_BACKUP_IMPORT_BYTES);
    if (!unzipped.ok) return c.json({ error: unzipped.error }, unzipped.status);
    body = unzipped.value as BackupImportBody;
  } else {
    body = await c.req.json<BackupImportBody>();
  }
  if (body.confirm === "REPLACE_FULL") {
    const org = await prisma.organization.findUnique({ where: { id: jwt.orgId } });
    if (!org) return c.json({ error: "Organización no encontrada" }, 400);
    if ((body.typedOrgName ?? "").trim() !== org.name) {
      return c.json({ error: "Debe tipear el nombre exacto de la empresa para confirmar el reemplazo total." }, 400);
    }
    if (body.ackExport !== true) {
      return c.json({ error: "Confirme que descargó un respaldo reciente (ackExport: true)." }, 400);
    }
    try {
      await replaceFullOrganizationFromBackup(prisma, jwt.orgId, body.payload);
      return c.json({ ok: true, replaced: true });
    } catch (e) {
      const msg = e instanceof Error ? e.message : "";
      if (msg === "INVALID_BACKUP") return c.json({ error: "JSON de respaldo inválido" }, 400);
      if (msg === "BACKUP_ORG_MISMATCH") {
        return c.json({ error: "El respaldo no corresponde a esta organización (organization.id distinto)." }, 400);
      }
      if (msg === "BACKUP_MISSING_PASSWORD_HASH") {
        return c.json(
          {
            error:
              "El respaldo no incluye passwordHash en usuarios. Descargue un respaldo nuevo desde esta versión del sistema.",
          },
          400
        );
      }
      throw e;
    }
  }
  if (body.confirm !== "MERGE_MASTER") {
    return c.json(
      {
        error:
          'Use confirm: "MERGE_MASTER" (fusionar catálogos) o "REPLACE_FULL" con typedOrgName y ackExport (reemplazo total; muyriesgoso).',
      },
      400
    );
  }
  try {
    const r = await mergeMasterFromBackup(prisma, jwt.orgId, body.payload);
    return c.json({ ok: true, ...r });
  } catch (e) {
    if (e instanceof Error && e.message === "INVALID_BACKUP") return c.json({ error: "JSON de respaldo inválido" }, 400);
    throw e;
  }
});

api.get("/import/template", requireAdmin, async (c) => {
  const q = c.req.query("type")?.trim() ?? "products";
  if (!["products", "customers", "suppliers"].includes(q)) return c.json({ error: "type inválido" }, 400);
  const buf = await buildImportTemplateBuffer(q as ImportTemplateKind);
  return new Response(buf as unknown as BodyInit, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="plantilla-${q}.xlsx"`,
    },
  });
});

/** Lee el Excel como venga y devuelve cómo lo entendió (no guarda nada). */
api.post("/import/analyze", requireAdmin, async (c) => {
  if (contentLengthExceeds(c, MAX_EXCEL_IMPORT_BYTES)) return c.json({ error: "El archivo Excel excede el límite de 10 MB." }, 413);
  const b = await c.req.parseBody();
  const kind = String(b.type ?? "") as SmartKind;
  if (!["products", "customers", "suppliers"].includes(kind)) return c.json({ error: "type debe ser products, customers o suppliers" }, 400);
  const file = b.file;
  if (!file || typeof file !== "object" || typeof (file as Blob).arrayBuffer !== "function") return c.json({ error: "Archivo requerido (campo file)" }, 400);
  const buf = new Uint8Array(await (file as Blob).arrayBuffer());
  if (buf.byteLength > MAX_EXCEL_IMPORT_BYTES) return c.json({ error: "El archivo Excel excede el límite de 10 MB." }, 413);
  try {
    return c.json(await analyzeExcel(buf, kind));
  } catch {
    return c.json({ error: "No se pudo leer el archivo. Guárdelo como Excel (.xlsx) e intente de nuevo." }, 400);
  }
});

/** Importa con las columnas que confirmó el usuario en la vista previa. */
api.post("/import/smart", requireAdmin, async (c) => {
  if (contentLengthExceeds(c, MAX_EXCEL_IMPORT_BYTES)) return c.json({ error: "El archivo Excel excede el límite de 10 MB." }, 413);
  const jwt = c.get("jwt");
  const b = await c.req.parseBody();
  const kind = String(b.type ?? "") as SmartKind;
  if (!["products", "customers", "suppliers"].includes(kind)) return c.json({ error: "type debe ser products, customers o suppliers" }, 400);
  const file = b.file;
  if (!file || typeof file !== "object" || typeof (file as Blob).arrayBuffer !== "function") return c.json({ error: "Archivo requerido (campo file)" }, 400);
  let mapping: Mapping;
  try {
    mapping = JSON.parse(String(b.mapping ?? "{}")) as Mapping;
  } catch {
    return c.json({ error: "Columnas inválidas" }, 400);
  }
  if (typeof mapping.name !== "number") return c.json({ error: "Elija la columna del nombre" }, 400);
  const headerRow = Math.max(1, Math.trunc(Number(b.headerRow) || 1));
  const defaultTax = [0, 15, 18].includes(Number(b.defaultTax)) ? Number(b.defaultTax) : 15;
  const buf = new Uint8Array(await (file as Blob).arrayBuffer());
  if (buf.byteLength > MAX_EXCEL_IMPORT_BYTES) return c.json({ error: "El archivo Excel excede el límite de 10 MB." }, 413);
  const t0 = Date.now();
  const { rows } = await loadGrid(buf);
  const { records, skipped } = extractRecords(rows, headerRow - 1, mapping, kind);
  const t1 = Date.now();
  const r = await importSmartRecords(prisma, jwt.orgId, kind, records, { defaultTax });
  // Para ver en el registro de Vercel cuánto tarda cada parte si una importación se corta.
  console.info(`[importar] ${kind}: ${records.length} filas, leer ${t1 - t0} ms, guardar ${Date.now() - t1} ms (${r.created} nuevos, ${r.updated} actualizados)`);
  return c.json({ ...r, skipped: skipped.length });
});

api.post("/import/excel", requireAdmin, async (c) => {
  if (contentLengthExceeds(c, MAX_EXCEL_IMPORT_BYTES)) {
    return c.json({ error: "El archivo Excel excede el límite de 10 MB." }, 413);
  }
  const jwt = c.get("jwt");
  const b = await c.req.parseBody();
  const type = String(b.type ?? "");
  const file = b.file;
  if (!file || typeof file !== "object" || typeof (file as Blob).arrayBuffer !== "function") {
    return c.json({ error: "Archivo requerido (campo file)" }, 400);
  }
  const buf = new Uint8Array(await (file as Blob).arrayBuffer());
  if (buf.byteLength > MAX_EXCEL_IMPORT_BYTES) {
    return c.json({ error: "El archivo Excel excede el límite de 10 MB." }, 413);
  }
  if (type === "products") {
    const r = await importProductsFromExcel(prisma, jwt.orgId, buf);
    return c.json({ imported: r.imported, errors: r.errors });
  }
  if (type === "customers") {
    const r = await importCustomersFromExcel(prisma, jwt.orgId, buf);
    return c.json({ imported: r.imported, errors: r.errors });
  }
  if (type === "suppliers") {
    const r = await importSuppliersFromExcel(prisma, jwt.orgId, buf);
    return c.json({ imported: r.imported, errors: r.errors });
  }
  return c.json({ error: "type debe ser products, customers o suppliers" }, 400);
});

app.route("/api", api);

// En las pruebas (Vitest) varios archivos importan este módulo a la vez: abrir el puerto en cada uno
// chocaba con EADDRINUSE y hacía fallar CI aunque todas las pruebas pasaran. Usan app.request.
if (process.env.VERCEL !== "1" && !process.env.VITEST) {
  const port = Number(process.env.PORT) || 3001;
  console.log(`API http://localhost:${port}`);
  serve({ fetch: app.fetch, port, hostname: process.env.HOST });
}
