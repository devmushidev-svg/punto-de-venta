/** Resumen legible de un respaldo JSON (GET /api/backup/export) antes de restaurarlo. */
export type BackupPreview = {
  exportedAt: Date | null;
  organizationId: string | null;
  organizationName: string | null;
  counts: { label: string; value: number }[];
};

const COUNTED: { key: string; label: string }[] = [
  { key: "sales", label: "Ventas" },
  { key: "products", label: "Productos" },
  { key: "customers", label: "Clientes" },
  { key: "suppliers", label: "Proveedores" },
  { key: "purchases", label: "Compras" },
  { key: "users", label: "Usuarios" },
  { key: "cashSessions", label: "Turnos de caja" },
  { key: "expenses", label: "Gastos" },
];

export function summarizeBackup(payload: unknown): BackupPreview | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const p = payload as Record<string, unknown>;
  const org = p.organization && typeof p.organization === "object" ? (p.organization as Record<string, unknown>) : null;
  if (!org) return null;
  const rawDate = typeof p.exportedAt === "string" ? new Date(p.exportedAt) : null;
  return {
    exportedAt: rawDate && !Number.isNaN(rawDate.getTime()) ? rawDate : null,
    organizationId: typeof org.id === "string" ? org.id : null,
    organizationName: typeof org.name === "string" ? org.name : null,
    counts: COUNTED.filter(({ key }) => Array.isArray(p[key])).map(({ key, label }) => ({
      label,
      value: (p[key] as unknown[]).length,
    })),
  };
}

/** Días completos entre la fecha del respaldo y `now` (null si no se conoce la fecha). */
export function backupAgeDays(preview: BackupPreview, now: Date = new Date()): number | null {
  if (!preview.exportedAt) return null;
  return Math.floor((now.getTime() - preview.exportedAt.getTime()) / 86_400_000);
}
