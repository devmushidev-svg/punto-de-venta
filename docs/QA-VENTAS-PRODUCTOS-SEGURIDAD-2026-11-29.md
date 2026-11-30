# Control de calidad de MultiPOS · 29 de noviembre de 2026

Las pruebas funcionales se ejecutaron en la empresa local QA Ventas y Productos 29 Nov, sobre PGlite y la interfaz de MultiPOS. Las pruebas de ventas y catálogo combinaron operaciones en el navegador con comprobaciones por la API. La revisión de seguridad se basó en el código, las pruebas locales y la documentación de los proveedores.

## Ventas

| Caso | Resultado |
|---|---|
| Historial y filtros en el navegador | Se mostraron las seis facturas preparadas. El filtro de crédito devolvió las dos ventas a plazo y el filtro de cliente devolvió sus tres facturas. |
| Buscar por folio y RTN | El folio funcionó desde el inicio. La búsqueda por RTN devolvía cero filas aunque el ticket lo mostraba. Después del ajuste devolvió las tres facturas de ese cliente. |
| Ticket y carta | Se verificaron el folio, el cliente, los términos y el total de JA01-000002 en el navegador. La descarga independiente de la API devolvió un PDF válido y caché privada desactivada. |
| Editar venta emitida | La autorización se movió a un diálogo con campo de contraseña. Una clave incorrecta fue rechazada. La clave de QA permitió cambiar JA01-000001 de dos a tres unidades, de L 200 a L 300, y la existencia de 23 a 22. |
| Eliminar una venta de prueba | La API rechazó el motivo corto y la clave incorrecta. Al eliminar JA01-000004 con autorización, repuso cuatro unidades, de 22 a 26. El segundo intento devolvió 404 y dejó intacta la cantidad. La bitácora en el navegador mostró el motivo y el usuario. |
| Diario y cierre | El efectivo esperado pasó de L 1,300 a L 900 al quitar la venta de L 400. Quedaron cinco ventas, L 200 de tarjeta y L 155 de crédito pendiente. El conteo simulado de L 900 dio diferencia de L 0, confirmada en el diario digital del navegador. |

Este turno incluyó seis facturas preparadas. El recorrido previo de Nueva Venta documenta las 17 facturas y los dos cierres de aquel ejercicio en [QA Nueva Venta](QA-VENTA-NORMAL-2026-11-29.md).

## Productos

| Caso | Resultado |
|---|---|
| Alta y búsqueda en el navegador | M-CUA-01 quedó con nueve unidades y precio L 35.50. Se encontró por código de barras. Un segundo intento con el mismo SKU mostró “SKU duplicado”. |
| Edición de precio y existencia | Se guardaron precio L 39 y cinco unidades, con mínimo de seis. El filtro Bajo mínimo encontró el artículo. El filtro Sin existencia encontró el artículo agotado y el servicio de prueba con stock cero. |
| Trazabilidad | En el primer intento el cambio de existencia no dejó movimiento. Tras el ajuste se cambió de cinco a cuatro y apareció ADJ-00001 por −1 unidad con el usuario y el motivo. El movimiento de devolución de la factura eliminada apareció por +4. |
| Paginación y permisos | Se navegó a la segunda página y apareció el último artículo. La API entregó 50 artículos en la primera página y uno en la segunda, 51 identificadores únicos. El cajero pudo leer el catálogo y recibió 403 al intentar crear un producto. |
| Etiquetas | Se comprobó la selección individual. La vista de impresión quedó pendiente porque el navegador integrado bloqueó la apertura. La impresión física quedó pendiente. |

## Seguridad

| # | Punto de la imagen | Resultado |
|---|---|---|
| 1 | HTTP/2 Rapid Reset | Vercel documenta su mitigación en la capa de red. El estado de posibles proxies adicionales requiere confirmar la topología del despliegue. |
| 2 | Usuario de 52 caracteres | Es un tamaño admitido. El límite de 64 se verifica antes de normalizar, y el usuario deja de truncarse. Se probaron 52, 64 y 65 caracteres. |
| 3 | SAML | El acceso de MultiPOS usa contraseña y JWT. No se encontró un flujo SAML en el código de la aplicación. |
| 4 | OAuth por correo | No se encontró un acceso OAuth ni vinculación de cuentas por correo. |
| 5 | Alias de GraphQL | La aplicación expone REST con Hono. Si Supabase tiene Data API o GraphQL activos, su exposición se verifica por separado en ese proyecto. |
| 6 | Reutilización de un código 2FA | El login de MultiPOS revisado carece de 2FA implementado. |
| 7 | ReDoS | Se revisaron las expresiones en login, búsquedas y formateo. No se identificó un caso explotable a partir de esta revisión estática. |
| 8 | Confusión del algoritmo JWT | La firma y la verificación se fijaron en HS256. También se exige que los campos de sesión tengan los tipos esperados y que haya vencimiento. Se verificaron el ciclo de firma y el ingreso local. |
| 9 | Request smuggling | Vercel termina el tráfico HTTP del despliegue descrito. La cadena de proxies de producción queda por verificar. |
| 10 | Cache poisoning | La API privada marca respuestas con `private, no-store` y la autenticación añade `Vary: Authorization`. Se confirmó `no-store` en el PDF local. La política efectiva del CDN de producción requiere confirmación separada. |
| 11 | Cabecera de IP | Vercel documenta que sobrescribe `X-Forwarded-For` en la configuración estándar. La aplicación confía en los saltos del proxy y guarda los contadores de login en memoria de cada proceso. Verificar la topología, la regla WAF de login y el alcance del límite distribuido. |
| 12 | Vistas y RLS | El SQL versionado habilita RLS en `punto_sync_events`. No se encontraron vistas SQL propias. Falta constatar en Supabase qué tablas de Prisma están expuestas y qué permisos tienen `anon` y `authenticated`. |
| 13 | Tokens con Math.random | Las referencias encontradas se usan en identificadores de interfaz o referencias offline. Las sesiones salen del firmador JWT. |
| 14 | Diferencias de tiempo | Inicio de sesión usa bcrypt también cuando falta la cuenta o la empresa indicada. Bootstrap usa `timingSafeEqual`. No se cuantificó el tiempo observado por un cliente remoto. |
| 15 | Padding oracle | No se encontró una operación de descifrado que reciba datos del usuario en la API. |
| 16 | Prototype pollution | Se revisaron los puntos de asignación y transformación de JSON. No se confirmó un caso en la revisión estática. |
| 17 | Inyección de plantillas | Las pantallas usan React. Los generadores HTML de impresión revisados escapan los campos interpolados. |
| 18 | XXE | La importación XLSX usa ExcelJS con Saxes para el XML interno. La ruta requiere administrador y limita el tamaño del archivo recibido. No se confirmó resolución de entidades externas en el parser instalado. |
| 19 | Secuestro de WebSocket | No se encontró un WebSocket de aplicación en el código de producción. |
| 20 | Unicode en usuarios | Login, alta y bootstrap validan caracteres ASCII antes de convertir a mayúsculas. Las cuentas que ya se guardaron con un identificador ASCII se usan con su identificador guardado. |

### Hallazgo adicional en comprobantes PDF

El generador descargaba el logo desde una dirección controlada a través de la configuración de la empresa y seguía redirecciones. Esta capacidad permitía a un administrador de una empresa inducir solicitudes de red desde el servidor (SSRF). También construía una ruta de archivo local con el valor guardado. El generador ahora admite el logo PNG o JPEG subido por la empresa y PNG o JPEG incrustado. Se verificó con pruebas que un logo externo genera el PDF sin abrir una conexión y que un PNG incrustado aparece en el documento. Si una empresa usa un logo externo, deberá subir el archivo para incluirlo en el PDF descargable.

### Verificación y despliegue

- Compilación de API y web correcta. 84 pruebas de API y 23 de web aprobadas, incluidas las dos pruebas específicas del PDF.
- `npm audit --omit=dev` reportó cero vulnerabilidades en las dependencias de producción.
- Antes de aprobar el despliegue, queda verificar los permisos de Supabase en el proyecto anfitrión y la protección del login en el WAF de Vercel.
- Las operaciones de QA se ejecutaron sobre datos locales de prueba. Los cambios quedaron en la copia de trabajo.

### Comprobación de la versión pública

- El sitio público y el despliegue que GitHub registra como Production para el commit `5b521f6` sirvieron la misma entrada web, `index-RlClgoGH.js`. Esa entrada apunta a `https://api-iota-ten-28.vercel.app`. GitHub registra `f4d61f0` como Preview. Esta evidencia identifica el frontend. El commit de la API separada queda sin confirmar.
- La API pública devolvió 200 en `/health` y 401 en una consulta normal del catálogo sin sesión. Ambas respuestas mostraron `Access-Control-Allow-Origin: *` y `Cache-Control: public, max-age=0, must-revalidate`. En esta muestra Vercel marcó ambas como `MISS`. Esto confirma la configuración observada de las cabeceras. El contenido autenticado y la posibilidad de envenenar la caché quedan sin confirmar.
- La misma consulta sin sesión sobre la compilación local devolvió 401 con `Cache-Control: private, no-store`, `Vary: Authorization, Origin` y el origen permitido configurado. Se repitieron las 84 pruebas de la API y el informe de dependencias de producción, que reportó cero vulnerabilidades.
- Queda pendiente la comprobación de las reglas WAF del proyecto de API, la configuración de proxies y los permisos efectivos de Data API y RLS en Supabase. El navegador integrado no pudo abrir los paneles y el entorno local carece de una conexión de administración a esos proyectos.

Referencias de los proveedores

- [Vercel y HTTP/2 Rapid Reset](https://vercel.com/changelog/strengthening-vercels-infrastructure-against-http-2-rapid-reset-attacks)
- [Cabeceras de solicitud de Vercel](https://vercel.com/docs/headers/request-headers)
- [Límites del WAF de Vercel](https://vercel.com/docs/vercel-firewall/vercel-waf/rate-limiting)
- [Permisos y Data API en Supabase](https://supabase.com/docs/guides/api/securing-your-api)
- [Vistas y permisos en PostgreSQL](https://www.postgresql.org/docs/current/sql-createview.html)
- [Algoritmos admitidos por jsonwebtoken](https://github.com/auth0/node-jsonwebtoken/blob/master/README.md#jwtverifytoken-secretorpublickey-options-callback)
