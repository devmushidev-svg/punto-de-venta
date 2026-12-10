/**
 * ¿La base tiene todas las columnas que este código espera?
 *
 * El esquema se aplica a mano en producción (docs/sql/*.sql). Si se publica código
 * nuevo sin correr su SQL, Prisma falla en cada consulta que toque la columna que
 * falta. /health usa esta comprobación para avisarlo enseguida después de cada
 * despliegue, en lugar de enterarse cuando una tienda no puede vender.
 */
import { Prisma } from "@prisma/client";
import { prisma } from "./prisma.js";

/** Tablas que la API crea sola la primera vez que las usa: no cuentan como faltantes. */
const SELF_CREATED_TABLES = new Set(["AuditLog", "LoginFailure"]);

export function expectedColumns(): { table: string; column: string }[] {
  return Prisma.dmmf.datamodel.models
    .filter((m) => !SELF_CREATED_TABLES.has(m.dbName ?? m.name))
    .flatMap((m) =>
      m.fields
        .filter((f) => f.kind === "scalar" || f.kind === "enum")
        .map((f) => ({ table: m.dbName ?? m.name, column: f.dbName ?? f.name })),
    );
}

export type SchemaStatus = { ok: true } | { ok: false; missing: string[] };

const CACHE_MS = 5 * 60 * 1000;
let cached: { at: number; status: SchemaStatus } | null = null;

export async function checkSchema(): Promise<SchemaStatus> {
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.status;
  const rows = await prisma.$queryRaw<{ table_name: string; column_name: string }[]>`
    SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = current_schema()`;
  const present = new Set(rows.map((r) => `${r.table_name}.${r.column_name}`));
  const missing = expectedColumns()
    .map((c) => `${c.table}.${c.column}`)
    .filter((key) => !present.has(key));
  const status: SchemaStatus = missing.length ? { ok: false, missing } : { ok: true };
  if (!status.ok) console.error("[schema] La base no tiene estas columnas:", missing.join(", "));
  cached = { at: Date.now(), status };
  return status;
}
