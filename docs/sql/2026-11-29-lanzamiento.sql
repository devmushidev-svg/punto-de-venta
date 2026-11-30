-- Cambios de esquema del PR #8 (lanzamiento Honduras).
-- Ejecutar en la base de producción ANTES de fusionar: la API lee User.rememberedOpeningCash
-- en cada consulta de usuario, incluido el inicio de sesión.
-- Solo agrega; se puede ejecutar más de una vez sin daño.

ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "rememberedOpeningCash" DOUBLE PRECISION;

CREATE TABLE IF NOT EXISTS "OrganizationTrial" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "contactEmail" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "OrganizationTrial_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "OrganizationTrial_organizationId_key" ON "OrganizationTrial"("organizationId");
CREATE UNIQUE INDEX IF NOT EXISTS "OrganizationTrial_contactEmail_key" ON "OrganizationTrial"("contactEmail");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'OrganizationTrial_organizationId_fkey') THEN
    ALTER TABLE "OrganizationTrial"
      ADD CONSTRAINT "OrganizationTrial_organizationId_fkey"
      FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- Igual que las demás tablas: sin acceso por la API pública de Supabase.
REVOKE ALL ON "OrganizationTrial" FROM anon, authenticated;

-- Comprobación: columna_ok = 1, tabla_ok = 1, anon_puede_leer = false
SELECT
  (SELECT count(*) FROM information_schema.columns WHERE table_name = 'User' AND column_name = 'rememberedOpeningCash') AS columna_ok,
  (SELECT count(*) FROM pg_tables WHERE tablename = 'OrganizationTrial') AS tabla_ok,
  has_table_privilege('anon', '"OrganizationTrial"', 'select') AS anon_puede_leer;

-- Faltaba también en producción (la API del PR #7 se desplegó "sin migrar el esquema").
-- Aplicado el 29/11/2026 junto con lo anterior; producción quedó igual al esquema de main.
ALTER TABLE "Sale" ADD COLUMN IF NOT EXISTS "cashSessionId" TEXT;
CREATE INDEX IF NOT EXISTS "Sale_cashSessionId_idx" ON "Sale"("cashSessionId");
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Sale_cashSessionId_fkey') THEN
    ALTER TABLE "Sale"
      ADD CONSTRAINT "Sale_cashSessionId_fkey"
      FOREIGN KEY ("cashSessionId") REFERENCES "CashSession"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
