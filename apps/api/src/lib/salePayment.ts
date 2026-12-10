import { prisma } from "./prisma.js";
import { normalizeSaleTerms } from "./saleTerms.js";

// shortcut: igual que la bitácora, la API agrega sus columnas nuevas la primera vez para no exigir
// un SQL manual en Supabase. La misma definición está en prisma/schema.prisma (model Sale).
// Se revisa antes de alterar: ALTER TABLE bloquea la tabla aunque la columna ya exista.
let ensured: Promise<void> | null = null;
export function ensureSalePaymentColumns(): Promise<void> {
  ensured ??= (async () => {
    const existing = await prisma.$queryRawUnsafe<{ table_name: string; column_name: string }[]>(
      `SELECT table_name, column_name FROM information_schema.columns
       WHERE table_schema = current_schema()
         AND (
           (table_name = 'Sale' AND column_name IN ('paymentReference', 'amountTendered'))
           OR (table_name = 'SaleLine' AND column_name = 'unitCost')
           OR (table_name = 'Purchase' AND column_name IN ('status', 'notes'))
           OR (table_name = 'Quote' AND column_name = 'priceTier')
           OR (table_name = 'QuoteLine' AND column_name = 'discountPercent')
         )`,
    );
    const has = (t: string, c: string) => existing.some((r) => r.table_name === t && r.column_name === c);
    if (!has("Sale", "paymentReference") || !has("Sale", "amountTendered")) {
      await prisma.$executeRawUnsafe(
        `ALTER TABLE "Sale" ADD COLUMN IF NOT EXISTS "paymentReference" TEXT, ADD COLUMN IF NOT EXISTS "amountTendered" DOUBLE PRECISION`,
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
