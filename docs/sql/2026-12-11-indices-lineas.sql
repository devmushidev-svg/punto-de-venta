-- Índices de las tablas de líneas (ventas, compras, cotizaciones y pedidos a proveedor).
-- Sin ellos, abrir o borrar un documento recorre TODAS las líneas de la tabla: restaurar un
-- respaldo con 25 000 ventas pasaba de los 120 s permitidos solo borrando las ventas anteriores.
-- Solo agrega índices: no cambia ni borra datos. Se puede correr más de una vez.
CREATE INDEX IF NOT EXISTS "SaleLine_saleId_idx" ON "SaleLine"("saleId");
CREATE INDEX IF NOT EXISTS "SaleLine_productId_idx" ON "SaleLine"("productId");
CREATE INDEX IF NOT EXISTS "PurchaseLine_purchaseId_idx" ON "PurchaseLine"("purchaseId");
CREATE INDEX IF NOT EXISTS "PurchaseLine_productId_idx" ON "PurchaseLine"("productId");
CREATE INDEX IF NOT EXISTS "QuoteLine_quoteId_idx" ON "QuoteLine"("quoteId");
CREATE INDEX IF NOT EXISTS "SupplierOrderLine_orderId_idx" ON "SupplierOrderLine"("orderId");
