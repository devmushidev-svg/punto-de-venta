import { ChevronDown, ChevronUp, Cloud, CloudOff, Download, Eye, EyeOff, RefreshCw, Save, UploadCloud } from "lucide-react";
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
import { Button, Card, Field, Input, Select, Textarea } from "../components/ui";
import type { PfThemeId } from "../theme/pfTheme";
import { usePfTheme } from "../theme/ThemeProvider";
import {
  DEFAULT_POS_BEHAVIOR,
  parsePosBehavior,
  type PosBehavior,
} from "../lib/posBehavior";
import { SALE_TERMS_OPTIONS } from "../lib/saleTerms";

const SETTINGS_SECTIONS = [
  { id: "apariencia", label: "Apariencia" },
  { id: "ventas", label: "Ventas" },
  { id: "ticket", label: "Facturación" },
  { id: "sync", label: "Conexión" },
  { id: "respaldo", label: "Respaldo" },
  { id: "avanzado", label: "Avanzado" },
] as const;

type TicketSettings = {
  headerLine: string;
  footerLine: string;
  showTaxBreakdown: boolean;
};

type ComprobanteSettings = {
  title: string;
  showSku: boolean;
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

const DEFAULT_TICKET: TicketSettings = { headerLine: "", footerLine: "Gracias por su compra", showTaxBreakdown: true };
const DEFAULT_COMPROBANTE: ComprobanteSettings = { title: "Comprobante de venta", showSku: true };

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

  const [ticket, setTicket] = useState<TicketSettings>({ ...DEFAULT_TICKET });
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

  const [generalJson, setGeneralJson] = useState("{}");
  const [salesWorkflow, setSalesWorkflow] = useState<SalesWorkflow>("mixed");
  const [posBehavior, setPosBehavior] = useState<PosBehavior>({ ...DEFAULT_POS_BEHAVIOR });
  const [showRawInvoice, setShowRawInvoice] = useState(false);
  const [connectionMode, setConnectionModeState] = useState<ConnectionMode>(() => getConnectionMode());
  const [cloudApiBase, setCloudApiBaseState] = useState(() => getCloudApiBase());
  const [syncStatus, setSyncStatus] = useState<SyncStatus | null>(null);
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncMsg, setSyncMsg] = useState("");

  const [busy, setBusy] = useState(false);
  const [backupBusy, setBackupBusy] = useState(false);
  const [importBusy, setImportBusy] = useState(false);
  const [importMsg, setImportMsg] = useState("");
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
      setGeneralJson(JSON.stringify(gen, null, 2));
      setTicket({
          headerLine: data.invoice?.ticket?.headerLine ?? DEFAULT_TICKET.headerLine,
          footerLine: data.invoice?.ticket?.footerLine ?? DEFAULT_TICKET.footerLine,
          showTaxBreakdown: data.invoice?.ticket?.showTaxBreakdown ?? DEFAULT_TICKET.showTaxBreakdown,
      });
      setComprobante({
          title: data.invoice?.comprobante?.title ?? DEFAULT_COMPROBANTE.title,
          showSku: data.invoice?.comprobante?.showSku ?? DEFAULT_COMPROBANTE.showSku,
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
    let general: Record<string, unknown> | undefined;
    if (tab === "ventas") general = { salesWorkflow, posBehavior };
    if (tab === "avanzado") {
      try {
        const value: unknown = JSON.parse(generalJson);
        if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error();
        general = value as Record<string, unknown>;
      } catch {
        setErr("Escribe un objeto JSON válido antes de guardar.");
        return;
      }
    }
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
        setGeneralJson(JSON.stringify(saved.general, null, 2));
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

  async function uploadExcelImport(kind: "products" | "customers" | "suppliers", file: File | null) {
    if (!token || !admin || !file) return;
    setImportMsg("");
    setImportBusy(true);
    try {
      const fd = new FormData();
      fd.set("type", kind);
      fd.set("file", file);
      const j = await apiFetch<{ imported?: number; errors?: string[] }>("/api/import/excel", {
        method: "POST",
        token,
        body: fd,
      });
      const errs = j.errors?.length ? ` · Avisos: ${j.errors.slice(0, 5).join("; ")}` : "";
      setImportMsg(`Importados: ${j.imported ?? 0}${errs}`);
    } catch (e) {
      setImportMsg(e instanceof Error ? e.message : "Error");
    } finally {
      setImportBusy(false);
    }
  }

  async function replaceBackupFull(file: File | null) {
    if (!token || !admin || !file) return;
    setImportMsg("");
    let orgName = "";
    try {
      const o = await apiFetch<{ name: string }>("/api/organizations/current", { token });
      orgName = o.name;
    } catch {
      setImportMsg("No se pudo leer la empresa actual.");
      return;
    }
    const typed = window.prompt(
      `REEMPLAZO TOTAL: se borrarán ventas, caja, usuarios (se restauran desde el JSON) y todo lo demás.\n` +
        `Descargue un respaldo reciente antes de continuar.\n\n` +
        `Tipee el nombre exacto de la empresa:\n«${orgName}»`
    );
    if (typed == null) return;
    if (typed.trim() !== orgName) {
      setImportMsg("El nombre no coincide. Operación cancelada.");
      return;
    }
    if (
      !window.confirm(
        "Última confirmación: el archivo debe ser un respaldo de ESTA misma organización (mismo organization.id). ¿Continuar?"
      )
    ) {
      return;
    }
    setImportBusy(true);
    try {
      const payload = JSON.parse(await file.text()) as unknown;
      await apiFetch("/api/backup/import", {
        method: "POST",
        body: JSON.stringify({
          payload,
          confirm: "REPLACE_FULL",
          typedOrgName: typed.trim(),
          ackExport: true,
        }),
        token,
      });
      setImportMsg("Restauración completa. Debe iniciar sesión de nuevo.");
      window.setTimeout(() => {
        logout();
        window.location.href = "/login";
      }, 1500);
    } catch (e) {
      setImportMsg(e instanceof Error ? e.message : "Error");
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
      const text = await file.text();
      const payload = JSON.parse(text) as unknown;
      const r = await apiFetch<{ ok: boolean; products?: number; customers?: number }>("/api/backup/import", {
        method: "POST",
        body: JSON.stringify({ payload, confirm: "MERGE_MASTER" }),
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

  async function downloadBackup() {
    if (!token || !admin) return;
    setBackupBusy(true);
    setErr("");
    try {
      const blob = await apiDownload("/api/backup/export", token);
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `multipos-backup-${Date.now()}.json`;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Error al descargar");
    } finally {
      setBackupBusy(false);
    }
  }

  async function downloadImportTemplate(kind: "products" | "customers" | "suppliers") {
    if (!token || !admin) return;
    setErr("");
    try {
      const blob = await apiDownload(`/api/import/template?type=${kind}`, token);
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `plantilla-${kind}.xlsx`;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Error al descargar plantilla");
    }
  }

  if (!admin) return <Navigate to="/" replace />;

  const needsSave = tab === "ventas" || tab === "ticket" || tab === "avanzado";

  return (
    <div className="mx-auto max-w-5xl space-y-5 pf-safe-page">
      <header className="flex flex-wrap items-end justify-between gap-x-5 gap-y-2">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-pf-text">Configuración</h1>
          <p className="mt-1 text-sm text-pf-text-secondary">Ajustes de la empresa y de este navegador.</p>
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm font-medium text-pf-primary-hover">
          <Link to="/empresa" className="underline-offset-4 hover:underline">Datos de empresa</Link>
          <Link to="/usuarios" className="underline-offset-4 hover:underline">Usuarios y permisos</Link>
          <Link to="/ayuda" className="underline-offset-4 hover:underline">Ayuda</Link>
        </div>
      </header>

      <nav className="grid grid-cols-2 gap-1 border-b border-pf-border pb-2 sm:flex sm:flex-wrap" aria-label="Secciones de configuración">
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
            className={`min-h-11 touch-manipulation rounded-lg px-3 text-sm font-semibold ${
              tab === id ? "pf-settings-tab-active" : "pf-settings-tab-idle"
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
                { id: "default" as PfThemeId, label: "Cobre", desc: "Cálido y acogedor", color: "bg-[#f4a574]" },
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
                    <p className="text-sm font-bold text-pf-text">{t.label}</p>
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
                  label="Permitir vender aunque exceda la existencia (el inventario puede quedar negativo)"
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
                  <p className="text-sm font-bold text-pf-text">Tipos de venta permitidos</p>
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
                  <p className="text-sm font-bold text-pf-text">Reglas de ventas</p>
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
                    label="Pedir contraseña de administrador para editar o cancelar facturas"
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
              </div>
            </div>
          </Card>
        )}

        {/* ─── Factura y Ticket ─── */}
        {tab === "ticket" && (
          <>
            <Card className="space-y-4 p-4 md:p-5">
              <h2 className="text-base font-semibold text-pf-text">Ticket térmico</h2>
              <p className="text-xs text-pf-text-tertiary">Texto que aparece en la impresión del ticket de venta.</p>
              <Field label="Encabezado del ticket">
                <Input
                  value={ticket.headerLine}
                  onChange={(e) => setTicket({ ...ticket, headerLine: e.target.value })}
                  placeholder="Ej: Sucursal Centro"
                />
              </Field>
              <Field label="Pie del ticket">
                <Input
                  value={ticket.footerLine}
                  onChange={(e) => setTicket({ ...ticket, footerLine: e.target.value })}
                  placeholder="Ej: Gracias por su compra"
                />
              </Field>
              <Toggle
                checked={ticket.showTaxBreakdown}
                onChange={(v) => setTicket({ ...ticket, showTaxBreakdown: v })}
                label="Mostrar desglose de impuestos"
              />
            </Card>

            <Card className="space-y-4 p-4 md:p-5">
              <h2 className="text-base font-semibold text-pf-text">Comprobante (carta / PDF)</h2>
              <p className="text-xs text-pf-text-tertiary">Configuración del documento impreso en formato carta.</p>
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

            <button
              type="button"
              onClick={() => setShowRawInvoice(!showRawInvoice)}
              className="flex items-center gap-1.5 text-xs font-medium text-pf-muted hover:text-pf-text-tertiary transition touch-manipulation"
            >
              {showRawInvoice ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              {showRawInvoice ? "Ocultar JSON" : "Ver JSON generado"}
              {showRawInvoice ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
            </button>
            {showRawInvoice && (
              <Card className="p-4">
                <pre className="overflow-x-auto rounded-lg bg-pf-surface-muted/60 p-3 text-xs font-mono text-pf-text-tertiary">
                  {JSON.stringify(
                    {
                      ticket,
                      comprobante,
                      kitchen: { kitchenPrintEnabled, kitchenPrinterName },
                      sar: {
                        autoNumber: sarAutoNumber,
                        series: sarSeries,
                        nextNum: sarNextNum,
                        rangeEnd: sarRangeEnd,
                        rangeValidUntil: sarRangeValidUntil,
                        footerSar: sarFooter,
                        cai: sarCai,
                        rangeStartLabel: sarRangeStartLabel,
                        rangeEndLabel: sarRangeEndLabel,
                        exemptBuyerLabels: exemptBuyerLabels.split("\n").filter(Boolean),
                      },
                    },
                    null,
                    2
                  )}
                </pre>
              </Card>
            )}
          </>
        )}

        {/* ─── Nube / Offline ─── */}
        {tab === "sync" && (
          <>
            <Card className="space-y-4 p-4 md:p-5">
              <div>
                <p className="text-sm font-bold text-pf-text">Conexión de este navegador</p>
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
                  <p className="text-sm font-bold text-pf-text">Nube</p>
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
                  <p className="text-sm font-bold text-pf-text">Local offline</p>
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
                  <p className="text-sm font-bold text-pf-text">Sincronización con Supabase</p>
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
                  <p className="text-[11px] font-bold uppercase text-pf-muted">Estado nube</p>
                  <p className={`mt-1 text-sm font-bold ${syncStatus?.cloudConnected ? "text-pf-success" : "text-pf-warning"}`}>
                    {syncStatus?.cloudConnected ? "Conectada" : syncStatus?.cloudConfigured ? "Configurada con error" : "No configurada"}
                  </p>
                </div>
                <div className="rounded-xl border border-pf-border-soft bg-pf-surface-soft p-3">
                  <p className="text-[11px] font-bold uppercase text-pf-muted">Pendientes</p>
                  <p className="mt-1 text-sm font-bold text-pf-text">{syncStatus?.pendingEvents ?? 0}</p>
                </div>
                <div className="rounded-xl border border-pf-border-soft bg-pf-surface-soft p-3">
                  <p className="text-[11px] font-bold uppercase text-pf-muted">Revision</p>
                  <p className="mt-1 text-sm font-bold text-pf-text">{syncStatus?.reviewEvents ?? 0}</p>
                </div>
                <div className="rounded-xl border border-pf-border-soft bg-pf-surface-soft p-3">
                  <p className="text-[11px] font-bold uppercase text-pf-muted">Errores</p>
                  <p className="mt-1 text-sm font-bold text-pf-danger">{syncStatus?.failedEvents ?? 0}</p>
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

        {/* ─── Avanzado ─── */}
        {tab === "avanzado" && (
            <Card className="space-y-4 p-4 md:p-5">
              <div>
                <h2 className="text-base font-semibold text-pf-text">Configuración general (JSON)</h2>
                <p className="mt-0.5 text-xs text-pf-text-tertiary">
                  Edita los ajustes de la empresa como un objeto JSON. Los campos omitidos conservan su valor.
                </p>
              </div>
              <Textarea
                aria-label="Configuración general en JSON"
                className="font-mono text-xs min-h-[240px]"
                value={generalJson}
                onChange={(e) => setGeneralJson(e.target.value)}
                spellCheck={false}
              />
            </Card>
        )}

        {tab === "respaldo" && (
          <>
            <Card className="space-y-4 p-4 md:p-5">
              <div>
                <h2 className="text-base font-semibold text-pf-text">Copia de seguridad</h2>
                <p className="mt-0.5 text-xs text-pf-text-tertiary">
                  Descarga un archivo JSON con todos los datos de tu organización.
                </p>
              </div>
              <Button
                type="button"
                variant="secondary"
                className="min-h-[48px] w-full shadow-md sm:w-auto sm:min-h-11"
                onClick={downloadBackup}
                disabled={backupBusy}
              >
                <Download className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                {backupBusy ? "Descargando…" : "Descargar respaldo JSON"}
              </Button>
              <div className="border-t border-pf-border/60 pt-4">
                <p className="text-sm font-bold text-pf-text">Importar datos maestros (merge)</p>
                <p className="mt-0.5 text-xs text-pf-text-tertiary">
                  Fusiona productos, clientes, proveedores, ubicaciones y libros de gastos desde un JSON exportado. No elimina ventas.
                </p>
                <Input
                  type="file"
                  accept="application/json,.json"
                  className="mt-2 text-sm"
                  disabled={importBusy}
                  onChange={(e) => void mergeBackupMaster(e.target.files?.[0] ?? null)}
                />
              </div>
              <div className="border-t border-pf-danger-soft/80 bg-pf-danger-soft/40 pt-4">
                <p className="text-sm font-bold text-pf-danger">Restauración total (peligro)</p>
                <p className="mt-0.5 text-xs text-pf-danger/80">
                  Solo si descargó un JSON de respaldo <strong>nuevo</strong> (incluye <code className="text-[11px]">passwordHash</code> en
                  usuarios). El archivo debe ser de <strong>esta misma</strong> organización.
                </p>
                <Input
                  type="file"
                  accept="application/json,.json"
                  className="mt-2 text-sm"
                  disabled={importBusy}
                  onChange={(e) => void replaceBackupFull(e.target.files?.[0] ?? null)}
                />
              </div>
            </Card>

            <Card className="space-y-4 p-4 md:p-5">
              <div>
                <h2 className="text-base font-semibold text-pf-text">Importar Excel</h2>
                <p className="mt-0.5 text-xs text-pf-text-tertiary">
                  Plantillas: productos, clientes o proveedores. Primera fila = encabezados.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  className="min-h-10"
                  disabled={importBusy}
                  onClick={() => void downloadImportTemplate("products")}
                >
                  Plantilla productos
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  className="min-h-10"
                  disabled={importBusy}
                  onClick={() => void downloadImportTemplate("customers")}
                >
                  Plantilla clientes
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  className="min-h-10"
                  disabled={importBusy}
                  onClick={() => void downloadImportTemplate("suppliers")}
                >
                  Plantilla proveedores
                </Button>
              </div>
              <div className="grid gap-2 sm:grid-cols-3">
                <label className="text-xs font-semibold text-pf-text-tertiary">
                  Productos (.xlsx)
                  <Input
                    type="file"
                    accept=".xlsx"
                    className="mt-1"
                    disabled={importBusy}
                    onChange={(e) => void uploadExcelImport("products", e.target.files?.[0] ?? null)}
                  />
                </label>
                <label className="text-xs font-semibold text-pf-text-tertiary">
                  Clientes (.xlsx)
                  <Input
                    type="file"
                    accept=".xlsx"
                    className="mt-1"
                    disabled={importBusy}
                    onChange={(e) => void uploadExcelImport("customers", e.target.files?.[0] ?? null)}
                  />
                </label>
                <label className="text-xs font-semibold text-pf-text-tertiary">
                  Proveedores (.xlsx)
                  <Input
                    type="file"
                    accept=".xlsx"
                    className="mt-1"
                    disabled={importBusy}
                    onChange={(e) => void uploadExcelImport("suppliers", e.target.files?.[0] ?? null)}
                  />
                </label>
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
          {busy ? "Guardando…" : `Guardar ${tab === "ticket" ? "facturación" : tab === "ventas" ? "ajustes de ventas" : "JSON"}`}
        </Button>
        </div>
      )}
    </div>
  );
}
