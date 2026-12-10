# MultiPOS para Windows

La misma app web (https://pos-system-with-supabase.vercel.app) en una ventana propia,
con **impresión directa sin diálogo**: tickets a la impresora térmica y facturas carta
a la impresora que se elija. Las mejoras de la web llegan solas; solo hace falta un
instalador nuevo si cambia esta carpeta.

## Para el cliente

1. Descargar `MultiPOS-Setup-x.y.z.exe` de [Releases](https://github.com/devmushidev-svg/punto-de-venta/releases) e instalar.
   Windows puede avisar "Windows protegió su PC" porque el instalador no está firmado:
   **Más información → Ejecutar de todas formas**.
2. Al abrir por primera vez sale **Impresoras de esta PC**: elegir la impresora de tickets
   (y el ancho, 80 o 58 mm) y la de facturas carta. Probar con **Imprimir prueba**.
3. En la pantalla de entrada, pegue el **enlace de su empresa** (el administrador lo copia en
   Información de la empresa → Entrar desde otras computadoras). Queda recordado en esa PC.
   Instalar no pide permisos de administrador de Windows (se instala para el usuario).
4. Para cambiarlas después: menú de usuario → **Impresoras de esta PC** (o tecla Alt → MultiPOS).

## Cómo funciona

- `main.js` abre la app y expone `window.multiposDesktop` (en `preload.js`).
- La web (`apps/web/src/lib/desktop.ts`) pide `printUrl(url, "ticket" | "carta")`.
- `printing.js` carga esa página en una ventana oculta con la misma sesión, espera la señal
  `data-pf-print-ready`, mide el alto del ticket y lo imprime con `silent: true` en la
  impresora elegida. Si algo falla, la web vuelve al diálogo de siempre.

## Desarrollo

```powershell
cd desktop
npm install
npm test                      # cálculos de papel
$env:MULTIPOS_URL="http://127.0.0.1:5173"; npm start   # contra la web local
npm run dist                  # genera dist\MultiPOS-Setup-x.y.z.exe
```

Diagnóstico sin gastar papel: con `MULTIPOS_PDF_DIR=C:\ruta` cada impresión se guarda
como PDF con el mismo tamaño de papel en vez de ir a la impresora.
Configuración guardada en `%APPDATA%\MultiPOS\config.json`.
