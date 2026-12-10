import { ArrowLeft, Download, FileSpreadsheet } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { apiDownload, apiFetch } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { Button, Modal, Select } from "./ui";

export type ImportKind = "products" | "customers" | "suppliers";

type Cell = string | number | null;
type Analysis = {
  sheetName: string;
  headerRow: number;
  headerFound: boolean;
  fields: { key: string; label: string; required: boolean }[];
  columns: { index: number; letter: string; header: string; samples: string[] }[];
  mapping: Record<string, number | null>;
  count: number;
  skipped: number;
  duplicateCodes: string[];
  sampleRows: Cell[][];
};
type Result = { created: number; updated: number; skipped: number; errors: string[] };

const NOUN: Record<ImportKind, string> = { products: "productos", customers: "clientes", suppliers: "proveedores" };

/**
 * Importar desde Excel tal como lo tenga el negocio: la API busca la fila de
 * encabezados y adivina las columnas; aquí se ve cómo lo entendió, se corrige
 * con listas y recién entonces se guarda. Se usa casi una sola vez (la carga
 * inicial): en el día a día es un enlace discreto (`variant="link"`).
 */
export function ExcelImportButton({
  kind,
  onImported,
  className = "",
  variant = "button",
  label = "Importar desde Excel",
}: {
  kind: ImportKind;
  onImported?: () => void;
  className?: string;
  variant?: "button" | "link";
  label?: string;
}) {
  const { token } = useAuth();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [mapping, setMapping] = useState<Record<string, number | null>>({});
  const [defaultTax, setDefaultTax] = useState(15);
  const [result, setResult] = useState<Result | null>(null);
  const [err, setErr] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  function reset() {
    setFile(null);
    setAnalysis(null);
    setResult(null);
    setErr("");
    if (fileRef.current) fileRef.current.value = "";
  }

  function show() {
    reset();
    setOpen(true);
  }

  async function downloadTemplate() {
    if (!token) return;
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

  async function analyze(f: File | null) {
    if (!token || !f) return;
    setErr("");
    setResult(null);
    setBusy(true);
    try {
      const fd = new FormData();
      fd.set("type", kind);
      fd.set("file", f);
      const a = await apiFetch<Analysis>("/api/import/analyze", { method: "POST", token, body: fd });
      setFile(f);
      setAnalysis(a);
      setMapping(a.mapping);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "No se pudo leer el archivo");
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function confirmImport() {
    if (!token || !file || !analysis) return;
    setErr("");
    setBusy(true);
    try {
      const fd = new FormData();
      fd.set("type", kind);
      fd.set("file", file);
      fd.set("mapping", JSON.stringify(mapping));
      fd.set("headerRow", String(analysis.headerRow));
      fd.set("defaultTax", String(defaultTax));
      const r = await apiFetch<Result>("/api/import/smart", { method: "POST", token, body: fd });
      setResult(r);
      setAnalysis(null);
      if (r.created + r.updated > 0) onImported?.();
    } catch (e) {
      if (e instanceof TypeError) {
        // La conexión se cortó esperando la respuesta: la API pudo haber terminado de guardar.
        setErr("Se perdió la conexión al terminar. Revise la lista: es probable que sí se hayan importado. Si faltan, vuelva a importar el mismo archivo (no duplica).");
        onImported?.();
      } else setErr(e instanceof Error ? e.message : "No se pudo importar");
    } finally {
      setBusy(false);
    }
  }

  const columnLabel = (i: number | null) => {
    const c = analysis?.columns.find((x) => x.index === i);
    return c ? `${c.letter} · ${c.header || "(sin título)"}` : "";
  };
  const previewFields = useMemo(() => (analysis ? analysis.fields.filter((f) => mapping[f.key] !== null && mapping[f.key] !== undefined) : []), [analysis, mapping]);
  const nameMissing = analysis ? mapping.name === null || mapping.name === undefined : false;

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
          {label}
        </Button>
      )}
      <Modal
        open={open}
        title={`Importar ${NOUN[kind]} desde Excel`}
        onClose={() => !busy && setOpen(false)}
        maxWidthClass={analysis ? "sm:max-w-2xl" : "sm:max-w-lg"}
      >
        <div className="space-y-4 text-sm">
          <input
            ref={fileRef}
            type="file"
            accept=".xlsx"
            className="hidden"
            aria-label={`Archivo de ${NOUN[kind]}`}
            onChange={(e) => void analyze(e.target.files?.[0] ?? null)}
          />

          {/* Paso 1: elegir archivo */}
          {!analysis && !result ? (
            <>
              <p className="text-pf-text-secondary">
                Suba su Excel tal como lo tiene, aunque venga de otro sistema o con títulos arriba. Vamos a reconocer las columnas y le
                mostraremos cómo quedó antes de guardar nada.
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <Button type="button" onClick={() => fileRef.current?.click()} disabled={busy}>
                  <FileSpreadsheet className="h-4 w-4" aria-hidden />
                  {busy ? "Leyendo…" : "Elegir archivo .xlsx"}
                </Button>
                <button type="button" onClick={() => void downloadTemplate()} className="inline-flex items-center gap-1 text-xs text-pf-text-secondary hover:underline">
                  <Download className="h-3.5 w-3.5" aria-hidden />
                  o descargar una plantilla vacía
                </button>
              </div>
            </>
          ) : null}

          {/* Paso 2: revisar cómo se entendió */}
          {analysis ? (
            !analysis.headerFound ? (
              <div className="space-y-3">
                <p role="alert" className="rounded-lg bg-pf-surface-soft p-3 text-pf-text">
                  No encontramos una tabla con encabezados en este archivo. Necesitamos una fila con títulos como
                  {kind === "products" ? " Código, Descripción, Precio, Existencia" : " Nombre, Teléfono, RTN"}, y debajo una fila por{" "}
                  {NOUN[kind].slice(0, -1)}. Si es un catálogo para imprimir (con fotos y tarjetas), use mejor el reporte de inventario de su sistema anterior.
                </p>
                <Button type="button" variant="secondary" onClick={reset}>
                  <ArrowLeft className="h-4 w-4" aria-hidden />
                  Elegir otro archivo
                </Button>
              </div>
            ) : (
              <div className="space-y-4">
                <p className="text-pf-text">
                  <strong>{analysis.count}</strong> {NOUN[kind]} en <strong>{file?.name}</strong>
                  <span className="text-pf-text-secondary"> (encabezados en la fila {analysis.headerRow}{analysis.skipped ? `; se saltan ${analysis.skipped} filas de totales o sin nombre` : ""}).</span>{" "}
                  Revise que cada dato venga de la columna correcta:
                </p>
                <div className="grid gap-x-4 gap-y-2 sm:grid-cols-2">
                  {analysis.fields.map((f) => (
                    <label key={f.key} className="flex items-center justify-between gap-2">
                      <span className="shrink-0 text-pf-text-secondary">
                        {f.label}
                        {f.required ? <span className="text-pf-danger"> *</span> : null}
                      </span>
                      <Select
                        value={mapping[f.key] === null || mapping[f.key] === undefined ? "" : String(mapping[f.key])}
                        onChange={(e) => setMapping((m) => ({ ...m, [f.key]: e.target.value === "" ? null : Number(e.target.value) }))}
                        className="!h-9 max-w-[60%] text-xs"
                      >
                        <option value="">— No viene en el archivo —</option>
                        {analysis.columns.map((c) => (
                          <option key={c.index} value={c.index}>
                            {c.letter} · {c.header || "(sin título)"}
                            {c.samples[0] ? ` (ej. ${c.samples[0].slice(0, 24)})` : ""}
                          </option>
                        ))}
                      </Select>
                    </label>
                  ))}
                </div>
                {kind === "products" && (mapping.taxPercent === null || mapping.taxPercent === undefined) ? (
                  <label className="flex items-center gap-2 text-pf-text-secondary">
                    ISV para estos productos (el archivo no lo trae):
                    <Select value={String(defaultTax)} onChange={(e) => setDefaultTax(Number(e.target.value))} className="!h-9 w-28 text-xs">
                      <option value="15">15 %</option>
                      <option value="18">18 %</option>
                      <option value="0">Exento</option>
                    </Select>
                  </label>
                ) : null}

                {previewFields.length ? (
                  <div className="overflow-x-auto rounded-lg border border-pf-border">
                    <table className="w-full min-w-[520px] text-xs">
                      <thead>
                        <tr className="bg-pf-surface-soft text-left text-pf-text-secondary">
                          {previewFields.map((f) => (
                            <th key={f.key} className="px-2 py-1.5 font-semibold">
                              {f.label}
                              <span className="block font-normal text-pf-text-tertiary">{columnLabel(mapping[f.key]!).split(" · ")[0]}</span>
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {analysis.sampleRows.slice(0, 5).map((row, i) => (
                          <tr key={i} className="border-t border-pf-border">
                            {previewFields.map((f) => (
                              <td key={f.key} className="max-w-[220px] truncate px-2 py-1.5 text-pf-text">
                                {String(row[mapping[f.key]!] ?? "")}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : null}

                {analysis.duplicateCodes.length ? (
                  <p className="text-xs text-pf-warning">
                    Códigos repetidos en el archivo (se usa la primera fila): {analysis.duplicateCodes.join(", ")}
                  </p>
                ) : null}
                {kind === "products" ? (
                  <p className="text-xs text-pf-text-tertiary">
                    Si un código ya existe en MultiPOS, ese producto se actualiza con lo que trae el archivo (incluida la existencia); lo que no
                    venga en el archivo no se toca. Sin código, se le asigna uno.
                  </p>
                ) : null}

                <div className="flex flex-wrap justify-between gap-2">
                  <Button type="button" variant="ghost" onClick={reset} disabled={busy}>
                    <ArrowLeft className="h-4 w-4" aria-hidden />
                    Otro archivo
                  </Button>
                  <Button type="button" onClick={() => void confirmImport()} disabled={busy || nameMissing || analysis.count === 0}>
                    {busy ? "Importando…" : `Importar ${analysis.count} ${NOUN[kind]}`}
                  </Button>
                </div>
                {nameMissing ? <p className="text-xs text-pf-danger">Elija de qué columna sale el nombre.</p> : null}
              </div>
            )
          ) : null}

          {/* Paso 3: resultado */}
          {result ? (
            <div role="status" className="space-y-2">
              <p className="font-semibold text-pf-success">
                Listo: {result.created} {NOUN[kind]} nuevos y {result.updated} actualizados.
              </p>
              {result.skipped ? <p className="text-xs text-pf-text-secondary">Se saltaron {result.skipped} filas de totales o sin nombre.</p> : null}
              {result.errors.length ? (
                <ul className="max-h-32 list-disc overflow-auto pl-5 text-xs text-pf-danger">
                  {result.errors.slice(0, 20).map((e) => (
                    <li key={e}>{e}</li>
                  ))}
                </ul>
              ) : null}
              <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
                Cerrar
              </Button>
            </div>
          ) : null}

          {err ? <p role="alert" className="text-pf-danger">{err}</p> : null}
        </div>
      </Modal>
    </>
  );
}
