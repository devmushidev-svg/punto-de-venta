import { prisma } from "./prisma.js";
import { normalizeSaleTerms } from "./saleTerms.js";

// shortcut: igual que la bitácora, la API agrega sus columnas nuevas la primera vez para no exigir
// un SQL manual en Supabase. La misma definición está en prisma/schema.prisma (model Sale).
// Se revisa antes de alterar: ALTER TABLE bloquea la tabla aunque la columna ya exista.
let ensured: Promise<void> | null = null;
export function ensureSalePaymentColumns(): Promise<void> {
  ensured ??= (async () => {
    const [saleRows, lineRows] = await Promise.all([
      prisma.$queryRawUnsafe<{ column_name: string }[]>(
        `SELECT column_name FROM information_schema.columns
         WHERE table_schema = current_schema() AND table_name = 'Sale' AND column_name IN ('paymentReference', 'amountTendered')`,
      ),
      prisma.$queryRawUnsafe<{ column_name: string }[]>(
        `SELECT column_name FROM information_schema.columns
         WHERE table_schema = current_schema() AND table_name = 'SaleLine' AND column_name = 'unitCost'`,
      ),
    ]);
    if (saleRows.length < 2) {
      await prisma.$executeRawUnsafe(
        `ALTER TABLE "Sale" ADD COLUMN IF NOT EXISTS "paymentReference" TEXT, ADD COLUMN IF NOT EXISTS "amountTendered" DOUBLE PRECISION`,
      );
    }
    if (lineRows.length < 1) {
      await prisma.$executeRawUnsafe(
        `ALTER TABLE "SaleLine" ADD COLUMN IF NOT EXISTS "unitCost" DOUBLE PRECISION`,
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
