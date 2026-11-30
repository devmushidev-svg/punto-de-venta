# Revisión QA de preproducción — 29/11/2026

## Alcance y entorno

Pruebas realizadas en una instancia local de QA, separada de Vercel y de la base de datos de producción. API en `127.0.0.1:3001`, interfaz en `127.0.0.1:5173`/preview `127.0.0.1:4174` y base local PGlite. Se operó la interfaz como usuario (Playwright en navegador), además de ejecutar compilación y pruebas automatizadas. Las ventas, productos y clientes de este recorrido son datos de prueba locales.

No se publicó ni se empujó código, y no se modificó ninguna base de datos de Vercel.

## Recorrido de caja y ventas

Se abrió caja con L 1,000 y se completaron diez ventas en el flujo de la interfaz. El recorrido cubrió:

1. Contado, L 100.
2. Tarjeta, L 100.
3. Efectivo, L 100.
4. Crédito, L 100, sin abono inicial.
5. Efectivo, dos unidades de L 100; se ingresaron L 220 y el checkout calculó L 20 de cambio.
6. Tarjeta, dos productos, total L 135.
7. Crédito a 15 días, L 28, cliente Boutique Mar Azul, con abono de L 10 y saldo L 18.
8. Contado de un producto de prueba recién creado, L 23; se ingresaron L 30 y el checkout calculó L 7 de cambio.
9. Tarjeta, L 100, a un cliente de prueba recién creado.
10. Efectivo, servicio, L 200.

También se creó el cliente `QA cliente recorrido 2026-11-29`, el artículo `QA-REC-1129` (stock 30, precio L 23), y se registraron un ingreso manual de L 50 y un retiro de L 25.

Resultado observado: 10 documentos, venta total L 1,086; efectivo por ventas L 623, tarjeta L 335 y abono a crédito L 10. Con fondo inicial L 1,000, ingreso L 50 y retiro L 25, el efectivo esperado fue L 1,658. Se contó L 1,658, la interfaz indicó diferencia L 0.00 y se finalizó el cierre. El diario confirmó que el resumen quedó disponible.

## Comprobante y hallazgo corregido

Se verificó el ticket `A-000013` en navegador. El diseño de rollo se renderiza en una columna legible con encabezado, datos del comprador, líneas de artículos, impuestos, total y pie. Se confirmó en pantalla que la fecha límite autorizada aparece como `16/03/2027`.

Hallazgo corregido durante esta revisión: las fechas de calendario sin hora podían mostrarse el día anterior por conversión de zona horaria. Se añadió formato de fecha calendario y una prueba de regresión. El ticket comprobado tras el cambio ya presenta el día configurado.

Limitación del ticket: se imprime el importe pagado, pero no el efectivo recibido ni el cambio; esos valores no están persistidos en el modelo/API, así que no se debe inferirlos en el comprobante. La impresión física y el comportamiento de cada navegador/controlador requieren validación con la impresora real; el navegador conserva su diálogo de impresión.

## Interfaz

Se revisaron la landing pública, el inicio de sesión, el dashboard y el ticket en navegador; también se observó la landing en viewport móvil (390 px). La landing pública y la pantalla de acceso usan diseño visual más sobrio y sin credenciales demo visibles. No se observaron errores de consola durante esta comprobación. Esta inspección cubrió esas pantallas y no equivale a una revisión visual exhaustiva de cada módulo y resolución.

## Compilación, pruebas y seguridad automatizada

Última ejecución de `npm run verify:production`:

- Generación de Prisma y compilación TypeScript del API: correcta.
- TypeScript y build de Vite: correctos.
- Pruebas API: 80 aprobadas.
- Pruebas web: 21 aprobadas.
- Total informado: 101 pruebas aprobadas.
- `npm audit --omit=dev --audit-level=low`: 0 vulnerabilidades en dependencias de producción.

Se observó un aviso de deprecación no bloqueante de Node (`module.register()`). No impidió build ni pruebas.

La configuración de producción exige PostgreSQL, HTTPS y orígenes CORS explícitos; también rechaza el seed de demo en producción. La prueba local usa PGlite y por ello no comprueba la conectividad, migraciones, backups o concurrencia de PostgreSQL desplegado.

## Bloqueos antes de afirmar que está listo para producción

1. **Vercel y PostgreSQL desplegados no comprobados:** no se inspeccionaron sus variables secretas ni se validaron conexión, migraciones y persistencia entre dispositivos. El hecho de que la app pública funcione no demuestra por sí mismo que todos los módulos estén usando de forma correcta la base desplegada.
2. **Datos fiscales reales pendientes de cotejo:** el entorno de prueba mostró `Mi Empresa Demo`, el CAI y rango de muestra del ticket. No se certificó que empresa, RTN, CAI, rango, correlativo y fecha límite correspondan a la autorización fiscal vigente de Multiplanet en el entorno real. No usar el comprobante QA como factura fiscal.
3. **Impresión física pendiente:** falta una prueba con el modelo de impresora, ancho de rollo, navegador y configuración reales.
4. **Seguridad pendiente de endurecimiento/revisión:** el token de sesión se guarda en `localStorage`, lo que amplía el impacto potencial de una vulnerabilidad XSS. No se cambió la arquitectura de sesión en esta revisión. Tampoco se encontró una cabecera CSP en el código inspeccionado.
5. **Alcance funcional:** este recorrido cubre 10 ventas, crédito parcial, cliente, producto, caja y cierre. No certifica todos los permisos/roles, reembolsos, anulaciones, devoluciones, concurrencia multiusuario, compras, planillas, reportes, backups/restauración ni todas las combinaciones fiscales.

## Conclusión

El flujo local probado de diez ventas y cierre cuadró y terminó correctamente; el build y las 101 pruebas automatizadas pasaron. Esto aporta evidencia de QA, pero todavía no permite declarar el sistema listo para producción: faltan validaciones contra el PostgreSQL y la configuración fiscal reales, además de la prueba de impresión física y el alcance adicional indicado arriba.

## Segunda pasada de seguridad, configuración y rendimiento

- **Permisos y caché.** La API de QA devolvió `401` para los ajustes y el directorio sin sesión, `403` para guardar ajustes y exportar respaldos como cajero y `200` para leer el directorio con sesión válida. El directorio y el inicio de sesión devuelven `Cache-Control: private, no-store`. Se verificó la lista de orígenes CORS en el API local.
- **Datos offline y sesión.** El service worker borra los dos cachés antiguos de productos y clientes y deja de guardar respuestas privadas. La cola de ventas pendientes se conserva. Para consultar productos al reabrir la aplicación se requiere acceso a la API, que puede ser local. Cada sesión queda ligada a la URL de la API y se bloquean las solicitudes con un token de otro servidor antes del envío. Las sesiones del formato anterior requieren volver a iniciar sesión. El token sigue en almacenamiento del navegador.
- **Configuración.** En el navegador se guardó el modo de ventas, se recargó para comprobar que persistía y se restauró la opción inicial. Se verificaron los campos fiscales vacíos para una empresa sin autorización configurada y que el ticket `A-000013` ya no imprime los valores de referencia. En la API se comprobó que editar el pie del ticket mantiene el correlativo, que un correlativo más bajo devuelve `400` y que dos cambios simultáneos se conservan. Se restauró la configuración local de prueba al terminar.
- **Página pública.** La demostración de caja admite cambiar cantidades y simular el pago en efectivo, sin crear registros. Se verificó en el navegador con un carrito de L 290. Con L 200, faltan L 90 y el botón queda desactivado. Con L 300, la simulación termina y muestra L 10 de cambio. También se completó un cobro en la vista móvil de 390 px, sin desplazamiento horizontal.
- **Rendimiento.** El paquete inicial de JavaScript bajó de 100.38 a 89.22 kB comprimido. El panel y su gráfico se cargan por separado. El volumen total de archivos precargados por la PWA se mantuvo cerca de 1.25 MiB. Estas cifras son del build local y no son tiempos medidos en Vercel.
- **Verificación final.** Compilaciones de TypeScript y Vite correctas, 80 pruebas de API y 23 de web aprobadas, y 0 vulnerabilidades conocidas en `npm audit --omit=dev`.

## Prueba adicional con PostgreSQL 16

Se creó una base nueva y aislada en PostgreSQL 16 con Docker. `prisma db push --skip-generate` aplicó el esquema y la API compilada arrancó en modo producción. Su chequeo de salud respondió `{"ok":true,"db":"ok"}`.

- Se inicializaron dos empresas y se comprobó que la segunda recibe `404` al solicitar un producto, un cliente o una venta de la primera.
- Se enviaron diez ventas simultáneas por API con contado, efectivo, tarjeta, crédito y crédito a 15 días con abono. El total fue L 1,000, se obtuvieron diez folios distintos y el stock bajó de 20 a 10 unidades.
- Reenviar una venta devolvió el mismo ID y dejó intacto el stock. Al cerrar, el efectivo esperado fue L 1,510 y la diferencia L 0.00.

Esta prueba complementa el turno anterior operado desde el navegador. El contenedor de la base fue temporal. Los servidores que sirven la demostración local conservan su propia base de QA.

## Versión publicada en Vercel

El último despliegue exitoso registrado en GitHub corresponde a `5b521f6`. La web pública respondió con HTTP 200 y su paquete aún incluye la pista de acceso demo de la versión anterior. La API configurada por ese paquete respondió a `/health` con HTTP 200, `{"ok":true}` y CORS `*`. Ese resultado prueba disponibilidad del endpoint, pero no una consulta a la base de datos ni persistencia entre dispositivos.

Los cambios de este informe siguen en la copia local. Quedan pendientes la verificación de datos fiscales y acceso con el PostgreSQL desplegado, la prueba entre dispositivos y la impresión en la impresora del negocio.

## Separación de la página comercial

La página comercial se trasladó al proyecto local independiente `multipos-landing`. En el POS, la ruta raíz abre el inicio de sesión para visitantes y el panel para usuarios con sesión vigente.
