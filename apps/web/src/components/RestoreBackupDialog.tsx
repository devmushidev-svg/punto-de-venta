import { AlertTriangle, Download } from "lucide-react";
import { useEffect, useState } from "react";
import { backupAgeDays, type BackupPreview } from "../lib/backupPreview";
import { Button, Field, Input, Modal } from "./ui";

/**
 * Restauración total con vista previa: muestra de qué empresa y fecha es el archivo, qué contiene,
 * obliga a descargar un respaldo de los datos actuales y a escribir el nombre de la empresa.
 */
export function RestoreBackupDialog({
  open,
  preview,
  currentOrg,
  busy,
  message,
  onDownloadCurrent,
  onConfirm,
  onClose,
}: {
  open: boolean;
  preview: BackupPreview | null;
  currentOrg: { id: string; name: string } | null;
  busy: boolean;
  message: string;
  /** Descarga el respaldo actual; devuelve true si terminó bien. */
  onDownloadCurrent: () => Promise<boolean>;
  onConfirm: (typedOrgName: string) => void;
  onClose: () => void;
}) {
  const [typed, setTyped] = useState("");
  const [downloaded, setDownloaded] = useState(false);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    if (!open) return;
    setTyped("");
    setDownloaded(false);
  }, [open]);

  const sameOrg = !!preview && !!currentOrg && preview.organizationId === currentOrg.id;
  const nameOk = !!currentOrg && typed.trim() === currentOrg.name;
  const age = preview ? backupAgeDays(preview) : null;
  const canConfirm = sameOrg && nameOk && downloaded && !busy;

  return (
    <Modal open={open} title="Restaurar respaldo completo" onClose={busy ? () => {} : onClose}>
      {!preview ? (
        <p className="text-sm text-pf-danger">El archivo no es un respaldo válido de MultiPOS.</p>
      ) : (
        <div className="space-y-4 text-sm">
          <div className="flex gap-2 rounded-lg border border-pf-danger/30 bg-pf-danger-soft px-3 py-2 text-pf-danger">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <p>
              Se <strong>borrarán todos los datos actuales</strong> de la empresa (ventas, caja, productos, usuarios…) y se
              reemplazarán por los del archivo. No se puede deshacer.
            </p>
          </div>

          <dl className="grid grid-cols-2 gap-x-4 gap-y-1 rounded-lg border border-pf-border bg-pf-surface-soft px-3 py-2">
            <dt className="text-pf-text-tertiary">Empresa del archivo</dt>
            <dd className="font-semibold text-pf-text">{preview.organizationName ?? "—"}</dd>
            <dt className="text-pf-text-tertiary">Fecha del respaldo</dt>
            <dd className="font-semibold text-pf-text">
              {preview.exportedAt ? preview.exportedAt.toLocaleString("es-HN") : "Desconocida"}
              {age != null && age >= 1 ? ` (hace ${age} ${age === 1 ? "día" : "días"})` : ""}
            </dd>
            {preview.counts.map((c) => (
              <div key={c.label} className="contents">
                <dt className="text-pf-text-tertiary">{c.label}</dt>
                <dd className="font-semibold text-pf-text tabular-nums">{c.value}</dd>
              </div>
            ))}
          </dl>

          {!sameOrg ? (
            <p className="rounded-lg border border-pf-danger/30 bg-pf-danger-soft px-3 py-2 font-medium text-pf-danger">
              Este respaldo es de otra empresa. Solo se puede restaurar un respaldo de «{currentOrg?.name ?? "esta empresa"}».
            </p>
          ) : null}
          {sameOrg && age != null && age >= 7 ? (
            <p className="rounded-lg border border-pf-warning/30 bg-pf-warning-soft px-3 py-2 text-pf-text-secondary">
              Este respaldo tiene {age} días: se perderá todo lo registrado después de esa fecha.
            </p>
          ) : null}

          <div className="space-y-2">
            <p className="font-semibold text-pf-text">1. Guarde primero los datos actuales</p>
            <Button
              type="button"
              variant="secondary"
              disabled={downloading || busy || !sameOrg}
              onClick={async () => {
                setDownloading(true);
                const ok = await onDownloadCurrent();
                setDownloading(false);
                if (ok) setDownloaded(true);
              }}
            >
              <Download className="h-4 w-4" aria-hidden />
              {downloading ? "Descargando…" : downloaded ? "Respaldo actual descargado ✓" : "Descargar respaldo actual"}
            </Button>
          </div>

          <Field label={`2. Escriba el nombre exacto de la empresa: «${currentOrg?.name ?? ""}»`}>
            <Input
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              disabled={!sameOrg || busy}
              autoComplete="off"
            />
          </Field>

          {message ? (
            <p className="rounded-lg border border-pf-border bg-pf-surface-soft px-3 py-2 text-xs font-medium text-pf-text">{message}</p>
          ) : null}
        </div>
      )}
      <div className="mt-5 flex justify-end gap-2">
        <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>
          Cancelar
        </Button>
        <Button type="button" variant="danger" disabled={!canConfirm} onClick={() => onConfirm(typed.trim())}>
          {busy ? "Restaurando…" : "Borrar todo y restaurar"}
        </Button>
      </div>
    </Modal>
  );
}
