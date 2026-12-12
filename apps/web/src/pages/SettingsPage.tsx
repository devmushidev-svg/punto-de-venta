import { Cloud, CloudOff, Download, RefreshCw, Save, UploadCloud } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import {
  apiDownload,
  apiFetch,
  getApiBase,
  getCloudApiBase,
  getConnectionMode,
  setCloudApiBase,
  setConnectionMode,
  type ConnectionMode,
} from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { ExcelImportButton } from "../components/ExcelImportButton";
import { RestoreBackupDialog } from "../components/RestoreBackupDialog";
import { summarizeBackup, type BackupPreview } from "../lib/backupPreview";
import { backupRequestBody, readBackupText } from "../lib/backupFile";
import { Button, Card, Field, Input, Select, Textarea } from "../components/ui";
import type { PfThemeId } from "../theme/pfTheme";
import { usePfTheme } from "../theme/ThemeProvider";
import {
  DEFAULT_POS_BEHAVIOR,
  parsePosBehavior,
  type PosBehavior,
} from "../lib/posBehavior";
import { openOnboarding } from "../lib/onboarding";
import { SALE_TERMS_OPTIONS } from "../lib/saleTerms";
import { DEFAULT_TICKET_SETTINGS, parseTicketSettings, type TicketSettings } from "../lib/ticketSettings";

const SETTINGS_SECTIONS = [
  { id: "apariencia", label: "Apariencia" },
  { id: "ventas", label: "Ventas" },
  { id: "ticket", label: "Facturación" },
  { id: "sync", label: "Conexión" },
  { id: "respaldo", label: "Respaldo" },
] as const;


type ComprobantePaperFormat = "letter" | "half_letter" | "preprinted";

type ComprobanteSettings = {
  title: string;
  showSku: boolean;
  paperFormat: ComprobantePaperFormat;
};

type KitchenSettings = { kitchenPrintEnabled?: boolean; kitchenPrinterName?: string };
type SarSettings = {
  autoNumber?: boolean;
  series?: string;
  nextNum?: number;
  rangeEnd?: number;
  /** Fecha límite de autorización (YYYY-MM-DD); bloquea ventas con fecha posterior. */
  rangeValidUntil?: string;
  footerSar?: string;
  cai?: string;
  rangeStartLabel?: string;
  rangeEndLabel?: string;
  exemptBuyerLabels?: string[];
};

type InvoiceShape = {
  ticket: TicketSettings;
  comprobante: ComprobanteSettings;
  kitchen?: KitchenSettings;
  sar?: SarSettings;
};

type SyncStatus = {
  pendingEvents: number;
  failedEvents: number;
  reviewEvents?: number;
  cloudConfigured: boolean;
  cloudConnected: boolean;
  cloudMessage: string;
  lastBatch?: { direction: string; status: string; startedAt: string; finishedAt?: string | null; error?: string | null } | null;
  syncTable?: string;
  storageBucket?: string;
};

const DEFAULT_COMPROBANTE: ComprobanteSettings = {
  title: "Comprobante de venta",
  showSku: true,
  paperFormat: "letter",
};

/** Alineado a `general.salesWorkflow` en el API (Manual Smart: modos operación). */
export type SalesWorkflow = "mixed" | "preorder_focus" | "pos_focus";

function normalizeSalesWorkflow(v: unknown): SalesWorkflow {
  if (v === "preorder_focus" || v === "pos_focus" || v === "mixed") return v;
  return "mixed";
}


function Toggle({ checked, onChange, label, disabled = false }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <div className={`flex items-center gap-3 ${disabled ? "opacity-60" : ""}`}>
      <button
        type="button"
        role="switch"
        aria-label={label}
        aria-checked={checked}
        aria-disabled={disabled}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors ${
          checked
            ? "border-pf-primary bg-pf-primary"
            : "border-pf-border-strong bg-pf-surface-muted"
        }`}
      >
        <span
          className={`inline-block h-4 w-4 rounded-full bg-white shadow-sm transition-transform ${
            checked ? "translate-x-[1.375rem]" : "translate-x-1"
          }`}
        />
      </button>
      <span className="text-sm font-medium text-pf-text">{label}</span>
    </div>
  );
}

export function SettingsPage() {
  const { token, user, logout } = useAuth();
  const { theme, setTheme } = usePfTheme();
  const admin = user?.role === "admin";
  const [params, setParams] = useSearchParams();
  const section = params.get("seccion");
  const tab = SETTINGS_SECTIONS.find(({ id }) => id === section)?.id ?? "apariencia";
  const [settingsState, setSettingsState] = useState<"loading" | "ready" | "error">("loading");

  const [ticket, setTicket] = useState<TicketSettings>({ ...DEFAULT_TICKET_SETTINGS });
  const [comprobante, setComprobante] = useState<ComprobanteSettings>({ ...DEFAULT_COMPROBANTE });
  const [kitchenPrintEnabled, setKitchenPrintEnabled] = useState(false);
  const [kitchenPrinterName, setKitchenPrinterName] = useState("");
  const [sarAutoNumber, setSarAutoNumber] = useState(false);
  const [sarSeries, setSarSeries] = useState("");
  const [sarNextNum, setSarNextNum] = useState("");
  const [sarNextNumEdited, setSarNextNumEdited] = useState(false);
  const [sarRangeEnd, setSarRangeEnd] = useState("");
  const [sarRangeValidUntil, setSarRangeValidUntil] = useState("");
  const [sarFooter, setSarFooter] = useState("");
  const [sarCai, setSarCai] = useState("");
  const [sarRangeStartLabel, setSarRangeStartLabel] = useState("");
  const [sarRangeEndLabel, setSarRangeEndLabel] = useState("");
  const [exemptBuyerLabels, setExemptBuyerLabels] = useState("N. ORDEN DE COMPRA EXENTA:\nN. CONST. REGISTRO EXONERADO:\nN. REGISTRO SAG:");

  const [salesWorkflow, setSalesWorkflow] = useState<SalesWorkflow>("mixed");
  const [posBehavior, setPosBehavior] = useState<PosBehavior>({ ...DEFAULT_POS_BEHAVIOR });
  const [connectionMode, setConnectionModeState] = useState<ConnectionMode>(() => getConnectionMode());
  const [cloudApiBase, setCloudApiBaseState] = useState(() => getCloudApiBase());
  const [syncStatus, setSyncStatus] = useState<SyncStatus | null>(null);
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncMsg, setSyncMsg] = useState("");

  const [busy, setBusy] = useState(false);
  const [backupBusy, setBackupBusy] = useState(false);
  const [importBusy, setImportBusy] = useState(false);
  const [importMsg, setImportMsg] = useState("");
  const [restoreOpen, setRestoreOpen] = useState(false);
  const [restorePayload, setRestorePayload] = useState<unknown>(null);
  const [restorePreview, setRestorePreview] = useState<BackupPreview | null>(null);
  const [restoreOrg, setRestoreOrg] = useState<{ id: string; name: string } | null>(null);
  const [restoreMsg, setRestoreMsg] = useState("");
  const [err, setErr] = useState("");
  const [ok, setOk] = useState("");

  const load = useCallback(async () => {
    if (!token || !admin) return;
    setSettingsState("loading");
    try {
      const data = await apiFetch<{ general: Record<string, unknown>; invoice: InvoiceShape }>(
        "/api/settings",
        { token }
      );
      const gen = (data.general ?? {}) as Record<string, unknown>;
      setSalesWorkflow(normalizeSalesWorkflow(gen.salesWorkflow));
      setPosBehavior(parsePosBehavior(gen.posBehavior));
      setTicket(parseTicketSettings(data.invoice?.ticket));
      const rawPaper = data.invoice?.comprobante?.paperFormat;
      setComprobante({
        title: data.invoice?.comprobante?.title ?? DEFAULT_COMPROBANTE.title,
        showSku: data.invoice?.comprobante?.showSku ?? DEFAULT_COMPROBANTE.showSku,
        paperFormat: rawPaper === "half_letter" || rawPaper === "preprinted" ? rawPaper : "letter",
      });
      const k = data.invoice?.kitchen;
      setKitchenPrintEnabled(!!k?.kitchenPrintEnabled);
      setKitchenPrinterName(k?.kitchenPrinterName ?? "");
      const sar = data.invoice?.sar;
      setSarAutoNumber(!!sar?.autoNumber);
      setSarSeries(sar?.series ?? "");
      setSarNextNum(sar?.nextNum != null ? String(sar.nextNum) : "");
      setSarNextNumEdited(false);
      setSarRangeEnd(sar?.rangeEnd != null ? String(sar.rangeEnd) : "");
      setSarRangeValidUntil(sar?.rangeValidUntil?.slice(0, 10) ?? "");
      setSarFooter(sar?.footerSar ?? "");
      setSarCai(sar?.cai ?? "");
      setSarRangeStartLabel(sar?.rangeStartLabel ?? "");
      setSarRangeEndLabel(sar?.rangeEndLabel ?? "");
      setExemptBuyerLabels(Array.isArray(sar?.exemptBuyerLabels) ? sar.exemptBuyerLabels.join("\n") : "N. ORDEN DE COMPRA EXENTA:\nN. CONST. REGISTRO EXONERADO:\nN. REGISTRO SAG:");
      setSettingsState("ready");
    } catch {
      setSettingsState("error");
    }
  }, [token, admin]);

  useEffect(() => { load(); }, [load]);

  const loadSyncStatus = useCallback(async () => {
    if (!token || !admin) return;
    try {
      const s = await apiFetch<SyncStatus>("/api/sync/status", { token });
      setSyncStatus(s);
    } catch {
      setSyncStatus(null);
    }
  }, [token, admin]);

  useEffect(() => {
    if (tab === "sync") void loadSyncStatus();
  }, [loadSyncStatus, tab]);

  function saveConnectionMode(mode: ConnectionMode) {
    const previous = getApiBase();
    setConnectionMode(mode);
    setConnectionModeState(mode);
    if (getApiBase() !== previous) logout();
  }

  function saveCloudBase() {
    const value = cloudApiBase.trim();
    if (value) {
      try {
        const url = new URL(value);
        if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) throw new Error();
      } catch {
        setSyncMsg("Escribe una URL HTTPS sin credenciales ni parámetros.");
        return;
      }
    }
    const previous = getApiBase();
    setCloudApiBase(value);
    if (getApiBase() !== previous) {
      logout();
      return;
    }
    setSyncMsg("URL cloud guardada en este navegador");
    setTimeout(() => setSyncMsg(""), 3000);
  }

  async function runSyncAction(action: "test" | "push" | "pull") {
    if (!token || !admin) return;
    setSyncBusy(true);
    setSyncMsg("");
    try {
      const path = action === "test" ? "/api/sync/test" : `/api/sync/${action}`;
      const res = await apiFetch<{ ok?: boolean; message?: string; error?: string; pushed?: number; pulled?: number; applied?: number }>(path, {
        method: action === "test" ? "GET" : "POST",
        token,
      });
      setSyncMsg(res.message ?? `Sync ${action} ejecutado`);
      await loadSyncStatus();
    } catch (e) {
      setSyncMsg(e instanceof Error ? e.message : "Error de sincronizacion");
      await loadSyncStatus();
    } finally {
      setSyncBusy(false);
    }
  }

  async function save() {
    if (!token || !admin || settingsState !== "ready") return;
    setErr("");
    setOk("");
    const general = tab === "ventas" ? { salesWorkflow, posBehavior } : undefined;
    const fiscalInteger = (value: string) => /^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 99999999;
    if (tab === "ticket" && ((sarNextNumEdited && !fiscalInteger(sarNextNum)) ||
        (sarRangeEnd && !fiscalInteger(sarRangeEnd)))) {
      setErr("El siguiente número y el fin del rango deben ser enteros entre 1 y 99999999.");
      return;
    }
    if (tab === "ticket" && sarAutoNumber && (!sarNextNum || !sarRangeEnd || !sarRangeValidUntil || !sarCai.trim() || !sarRangeStartLabel.trim() || !sarRangeEndLabel.trim())) {
      setErr("Completa el CAI, ambos números autorizados, el siguiente número, el tope y la fecha límite antes de activar la numeración SAR.");
      return;
    }
    const invoice = tab === "ticket" ? {
      ticket,
      comprobante,
      kitchen: {
        kitchenPrintEnabled,
        kitchenPrinterName: kitchenPrinterName.trim(),
      },
      sar: {
        autoNumber: sarAutoNumber,
        series: sarSeries.trim(),
        nextNum: sarNextNumEdited ? Number(sarNextNum) : undefined,
        rangeEnd: sarRangeEnd ? Number(sarRangeEnd) : null,
        rangeValidUntil: sarRangeValidUntil,
        footerSar: sarFooter.trim(),
        cai: sarCai.trim(),
        rangeStartLabel: sarRangeStartLabel.trim(),
        rangeEndLabel: sarRangeEndLabel.trim(),
        exemptBuyerLabels: exemptBuyerLabels.split("\n").map((line) => line.trim()).filter(Boolean),
      },
    } : undefined;
    setBusy(true);
    try {
      const saved = await apiFetch<{ general: Record<string, unknown>; invoice: InvoiceShape }>("/api/settings", {
        method: "PATCH",
        body: JSON.stringify({ general, invoice }),
        token,
      });
      if (general) {
        setSalesWorkflow(normalizeSalesWorkflow(saved.general.salesWorkflow));
        setPosBehavior(parsePosBehavior(saved.general.posBehavior));
      }
      if (tab === "ticket") {
        const next = saved.invoice?.sar?.nextNum;
        setSarNextNum(next != null ? String(next) : "");
        setSarNextNumEdited(false);
      }
      setOk("Configuración guardada correctamente");
      window.dispatchEvent(new Event("pf-settings-saved"));
      setTimeout(() => setOk(""), 4000);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Error");
    } finally {
      setBusy(false);
    }
  }


  /** Elegir el archivo solo abre la vista previa; nada se borra hasta confirmar en el diálogo. */
  async function openRestoreBackup(file: File | null) {
    if (!token || !admin || !file) return;
    setImportMsg("");
    setRestoreMsg("");
    let payload: unknown = null;
    try {
      payload = JSON.parse(await readBackupText(file)) as unknown;
    } catch (e) {
      if (e instanceof Error && e.message.startsWith("Este navegador")) {
        setImportMsg(e.message);
        return;
      }
      payload = null;
    }
    try {
      const o = await apiFetch<{ id: string; name: string }>("/api/organizations/current", { token });
      setRestoreOrg({ id: o.id, name: o.name });
    } catch {
      setImportMsg("No se pudo leer la empresa actual.");
      return;
    }
    setRestorePayload(payload);
    setRestorePreview(summarizeBackup(payload));
    setRestoreOpen(true);
  }

  async function confirmRestoreBackup(typedOrgName: string) {
    if (!token || !admin || restorePayload == null) return;
    setImportBusy(true);
    setRestoreMsg("");
    try {
      const req = await backupRequestBody({
        payload: restorePayload,
        confirm: "REPLACE_FULL",
        typedOrgName,
        // Solo se llega aquí después de descargar el respaldo actual desde el diálogo.
        ackExport: true,
      });
      await apiFetch("/api/backup/import", { method: "POST", ...req, token });
      setRestoreMsg("Restauración completa. Debe iniciar sesión de nuevo.");
      window.setTimeout(() => {
        logout();
        window.location.href = "/login";
      }, 1500);
    } catch (e) {
      setRestoreMsg(e instanceof Error ? e.message : "Error");
    } finally {
      setImportBusy(false);
    }
  }

  async function mergeBackupMaster(file: File | null) {
    if (!token || !admin || !file) return;
    if (!window.confirm("¿Fusionar catálogos desde este respaldo? No borra ventas existentes.")) return;
    setImportMsg("");
    setImportBusy(true);
    try {
      const payload = JSON.parse(await readBackupText(file)) as unknown;
      const req = await backupRequestBody({ payload, confirm: "MERGE_MASTER" });
      const r = await apiFetch<{ ok: boolean; products?: number; customers?: number }>("/api/backup/import", {
        method: "POST",
        ...req,
        token,
      });
      setImportMsg(
        `Fusión lista: productos ${r.products ?? 0}, clientes ${r.customers ?? 0}, proveedores ${(r as { suppliers?: number }).suppliers ?? 0}, ubicaciones ${(r as { stockLocations?: number }).stockLocations ?? 0}.`
      );
    } catch (e) {
      setImportMsg(e instanceof Error ? e.message : "Error");
    } finally {
      setImportBusy(false);
    }
  }

  async function downloadBackup(): Promise<boolean> {
    if (!token || !admin) return false;
    setBackupBusy(true);
    setErr("");
    try {
      const blob = await apiDownload("/api/backup/export", token);
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `cabal-respaldo-${Date.now()}.json.gz`;
      a.click();
      URL.revokeObjectURL(a.href);
      return true;
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Error al descargar";
      setErr(msg);
      setRestoreMsg(msg);
      return false;
    } finally {
      setBackupBusy(false);
    }
  }


  if (!admin) return <Navigate to="/" replace />;

  const needsSave = tab === "ventas" || tab === "ticket";

  return (
    <div className="mx-auto max-w-5xl space-y-5 pf-safe-page">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-pf-text">Configuración</h1>
          <p className="mt-1 text-sm text-pf-text-tertiary">Ajustes generales de la empresa, facturación y apariencia de este navegador.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {admin ? (
            <button
              type="button"
              onClick={openOnboarding}
              className="inline-flex min-h-9 items-center rounded-xl border border-pf-primary/50 bg-pf-primary-soft px-3 text-xs font-semibold text-pf-text transition hover:border-pf-primary"
            >
              Asistente de inicio
            </button>
          ) : null}
          <Link
            to="/empresa"
            className="inline-flex min-h-9 items-center rounded-xl border border-pf-border bg-pf-surface-elevated px-3 text-xs font-semibold text-pf-text-secondary transition hover:border-pf-border-strong hover:text-pf-text"
          >
            Datos de empresa
          </Link>
          <Link
            to="/usuarios"
            className="inline-flex min-h-9 items-center rounded-xl border border-pf-border bg-pf-surface-elevated px-3 text-xs font-semibold text-pf-text-secondary transition hover:border-pf-border-strong hover:text-pf-text"
          >
            Usuarios y permisos
          </Link>
          <Link
            to="/ayuda"
            className="inline-flex min-h-9 items-center rounded-xl border border-pf-border bg-pf-surface-elevated px-3 text-xs font-semibold text-pf-text-secondary transition hover:border-pf-border-strong hover:text-pf-text"
          >
            Ayuda
          </Link>
        </div>
      </div>

      <nav
        className="inline-flex flex-wrap gap-1 rounded-2xl border border-pf-border bg-pf-surface-elevated p-1.5 shadow-[var(--pf-shadow-warm-sm)]"
        aria-label="Secciones de configuración"
      >
        {SETTINGS_SECTIONS.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            aria-current={tab === id ? "page" : undefined}
            disabled={busy}
            onClick={() => {
              setErr("");
              setOk("");
              setParams({ seccion: id });
            }}
            className={`min-h-9 touch-manipulation rounded-xl px-4 text-sm font-semibold transition-all ${
              tab === id
                ? "bg-pf-primary text-[color:var(--pf-primary-foreground)] shadow-sm"
                : "text-pf-text-secondary hover:bg-pf-surface hover:text-pf-text"
            }`}
          >
            {label}
          </button>
        ))}
      </nav>

      {needsSave && settingsState !== "ready" && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-pf-border bg-pf-surface-elevated p-4 text-sm" role="status">
          {settingsState === "loading" ? "Cargando ajustes de la empresa…" : "No se pudieron cargar los ajustes de la empresa."}
          {settingsState === "error" && <Button variant="secondary" onClick={() => void load()}>Volver a cargar</Button>}
        </div>
      )}

      <fieldset disabled={needsSave && (busy || settingsState !== "ready")} className="min-w-0 space-y-4">
        {/* ─── Apariencia ─── */}
        {tab === "apariencia" && (
          <Card className="space-y-5 p-4 md:p-5">
            <div>
              <h2 className="text-base font-semibold text-pf-text">Tema visual</h2>
              <p className="mt-1 text-sm text-pf-text-secondary">El cambio se aplica de inmediato en este navegador.</p>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {[
                { id: "default" as PfThemeId, label: "Cabal", desc: "El verde de la marca", color: "bg-[#0e4d3a]" },
                { id: "slate" as PfThemeId, label: "Pizarra", desc: "Neutro y sobrio", color: "bg-[#64748b]" },
                { id: "ocean" as PfThemeId, label: "Océano", desc: "Frío y profesional", color: "bg-[#2494c7]" },
                { id: "night" as PfThemeId, label: "Nocturno", desc: "Profundo y sereno", color: "bg-[#1c2723]" },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  aria-pressed={theme === t.id}
                  onClick={() => setTheme(t.id)}
                  className={`flex items-center gap-3 rounded-xl border p-4 text-left transition touch-manipulation ${
                    theme === t.id
                      ? "border-pf-primary bg-pf-primary-soft/40"
                      : "border-pf-border-soft bg-pf-surface-elevated hover:bg-pf-surface-muted"
                  }`}
                >
                  <div className={`h-8 w-8 shrink-0 rounded-full shadow-sm ${t.color}`} />
                  <div>
                    <p className="text-sm font-semibold text-pf-text">{t.label}</p>
                    <p className="text-xs text-pf-text-tertiary">{t.desc}</p>
                  </div>
                </button>
              ))}
            </div>
          </Card>
        )}

        {tab === "ventas" && (
          <Card className="space-y-5 p-4 md:p-5">
            <div>
              <h2 className="text-base font-semibold text-pf-text">Flujo de ventas</h2>
              <p className="mt-0.5 text-xs text-pf-text-tertiary">
                Elige qué aparece primero en el menú de facturación de tu empresa.
              </p>
              <Field label="Modo de operación" className="mt-3">
                <Select
                  value={salesWorkflow}
                  onChange={(e) => setSalesWorkflow(normalizeSalesWorkflow(e.target.value))}
                  className="w-full max-w-md"
                >
                  <option value="mixed">Mixto — orden estándar</option>
                  <option value="preorder_focus">Énfasis en PreVentas / cotizaciones</option>
                  <option value="pos_focus">Énfasis en caja / venta rápida</option>
                </Select>
              </Field>
            </div>
            <div className="border-t border-pf-border-soft pt-5">
              <h2 className="text-base font-semibold text-pf-text">Comportamiento en punto de venta</h2>
              <div className="mt-3 space-y-3">
                <Toggle
                  checked={posBehavior.warnOutOfStock}
                  onChange={(v) => setPosBehavior({ ...posBehavior, warnOutOfStock: v })}
                  label="Permitir vender productos sin existencia (si está apagado, la caja bloquea la venta)"
                />
                <Toggle
                  checked={posBehavior.barcodeAddsLineDirectly}
                  onChange={(v) => setPosBehavior({ ...posBehavior, barcodeAddsLineDirectly: v })}
                  label="Código de barras agrega línea directamente (si está apagado, abre el catálogo al escanear)"
                />
                <Field label="Después de escanear un código de barras">
                  <Select
                    value={posBehavior.barcodeFocusAfterAdd}
                    onChange={(e) =>
                      setPosBehavior({
                        ...posBehavior,
                        barcodeFocusAfterAdd: e.target.value === "qty" ? "qty" : "quickAdd",
                      })
                    }
                    className="w-full max-w-md"
                    disabled={!posBehavior.barcodeAddsLineDirectly}
                  >
                    <option value="quickAdd">Rápido: volver a Agregar productos</option>
                    <option value="qty">Normal: pasar a cantidad del producto</option>
                  </Select>
                </Field>
                <div className="space-y-2 rounded-xl border border-pf-border bg-pf-surface-elevated p-3">
                  <p className="text-sm font-semibold text-pf-text">Tipos de venta permitidos</p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {SALE_TERMS_OPTIONS.map((option) => {
                      const checked = posBehavior.allowedSaleTerms.includes(option.value);
                      return (
                        <Toggle
                          key={option.value}
                          checked={checked}
                          onChange={(v) => {
                            const next = v
                              ? [...new Set([...posBehavior.allowedSaleTerms, option.value])]
                              : posBehavior.allowedSaleTerms.filter((term) => term !== option.value);
                            setPosBehavior({
                              ...posBehavior,
                              allowedSaleTerms: next.length > 0 ? next : [option.value],
                              allowedSaleTermsV2: true,
                            });
                          }}
                          disabled={option.value === "CONTADO"}
                          label={option.label}
                        />
                      );
                    })}
                  </div>
                </div>
                <div className="space-y-2 rounded-xl border border-pf-border bg-pf-surface-elevated p-3">
                  <p className="text-sm font-semibold text-pf-text">Reglas de ventas</p>
                  <Toggle
                    checked={posBehavior.creditRequiresCustomer}
                    onChange={(v) => setPosBehavior({ ...posBehavior, creditRequiresCustomer: v })}
                    label="Exigir cliente registrado para ventas a crédito"
                  />
                  <Toggle
                    checked={posBehavior.creditRequiresInitialPayment}
                    onChange={(v) => setPosBehavior({ ...posBehavior, creditRequiresInitialPayment: v })}
                    label="Exigir abono inicial en ventas a plazo"
                  />
                  <Toggle
                    checked={posBehavior.requireAdminPasswordForSaleChanges}
                    onChange={(v) => setPosBehavior({ ...posBehavior, requireAdminPasswordForSaleChanges: v })}
                    label="Pedir contraseña de administrador para editar facturas (eliminar una factura siempre la pide)"
                  />
                  <Toggle
                    checked={posBehavior.requireSeller}
                    onChange={(v) => setPosBehavior({ ...posBehavior, requireSeller: v })}
                    label="Pedir el vendedor en cada venta (caja compartida)"
                  />
                  <Toggle
                    checked={posBehavior.returnsRequireInvoice}
                    onChange={(v) => setPosBehavior({ ...posBehavior, returnsRequireInvoice: v })}
                    label="Permitir devoluciones solo con factura"
                  />
                  <Toggle
                    checked={posBehavior.autoPrintImmediateSale}
                    onChange={(v) => setPosBehavior({ ...posBehavior, autoPrintImmediateSale: v })}
                    label="Imprimir automáticamente ventas inmediatas cuando se use ticket"
                  />
                  <Field label="Impuesto predeterminado para productos nuevos (%)">
                    <Input
                      type="number"
                      min="0"
                      max="100"
                      step="0.01"
                      value={posBehavior.defaultTaxPercent}
                      onChange={(e) => setPosBehavior({ ...posBehavior, defaultTaxPercent: Math.min(100, Math.max(0, Number(e.target.value) || 0)) })}
                      className="w-full max-w-xs"
                    />
                  </Field>
                  <p className="text-xs text-pf-muted">Honduras queda configurado inicialmente con 15%. No se aplica retroactivamente a productos existentes.</p>
                </div>
                <Field label="Al guardar una venta de contado / inmediata">
                  <Select
                    value={posBehavior.immediateSaleDocument}
                    onChange={(e) =>
                      setPosBehavior({
                        ...posBehavior,
                        immediateSaleDocument:
                          e.target.value === "ticket" || e.target.value === "none" ? e.target.value : "comprobante",
                      })
                    }
                    className="w-full max-w-md"
                  >
                    <option value="ticket">Abrir ticket térmico</option>
                    <option value="comprobante">Abrir factura carta / comprobante</option>
                    <option value="none">Solo guardar, no abrir documento</option>
                  </Select>
                </Field>
                <Toggle
                  checked={posBehavior.showStockWhileSelling}
                  onChange={(v) => setPosBehavior({ ...posBehavior, showStockWhileSelling: v })}
                  label="Mostrar existencias al vender (tabla de líneas y buscador)"
                />
                <Toggle
                  checked={posBehavior.roundTotals}
                  onChange={(v) => setPosBehavior({ ...posBehavior, roundTotals: v })}
                  label="Redondear totales a 2 decimales en pantalla (visual)"
                />
                <Toggle
                  checked={posBehavior.retainInventoryOnSaleEdit}
                  onChange={(v) => setPosBehavior({ ...posBehavior, retainInventoryOnSaleEdit: v })}
                  label="Al editar venta (admin): no recalcular inventario automáticamente"
                />
                <div className="border-t border-pf-border-soft pt-4">
                  <Field label="Bloqueo automático de pantalla por inactividad">
                    <Select
                      value={String(posBehavior.autoLockMinutes)}
                      onChange={(e) =>
                        setPosBehavior({ ...posBehavior, autoLockMinutes: Number(e.target.value) || 0 })
                      }
                      className="w-full max-w-md"
                    >
                      <option value="0">Desactivado (solo bloqueo manual)</option>
                      <option value="5">Después de 5 minutos sin actividad</option>
                      <option value="10">Después de 10 minutos sin actividad</option>
                      <option value="15">Después de 15 minutos sin actividad</option>
                      <option value="30">Después de 30 minutos sin actividad</option>
                      <option value="60">Después de 60 minutos sin actividad</option>
                    </Select>
                  </Field>
                  <p className="mt-1 text-xs text-pf-muted">
                    Protege la caja cuando el operador se aleja sin perder la venta en curso. Se desbloquea con la contraseña del usuario.
                  </p>
                </div>
              </div>
            </div>
          </Card>
        )}

        {/* ─── Factura y Ticket ─── */}
        {tab === "ticket" && (
          <>
            <Card className="space-y-4 p-4 md:p-5">
              <h2 className="text-base font-semibold text-pf-text">Ticket térmico</h2>
              <p className="text-xs text-pf-text-tertiary">Qué sale impreso en el ticket de venta. Los datos de la empresa se toman de Información de empresa.</p>
              <Field label="Tipo de recibo">
                <Select
                  value={ticket.receiptStyle}
                  onChange={(e) => setTicket({ ...ticket, receiptStyle: e.target.value === "plain" ? "plain" : "logo" })}
                >
                  <option value="logo">Con logo (letra normal)</option>
                  <option value="plain">Texto plano (como impresora de recibos clásica)</option>
                </Select>
              </Field>
              <Field label="Número de copias (ticket y factura en carta)">
                <Select
                  value={String(ticket.copies)}
                  onChange={(e) => setTicket({ ...ticket, copies: Number(e.target.value) || 1 })}
                >
                  <option value="1">1 (solo el original)</option>
                  <option value="2">2 (original y copia)</option>
                  <option value="3">3 (original y dos copias)</option>
                </Select>
              </Field>
              <Field label="Título del documento">
                <Input
                  value={ticket.title}
                  onChange={(e) => setTicket({ ...ticket, title: e.target.value })}
                  placeholder="FACTURA"
                />
              </Field>
              <Field label="Nota al inicio (todas las facturas)">
                <Input
                  value={ticket.headerLine}
                  onChange={(e) => setTicket({ ...ticket, headerLine: e.target.value })}
                  placeholder="Ej: Sucursal Centro"
                />
              </Field>
              <Field label="Nota solo para facturas a crédito">
                <Input
                  value={ticket.creditNote}
                  onChange={(e) => setTicket({ ...ticket, creditNote: e.target.value })}
                  placeholder="Ej: Esta factura vence según los términos acordados"
                />
              </Field>
              <Field label="Pie del ticket">
                <Input
                  value={ticket.footerLine}
                  onChange={(e) => setTicket({ ...ticket, footerLine: e.target.value })}
                  placeholder="Ej: Exija su factura, gracias por su compra..."
                />
              </Field>
              <div className="space-y-3 border-t border-pf-border pt-3">
                <p className="text-xs font-semibold text-pf-text-secondary">Datos que se imprimen</p>
                <Toggle
                  checked={ticket.showSarFormat}
                  onChange={(v) => setTicket({ ...ticket, showSarFormat: v })}
                  label="Formato SAR (CAI, rango autorizado, fecha límite y datos del exonerado)"
                />
                <Toggle
                  checked={ticket.showPeople}
                  onChange={(v) => setTicket({ ...ticket, showPeople: v })}
                  label="Cliente, cajero y vendedor"
                />
                <Toggle
                  checked={ticket.showTermsTimeStatus}
                  onChange={(v) => setTicket({ ...ticket, showTermsTimeStatus: v })}
                  label="Términos, hora y estado"
                />
                <Toggle
                  checked={ticket.showDiscounts}
                  onChange={(v) => setTicket({ ...ticket, showDiscounts: v })}
                  label="Descuentos y rebajas (y cuánto ahorró el cliente)"
                />
                <Toggle
                  checked={ticket.showProductCode}
                  onChange={(v) => setTicket({ ...ticket, showProductCode: v })}
                  label="Código del producto"
                />
                <Toggle
                  checked={ticket.showAmountInWords}
                  onChange={(v) => setTicket({ ...ticket, showAmountInWords: v })}
                  label="Total en letras"
                />
                <Toggle
                  checked={ticket.showTaxBreakdown}
                  onChange={(v) => setTicket({ ...ticket, showTaxBreakdown: v })}
                  label="Importe exento, exonerado, gravado e ISV (15% y 18%)"
                />
              </div>
            </Card>

            <Card className="space-y-4 p-4 md:p-5">
              <h2 className="text-base font-semibold text-pf-text">Comprobante (carta / media carta / PDF)</h2>
              <p className="text-xs text-pf-text-tertiary">Configuración del documento impreso y descargado en PDF.</p>
              <Field label="Formato de papel predeterminado">
                <Select
                  value={comprobante.paperFormat}
                  onChange={(e) =>
                    setComprobante({
                      ...comprobante,
                      paperFormat:
                        e.target.value === "half_letter" || e.target.value === "preprinted"
                          ? e.target.value
                          : "letter",
                    })
                  }
                >
                  <option value="letter">Carta completa (8.5 × 11 pulgadas)</option>
                  <option value="half_letter">Media carta compacta (8.5 × 5.5 pulgadas)</option>
                  <option value="preprinted">Formulario preimpreso (solo datos dinámicos)</option>
                </Select>
              </Field>
              <Field label="Título del comprobante">
                <Input
                  value={comprobante.title}
                  onChange={(e) => setComprobante({ ...comprobante, title: e.target.value })}
                  placeholder="Ej: Comprobante de venta"
                />
              </Field>
              <Toggle
                checked={comprobante.showSku}
                onChange={(v) => setComprobante({ ...comprobante, showSku: v })}
                label="Mostrar SKU en el comprobante"
              />
            </Card>

            <Card className="space-y-4 p-4 md:p-5">
              <h2 className="text-base font-semibold text-pf-text">PreVenta / cocina</h2>
              <p className="text-xs text-pf-text-tertiary">
                Al guardar cotización o PreVenta, puede abrirse una ventana de impresión con los productos marcados para cocina.
              </p>
              <Toggle
                checked={kitchenPrintEnabled}
                onChange={setKitchenPrintEnabled}
                label="Imprimir orden de cocina al guardar"
              />
              <Field label="Nombre impresora (referencia / notas)">
                <Input
                  value={kitchenPrinterName}
                  onChange={(e) => setKitchenPrinterName(e.target.value)}
                  placeholder="Opcional; en web se usa ventana de impresión del navegador"
                />
              </Field>
            </Card>

            <Card className="space-y-4 p-4 md:p-5">
              <h2 className="text-base font-semibold text-pf-text">Facturación SAR (Honduras)</h2>
              <p className="text-xs text-pf-text-tertiary">
                Numeración automática al crear ventas. El API valida el tope del rango si está configurado.
              </p>
              <Toggle checked={sarAutoNumber} onChange={setSarAutoNumber} label="Numeración automática SAR" />
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Serie">
                  <Input value={sarSeries} onChange={(e) => setSarSeries(e.target.value)} placeholder="Ej: A" />
                </Field>
                <Field label="Siguiente número">
                  <Input value={sarNextNum} onChange={(e) => {
                    setSarNextNum(e.target.value);
                    setSarNextNumEdited(true);
                  }} inputMode="numeric" />
                </Field>
                <Field label="Fin de rango (tope)">
                  <Input value={sarRangeEnd} onChange={(e) => setSarRangeEnd(e.target.value)} inputMode="numeric" />
                </Field>
              </div>
              <Field label="Válido hasta (autorización SAR)">
                <Input type="date" value={sarRangeValidUntil} onChange={(e) => setSarRangeValidUntil(e.target.value)} />
                <p className="mt-1 text-[11px] text-pf-text-tertiary">
                  El sistema bloquea facturas posteriores a esta fecha.
                </p>
              </Field>
              <Field label="Texto pie SAR / CAI">
                <Input value={sarFooter} onChange={(e) => setSarFooter(e.target.value)} placeholder="Texto legal en factura" />
              </Field>
              <p className="text-sm font-semibold text-pf-text">Datos que aparecen en el ticket</p>
              <p className="text-xs text-pf-text-tertiary">Ingresa los datos de la autorización vigente de esta empresa.</p>
              <Field label="CAI"><Input value={sarCai} onChange={(e) => setSarCai(e.target.value)} /></Field>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Número inicial autorizado"><Input value={sarRangeStartLabel} onChange={(e) => setSarRangeStartLabel(e.target.value)} /></Field>
                <Field label="Número final autorizado"><Input value={sarRangeEndLabel} onChange={(e) => setSarRangeEndLabel(e.target.value)} /></Field>
              </div>
              <Field label="Datos del adquirente exonerado (una etiqueta por línea)">
                <Textarea value={exemptBuyerLabels} onChange={(e) => setExemptBuyerLabels(e.target.value)} rows={3} />
              </Field>
            </Card>

          </>
        )}

        {/* ─── Nube / Offline ─── */}
        {tab === "sync" && (
          <>
            <Card className="space-y-4 p-4 md:p-5">
              <div>
                <p className="text-sm font-semibold text-pf-text">Conexión de este navegador</p>
                <p className="mt-0.5 text-xs text-pf-text-tertiary">
                  Cambiar de servidor cierra la sesión. Para operar sin internet se necesita una API local ya configurada.
                </p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => saveConnectionMode("cloud")}
                  className={`rounded-xl border p-4 text-left transition ${
                    connectionMode === "cloud" ? "border-pf-primary bg-pf-primary-soft/40" : "border-pf-border-soft bg-pf-surface-elevated"
                  }`}
                >
                  <Cloud className="mb-2 h-5 w-5 text-pf-info" strokeWidth={2} aria-hidden />
                  <p className="text-sm font-semibold text-pf-text">Nube</p>
                  <p className="text-xs text-pf-muted">Para celular, varias cajas y acceso remoto.</p>
                </button>
                <button
                  type="button"
                  onClick={() => saveConnectionMode("local")}
                  className={`rounded-xl border p-4 text-left transition ${
                    connectionMode === "local" ? "border-pf-primary bg-pf-primary-soft/40" : "border-pf-border-soft bg-pf-surface-elevated"
                  }`}
                >
                  <CloudOff className="mb-2 h-5 w-5 text-pf-warning" strokeWidth={2} aria-hidden />
                  <p className="text-sm font-semibold text-pf-text">Local offline</p>
                  <p className="text-xs text-pf-muted">Para Windows con API local y SQLite cuando no hay internet.</p>
                </button>
              </div>
              <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
                <Field label="URL API cloud (opcional)">
                  <Input
                    value={cloudApiBase}
                    onChange={(e) => setCloudApiBaseState(e.target.value)}
                    placeholder="https://api.tu-dominio.com"
                  />
                </Field>
                <Button type="button" variant="secondary" onClick={saveCloudBase}>
                  Guardar URL
                </Button>
              </div>
            </Card>

            <Card className="space-y-4 p-4 md:p-5">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div>
                  <p className="text-sm font-semibold text-pf-text">Sincronización con Supabase</p>
                  <p className="mt-0.5 text-xs text-pf-text-tertiary">
                    Supabase es la nube administrada. Esta PC guarda cambios offline y los sube cuando vuelve internet.
                  </p>
                </div>
                <Button type="button" variant="secondary" disabled={syncBusy} onClick={() => void loadSyncStatus()}>
                  <RefreshCw className="h-4 w-4" strokeWidth={2} aria-hidden />
                  Actualizar
                </Button>
              </div>
              <div className="grid gap-2 sm:grid-cols-4">
                <div className="rounded-xl border border-pf-border-soft bg-pf-surface-soft p-3">
                  <p className="text-[11px] font-semibold text-pf-muted">Estado nube</p>
                  <p className={`mt-1 text-sm font-semibold ${syncStatus?.cloudConnected ? "text-pf-success" : "text-pf-warning"}`}>
                    {syncStatus?.cloudConnected ? "Conectada" : syncStatus?.cloudConfigured ? "Configurada con error" : "No configurada"}
                  </p>
                </div>
                <div className="rounded-xl border border-pf-border-soft bg-pf-surface-soft p-3">
                  <p className="text-[11px] font-semibold text-pf-muted">Pendientes</p>
                  <p className="mt-1 text-sm font-semibold text-pf-text">{syncStatus?.pendingEvents ?? 0}</p>
                </div>
                <div className="rounded-xl border border-pf-border-soft bg-pf-surface-soft p-3">
                  <p className="text-[11px] font-semibold text-pf-muted">Revision</p>
                  <p className="mt-1 text-sm font-semibold text-pf-text">{syncStatus?.reviewEvents ?? 0}</p>
                </div>
                <div className="rounded-xl border border-pf-border-soft bg-pf-surface-soft p-3">
                  <p className="text-[11px] font-semibold text-pf-muted">Errores</p>
                  <p className="mt-1 text-sm font-semibold text-pf-danger">{syncStatus?.failedEvents ?? 0}</p>
                </div>
              </div>
              <p className="text-xs text-pf-muted">
                {syncStatus?.cloudMessage ?? "Configure SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY en la API local."}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="secondary" disabled={syncBusy} onClick={() => void runSyncAction("test")}>
                  Probar Supabase
                </Button>
                <Button type="button" disabled={syncBusy} onClick={() => void runSyncAction("push")}>
                  <UploadCloud className="h-4 w-4" strokeWidth={2} aria-hidden />
                  Subir pendientes
                </Button>
                <Button type="button" variant="secondary" disabled={syncBusy} onClick={() => void runSyncAction("pull")}>
                  Bajar cambios
                </Button>
              </div>
              {syncStatus?.lastBatch ? (
                <p className="text-xs text-pf-text-tertiary">
                  Ultimo lote: {syncStatus.lastBatch.direction} / {syncStatus.lastBatch.status}
                  {syncStatus.lastBatch.error ? ` / ${syncStatus.lastBatch.error}` : ""}
                </p>
              ) : null}
              {syncMsg ? <p className="rounded-lg border border-pf-border-soft bg-pf-surface-soft px-3 py-2 text-xs font-semibold text-pf-text">{syncMsg}</p> : null}
            </Card>
          </>
        )}

        {tab === "respaldo" && (
          <>
            <Card className="space-y-4 p-4 md:p-5">
              <div>
                <h2 className="text-base font-semibold text-pf-text">Copia de seguridad</h2>
                <p className="mt-0.5 text-xs text-pf-text-tertiary">
                  Descarga un archivo comprimido (.json.gz) con todos los datos de tu organización. También puedes restaurar respaldos .json de versiones anteriores.
                </p>
              </div>
              <Button
                type="button"
                variant="secondary"
                className="min-h-[48px] w-full shadow-md sm:w-auto sm:min-h-11"
                onClick={() => void downloadBackup()}
                disabled={backupBusy}
              >
                <Download className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                {backupBusy ? "Descargando…" : "Descargar respaldo"}
              </Button>
              <div className="border-t border-pf-border/60 pt-4">
                <p className="text-sm font-semibold text-pf-text">Importar datos maestros (merge)</p>
                <p className="mt-0.5 text-xs text-pf-text-tertiary">
                  Fusiona productos, clientes, proveedores, ubicaciones y libros de gastos desde un JSON exportado. No elimina ventas.
                </p>
                <Input
                  type="file"
                  accept="application/json,application/gzip,.json,.gz"
                  className="mt-2 text-sm"
                  disabled={importBusy}
                  onChange={(e) => void mergeBackupMaster(e.target.files?.[0] ?? null)}
                />
              </div>
              <div className="border-t border-pf-danger-soft/80 bg-pf-danger-soft/40 pt-4">
                <p className="text-sm font-semibold text-pf-danger">Restauración total (peligro)</p>
                <p className="mt-0.5 text-xs text-pf-danger/80">
                  Usa una copia de seguridad reciente de esta misma empresa. La restauración reemplaza también sus usuarios.
                </p>
                <Input
                  type="file"
                  accept="application/json,application/gzip,.json,.gz"
                  className="mt-2 text-sm"
                  disabled={importBusy}
                  onChange={(e) => {
                    void openRestoreBackup(e.target.files?.[0] ?? null);
                    e.target.value = "";
                  }}
                />
                <p className="mt-1 text-xs text-pf-danger/80">Al elegir el archivo verá su contenido antes de confirmar.</p>
              </div>
              <RestoreBackupDialog
                open={restoreOpen}
                preview={restorePreview}
                currentOrg={restoreOrg}
                busy={importBusy}
                message={restoreMsg}
                onDownloadCurrent={downloadBackup}
                onConfirm={(typed) => void confirmRestoreBackup(typed)}
                onClose={() => {
                  setRestoreOpen(false);
                  setRestorePayload(null);
                }}
              />
            </Card>

            <Card className="space-y-4 p-4 md:p-5">
              <div>
                <h2 className="text-base font-semibold text-pf-text">Importar desde Excel</h2>
                <p className="mt-0.5 text-xs text-pf-text-tertiary">
                  Suba el Excel como lo tenga (de otro sistema, con títulos arriba): se reconocen las columnas y se muestra una vista previa antes de guardar.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <ExcelImportButton kind="products" label="Productos" />
                <ExcelImportButton kind="customers" label="Clientes" />
                <ExcelImportButton kind="suppliers" label="Proveedores" />
              </div>
              {importMsg ? (
                <p className="rounded-lg border border-pf-border bg-pf-surface-soft px-3 py-2 text-xs font-medium text-pf-text">{importMsg}</p>
              ) : null}
            </Card>
          </>
        )}

      </fieldset>

      {needsSave && (
        <div className="space-y-2 border-t border-pf-border pt-4">
        {err && (
          <p role="alert" className="rounded-lg bg-pf-danger-soft/40 px-3 py-2 text-sm font-medium text-pf-danger">{err}</p>
        )}
        {ok && (
          <p role="status" className="rounded-lg bg-pf-success-soft/40 px-3 py-2 text-sm font-medium text-pf-success">{ok}</p>
        )}

        <Button type="button" className="min-h-11 w-full sm:w-auto" onClick={save} disabled={busy || settingsState !== "ready"}>
          <Save className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
          {busy ? "Guardando…" : tab === "ticket" ? "Guardar facturación" : "Guardar ajustes de ventas"}
        </Button>
        </div>
      )}
    </div>
  );
}
