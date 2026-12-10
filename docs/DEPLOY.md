# Despliegue en la nube (Fase 1: online)

Arquitectura: **Frontend en Vercel** + **API en Railway** + **PostgreSQL en Supabase**.
La app se "instala" abriendo el dominio en el navegador y pulsando *Instalar* (PWA). Sin instaladores.

```
Vercel (web, gratis)  ──►  Railway (API Node, ~$5/mes)  ──►  Supabase (Postgres, gratis)
```

---

## 1. Base de datos — Supabase

1. El proyecto Supabase ya existe (se aplicó `supabase/setup.sql`).
2. Ve a **Project Settings → Database → Connection string → Session pooler**.
3. Copia la cadena (puerto **5432**) y reemplaza `[YOUR-PASSWORD]` por la contraseña real de la BD.
   Queda algo así:
   ```
   postgresql://postgres.xxxx:CONTRASEÑA@aws-0-us-east-1.pooler.supabase.com:5432/postgres
   ```

---

## 2. API — Railway

1. [railway.app](https://railway.app) → **New Project → Deploy from GitHub repo** → este repo.
2. Usa la raíz del repositorio para que Railway encuentre `railway.toml` y el lockfile de los workspaces.
3. `railway.toml` define la compilación de la API, el arranque y la comprobación por `/health`. El arranque aplica el esquema con `prisma db push`.
4. **Variables** (Settings → Variables):
   | Variable | Valor |
   |---|---|
   | `DATABASE_URL` | la cadena del paso 1 |
   | `JWT_SECRET` | una cadena larga y aleatoria |
   | `CORS_ORIGINS` | el dominio de Vercel, ej. `https://tu-app.vercel.app` |
   | `API_PUBLIC_URL` | la URL pública de esta API en Railway |
   | `NODE_ENV` | `production` |
   | `APP_PUBLIC_URL` | la URL de la app web (para los enlaces de los correos), ej. `https://tu-app.vercel.app` |
   | `RESEND_API_KEY` | opcional: llave de [Resend](https://resend.com) para enviar «el enlace de su empresa» y «cambiar contraseña» |
   | `MAIL_FROM` | opcional, junto con la anterior: remitente verificado en Resend, ej. `MultiPOS <acceso@tudominio.com>` |
   | `SENTRY_DSN` | opcional: errores de la API en Sentry |
5. Deploy. Railway te da una URL: `https://tu-api.up.railway.app`.
6. **Crear la primera empresa y su administrador**: configura un `BOOTSTRAP_SECRET` aleatorio y temporal en la API. Envía `POST /admin/bootstrap-org` por HTTPS con la cabecera `X-Bootstrap-Secret` y un JSON con `name`, `adminUsername` y un `adminPassword` único. Retira `BOOTSTRAP_SECRET` después de verificar el acceso. Mantén `SEED_DEMO=false` en la instalación real.

---

## 3. Frontend — Vercel

1. [vercel.com](https://vercel.com) → **Add New → Project** → este repo.
2. Usa la raíz del repositorio para que Vercel encuentre `vercel.json` y el lockfile.
3. El archivo `vercel.json` instala las dependencias, compila el workspace web y publica `apps/web/dist`.
4. **Environment Variables**:
   | Variable | Valor |
   |---|---|
   | `VITE_API_BASE` | la URL de la API en Railway (paso 2.5) |
   | `VITE_SENTRY_DSN` | opcional: errores de la web en Sentry (se lee al compilar: vuelva a publicar después de cambiarla) |
5. Deploy. Te da `https://tu-app.vercel.app`.
6. Vuelve a Railway y confirma que `CORS_ORIGINS` tiene ese dominio exacto.

---

## Verificación

Antes de publicar cada versión ejecute desde la raíz:

```bash
npm ci
npm run verify:production
```

El comando compila API y web, ejecuta todas las pruebas y falla si una dependencia
que llega al servidor de producción tiene una vulnerabilidad conocida. Las alertas
que solo pertenecen a herramientas de compilación se revisan aparte con `npm audit`.

La API también se niega a arrancar con `NODE_ENV=production` cuando falta
`DATABASE_URL` de PostgreSQL, `CORS_ORIGINS` o `API_PUBLIC_URL`; cuando un host
público usa HTTP; cuando CORS permite `*`; o cuando quedan activadas semillas o
contraseñas de demostración. HTTP sigue permitido para `localhost` en Docker local.

Lista mínima antes de habilitar usuarios reales:

- `SEED_DEMO=false` y `AUTO_SEED_DEMO_ON_EMPTY=false`.
- `BOOTSTRAP_SECRET` eliminado después de crear el primer administrador.
- Respaldo de PostgreSQL programado y restauración ensayada en otra base.
- HTTPS activo en frontend y API; ambos dominios coinciden con CORS.
- Impresora, lector, numeración fiscal e impuestos aprobados por la empresa.
- Prueba piloto de apertura, ventas, abonos y cierre con al menos dos terminales.

- Abre el dominio de Vercel e inicia sesión con el administrador de la empresa.
- Crea un producto, búscalo en mayúsculas/minúsculas (búsqueda insensible a may/min ✓).
- Instala la PWA desde el navegador (móvil o escritorio).

Si ya existen ventas con términos de 15, 30, 45 o 60 días creadas antes de la corrección
del vencimiento, haz un respaldo y ejecuta una vez `npm run db:backfill-sale-due-dates -w apps/api`
con `DATABASE_URL` de esa instalación. El comando solo completa fechas faltantes en esos
plazos; puedes repetirlo sin volver a modificar las ventas ya actualizadas.

## Offline real (Fase 2 — ya implementado)

Si se cae el internet, el cajero **sigue vendiendo**:
- El catálogo (productos/clientes) queda cacheado por la PWA → la pantalla de venta carga offline.
- Al cobrar sin red, la venta se guarda en el navegador (IndexedDB) y aparece el chip **"Sin conexión"**.
- Al volver la conexión (o cada 30 s) las ventas pendientes se reenvían solas. El servidor las
  deduplica por `clientRef`, así que **un reenvío nunca duplica** la venta.
- Si una venta offline es rechazada por el servidor (p. ej. stock), el chip la marca en rojo para revisión.

Límites de esta fase: la venta offline obtiene su número de factura al sincronizar (no antes); la búsqueda
offline solo encuentra lo ya cacheado; el offline solo aplica a **crear ventas** (no editar/otros módulos).
**Pendiente de QA manual en navegador** (alternar red real); la lógica de no-perder/no-duplicar tiene prueba unitaria.

## Otros límites conocidos (ponytail)

- **Logo de empresa**: se guarda en disco del contenedor; tras un *redeploy* hay que volver a subirlo.
  Upgrade: subir al bucket Supabase `punto-flow`.
- **Esquema**: se sincroniza con `prisma db push` (sin historial de migraciones). Suficiente para Fase 1.
