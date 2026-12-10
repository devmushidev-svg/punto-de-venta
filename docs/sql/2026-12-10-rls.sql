-- Activa Row Level Security (RLS) en todas las tablas del esquema public.
--
-- Por qué: sin RLS, quien tenga la llave pública (anon) de Supabase puede leer y escribir
-- las tablas directamente por la Data API. Con RLS activo y sin políticas, esa vía queda cerrada.
--
-- La API no se ve afectada: se conecta como "postgres", que es dueño de las tablas y tiene
-- BYPASSRLS (comprobado en pg_roles / pg_stat_activity el 2026-12-10).
--
-- Solo cambia permisos de acceso; no toca datos. Se puede ejecutar más de una vez.
-- Para deshacerlo en una tabla: ALTER TABLE "Tabla" DISABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  t record;
BEGIN
  FOR t IN
    SELECT c.relname
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT c.relrowsecurity
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.relname);
  END LOOP;
END $$;
