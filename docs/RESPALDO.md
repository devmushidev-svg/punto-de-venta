# Respaldo de la base de producción

Cada día a las 03:00 (Honduras) GitHub Actions corre `.github/workflows/respaldo.yml`:

1. Copia la base de Supabase con `pg_dump` (solo el esquema `public`).
2. **La restaura en una base temporal** y compara las filas de cada tabla con producción. Si no coinciden, la revisión queda en rojo y GitHub avisa por correo.
3. La cifra con AES-256 y la guarda 30 días en **Actions → Respaldo diario de la base → (ejecución) → Artifacts**.

El repositorio es público, por eso solo se guarda la copia cifrada.

## Configuración (una sola vez)

1. En Supabase: **Connect → Session pooler** → copie la cadena (puerto 5432) y ponga la contraseña de la base donde dice `[YOUR-PASSWORD]`.
   No use "Direct connection": solo funciona por IPv6 y GitHub no la alcanza.
2. Invente una contraseña larga para cifrar los respaldos y **guárdela fuera de GitHub** (gestor de contraseñas). Sin ella los respaldos no se pueden abrir.
3. En la carpeta del proyecto, en PowerShell (cada comando le pide el valor):

   ```powershell
   gh secret set BACKUP_DATABASE_URL
   gh secret set BACKUP_PASSPHRASE
   ```

4. Pruebe una vez: **Actions → Respaldo diario de la base → Run workflow**.

## Restaurar

1. Descargue el artifact del día (un `.zip` con `respaldo-AAAA-MM-DD.dump.gpg`) y descomprímalo.
2. Descifre (pide la contraseña de cifrado):

   ```powershell
   gpg --output respaldo.dump --decrypt respaldo-AAAA-MM-DD.dump.gpg
   ```

3. Restaure en una base **nueva o vacía** (nunca encima de producción sin antes hacer otro respaldo):

   ```powershell
   pg_restore --no-owner --no-privileges --dbname "postgresql://usuario:clave@host:5432/base" respaldo.dump
   ```

4. Si la base restaurada está en Supabase, active RLS en sus tablas con `docs/sql/2026-12-10-rls.sql`.

## Respaldo por empresa (desde la app)

Aparte de esto, el administrador puede descargar los datos de su empresa en **Configuración → Respaldo** (JSON).
