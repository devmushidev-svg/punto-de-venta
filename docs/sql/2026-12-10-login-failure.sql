-- Tabla de intentos fallidos de inicio de sesión (límite compartido entre instancias de la API).
-- No hace falta ejecutarla a mano: la API la crea sola la primera vez (src/lib/loginRateLimit.ts).
-- Queda aquí para que el esquema de producción esté documentado. Se puede ejecutar más de una vez.

CREATE TABLE IF NOT EXISTS "LoginFailure" (
  "id" TEXT NOT NULL,
  "key" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "LoginFailure_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "LoginFailure_key_createdAt_idx" ON "LoginFailure"("key", "createdAt");
ALTER TABLE "LoginFailure" ENABLE ROW LEVEL SECURITY;
