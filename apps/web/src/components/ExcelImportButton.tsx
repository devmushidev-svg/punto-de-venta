import { Download, FileSpreadsheet } from "lucide-react";
import { useRef, useState } from "react";
import { apiDownload, apiFetch } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { Button, Modal } from "./ui";

export type ImportKind = "products" | "customers" | "suppliers";

/** Columnas de cada plantilla, en el orden del archivo (las lee apps/api/src/lib/excelImport.ts). */
const COLUMNS: Record<ImportKind, { key: string; label: string; required?: boolean }[]> = {
  products: [
    { key: "sku", label: "Código", required: true },
    { key: "name", label: "Nombre", required: true },
    { key: "price", label: "Precio de venta" },
    { key: "cost", label: "Costo" },
    { key: "stock", label: "Existencia" },
    { key: "minStock", label: "Existencia mínima" },
    { key: "barcode", label: "Código de barras" },
    { key: "category", label: "Categoría" },
    { key: "productType", label: "Tipo: PRODUCTO, SERVICIO (sin existencia), INSUMO o KIT" },
    { key: "taxPercent", label: "ISV % (15, 18 o 0)" },
  ],
  customers: [
    { key: "code", label: "Código" },
    { key: "name", label: "Nombre", required: true },
    { key: "phone", label: "Teléfono" },
    { key: "taxId", label: "RTN" },
    { key: "address", label: "Dirección" },
    { key: "defaultPriceTier", label: "Lista de precios (1 a 4)" },
  ],
  suppliers: [
    { key: "name", label: "Nombre", required: true },
    { key: "phone", label: "Teléfono" },
    { key: "email", label: "Correo" },
    { key: "taxId", label: "RTN" },
    { key: "address", label: "Dirección" },
  ],
};

const NOUN: Record<ImportKind, string> = { products: "productos", customers: "clientes", suppliers: "proveedores" };

/**
 * Importar desde Excel donde se busca: en Productos, Clientes y Proveedores
 * (antes solo estaba en Configuración → Respaldo y nadie lo encontraba).
 * Se usa casi una sola vez, al empezar: por eso en el día a día es un enlace
 * discreto (`variant="link"`) y solo con la lista vacía va como botón.
 */
export function ExcelImportButton({
  kind,
  onImported,
  className = "",
  variant = "button",
}: {
  kind: ImportKind;
  onImported?: () => void;
  className?: string;
  variant?: "button" | "link";
}) {
  const { token } = useAuth();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ imported: number; errors: string[] } | null>(null);
  const [err, setErr] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  function show() {
    setResult(null);
    setErr("");
    setOpen(true);
  }

  async function downloadTemplate() {
    if (!token) return;
    setErr("");
    try {
      const blob = await apiDownload(`/api/import/template?type=${kind}`, token);
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `plantilla-${NOUN[kind]}.xlsx`;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "No se pudo descargar la plantilla");
    }
  }

  async function upload(file: File | null) {
    if (!token || !file) return;
    setErr("");
    setResult(null);
    setBusy(true);
    try {
      const fd = new FormData();
      fd.set("type", kind);
      fd.set("file", file);
      const j = await apiFetch<{ imported?: number; errors?: string[] }>("/api/import/excel", { method: "POST", token, body: fd });
      setResult({ imported: j.imported ?? 0, errors: j.errors ?? [] });
      if ((j.imported ?? 0) > 0) onImported?.();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "No se pudo importar el archivo");
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  return (
    <>
      {variant === "link" ? (
        <button
          type="button"
          onClick={show}
          className={`inline-flex min-h-9 items-center gap-1.5 text-sm font-medium text-pf-text-secondary underline-offset-4 hover:text-pf-primary-hover hover:underline ${className}`}
        >
          <FileSpreadsheet className="h-4 w-4 shrink-0" strokeWidth={1.8} aria-hidden />
          Importar desde Excel
        </button>
      ) : (
        <Button type="button" variant="secondary" onClick={show} className={className}>
          <FileSpreadsheet className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
          Importar desde Excel
        </Button>
      )}
      <Modal open={open} title={`Importar ${NOUN[kind]} desde Excel`} onClose={() => !busy && setOpen(false)} maxWidthClass="sm:max-w-lg">
        <div className="space-y-4 text-sm">
          <div>
            <p className="text-pf-text-secondary">
              La primera fila son los encabezados de la plantilla; cada fila de abajo es un {NOUN[kind].slice(0, -1)}. Columnas, en este orden:
            </p>
            <ol className="mt-2 list-decimal gap-x-8 pl-5 text-pf-text sm:columns-2">
              {COLUMNS[kind].map((c) => (
                <li key={c.key} className="break-inside-avoid py-0.5">
                  {c.label}
                  {c.required ? <span className="text-pf-danger"> *</span> : null}
                </li>
              ))}
            </ol>
          </div>
          {kind === "products" ? (
            <p className="rounded-lg bg-pf-surface-soft p-3 text-xs text-pf-text-secondary">
              Si un código ya existe, ese producto se actualiza con lo del archivo, incluida la existencia. Después de empezar a vender,
              cambie existencias con Compras o Ajustes de inventario, no volviendo a importar.
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="secondary" onClick={() => void downloadTemplate()} disabled={busy}>
              <Download className="h-4 w-4" aria-hidden />
              Descargar plantilla
            </Button>
            <Button type="button" onClick={() => fileRef.current?.click()} disabled={busy}>
              <FileSpreadsheet className="h-4 w-4" aria-hidden />
              {busy ? "Importando…" : "Elegir archivo .xlsx"}
            </Button>
            <input
              ref={fileRef}
              type="file"
              accept=".xlsx"
              className="hidden"
              aria-label={`Archivo de ${NOUN[kind]}`}
              onChange={(e) => void upload(e.target.files?.[0] ?? null)}
            />
          </div>
          {err ? <p role="alert" className="text-pf-danger">{err}</p> : null}
          {result ? (
            <div role="status" className="space-y-1">
              <p className={result.imported > 0 ? "font-semibold text-pf-success" : "font-semibold text-pf-text"}>
                {result.imported > 0 ? `Listo: ${result.imported} ${NOUN[kind]} importados.` : "No se importó ninguna fila."}
              </p>
              {result.errors.length ? (
                <ul className="max-h-32 list-disc overflow-auto pl-5 text-xs text-pf-danger">
                  {result.errors.slice(0, 20).map((e) => (
                    <li key={e}>{e}</li>
                  ))}
                  {result.errors.length > 20 ? <li>…y {result.errors.length - 20} más</li> : null}
                </ul>
              ) : null}
            </div>
          ) : null}
        </div>
      </Modal>
    </>
  );
}
