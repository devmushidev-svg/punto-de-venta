-- Cambios de esquema de los Bloques 2, 3 y 4 (rama feature/produccion-ui-qa).
-- Ejecutar en la base de producción (Supabase → SQL Editor) ANTES de fusionar a main:
-- la API nueva lee estas columnas y tablas (ventas exoneradas, recibos de CxC/CxP,
-- auditoría física, adelantos de empleados, compras sin recibir).
-- Generado con: prisma migrate diff (esquema de main → esquema fusionado).
-- Solo agrega; no borra nada y se puede ejecutar más de una vez sin daño.

BEGIN;

-- AlterTable
ALTER TABLE "Expense" ADD COLUMN IF NOT EXISTS "fromCashMovement" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN IF NOT EXISTS "paymentMethod" TEXT NOT NULL DEFAULT 'EFECTIVO',
ADD COLUMN IF NOT EXISTS "paymentReference" TEXT;

-- AlterTable
ALTER TABLE "Customer" ADD COLUMN IF NOT EXISTS "active" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN IF NOT EXISTS "creditLimit" DOUBLE PRECISION NOT NULL DEFAULT 0,
ADD COLUMN IF NOT EXISTS "defaultTerms" TEXT NOT NULL DEFAULT 'CONTADO',
ADD COLUMN IF NOT EXISTS "taxExempt" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Supplier" ADD COLUMN IF NOT EXISTS "active" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN IF NOT EXISTS "creditLimit" DOUBLE PRECISION NOT NULL DEFAULT 0,
ADD COLUMN IF NOT EXISTS "defaultTerms" TEXT NOT NULL DEFAULT 'CONTADO';

-- AlterTable
ALTER TABLE "Sale" ADD COLUMN IF NOT EXISTS "exemptConstancyNumber" TEXT,
ADD COLUMN IF NOT EXISTS "exemptOrderNumber" TEXT,
ADD COLUMN IF NOT EXISTS "exemptSagNumber" TEXT,
ADD COLUMN IF NOT EXISTS "taxExempt" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "SaleLine" ADD COLUMN IF NOT EXISTS "unitCost" DOUBLE PRECISION;

-- AlterTable
ALTER TABLE "Purchase" ADD COLUMN IF NOT EXISTS "notes" TEXT,
ADD COLUMN IF NOT EXISTS "status" TEXT NOT NULL DEFAULT 'RECIBIDA';

-- AlterTable
ALTER TABLE "CashMovement" ADD COLUMN IF NOT EXISTS "linkedAdvanceId" TEXT,
ADD COLUMN IF NOT EXISTS "linkedExpenseId" TEXT;

-- AlterTable
ALTER TABLE "Quote" ADD COLUMN IF NOT EXISTS "priceTier" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "QuoteLine" ADD COLUMN IF NOT EXISTS "discountPercent" DOUBLE PRECISION NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE IF NOT EXISTS "ReceivablePayment" (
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

    CONSTRAINT "ReceivablePayment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "PayablePayment" (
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

    CONSTRAINT "PayablePayment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "InventoryAudit" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "auditNumber" TEXT,
    "title" TEXT NOT NULL,
    "categoryFilter" TEXT,
    "status" TEXT NOT NULL DEFAULT 'EN_PROCESO',
    "notes" TEXT,
    "adjustmentId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finalizedAt" TIMESTAMP(3),

    CONSTRAINT "InventoryAudit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "InventoryAuditLine" (
    "id" TEXT NOT NULL,
    "auditId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "systemStock" DOUBLE PRECISION NOT NULL,
    "countedStock" DOUBLE PRECISION,
    "unitCost" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "notes" TEXT,

    CONSTRAINT "InventoryAuditLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "EmployeeAdvance" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "cashMovementId" TEXT,
    "amount" DOUBLE PRECISION NOT NULL,
    "paymentMethod" TEXT NOT NULL DEFAULT 'EFECTIVO',
    "status" TEXT NOT NULL DEFAULT 'PENDIENTE',
    "payrollPeriodId" TEXT,
    "notes" TEXT,
    "advanceDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmployeeAdvance_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ReceivablePayment_organizationId_idx" ON "ReceivablePayment"("organizationId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ReceivablePayment_saleId_idx" ON "ReceivablePayment"("saleId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ReceivablePayment_paymentDate_idx" ON "ReceivablePayment"("paymentDate");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PayablePayment_organizationId_idx" ON "PayablePayment"("organizationId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PayablePayment_purchaseId_idx" ON "PayablePayment"("purchaseId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PayablePayment_paymentDate_idx" ON "PayablePayment"("paymentDate");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "InventoryAudit_organizationId_idx" ON "InventoryAudit"("organizationId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "InventoryAudit_status_idx" ON "InventoryAudit"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "InventoryAuditLine_auditId_idx" ON "InventoryAuditLine"("auditId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "InventoryAuditLine_productId_idx" ON "InventoryAuditLine"("productId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "InventoryAuditLine_auditId_productId_key" ON "InventoryAuditLine"("auditId", "productId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "EmployeeAdvance_organizationId_idx" ON "EmployeeAdvance"("organizationId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "EmployeeAdvance_employeeId_idx" ON "EmployeeAdvance"("employeeId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "EmployeeAdvance_status_idx" ON "EmployeeAdvance"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "EmployeeAdvance_payrollPeriodId_idx" ON "EmployeeAdvance"("payrollPeriodId");

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ReceivablePayment_organizationId_fkey') THEN
    ALTER TABLE "ReceivablePayment" ADD CONSTRAINT "ReceivablePayment_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ReceivablePayment_saleId_fkey') THEN
    ALTER TABLE "ReceivablePayment" ADD CONSTRAINT "ReceivablePayment_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "Sale"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ReceivablePayment_userId_fkey') THEN
    ALTER TABLE "ReceivablePayment" ADD CONSTRAINT "ReceivablePayment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PayablePayment_organizationId_fkey') THEN
    ALTER TABLE "PayablePayment" ADD CONSTRAINT "PayablePayment_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PayablePayment_purchaseId_fkey') THEN
    ALTER TABLE "PayablePayment" ADD CONSTRAINT "PayablePayment_purchaseId_fkey" FOREIGN KEY ("purchaseId") REFERENCES "Purchase"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PayablePayment_userId_fkey') THEN
    ALTER TABLE "PayablePayment" ADD CONSTRAINT "PayablePayment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'InventoryAudit_organizationId_fkey') THEN
    ALTER TABLE "InventoryAudit" ADD CONSTRAINT "InventoryAudit_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'InventoryAudit_userId_fkey') THEN
    ALTER TABLE "InventoryAudit" ADD CONSTRAINT "InventoryAudit_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'InventoryAuditLine_auditId_fkey') THEN
    ALTER TABLE "InventoryAuditLine" ADD CONSTRAINT "InventoryAuditLine_auditId_fkey" FOREIGN KEY ("auditId") REFERENCES "InventoryAudit"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'InventoryAuditLine_productId_fkey') THEN
    ALTER TABLE "InventoryAuditLine" ADD CONSTRAINT "InventoryAuditLine_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'EmployeeAdvance_organizationId_fkey') THEN
    ALTER TABLE "EmployeeAdvance" ADD CONSTRAINT "EmployeeAdvance_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'EmployeeAdvance_employeeId_fkey') THEN
    ALTER TABLE "EmployeeAdvance" ADD CONSTRAINT "EmployeeAdvance_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'EmployeeAdvance_userId_fkey') THEN
    ALTER TABLE "EmployeeAdvance" ADD CONSTRAINT "EmployeeAdvance_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'EmployeeAdvance_payrollPeriodId_fkey') THEN
    ALTER TABLE "EmployeeAdvance" ADD CONSTRAINT "EmployeeAdvance_payrollPeriodId_fkey" FOREIGN KEY ("payrollPeriodId") REFERENCES "PayrollPeriod"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

COMMIT;
