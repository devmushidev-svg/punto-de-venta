# Pruebas de Venta normal de MultiPOS

29 de noviembre de 2026, hora de Honduras. Se trabajó en la empresa local **QA Venta Normal 29 Nov**. Los folios, clientes, productos, abonos y cierre quedaron guardados en la base de pruebas. Las ventas se ingresaron desde la interfaz de Venta normal.

## Facturas guardadas

| Folio | Término | Total | Pagado al finalizar la prueba | Caso |
|---|---|---:|---:|---|
| JA01-000001 | Contado | L 100 | L 100 | Escaneo por barras, rechazo de L 90, cobro con L 120 |
| JA01-000002 | Tarjeta | L 200 | L 200 | Cliente con RTN, producto buscado por nombre |
| JA01-000003 | Efectivo | L 260 | L 260 | Cliente editado en la venta, dos unidades con descuento, producto exento, pago con cambio |
| JA01-000004 | Crédito | L 80 | L 0 | Cliente nuevo sin RTN y sin abono inicial |
| JA01-000005 | 15 días | L 200 | L 75 | Abono inicial de L 50 y posterior de L 25 |
| JA01-000006 | 30 días | L 60 | L 0 | Producto a granel, cantidad de 1.5 m |
| JA01-000007 | 45 días | L 85 | L 20 | Tarifa 3 y abono inicial |
| JA01-000008 | 60 días | L 120 | L 0 | Servicio sin descuento de inventario |
| JA01-000009 | Contado | L 50 | L 50 | Alta y edición de producto, rechazo de SKU duplicado, comprobante carta. Incidencia de precio anterior al reescaneo |
| JA01-000010 | Efectivo | L 95 | L 95 | Búsqueda por RTN, crédito sin cliente rechazado, tarifa 2, precio manual, fecha y vendedor editados |
| JA01-000011 | Tarjeta | L 400 | L 400 | Búsqueda por barras, filtro de existencia y cambio de cantidad |
| JA01-000012 | Efectivo | L 65 | L 65 | Repetición de edición, eliminación, reescaneo y confirmación del precio |
| JA01-000013 | Tarjeta | L 90 | L 90 | Alta con RTN, cambio de tarifa con línea existente y confirmación de tarjeta |
| JA01-000014 | Contado | L 80 | L 80 | Abono completo, elección de cambiar a contado |
| JA01-000015 | 15 días | L 80 | L 80 | Abono completo, elección de conservar plazo |
| JA01-000016 | Contado | L 230 | L 230 | Kit con dos productos, atajos F9, F8 y F5 |
| JA01-000017 | Tarjeta | L 60 | L 60 | Tres escaneos activaron el precio por volumen de L 20 |

**Validado en la base:** 17 ventas por L 2,255 en dos turnos, cinco facturas pendientes por L 450 y fechas de vencimiento de 15, 30, 45 y 60 días correctas para el 29 de noviembre.

## Productos y clientes

- Se buscaron productos por nombre, SKU, código rápido y barras. Se usó F4, se comprobó la búsqueda sin resultados y se probó el filtro de productos con existencia.
- Se dieron de alta y se editaron productos desde la pantalla de venta. Se probó un SKU duplicado, un producto agotado, una cantidad superior al inventario, cantidades decimales, cambios de tarifa, precio manual, descuento, productos gravados y exentos, y un servicio.
- El stock final coincide con las cantidades facturadas, incluidos los componentes del kit: papel 72 de 80, memorias 31 de 35, cuadernos 30 de 35, cable 18.5 de 20, etiquetas 8 de 10 y bolsas 17 de 20. El artículo agotado quedó en cero y el insumo conservó sus 10 unidades.
- Se crearon clientes con y sin RTN y se editó uno desde la venta. Se comprobó la búsqueda por RTN con F2 y por código del cliente nuevo inmediatamente después de guardar. Una venta a crédito sin cliente se rechazó.

## Apertura y cierre

La venta mostró el formulario de apertura con campo vacío. Se abrió con L 1,000 y se eligió recordar el monto. La API rechazó fondos omitidos, negativos o con más de dos decimales y rechazó una venta a crédito mientras la caja estaba cerrada.

| Concepto de arqueo | Importe |
|---|---:|
| Fondo inicial | L 1,000 |
| Ventas en efectivo | L 650 |
| Abonos iniciales en efectivo | L 150 |
| Abono posterior, ingreso y retiro (25 + 50 − 20) | L 55 |
| Efectivo esperado y contado | L 1,855 |
| Diferencia guardada | L 0.00 |

Antes de confirmar se introdujeron L 1,845 y el formulario mostró un faltante de L 10. Tras el cierre, la sugerencia de L 1,000 pudo seleccionarse sin iniciar otro turno.

Se usó la sugerencia para abrir un segundo turno. El kit entró en efectivo y la venta por volumen quedó en tarjeta. El efectivo esperado y contado fue de L 1,230, con diferencia de L 0.00. En otra empresa de prueba se simuló una apertura del día anterior. La sugerencia persistió, dos solicitudes simultáneas abrieron un solo turno y desmarcar la opción borró la sugerencia.

## Correcciones y alcance

Se corrigieron la búsqueda inmediata del cliente recién guardado, el arrastre del nombre anterior al abrir un cliente nuevo, el precio que se quedaba en memoria tras editar un producto, el recálculo de líneas al cambiar de tarifa, las etiquetas del abono sin pago, el formulario de tarjeta y la ausencia del RTN del comprador en el ticket.

El folio JA01-000009 se conservó con L 50 como evidencia de la incidencia. Después de corregirla, JA01-000012 mostró y guardó L 65. Se verificó el RTN en el ticket térmico del folio JA01-000013 y se abrió el flujo de impresión con F8. Esta ronda cubrió la ventana de **Venta normal**, cuentas por cobrar y ambos cierres. Quedaron fuera la impresión física, la venta táctil y el reenvío sin conexión. Pasaron las 103 pruebas automatizadas.
