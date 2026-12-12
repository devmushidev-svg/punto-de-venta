# Casos de prueba de MultiPOS

Lista completa de lo que hay que probar, por módulo. Estado:
✅ probado y correcto · 🔧 tenía falla, corregida · ⚠️ observación o decisión pendiente · ⬜ falta probar.

Rondas 1 a 3 se hicieron en el navegador; desde la ronda 4 cada caso se prueba en la API y,
cuando el caso es de pantalla, también en el navegador.

## A. Acceso, sesión y empresas

| # | Caso | Estado |
|---|------|--------|
| A1 | Entrar con usuario y clave correctos | ✅ |
| A2 | Clave equivocada muestra mensaje claro | ✅ |
| A3 | Demasiados intentos de entrar se bloquean un rato | ✅ |
| A4 | Usuario desactivado no puede entrar | ✅ |
| A5 | Prueba vencida no entra y no cuenta como intento fallido | ✅ ⚠️ el mensaje no dice a quién escribir |
| A6 | Empresa que no existe en `/auth/empresas/:slug` | ✅ 404; la búsqueda pública solo da nombre, slug y logo |
| A7 | «Olvidé mi clave»: no revela si el usuario existe | ✅ misma respuesta exista o no |
| A8 | Restablecer clave con enlace falso o vencido | ✅ 400; un token de sesión tampoco sirve |
| A9 | Token alterado, vencido o sin token → 401 | ✅ 401: `alg none`, firma con otra clave, otro usuario, otra empresa, cajero que se pone «admin» |
| A10 | Un usuario de la empresa A no ve ni cambia nada de la empresa B (ventas, productos, clientes, compras por id) | ✅ 404/400 en ventas, productos, clientes, CxC y PDF |
| A11 | Crear empresa de prueba desde la página principal | ✅ |
| A12 | Cerrar sesión | ✅ |
| A13 | Bloqueo de pantalla (recarga, teclas, otra pestaña) | 🔧 |
| A14 | Entrar a otra empresa con una sesión abierta | 🔧 |
| A15 | Cajero sin permiso recibe 403 en cada ruta de administrador de la API | ✅ 403 en 23 rutas |
| A16 | Cambiar permisos o clave cierra la sesión abierta del usuario | ✅ también al desactivar el usuario |
| A17 | Dos sesiones del mismo usuario en dos equipos a la vez | ✅ ambos venden en la misma caja |

## B. Caja

| # | Caso | Estado |
|---|------|--------|
| B1 | Abrir caja con fondo inicial | ✅ |
| B2 | El mismo usuario no puede abrir dos cajas | ✅ devuelve la misma caja |
| B3 | Vender sin caja abierta | ✅ 400 |
| B4 | Entrada y salida de efectivo; monto 0 o negativo rechazado | ✅ 0, negativo y texto rechazados |
| B5 | Salida de efectivo mayor a lo que hay en caja | ✅ 400 |
| B6 | Cierre con faltante | ✅ |
| B7 | Cierre con sobrante | ✅ +20 guardado |
| B8 | Cerrar dos veces la misma caja | ✅ 404 |
| B9 | Vender con el id de una caja ya cerrada | ✅ rechazado |
| B10 | Cajero intenta cerrar la caja de otro | ✅ |
| B11 | Reporte de cierre (HTML) cuadra con los movimientos | ✅ 100 / 135 / 155 / +20 |
| B12 | Pasar una salida de caja a gasto | ✅ admin sí, cajero sin permiso 403; dos veces → 409 |
| B13 | Efectivo esperado = fondo + ventas en efectivo + abonos en efectivo − salidas | ✅ |

## C. Ventas

| # | Caso | Estado |
|---|------|--------|
| C1 | Venta de contado, cambio correcto | ✅ |
| C2 | Fecha y hora de la venta = momento de cobrar | 🔧 |
| C3 | Crédito con cliente; crédito sin cliente rechazado | 🔧 |
| C4 | Tarjeta, transferencia (exige número), depósito, cheque | ✅ |
| C5 | Venta exonerada exige orden de compra, va sin ISV | ✅ |
| C6 | Stock insuficiente, cantidad 0 o negativa, venta sin líneas | ✅ |
| C7 | Cambiar precio o dar descuento sin permiso → 403; con clave de admin sí | ✅ |
| C8 | Descuento mayor a 100 % queda en 100 % | ✅ |
| C9 | Precio negativo rechazado | ✅ |
| C10 | Eliminar venta devuelve el stock y queda en «Eliminadas» | ✅ |
| C11 | Eliminar venta con clave de admin equivocada | 🔧 |
| C12 | Eliminar la misma venta dos veces | ✅ 404 y el stock vuelve una sola vez |
| C13 | Eliminar venta a crédito que ya tiene abonos | 🔧 se podía eliminar; ahora pide anular los abonos primero |
| C14 | Editar venta (admin): bajar cantidad devuelve stock, subir descuenta | ✅ stock y total correctos; cajero 403 |
| C15 | Editar venta de una caja ya cerrada | ✅ rechazado |
| C16 | Dos ventas al mismo tiempo no repiten número de factura | ✅ 8 ventas a la vez, números únicos |
| C17 | Doble clic en cobrar no crea dos ventas | ✅ 3 envíos → 1 venta |
| C18 | Producto con ISV 18 % y producto exento en la misma venta | ✅ total 154.50, ISV 17.29 |
| C19 | Precio 2, 3 y 4 | ✅ |
| C20 | Cantidad con decimales (producto a granel) y redondeo | ✅ L 15.00 exactos |
| C21 | Rango de facturas (CAI) agotado o vencido | ✅ ver C30 |
| C22 | Vender sin stock cuando la empresa lo permite | ✅ |
| C23 | Comprobante PDF y ticket de una venta | ✅ PDF; venta borrada → 404 |
| C24 | Venta táctil | ✅ cobro L 50, cambio L 50 |
| C25 | Preventas (guardar y cobrar después) | ✅ guardar y cobrar desde la lista |
| C26 | Borrador de venta por usuario | 🔧 |
| C27 | Imprimir con F8 | ✅ |
| C28 | Factura carta en impresora real | ⚠️ falta probar en el equipo real |
| C29 | Límite de crédito del cliente | ✅ el cajero recibe 400 al pasarse (L 60 con límite L 50); el administrador puede pasarlo a propósito |
| C30 | Numeración SAR: consecutiva, se detiene al llegar al tope y con la fecha límite vencida | 🔧 una fecha SAR vencida bloqueaba ventas con la numeración SAR apagada |
| C31 | «Pedir el vendedor en cada venta» activado: sin vendedor se rechaza | ✅ |
| C32 | «Pedir contraseña de administrador para editar o cancelar» apagado y encendido | 🔧 la etiqueta decía «cancelar» pero eliminar siempre pide la clave; texto corregido |
| C33 | Devolver un solo producto de una venta (devolución parcial) | ✅ ver DV1 a DV9 |

## D. Productos

| # | Caso | Estado |
|---|------|--------|
| D1 | Crear producto | ✅ |
| D2 | SKU o código de barras repetido | 🔧 aceptaba código de barras repetido y SKU con otras mayúsculas (también al importar Excel) |
| D3 | Precio o costo negativo, nombre vacío | ✅ |
| D4 | Editar producto | ✅ 🔧 nombres de 5 MB aceptados; ahora con límite de largo |
| D5 | Borrar producto con ventas | ✅ se desactiva |
| D6 | Historial de movimientos cuadra con el stock | ✅ |
| D7 | Buscar por código de barras | ✅ un solo resultado tras corregir D2 |
| D8 | Etiquetas | ✅ el HTML se escapa |
| D9 | Existencia por bodega | ✅ |

## E. Inventario

| # | Caso | Estado |
|---|------|--------|
| E1 | Ajuste de entrada y de salida | ✅ |
| E2 | Ajuste que dejaría el stock negativo | ✅ rechazado |
| E3 | Toma de inventario: contar, finalizar, el stock queda igual a lo contado | ✅ |
| E4 | Finalizar la misma toma dos veces | ✅ |
| E5 | Poner en cero lo no contado | ✅ |
| E6 | Traslado: enviar descuenta del origen, recibir suma al destino | ✅ |
| E7 | Recibir dos veces; cancelar después de recibido | ✅ ambos rechazados |
| E8 | Traslado con más de lo que hay | ✅ rechazado |
| E9 | Bodega con código repetido | ✅ sin importar mayúsculas |
| E10 | Vender o comprar mientras hay una toma de inventario abierta | 🔧 lo vendido después de contar volvía al inventario y una compra recibida durante la toma se borraba (10 → 4); ahora cada línea guarda la existencia de cuando se contó |

## F. Compras, proveedores y cuentas por pagar

| # | Caso | Estado |
|---|------|--------|
| F1 | Crear proveedor; repetido | ✅ ⚠️ acepta dos proveedores con el mismo nombre |
| F2 | Borrar proveedor con compras | ✅ se desactiva |
| F3 | Compra recibida suma stock y actualiza costo | ✅ +24 y costo 32 |
| F4 | Recibir la misma compra dos veces | ✅ suma una sola vez |
| F5 | Borrar compra recibida | ✅ |
| F6 | Compra a crédito aparece en cuentas por pagar | ✅ |
| F7 | Pago parcial; pago mayor al saldo | ✅ |
| F8 | Borrar un pago devuelve el saldo | ✅ |
| F9 | Recargo a una cuenta por pagar | ✅ |
| F10 | Pedido a proveedor → compra; convertir dos veces | 🔧 se podía convertir dos veces o después de recibido (stock doble) |
| F11 | Pedido sugerido | ✅ |
| F12 | Actualizar precios desde la compra | 🔧 precio negativo daba error 500; ahora 400 |

## G. Clientes y cuentas por cobrar

| # | Caso | Estado |
|---|------|--------|
| G1 | Crear cliente; RTN repetido o mal escrito | ✅ ver VL3 |
| G2 | Borrar cliente con ventas | ✅ se desactiva |
| G3 | Abono parcial, abono mayor al saldo | ✅ |
| G4 | Recibo de abono con número y forma de pago | 🔧 |
| G5 | Borrar un abono devuelve el saldo | ✅ |
| G6 | Editar abono a un monto mayor al saldo | ✅ rechazado |
| G7 | Dos abonos al mismo tiempo que juntos pasan el saldo | ✅ solo 2 de 3 |
| G8 | Recargo a una cuenta por cobrar | ✅ |
| G9 | Cajero sin permiso no entra a cuentas por cobrar | ✅ |
| G10 | Referencia de transferencia: opcional en abonos, obligatoria en ventas | ⚠️ |
| G11 | Recibo de abono en PDF | ✅ |

## H. Cotizaciones

| # | Caso | Estado |
|---|------|--------|
| H1 | Cotización nueva sin cliente elegido | 🔧 |
| H2 | No descuenta inventario | ✅ |
| H3 | Convertir a venta; crédito sin cliente rechazado | ✅ |
| H4 | Cinco conversiones a la vez → una sola venta | ✅ |
| H5 | Editar o borrar una cotización ya convertida | ✅ rechazado |
| H6 | Duplicar cotización | ✅ queda en borrador |
| H7 | Convertir cuando ya no hay stock | ✅ rechazado |
| H8 | Convertir después de cambiar el precio del producto: ¿precio cotizado o actual? | ✅ usa el precio cotizado |
| H9 | Convertir con un producto borrado o desactivado | 🔧 se vendía un producto desactivado; ahora se rechaza |

## I. Gastos

| # | Caso | Estado |
|---|------|--------|
| I1 | Crear libro y categoría | ✅ |
| I2 | Gasto con monto 0 o negativo | ✅ rechazado |
| I3 | Cajero sin permiso de gastos → 403 | ✅ 403 |

## J. Empleados y planillas

| # | Caso | Estado |
|---|------|--------|
| J1 | Crear empleado | ✅ código repetido rechazado |
| J2 | Adelanto y que se descuente en la planilla | ✅ no se descuenta dos veces |
| J3 | Planilla: crear y cerrar | ✅ cerrada no se edita; mes repetido 409 |

## K. Reportes

| # | Caso | Estado |
|---|------|--------|
| K1 | Libro de Ventas cuadra con la base | ✅ |
| K2 | Los 41 reportes abren sin error (vista, Excel, PDF) | ✅ |
| K3 | Resumen de ventas y valor de inventario cuadran con la base | ✅ 44 ventas, L 1,173.09 |
| K4 | Cajero sin permiso de reportes → 403 | ✅ 403 |
| K5 | Venta a las 11:30 p. m. (hora de Honduras) aparece en el día correcto | ✅ |
| K6 | Exportar a Excel clientes, proveedores, cuentas y cotizaciones | ✅ |
| K7 | Los números del inicio cuadran con la base | ✅ L 3,361 |
| K8 | Utilidad usa el costo de cuando se vendió, no el de hoy | ✅ |

## L. Configuración, usuarios, respaldo y bitácora

| # | Caso | Estado |
|---|------|--------|
| L1 | Cajero no puede cambiar la configuración | ✅ 403 |
| L2 | Logo: rechaza archivos que no son imagen | ✅ HTML y 700 KB rechazados |
| L3 | Usuario con nombre repetido | ✅ 409, también si está desactivado |
| L4 | Cajero no puede crear usuarios | ✅ 403 |
| L5 | Clave mínima de 6 caracteres | ✅ |
| L6 | Último administrador no puede quitarse el rol ni desactivarse | ✅ |
| L7 | Respaldo: exportar | ✅ no trae datos de otras empresas |
| L8 | La bitácora registra ventas eliminadas, cambios de precio y de usuarios | ✅ 17 tipos de acción |
| L9 | Rutas `/admin/*` piden la clave del servidor | ✅ |
| L10 | El impuesto predeterminado se aplica a productos nuevos | ✅ |
| L11 | Sincronización: estado y enviar el mismo lote dos veces | ✅ |

## M. Seguridad

| # | Caso | Estado |
|---|------|--------|
| M1 | Nombre de producto o cliente con `<script>` no se ejecuta en pantalla, ticket ni reportes | ✅ 7 pantallas y 3 documentos del servidor 🔧 el logo aceptaba `javascript:` y HTML |
| M2 | Búsquedas con comillas o SQL no rompen nada | ✅ 988 peticiones en las 76 rutas GET, sin datos filtrados ni `pg_sleep` 🔧 la bitácora daba 500 con fechas malas |
| M3 | `/uploads/logos/../` no sale de la carpeta | ✅ |
| M4 | Cuerpo de petición enorme | 🔧 aceptaba 30 MB; ahora 1 MB (más en importaciones, respaldo y sincronización) |
| M5 | Operadores de Prisma (`{"not": ""}`) en el login y en ids del cuerpo | ✅ login 🔧 una cotización aceptaba `productId: {"in": [...]}`; ahora se rechaza en toda la API |
| M6 | Asignación masiva: mandar `organizationId`, `role`, saldo o id propio | ✅ se ignoran; la existencia del catálogo sí se edita a propósito y queda como ajuste |
| M7 | Probar claves sin parar (clave de admin y desbloqueo de pantalla) | ✅ admin 🔧 el desbloqueo no tenía límite; ahora 429 después de varios intentos |
| M8 | Cabeceras de seguridad (nosniff, no se deja enmarcar) | ✅ con Content-Security-Policy (ver CSP) |
| M9 | Un nombre que empieza con «=» no se vuelve fórmula al exportar a Excel | ✅ |
| M10 | CORS: otro sitio no puede usar la API con la sesión | ✅ |
| M11 | Empresa B con los ids de la empresa A en las 65 rutas con id (ver, editar, borrar, abonos, pagos) | ✅ todas 404/403/400 y los datos de A quedaron iguales |

## N. Pantallas

| # | Caso | Estado |
|---|------|--------|
| N1 | Las 33 pantallas abren sin errores en consola (admin) | ✅ 30 rutas sin errores |
| N2 | Las pantallas que el cajero no puede usar lo mandan al inicio | ✅ 12 pantallas lo mandan al inicio; proveedores y empresa solo de lectura |
| N3 | Página que no existe | ✅ manda al inicio |
| N4 | Ancho de teléfono | ✅ 🔧 los atajos de teclado se ocultan en pantallas sin ratón |

## Ronda 4: otras fallas encontradas

- Al recargar la página sin internet (o con el servidor caído) se cerraba la sesión. Ahora solo la cierra un 401/403 del servidor. 🔧
- La lista de pedidos mostraba «Recibir» en pedidos ya recibidos. 🔧

## Prueba en la app publicada (Vercel, empresa «Tienda Prueba Produccion»)

| # | Caso | Estado |
|---|------|--------|
| P1 | Las 27 pantallas abren sin errores con la versión publicada | ✅ |
| P2 | Los 41 reportes, sus PDF y Excel en el servidor real | ✅ menos de 350 ms cada uno |
| P3 | Inyección SQL, tokens falsificados, ids como objeto, logo con `javascript:` | ✅ todo rechazado; `alg none` lo bloquea el firewall de Vercel |
| P4 | Cabeceras de seguridad y CORS en la API y la web | ✅ incluye HSTS |
| P5 | Envíos de más de 4.5 MB (respaldo o Excel grande) | ⚠️ Vercel los corta antes de la API 🔧 ahora el mensaje sale en español |
| P6 | Gráfica «Tendencia» del inicio con el servidor en UTC | 🔧 las ventas después de las 6 p. m. caían en el día siguiente |
| P7 | Sincronización con la nube | ⚠️ falta la tabla `punto_sync_events` en Supabase (correr `supabase/setup.sql`) |

## Respaldo comprimido y restauración (límite de 4.5 MB de Vercel)

| # | Caso | Estado |
|---|------|--------|
| R1 | Descargar respaldo: sale `.json.gz` (9.5 veces más pequeño que el JSON sin sangría, 13 veces menos que antes) | 🔧 antes, con unas 2 000 ventas ya pasaba de 4.5 MB y Vercel no lo entregaba |
| R2 | Restaurar un `.json.gz` desde la pantalla: vista previa, confirmación y restauración | ✅ |
| R3 | Restaurar un `.json` de versiones anteriores | ✅ |
| R4 | Restaurar 25 000 ventas (37.5 MB sin comprimir, 2.3 MB comprimido) | ✅ 46 s; descarga 2 MB en 4 s |
| R5 | Restaurar en una empresa que hizo un conteo de inventario | 🔧 fallaba siempre (error 500) |
| R6 | Restaurar y comparar campo por campo con el respaldo | 🔧 se perdían abonos de clientes y proveedores, conteos, adelantos, costo de cada venta, estado y notas de compras, clientes y proveedores inactivos, caja y sucursal de cada venta, fechas de creación; ahora las 22 tablas vuelven idénticas |
| R7 | Restaurar sobre una empresa con 25 000 ventas | 🔧 pasaba de los 120 s borrando lo anterior (faltaban índices en las líneas); ahora 1.9 s |
| R8 | Respaldo alterado: línea con producto de otra empresa, abono de una venta ajena | ✅ rechazado (400) sin tocar nada |
| R9 | Archivo comprimido que se infla a más de 40 MB | ✅ rechazado (413) sin descomprimirlo entero |
| R10 | «Fusionar catálogos» con clientes sin código | 🔧 todos tenían código «0» y se sobrescribían entre sí |

## Devoluciones parciales, caja abierta hasta el cierre y validaciones

Una devolución se guarda como una venta en negativo que apunta a la original: los reportes, las ganancias y el cierre de caja la restan solos. Es un comprobante interno: no gasta número de factura ni lleva CAI. Una nota de crédito fiscal del SAR necesitaría su propio rango autorizado.

| # | Caso | Estado |
|---|------|--------|
| DV1 | Devolver 1 de 3 productos de una venta de contado | ✅ el efectivo esperado baja, el inventario sube, el kardex dice «Devolución de cliente» |
| DV2 | Devolver más de lo que queda (contando devoluciones anteriores) | ✅ 400 «Solo quedan 2 de…»; en pantalla se avisa y no deja guardar |
| DV3 | Sin motivo, clave de administrador incorrecta, línea de otra venta | ✅ 400 / 403 / 400 |
| DV4 | Venta con tarjeta | ✅ no sale efectivo de la caja; se indica devolver a la tarjeta |
| DV5 | Venta a crédito sin pagar | ✅ baja lo que debe el cliente con un abono «Productos devueltos»; la caja no cambia |
| DV6 | Venta a crédito ya pagada | ✅ se entrega efectivo; queda un movimiento «Devolución a cliente» en la caja |
| DV7 | Eliminar o editar una venta con devoluciones, o la devolución misma; editar o borrar el abono de devolución | ✅ rechazado con mensaje claro (editar el abono daba error 500) |
| DV8 | Reportes y resumen | ✅ los montos se restan; «Facturas» y ventas del turno no cuentan las devoluciones; en reportes aparece «Devolución de JA01-…» |
| DV9 | Ticket y PDF carta de una devolución | ✅ dicen «DEVOLUCIÓN… comprobante interno, no es factura», sin CAI ni rango |
| CJ1 | Caja abierta antes de medianoche | ✅ sigue abierta al cambiar el día hasta que el cajero la cierre (antes se cerraba sola) |
| CJ2 | Caja abierta más de 14 horas | ✅ aviso para cerrarla y cuadrar el efectivo; muestra «Desde ayer HH:MM» |
| VL1 | Límite de crédito negativo o no numérico (clientes, proveedores) | ✅ 400 |
| VL2 | Correo inválido (proveedores, empresa, empleados) | ✅ 400 con ejemplo |
| VL3 | RTN repetido, aunque se escriba con o sin guiones | ✅ 409 «Ya existe un cliente con ese RTN: «…»»; un RTN genérico (000…) no cuenta |
| CSP | Web servida con la política de seguridad (CSP) de Vercel | ✅ sin bloqueos: fuentes, logo, impresión en iframe, PDF en blob, API |

## Primer inicio: crear la empresa y entrar sin enlace

| # | Caso | Resultado |
|---|------|-----------|
| PI1 | Landing: negocio, correo y contraseña → «Crear mi prueba gratuita» | ✅ abre MultiPOS con la sesión iniciada (sin pantalla de entrada); la llave sale de la dirección al entrar |
| PI2 | El asistente de inicio se abre solo para la empresa nueva | ✅ negocio, lector, agotados, cobro, **usuarios** y **descargar**; al terminar no vuelve a salir |
| PI3 | Paso Usuarios: nombre del administrador y un cajero | ✅ se guardan; la barra de arriba muestra el nombre nuevo |
| PI4 | Paso Descargar | ✅ baja el instalador desde `/descargar/windows` sin abrir GitHub; en el programa de Windows dice que ya lo tiene |
| PI5 | PC nueva (sin datos guardados): entrar con correo + contraseña | ✅ entra a su empresa sin pedir enlace |
| PI6 | Cajero entra con su usuario y contraseña, sin enlace | ✅ 200, rol cajero |
| PI7 | Correo con clave mala | ✅ 401 genérico |
| PI8 | La llave de entrada directa usada dos veces | ✅ la 2.ª da 401 «ya se usó o venció» |
| PI9 | Una sesión normal usada como llave | ✅ 401 |
| PI10 | «admin» con la misma clave en dos empresas | ✅ 409: pide el enlace de la empresa (no dice cuáles) |
| PI11 | «Crear mi empresa» desde la pantalla de entrada del sistema | ⚠️ no completado en navegador: el límite de 3 altas por conexión lo frenó (mensaje correcto); usa el mismo camino que la landing (PI1) |
| PI12 | Asistente, paso 1 «Tu usuario para entrar»: cambiar usuario, nombre y contraseña (dos veces) + casilla «Ya anoté…» | ✅ guarda, vuelve a entrar con los datos nuevos y sigue; «Hacerlo después» y Esc no aparecen hasta completarlo |
| PI13 | Contraseñas distintas en el paso de cuenta | ✅ «Las dos contraseñas no son iguales» |
| PI14 | Cambiar el usuario a uno que ya existe / con espacios | ✅ 409 «ya existe» / 400 |
| PI15 | Después del cambio: entrar con el usuario nuevo (mayúsculas o minúsculas), con el correo y con el viejo | ✅ 200 / 200 / 401 |
| PI16 | Usuarios → Editar: el usuario ya se puede cambiar (para el propio, pide la contraseña y vuelve a entrar) | ✅ |

## Revisión del 11 de diciembre de 2026

| # | Caso | Estado |
|---|------|--------|
| E10a | Contar 7 (sistema 8), vender 3 después, finalizar | 🔧 queda en 4; antes volvía a 7 |
| E10b | Contar con el lector en dos escaneos y vender 1 entre ellos | 🔧 queda en 9; antes 10 |
| E10c | Contar 4 exactos y recibir 6 antes de finalizar | 🔧 queda en 10; antes se borraba la compra y quedaba en 4 |
| E10d | «Poner sin contar en 0» guarda la existencia de ese momento | 🔧 |
| T1 | Tema Nocturno: escribir en un campo | 🔧 el fondo pasaba a blanco con letra clara y no se veía lo escrito |
| T2 | Tema Nocturno: colores de la marca | 🔧 botones, barra lateral y pestañas seguían en terracota; el logo no se veía |
