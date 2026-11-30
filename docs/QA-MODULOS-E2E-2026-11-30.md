# QA E2E de los módulos restantes · 30/11/2026

Rama probada: `main` (lo publicado), con API local y PostgreSQL 16 en Docker, datos de demostración (empresa `demo`, usuarios ADMIN y CAJERO). Productos, lista de ventas y nueva venta ya estaban probados y no se repitieron.

## Cómo se probó

- **Barrido de 25 pantallas** en el navegador: abrir cada una y registrar errores de consola, peticiones fallidas y mensajes de error. Resultado: todas abren, sin errores.
- **145 casos por API** (`scripts/e2e-modulos.mjs`) como administrador y como cajero: crear, editar, borrar, datos inválidos, duplicados, montos negativos, permisos y efectos en stock.
- **Flujos en pantalla**: venta táctil (pago insuficiente y con cambio) y cierre de caja con faltante.

## Errores encontrados y corregidos

| # | Módulo | Error | Gravedad | Arreglo |
|---|---|---|---|---|
| 1 | Venta táctil | Una venta **de contado** se cobraba aunque el monto recibido fuera menor al total (L 50 de L 64). Se guardaba como pagada completa y la caja daba faltante al cierre. Venta estándar sí lo bloqueaba. | Alta | Mismo control que venta estándar. Vacío sigue siendo pago exacto. |
| 2 | Caja | Un retiro o gasto mayor al efectivo en caja se aceptaba y dejaba el efectivo esperado en negativo (retiro de L 5000 con L 100). | Media | La API rechaza retiros y gastos que dejen la caja en negativo, con el mismo cálculo del cierre. |
| 3 | Proveedores | Al editar, se podía guardar el nombre vacío o solo espacios. | Media | Mismo control que clientes. |
| 4 | Clientes y proveedores | Nombres sin límite de largo: un nombre de 5000 caracteres se aceptaba y rompía las listas (por ejemplo, el selector de cliente de PreVentas). | Media | Límite de 150 caracteres al crear y editar. |

## Lo que funcionó bien

Caja (apertura, movimientos, validaciones, cierre con diferencia), clientes, cuentas por cobrar y por pagar (abonos, recargos, sobrepagos), compras (stock, crédito, permisos), cotizaciones (crear, editar, convertir una sola vez, stock), pedidos, bodegas y traslados (no envía más del stock), ajustes de inventario (no deja stock negativo), gastos, empleados, planillas (montos, mes repetido, no edita cerradas), reportes, usuarios (duplicados, roles, no se desactiva a sí mismo), configuración, empresa y todos los permisos de cajero.

## Observaciones sin corregir (baja prioridad o decisión de diseño)

- **Código de cliente**: todo cliente sin código queda con `0` y no hay unicidad; la búsqueda por código no distingue entre ellos.
- **Tarifa de precio fuera de rango** (ej. 9): se ajusta en silencio a 4 en lugar de rechazarse.
- **Pedidos a proveedor**: cualquier estado pasa a cualquier otro (RECIBIDO → PENDIENTE) y recibir no mueve inventario (el inventario entra con la compra).
- **Planillas**: una planilla cerrada se puede reabrir a borrador sin dejar registro; un estado desconocido responde 200 sin cambiar nada.
- **Numeración SAR por API**: acepta un siguiente número mayor al tope. Falla de forma segura (las ventas se bloquean con "rango agotado") y la pantalla de configuración sí lo valida.
- **Venta táctil**: el aviso de monto insuficiente queda visible mientras se corrige el monto, hasta cobrar.
- **Accesibilidad**: las tarjetas de producto de venta táctil no tienen nombre accesible y el botón ✕ del cobro no tiene etiqueta.

## No cubierto

Impresión física, importación desde Excel, restaurar respaldos (solo se probó exportar), subir logo, ventas sin conexión, instalación local de Windows y uso simultáneo de varios usuarios (Codex lo probó el 29/11).
