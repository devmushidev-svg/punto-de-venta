import { prisma } from "./prisma.js";
import { normalizeSaleTerms } from "./saleTerms.js";

// shortcut: igual que la bitácora, la API agrega sus columnas y tablas nuevas la primera vez para no exigir
// un SQL manual en Supabase o PGlite. La misma definición está en prisma/schema.prisma.
// Se revisa antes de alterar: ALTER TABLE bloquea la tabla aunque la columna ya exista.
let ensured: Promise<void> | null = null;
export function ensureSalePaymentColumns(): Promise<void> {
  ensured ??= (async () => {
    const existing = await prisma.$queryRawUnsafe<{ table_name: string; column_name: string }[]>(
      `SELECT table_name, column_name FROM information_schema.columns
       WHERE table_schema = current_schema()
         AND (
           (table_name = 'Sale' AND column_name IN ('paymentReference', 'amountTendered', 'taxExempt', 'exemptOrderNumber', 'exemptConstancyNumber', 'exemptSagNumber'))
           OR (table_name = 'SaleLine' AND column_name = 'unitCost')
           OR (table_name = 'Purchase' AND column_name IN ('status', 'notes'))
           OR (table_name = 'Quote' AND column_name = 'priceTier')
           OR (table_name = 'QuoteLine' AND column_name = 'discountPercent')
           OR (table_name = 'Customer' AND column_name IN ('creditLimit', 'defaultTerms', 'taxExempt', 'active'))
           OR (table_name = 'Supplier' AND column_name IN ('creditLimit', 'defaultTerms', 'active'))
           OR (table_name = 'Expense' AND column_name IN ('paymentMethod', 'paymentReference'))
         )`,
    );
    const has = (t: string, c: string) => existing.some((r) => r.table_name === t && r.column_name === c);
    if (!has("Sale", "paymentReference") || !has("Sale", "amountTendered")) {
      await prisma.$executeRawUnsafe(
        `ALTER TABLE "Sale" ADD COLUMN IF NOT EXISTS "paymentReference" TEXT, ADD COLUMN IF NOT EXISTS "amountTendered" DOUBLE PRECISION`,
      );
    }
    if (
      !has("Sale", "taxExempt") ||
      !has("Sale", "exemptOrderNumber") ||
      !has("Sale", "exemptConstancyNumber") ||
      !has("Sale", "exemptSagNumber")
    ) {
      await prisma.$executeRawUnsafe(
        `ALTER TABLE "Sale"
           ADD COLUMN IF NOT EXISTS "taxExempt" BOOLEAN NOT NULL DEFAULT false,
           ADD COLUMN IF NOT EXISTS "exemptOrderNumber" TEXT,
           ADD COLUMN IF NOT EXISTS "exemptConstancyNumber" TEXT,
           ADD COLUMN IF NOT EXISTS "exemptSagNumber" TEXT`,
      );
    }
    if (!has("SaleLine", "unitCost")) {
      await prisma.$executeRawUnsafe(
        `ALTER TABLE "SaleLine" ADD COLUMN IF NOT EXISTS "unitCost" DOUBLE PRECISION`,
      );
    }
    if (!has("Purchase", "status") || !has("Purchase", "notes")) {
      await prisma.$executeRawUnsafe(
        `ALTER TABLE "Purchase" ADD COLUMN IF NOT EXISTS "status" TEXT NOT NULL DEFAULT 'RECIBIDA', ADD COLUMN IF NOT EXISTS "notes" TEXT`,
      );
    }
    if (!has("Quote", "priceTier")) {
      await prisma.$executeRawUnsafe(
        `ALTER TABLE "Quote" ADD COLUMN IF NOT EXISTS "priceTier" INTEGER NOT NULL DEFAULT 1`,
      );
    }
    if (!has("QuoteLine", "discountPercent")) {
      await prisma.$executeRawUnsafe(
        `ALTER TABLE "QuoteLine" ADD COLUMN IF NOT EXISTS "discountPercent" DOUBLE PRECISION NOT NULL DEFAULT 0`,
      );
    }
    if (
      !has("Customer", "creditLimit") ||
      !has("Customer", "defaultTerms") ||
      !has("Customer", "taxExempt") ||
      !has("Customer", "active")
    ) {
      await prisma.$executeRawUnsafe(
        `ALTER TABLE "Customer"
           ADD COLUMN IF NOT EXISTS "creditLimit" DOUBLE PRECISION NOT NULL DEFAULT 0,
           ADD COLUMN IF NOT EXISTS "defaultTerms" TEXT NOT NULL DEFAULT 'CONTADO',
           ADD COLUMN IF NOT EXISTS "taxExempt" BOOLEAN NOT NULL DEFAULT false,
           ADD COLUMN IF NOT EXISTS "active" BOOLEAN NOT NULL DEFAULT true`,
      );
    }
    if (!has("Supplier", "creditLimit") || !has("Supplier", "defaultTerms") || !has("Supplier", "active")) {
      await prisma.$executeRawUnsafe(
        `ALTER TABLE "Supplier"
           ADD COLUMN IF NOT EXISTS "creditLimit" DOUBLE PRECISION NOT NULL DEFAULT 0,
           ADD COLUMN IF NOT EXISTS "defaultTerms" TEXT NOT NULL DEFAULT 'CONTADO',
           ADD COLUMN IF NOT EXISTS "active" BOOLEAN NOT NULL DEFAULT true`,
      );
    }
    if (!has("Expense", "paymentMethod") || !has("Expense", "paymentReference")) {
      await prisma.$executeRawUnsafe(
        `ALTER TABLE "Expense"
           ADD COLUMN IF NOT EXISTS "paymentMethod" TEXT NOT NULL DEFAULT 'EFECTIVO',
           ADD COLUMN IF NOT EXISTS "paymentReference" TEXT`,
      );
    }

    const tables = await prisma.$queryRawUnsafe<{ table_name: string }[]>(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = current_schema()
         AND table_name IN ('ReceivablePayment', 'PayablePayment')`,
    );
    const hasTable = (t: string) => tables.some((r) => r.table_name === t);
    if (!hasTable("ReceivablePayment")) {
      await prisma.$executeRawUnsafe(
        `CREATE TABLE IF NOT EXISTS "ReceivablePayment" (
          "id" TEXT NOT NULL,
          "organizationId" TEXT NOT NULL,
          "saleId" TEXT NOT NULL,
          "userId" TEXT NOT NULL,
          "cashSessionId" TEXT,
          "cashMovementId" TEXT,
          "receiptNumber" TEXT,
          "amount" DOUBLE PRECISION NOT NULL,
          "paymentMethod" TEXT NOT NULL DEFAULT 'EFECTIVO',
          "reference" TEXT,
          "bankName" TEXT,
          "checkNumber" TEXT,
          "notes" TEXT,
          "paymentDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT "ReceivablePayment_pkey" PRIMARY KEY ("id"),
          CONSTRAINT "ReceivablePayment_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
          CONSTRAINT "ReceivablePayment_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "Sale"("id") ON DELETE CASCADE ON UPDATE CASCADE,
          CONSTRAINT "ReceivablePayment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
        )`,
      );
      await prisma.$executeRawUnsafe(
        `CREATE INDEX IF NOT EXISTS "ReceivablePayment_organizationId_idx" ON "ReceivablePayment"("organizationId")`,
      );
      await prisma.$executeRawUnsafe(
        `CREATE INDEX IF NOT EXISTS "ReceivablePayment_saleId_idx" ON "ReceivablePayment"("saleId")`,
      );
      await prisma.$executeRawUnsafe(
        `CREATE INDEX IF NOT EXISTS "ReceivablePayment_paymentDate_idx" ON "ReceivablePayment"("paymentDate")`,
      );
    }
    if (!hasTable("PayablePayment")) {
      await prisma.$executeRawUnsafe(
        `CREATE TABLE IF NOT EXISTS "PayablePayment" (
          "id" TEXT NOT NULL,
          "organizationId" TEXT NOT NULL,
          "purchaseId" TEXT NOT NULL,
          "userId" TEXT NOT NULL,
          "cashSessionId" TEXT,
          "cashMovementId" TEXT,
          "receiptNumber" TEXT,
          "amount" DOUBLE PRECISION NOT NULL,
          "paymentMethod" TEXT NOT NULL DEFAULT 'EFECTIVO',
          "reference" TEXT,
          "bankName" TEXT,
          "checkNumber" TEXT,
          "notes" TEXT,
          "paymentDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT "PayablePayment_pkey" PRIMARY KEY ("id"),
          CONSTRAINT "PayablePayment_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
          CONSTRAINT "PayablePayment_purchaseId_fkey" FOREIGN KEY ("purchaseId") REFERENCES "Purchase"("id") ON DELETE CASCADE ON UPDATE CASCADE,
          CONSTRAINT "PayablePayment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
        )`,
      );
      await prisma.$executeRawUnsafe(
        `CREATE INDEX IF NOT EXISTS "PayablePayment_organizationId_idx" ON "PayablePayment"("organizationId")`,
      );
      await prisma.$executeRawUnsafe(
        `CREATE INDEX IF NOT EXISTS "PayablePayment_purchaseId_idx" ON "PayablePayment"("purchaseId")`,
      );
      await prisma.$executeRawUnsafe(
        `CREATE INDEX IF NOT EXISTS "PayablePayment_paymentDate_idx" ON "PayablePayment"("paymentDate")`,
      );
    }
  })().catch((e) => {
    ensured = null;
    throw e;
  });
  return ensured;
}

export class SalePaymentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SalePaymentError";
  }
}

export const PAYMENT_METHODS = ["EFECTIVO", "TARJETA", "TRANSFERENCIA", "DEPOSITO", "CHEQUE"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export function normalizePaymentMethod(raw: unknown): PaymentMethod {
  const s = typeof raw === "string"
    ? raw
        .trim()
        .toUpperCase()
        .replace(/Á/g, "A")
        .replace(/É/g, "E")
        .replace(/Í/g, "I")
        .replace(/Ó/g, "O")
        .replace(/Ú/g, "U")
    : "";
  if (s === "CONTADO" || s === "EFECTIVO" || !s) return "EFECTIVO";
  if ((PAYMENT_METHODS as readonly string[]).includes(s)) return s as PaymentMethod;
  return "EFECTIVO";
}

/**
 * Datos del pago que van impresos en la factura: número de la transferencia, o el efectivo
 * que entregó el cliente (para EFECTIVO y CAMBIO). Lanza SalePaymentError si falta el número.
 */
export function resolveSalePayment(
  terms: string,
  total: number,
  input: { paymentReference?: unknown; amountTendered?: unknown },
): { paymentReference: string | null; amountTendered: number | null } {
  const t = normalizeSaleTerms(terms);
  if (t === "TRANSFERENCIA") {
    const ref = typeof input.paymentReference === "string" ? input.paymentReference.trim().slice(0, 60) : "";
    if (!ref) throw new SalePaymentError("Escriba el número de la transferencia.");
    return { paymentReference: ref, amountTendered: null };
  }
  if (t === "CONTADO" || t === "EFECTIVO") {
    const tendered = Number(input.amountTendered);
    if (input.amountTendered != null && Number.isFinite(tendered) && tendered >= total - 0.005) {
      return { paymentReference: null, amountTendered: Math.round(tendered * 100) / 100 };
    }
  }
  return { paymentReference: null, amountTendered: null };
}
