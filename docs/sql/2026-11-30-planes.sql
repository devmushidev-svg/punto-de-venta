-- PR #9: plan de cada empresa con prueba (define límites de cajas y usuarios).
-- Ejecutar en producción ANTES de desplegar la API del PR #9.
-- Solo agrega; se puede ejecutar más de una vez sin daño.
ALTER TABLE "OrganizationTrial" ADD COLUMN IF NOT EXISTS "plan" TEXT NOT NULL DEFAULT 'una_caja';

-- Comprobación: plan_ok = 1
SELECT count(*) AS plan_ok FROM information_schema.columns
WHERE table_name = 'OrganizationTrial' AND column_name = 'plan';
