-- Devoluciones parciales: una devolución es una venta en negativo (status "DEVOLUCION")
-- que apunta a la venta original. Ejecutar en Supabase ANTES de publicar la versión que la usa:
-- la API lee todas las columnas de Sale y sin esta fallaría al abrir cualquier venta.
-- Solo agrega una columna vacía y su índice: no cambia datos. Se puede correr más de una vez.
ALTER TABLE "Sale" ADD COLUMN IF NOT EXISTS "returnOfSaleId" TEXT;
CREATE INDEX IF NOT EXISTS "Sale_returnOfSaleId_idx" ON "Sale"("returnOfSaleId");
