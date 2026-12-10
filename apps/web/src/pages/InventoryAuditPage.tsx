import {
  ArrowLeft,
  Barcode,
  Check,
  CheckCircle2,
  ClipboardCheck,
  ClipboardList,
  History,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiFetch } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Button, Card, Field, Input, Modal, Select } from "../components/ui";
import { formatMoney } from "../lib/format";
import type { Product, StockAdjustmentRow } from "../types";

type DraftLine = { productId: string; product: Product; qtyDelta: string };

type AuditSummary = {
  totalLines: number;
  countedLines: number;
  uncountedLines: number;
  exactLines: number;
  missingCount: number;
  surplusCount: number;
  missingUnits: number;
  surplusUnits: number;
  missingValue: number;
  surplusValue: number;
  netDiffValue: number;
};

type AuditListItem = {
  id: string;
  auditNumber: string | null;
  title: string;
  categoryFilter: string | null;
  status: string;
  notes: string | null;
  adjustmentId: string | null;
  createdAt: string;
  finalizedAt: string | null;
  user: { id: string; displayName: string; username: string };
  summary: AuditSummary;
};

type AuditLine = {
  id: string;
  productId: string;
  systemStock: number;
  countedStock: number | null;
  unitCost: number;
  notes: string | null;
  product: {
    id: string;
    sku: string;
    barcode: string | null;
    name: string;
    category: string | null;
    location: string | null;
    unit: string;
    stock: number;
    cost: number;
    price: number;
  };
};

type AuditDetail = AuditListItem & {
  lines: AuditLine[];
};

type LineFilter = "all" | "uncounted" | "missing" | "surplus" | "exact";

const REASONS = [
  { value: "Conteo físico", label: "Conteo físico" },
  { value: "Merma / rotura", label: "Merma / rotura" },
  { value: "Daño", label: "Daño en almacén" },
  { value: "Corrección de datos", label: "Corrección de datos" },
  { value: "Otro (ver notas)", label: "Otro (detallar en notas)" },
] as const;

function escHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function openCountSheetPrint(audit: AuditDetail, orgName: string, sym: string) {
  const rows = audit.lines
    .map((l, idx) => {
      const diff = l.countedStock === null ? null : Math.round((l.countedStock - l.systemStock) * 100) / 100;
      return `<tr>
        <td>${idx + 1}</td>
        <td class="mono">${escHtml(l.product.sku)}</td>
        <td>${escHtml(l.product.name)}${l.product.location ? `<div class="sub">Ubic.: ${escHtml(l.product.location)}</div>` : ""}</td>
        <td>${escHtml(l.product.category ?? "—")}</td>
        <td class="r">${l.systemStock}</td>
        <td class="r">${l.countedStock === null ? "________" : l.countedStock}</td>
        <td class="r">${diff === null ? "________" : diff > 0 ? `+${diff}` : diff}</td>
      </tr>`;
    })
    .join("");
  const html = `<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8"/>
<title>Hoja de conteo ${escHtml(audit.auditNumber ?? audit.title)}</title>
<style>
  @page { size: letter; margin: 12mm; }
  body { font-family: system-ui, Segoe UI, sans-serif; color: #1c1917; font-size: 11px; margin: 0; }
  h1 { font-size: 16px; margin: 0 0 4px; }
  .meta { color: #57534e; font-size: 11px; margin-bottom: 12px; }
  table { border-collapse: collapse; width: 100%; }
  th, td { border: 1px solid #d6d3d1; padding: 5px 6px; text-align: left; }
  th { background: #f5f5f4; font-size: 10px; text-transform: uppercase; }
  .r { text-align: right; font-variant-numeric: tabular-nums; }
  .mono { font-family: ui-monospace, monospace; font-size: 10px; }
  .sub { font-size: 9px; color: #78716c; }
  .foot { margin-top: 22px; display: flex; gap: 32px; }
  .sig { flex: 1; border-top: 1px solid #444; padding-top: 4px; font-size: 10px; text-align: center; }
</style></head><body>
  <h1>Hoja de conteo físico — ${escHtml(audit.auditNumber ?? "")} ${escHtml(audit.title)}</h1>
  <div class="meta">${escHtml(orgName)} · Generado: ${escHtml(new Date().toLocaleString("es-HN"))} · Productos: ${audit.lines.length}${audit.categoryFilter ? ` · Categoría: ${escHtml(audit.categoryFilter)}` : ""} · Costo ref. (${escHtml(sym)})</div>
  <table>
    <thead><tr><th>#</th><th>SKU</th><th>Producto</th><th>Categoría</th><th class="r">Sistema</th><th class="r">Conteo físico</th><th class="r">Diferencia</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>
  <div class="foot">
    <div class="sig">Realizado por</div>
    <div class="sig">Supervisado / Aprobado por</div>
  </div>
  <script>addEventListener("load", () => setTimeout(() => window.print(), 180));</script>
</body></html>`;
  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  window.open(url, "_blank", "noopener,noreferrer");
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function InventoryAuditPage() {
  const { token, user, organization } = useAuth();
  const sym = organization?.currencySymbol ?? "L";
  const [section, setSection] = useState<"audits" | "adjustments">("audits");

  // ── Estado: Auditorías físicas ──
  const [audits, setAudits] = useState<AuditListItem[]>([]);
  const [auditsLoading, setAuditsLoading] = useState(true);
  const [activeAudit, setActiveAudit] = useState<AuditDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [newAuditOpen, setNewAuditOpen] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newCategory, setNewCategory] = useState("");
  const [newNotes, setNewNotes] = useState("");
  const [categories, setCategories] = useState<string[]>([]);
  const [auditBusy, setAuditBusy] = useState(false);
  const [auditErr, setAuditErr] = useState("");
  const [auditNotice, setAuditNotice] = useState("");

  // Workspace activo
  const [lineFilter, setLineFilter] = useState<LineFilter>("all");
  const [lineQuery, setLineQuery] = useState("");
  const [scanCode, setScanCode] = useState("");
  const [scanQty, setScanQty] = useState("1");
  const [scanFeedback, setScanFeedback] = useState("");
  const [draftCounts, setDraftCounts] = useState<Record<string, string>>({});
  const [savingLineId, setSavingLineId] = useState<string | null>(null);
  const [confirmZeroOpen, setConfirmZeroOpen] = useState(false);
  const [confirmFinalizeOpen, setConfirmFinalizeOpen] = useState(false);
  const [deleteAuditTarget, setDeleteAuditTarget] = useState<AuditListItem | null>(null);
  const scanInputRef = useRef<HTMLInputElement>(null);
  const countInputsRef = useRef<Record<string, HTMLInputElement | null>>({});

  // ── Estado: Ajustes rápidos ──
  const [list, setList] = useState<StockAdjustmentRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [reason, setReason] = useState<string>(REASONS[0].value);
  const [notes, setNotes] = useState("");
  const [search, setSearch] = useState("");
  const [hits, setHits] = useState<Product[]>([]);
  const [hitIdx, setHitIdx] = useState(0);
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const loadAudits = useCallback(async () => {
    if (!token) return;
    setAuditsLoading(true);
    try {
      const data = await apiFetch<AuditListItem[]>("/api/inventory-audits", { token });
      setAudits(data);
    } catch {
      setAudits([]);
    } finally {
      setAuditsLoading(false);
    }
  }, [token]);

  const loadAdjustments = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      const data = await apiFetch<StockAdjustmentRow[]>("/api/stock-adjustments", { token });
      setList(data);
    } catch {
      setList([]);
    } finally {
      setLoading(false);
    }
  }, [token]);

  const loadCategories = useCallback(async () => {
    if (!token) return;
    try {
      const prods = await apiFetch<Product[]>("/api/products", { token });
      const cats = [...new Set(prods.filter((p) => p.active && p.category?.trim()).map((p) => p.category!.trim()))].sort(
        (a, b) => a.localeCompare(b, "es"),
      );
      setCategories(cats);
    } catch {
      setCategories([]);
    }
  }, [token]);

  useEffect(() => {
    void loadAudits();
    void loadAdjustments();
    void loadCategories();
  }, [loadAudits, loadAdjustments, loadCategories]);

  const openAudit = useCallback(
    async (id: string) => {
      if (!token) return;
      setDetailLoading(true);
      setAuditErr("");
      setAuditNotice("");
      setScanFeedback("");
      try {
        const data = await apiFetch<AuditDetail>(`/api/inventory-audits/${id}`, { token });
        setActiveAudit(data);
        const drafts: Record<string, string> = {};
        for (const l of data.lines) {
          drafts[l.id] = l.countedStock === null ? "" : String(l.countedStock);
        }
        setDraftCounts(drafts);
      } catch (e) {
        setAuditErr(e instanceof Error ? e.message : "No se pudo abrir la auditoría.");
      } finally {
        setDetailLoading(false);
      }
    },
    [token],
  );

  async function createAudit() {
    if (!token || auditBusy) return;
    setAuditBusy(true);
    setAuditErr("");
    try {
      const created = await apiFetch<AuditDetail>("/api/inventory-audits", {
        method: "POST",
        token,
        body: JSON.stringify({
          title: newTitle.trim() || undefined,
          categoryFilter: newCategory || undefined,
          notes: newNotes.trim() || undefined,
        }),
      });
      setNewAuditOpen(false);
      setNewTitle("");
      setNewCategory("");
      setNewNotes("");
      setActiveAudit(created);
      const drafts: Record<string, string> = {};
      for (const l of created.lines) drafts[l.id] = "";
      setDraftCounts(drafts);
      setLineFilter("all");
      setLineQuery("");
      setAuditNotice(`Auditoría ${created.auditNumber ?? ""} iniciada con ${created.lines.length} productos.`);
      void loadAudits();
    } catch (e) {
      setAuditErr(e instanceof Error ? e.message : "No se pudo iniciar la auditoría.");
    } finally {
      setAuditBusy(false);
    }
  }

  async function saveLineCount(line: AuditLine, rawValue: string) {
    if (!token || !activeAudit || activeAudit.status !== "EN_PROCESO") return;
    const trimmed = rawValue.trim();
    const nextVal = trimmed === "" ? null : Number(trimmed);
    if (nextVal !== null && (!Number.isFinite(nextVal) || nextVal < 0)) {
      setAuditErr("Ingrese una cantidad válida (0 o mayor).");
      return;
    }
    if (nextVal === line.countedStock) return;
    setSavingLineId(line.id);
    setAuditErr("");
    try {
      const updated = await apiFetch<AuditDetail>(`/api/inventory-audits/${activeAudit.id}/lines`, {
        method: "PATCH",
        token,
        body: JSON.stringify({
          mode: "set",
          lines: [{ lineId: line.id, countedStock: nextVal }],
        }),
      });
      setActiveAudit(updated);
      setDraftCounts((prev) => ({ ...prev, [line.id]: nextVal === null ? "" : String(nextVal) }));
    } catch (e) {
      setAuditErr(e instanceof Error ? e.message : "No se pudo guardar el conteo.");
    } finally {
      setSavingLineId(null);
    }
  }

  async function handleQuickScan() {
    if (!token || !activeAudit || activeAudit.status !== "EN_PROCESO") return;
    const code = scanCode.trim().toLowerCase();
    if (!code) return;
    const qty = Number(scanQty);
    if (!Number.isFinite(qty) || qty <= 0) {
      setScanFeedback("Cantidad a sumar inválida.");
      return;
    }
    const found =
      activeAudit.lines.find(
        (l) =>
          (l.product.barcode && l.product.barcode.trim().toLowerCase() === code) ||
          l.product.sku.trim().toLowerCase() === code,
      ) ?? activeAudit.lines.find((l) => l.product.name.toLowerCase().includes(code));

    if (!found) {
      setScanFeedback(`No se encontró "${scanCode.trim()}" en esta auditoría.`);
      scanInputRef.current?.select();
      return;
    }
    setAuditBusy(true);
    setScanFeedback("");
    try {
      const updated = await apiFetch<AuditDetail>(`/api/inventory-audits/${activeAudit.id}/lines`, {
        method: "PATCH",
        token,
        body: JSON.stringify({
          mode: "increment",
          lines: [{ lineId: found.id, countedStock: qty }],
        }),
      });
      setActiveAudit(updated);
      const updatedLine = updated.lines.find((l) => l.id === found.id);
      if (updatedLine) {
        setDraftCounts((prev) => ({
          ...prev,
          [found.id]: updatedLine.countedStock === null ? "" : String(updatedLine.countedStock),
        }));
      }
      setScanFeedback(
        `+${qty} a ${found.product.name} → contado: ${updatedLine?.countedStock ?? qty} (sistema: ${found.systemStock})`,
      );
      setScanCode("");
      scanInputRef.current?.focus();
    } catch (e) {
      setScanFeedback(e instanceof Error ? e.message : "Error al registrar escaneo.");
    } finally {
      setAuditBusy(false);
    }
  }

  async function zeroUncounted() {
    if (!token || !activeAudit || auditBusy) return;
    setAuditBusy(true);
    setAuditErr("");
    try {
      const r = await apiFetch<{ updatedCount: number; audit: AuditDetail | null }>(
        `/api/inventory-audits/${activeAudit.id}/zero-uncounted`,
        { method: "POST", token },
      );
      if (r.audit) {
        setActiveAudit(r.audit);
        const drafts: Record<string, string> = {};
        for (const l of r.audit.lines) drafts[l.id] = l.countedStock === null ? "" : String(l.countedStock);
        setDraftCounts(drafts);
      }
      setAuditNotice(`Se marcaron ${r.updatedCount} productos sin contar en 0.`);
      setConfirmZeroOpen(false);
    } catch (e) {
      setAuditErr(e instanceof Error ? e.message : "Error al poner en cero.");
    } finally {
      setAuditBusy(false);
    }
  }

  async function finalizeAudit() {
    if (!token || !activeAudit || auditBusy) return;
    setAuditBusy(true);
    setAuditErr("");
    try {
      const r = await apiFetch<{ audit: AuditDetail; adjustedCount: number }>(
        `/api/inventory-audits/${activeAudit.id}/finalize`,
        { method: "POST", token },
      );
      setActiveAudit(r.audit);
      const drafts: Record<string, string> = {};
      for (const l of r.audit.lines) drafts[l.id] = l.countedStock === null ? "" : String(l.countedStock);
      setDraftCounts(drafts);
      setAuditNotice(
        r.adjustedCount > 0
          ? `Auditoría finalizada. Se ajustaron ${r.adjustedCount} productos en el inventario.`
          : "Auditoría finalizada sin diferencias que ajustar.",
      );
      setConfirmFinalizeOpen(false);
      void loadAudits();
      void loadAdjustments();
    } catch (e) {
      setAuditErr(e instanceof Error ? e.message : "No se pudo finalizar la auditoría.");
    } finally {
      setAuditBusy(false);
    }
  }

  async function deleteAudit(target: AuditListItem) {
    if (!token || auditBusy) return;
    setAuditBusy(true);
    try {
      await apiFetch(`/api/inventory-audits/${target.id}`, { method: "DELETE", token });
      setDeleteAuditTarget(null);
      if (activeAudit?.id === target.id) setActiveAudit(null);
      await loadAudits();
    } catch (e) {
      setAuditErr(e instanceof Error ? e.message : "No se pudo eliminar la auditoría.");
    } finally {
      setAuditBusy(false);
    }
  }

  const filteredAuditLines = useMemo(() => {
    if (!activeAudit) return [];
    const q = lineQuery.trim().toLowerCase();
    return activeAudit.lines.filter((l) => {
      if (lineFilter === "uncounted" && l.countedStock !== null) return false;
      if (lineFilter === "missing" && (l.countedStock === null || l.countedStock >= l.systemStock - 1e-6)) return false;
      if (lineFilter === "surplus" && (l.countedStock === null || l.countedStock <= l.systemStock + 1e-6)) return false;
      if (lineFilter === "exact" && (l.countedStock === null || Math.abs(l.countedStock - l.systemStock) > 1e-6)) {
        return false;
      }
      if (!q) return true;
      return (
        l.product.name.toLowerCase().includes(q) ||
        l.product.sku.toLowerCase().includes(q) ||
        (l.product.barcode ?? "").toLowerCase().includes(q) ||
        (l.product.category ?? "").toLowerCase().includes(q) ||
        (l.product.location ?? "").toLowerCase().includes(q)
      );
    });
  }, [activeAudit, lineFilter, lineQuery]);

  // ── Ajustes rápidos ──
  const runSearch = useCallback(async () => {
    if (!token || !search.trim()) {
      setHits([]);
      return;
    }
    const data = await apiFetch<Product[]>(`/api/products?q=${encodeURIComponent(search.trim())}`, { token });
    setHits(data.filter((p) => p.active && p.productType !== "KIT" && p.productType !== "SERVICIO").slice(0, 12));
    setHitIdx(0);
  }, [token, search]);

  useEffect(() => {
    const t = setTimeout(runSearch, 200);
    return () => clearTimeout(t);
  }, [runSearch]);

  function addProduct(p: Product) {
    setLines((prev) => {
      const i = prev.findIndex((l) => l.productId === p.id);
      if (i >= 0) return prev;
      return [...prev, { productId: p.id, product: p, qtyDelta: "" }];
    });
    setSearch("");
    setHits([]);
  }

  function removeLine(i: number) {
    setLines((prev) => prev.filter((_, j) => j !== i));
  }

  async function submitAdjustment() {
    if (!token || lines.length === 0) return;
    setErr("");
    const payloadLines: { productId: string; qtyDelta: number }[] = [];
    for (const l of lines) {
      const d = Number(l.qtyDelta);
      if (!Number.isFinite(d) || d === 0) {
        setErr("Cada línea necesita un cambio (+ o −) distinto de cero.");
        return;
      }
      payloadLines.push({ productId: l.productId, qtyDelta: d });
    }
    setBusy(true);
    try {
      await apiFetch("/api/stock-adjustments", {
        method: "POST",
        body: JSON.stringify({
          reason,
          notes: notes.trim() || undefined,
          lines: payloadLines,
        }),
        token,
      });
      setLines([]);
      setNotes("");
      await loadAdjustments();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Error");
    } finally {
      setBusy(false);
    }
  }

  if (user?.role !== "admin") {
    return (
      <div className="p-4 pf-safe-page">
        <p className="rounded-2xl border border-pf-warning-soft bg-pf-warning-soft px-4 py-4 text-sm font-medium text-pf-warning shadow-sm">
          Solo el administrador puede gestionar auditorías y ajustes de inventario.
        </p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[84rem] space-y-5 pf-safe-page">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-pf-text">Auditoría de inventario</h1>
          <p className="mt-1 text-sm text-pf-text-tertiary">
            Realice conteos físicos completos (faltantes/sobrantes) o registre ajustes puntuales de existencia.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <nav
            className="inline-flex rounded-xl border border-pf-border bg-pf-surface-elevated p-1 shadow-[var(--pf-shadow-warm-sm)]"
            aria-label="Modo de inventario"
          >
            <button
              type="button"
              onClick={() => setSection("audits")}
              className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg px-3.5 text-sm font-semibold transition-all ${
                section === "audits"
                  ? "bg-pf-primary text-[color:var(--pf-primary-foreground)] shadow-sm"
                  : "text-pf-text-secondary hover:bg-pf-surface hover:text-pf-text"
              }`}
            >
              <ClipboardList className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
              Auditoría física
            </button>
            <button
              type="button"
              onClick={() => setSection("adjustments")}
              className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg px-3.5 text-sm font-semibold transition-all ${
                section === "adjustments"
                  ? "bg-pf-primary text-[color:var(--pf-primary-foreground)] shadow-sm"
                  : "text-pf-text-secondary hover:bg-pf-surface hover:text-pf-text"
              }`}
            >
              <ClipboardCheck className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
              Ajustes rápidos
            </button>
          </nav>

          {section === "audits" && !activeAudit && (
            <Button type="button" className="min-h-10 shrink-0" onClick={() => { setAuditErr(""); setNewAuditOpen(true); }}>
              <Plus className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
              Nueva auditoría
            </Button>
          )}
          <Button
            type="button"
            variant="secondary"
            className="min-h-10 shrink-0"
            onClick={() => {
              if (activeAudit) void openAudit(activeAudit.id);
              else {
                void loadAudits();
                void loadAdjustments();
              }
            }}
          >
            <RefreshCw className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
            Actualizar
          </Button>
        </div>
      </div>

      {section === "audits" ? (
        activeAudit ? (
          <div className="space-y-4">
            <Card className="flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4">
              <div className="flex flex-wrap items-center gap-3">
                <Button type="button" variant="secondary" className="min-h-9 px-3" onClick={() => { setActiveAudit(null); void loadAudits(); }}>
                  <ArrowLeft className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                  Auditorías
                </Button>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-semibold text-pf-muted">{activeAudit.auditNumber ?? "AUD"}</span>
                    <h2 className="text-base font-bold text-pf-text">{activeAudit.title}</h2>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                        activeAudit.status === "FINALIZADA"
                          ? "bg-pf-success-soft text-pf-success"
                          : "bg-pf-warning-soft text-pf-warning"
                      }`}
                    >
                      {activeAudit.status === "FINALIZADA" ? "Finalizada" : "En proceso"}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-pf-text-tertiary">
                    Iniciada {new Date(activeAudit.createdAt).toLocaleString("es-HN")} por {activeAudit.user.displayName}
                    {activeAudit.categoryFilter ? ` · Categoría: ${activeAudit.categoryFilter}` : " · Todo el inventario"}
                    {activeAudit.finalizedAt ? ` · Finalizada ${new Date(activeAudit.finalizedAt).toLocaleString("es-HN")}` : ""}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  className="min-h-9 text-xs"
                  onClick={() => openCountSheetPrint(activeAudit, organization?.name ?? "Empresa", sym)}
                >
                  <Printer className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                  Hoja de conteo
                </Button>
                {activeAudit.status === "EN_PROCESO" && (
                  <>
                    {activeAudit.summary.uncountedLines > 0 && (
                      <Button
                        type="button"
                        variant="secondary"
                        className="min-h-9 text-xs"
                        disabled={auditBusy}
                        onClick={() => setConfirmZeroOpen(true)}
                      >
                        Poner sin contar en 0 ({activeAudit.summary.uncountedLines})
                      </Button>
                    )}
                    <Button
                      type="button"
                      className="min-h-9 text-xs"
                      disabled={auditBusy || activeAudit.summary.countedLines === 0}
                      onClick={() => setConfirmFinalizeOpen(true)}
                    >
                      <CheckCircle2 className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                      Finalizar y ajustar stock
                    </Button>
                  </>
                )}
              </div>
            </Card>

            {auditNotice && (
              <p role="status" className="flex items-center gap-2 rounded-2xl border border-pf-success-soft bg-pf-success-soft px-4 py-3 text-sm font-medium text-pf-success">
                <Check className="h-4 w-4 shrink-0" strokeWidth={2.5} aria-hidden />
                {auditNotice}
              </p>
            )}
            {auditErr && (
              <p role="alert" className="rounded-2xl border border-pf-danger-soft bg-pf-danger-soft px-4 py-3 text-sm font-medium text-pf-danger">
                {auditErr}
              </p>
            )}

            <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="Resumen de auditoría">
              <Card className="rounded-2xl p-4">
                <p className="text-[11px] font-semibold uppercase tracking-[0.05em] text-pf-text-tertiary">Avance del conteo</p>
                <p className="mt-1.5 text-2xl font-bold tabular-nums text-pf-text">
                  {activeAudit.summary.countedLines} / {activeAudit.summary.totalLines}
                </p>
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-pf-surface">
                  <div
                    className="h-full rounded-full bg-pf-primary transition-all"
                    style={{
                      width: `${activeAudit.summary.totalLines > 0 ? Math.round((activeAudit.summary.countedLines / activeAudit.summary.totalLines) * 100) : 0}%`,
                    }}
                  />
                </div>
                <p className="mt-1 text-xs text-pf-muted">{activeAudit.summary.uncountedLines} pendientes</p>
              </Card>
              <Card className="rounded-2xl p-4">
                <p className="text-[11px] font-semibold uppercase tracking-[0.05em] text-pf-danger">Faltantes</p>
                <p className="mt-1.5 text-2xl font-bold tabular-nums text-pf-danger">
                  {activeAudit.summary.missingCount} prod.
                </p>
                <p className="mt-1 text-xs text-pf-text-secondary">
                  -{activeAudit.summary.missingUnits} uds · -{formatMoney(sym, activeAudit.summary.missingValue)} a costo
                </p>
              </Card>
              <Card className="rounded-2xl p-4">
                <p className="text-[11px] font-semibold uppercase tracking-[0.05em] text-pf-success">Sobrantes</p>
                <p className="mt-1.5 text-2xl font-bold tabular-nums text-pf-success">
                  {activeAudit.summary.surplusCount} prod.
                </p>
                <p className="mt-1 text-xs text-pf-text-secondary">
                  +{activeAudit.summary.surplusUnits} uds · +{formatMoney(sym, activeAudit.summary.surplusValue)} a costo
                </p>
              </Card>
              <Card className="rounded-2xl p-4">
                <p className="text-[11px] font-semibold uppercase tracking-[0.05em] text-pf-text-tertiary">Diferencia neta (costo)</p>
                <p
                  className={`mt-1.5 text-2xl font-bold tabular-nums ${
                    activeAudit.summary.netDiffValue < 0
                      ? "text-pf-danger"
                      : activeAudit.summary.netDiffValue > 0
                        ? "text-pf-success"
                        : "text-pf-text"
                  }`}
                >
                  {activeAudit.summary.netDiffValue > 0 ? "+" : ""}
                  {formatMoney(sym, activeAudit.summary.netDiffValue)}
                </p>
                <p className="mt-1 text-xs text-pf-muted">{activeAudit.summary.exactLines} productos exactos</p>
              </Card>
            </section>

            {activeAudit.status === "EN_PROCESO" && (
              <Card className="rounded-2xl border-pf-primary/25 bg-pf-primary-soft/20 p-4">
                <form
                  className="flex flex-wrap items-end gap-2.5"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleQuickScan();
                  }}
                >
                  <div className="min-w-[220px] flex-1">
                    <label className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-pf-text">
                      <Barcode className="h-4 w-4 text-pf-primary-hover" strokeWidth={2} aria-hidden />
                      Conteo rápido con escáner / SKU (suma al contado)
                    </label>
                    <Input
                      ref={scanInputRef}
                      value={scanCode}
                      onChange={(e) => setScanCode(e.target.value)}
                      placeholder="Escanee código de barras o escriba SKU y pulse Enter…"
                    />
                  </div>
                  <div className="w-24">
                    <label className="mb-1 block text-xs font-semibold text-pf-text-secondary">Sumar</label>
                    <Input
                      type="number"
                      min="0.01"
                      step="any"
                      value={scanQty}
                      onChange={(e) => setScanQty(e.target.value)}
                      className="text-right tabular-nums"
                    />
                  </div>
                  <Button type="submit" disabled={auditBusy || !scanCode.trim()} className="min-h-10">
                    Sumar conteo
                  </Button>
                </form>
                {scanFeedback && <p className="mt-2 text-xs font-medium text-pf-text-secondary">{scanFeedback}</p>}
              </Card>
            )}

            <Card className="overflow-hidden rounded-2xl p-0">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-pf-border bg-pf-surface/45 px-4 py-3">
                <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filtrar líneas de auditoría">
                  {(
                    [
                      ["all", `Todos (${activeAudit.summary.totalLines})`],
                      ["uncounted", `Sin contar (${activeAudit.summary.uncountedLines})`],
                      ["missing", `Faltantes (${activeAudit.summary.missingCount})`],
                      ["surplus", `Sobrantes (${activeAudit.summary.surplusCount})`],
                      ["exact", `Exactos (${activeAudit.summary.exactLines})`],
                    ] as [LineFilter, string][]
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setLineFilter(id)}
                      className={`min-h-8 rounded-lg px-2.5 text-xs font-semibold transition ${
                        lineFilter === id
                          ? "bg-pf-primary text-[color:var(--pf-primary-foreground)] shadow-sm"
                          : "bg-pf-surface-elevated text-pf-text-secondary hover:text-pf-text"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <div className="relative w-full sm:w-64">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-pf-muted" strokeWidth={2} aria-hidden />
                  <Input
                    value={lineQuery}
                    onChange={(e) => setLineQuery(e.target.value)}
                    placeholder="Filtrar SKU, nombre o ubicación…"
                    className="!h-9 !min-h-9 !pl-9 text-xs"
                  />
                </div>
              </div>

              {detailLoading ? (
                <p className="p-8 text-center text-sm text-pf-muted">Cargando productos…</p>
              ) : filteredAuditLines.length === 0 ? (
                <p className="p-8 text-center text-sm text-pf-muted">No hay productos en este filtro.</p>
              ) : (
                <div className="max-h-[600px] overflow-auto">
                  <table className="w-full min-w-[740px] text-sm">
                    <thead className="sticky top-0 z-10 bg-pf-surface-elevated">
                      <tr className="border-b border-pf-border text-left text-[11px] font-semibold uppercase tracking-[0.04em] text-pf-muted">
                        <th className="px-4 py-2.5">SKU</th>
                        <th className="px-4 py-2.5">Producto</th>
                        <th className="px-4 py-2.5 text-right">Sistema</th>
                        <th className="px-4 py-2.5 text-right">Conteo físico</th>
                        <th className="px-4 py-2.5 text-right">Diferencia</th>
                        <th className="px-4 py-2.5 text-right">Valor dif. (costo)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredAuditLines.map((line, idx) => {
                        const diff =
                          line.countedStock === null
                            ? null
                            : Math.round((line.countedStock - line.systemStock) * 10000) / 10000;
                        const diffVal = diff === null ? null : Math.round(diff * line.unitCost * 100) / 100;
                        const isEditable = activeAudit.status === "EN_PROCESO";
                        return (
                          <tr key={line.id} className="border-b border-pf-border/70 last:border-0 hover:bg-pf-surface/45">
                            <td className="whitespace-nowrap px-4 py-2.5 font-mono text-xs text-pf-text-tertiary">
                              {line.product.sku}
                            </td>
                            <td className="px-4 py-2.5">
                              <p className="font-medium text-pf-text">{line.product.name}</p>
                              <p className="text-[11px] text-pf-muted">
                                {[line.product.category, line.product.location ? `Ubic.: ${line.product.location}` : null]
                                  .filter(Boolean)
                                  .join(" · ") || "Sin categoría"}
                              </p>
                            </td>
                            <td className="whitespace-nowrap px-4 py-2.5 text-right font-medium tabular-nums text-pf-text-secondary">
                              {line.systemStock}
                            </td>
                            <td className="whitespace-nowrap px-4 py-2 text-right">
                              {isEditable ? (
                                <div className="inline-flex items-center justify-end gap-1.5">
                                  <Input
                                    ref={(el) => {
                                      countInputsRef.current[line.id] = el;
                                    }}
                                    type="number"
                                    min="0"
                                    step="any"
                                    aria-label={`Conteo físico de ${line.product.name}`}
                                    className="!h-9 !min-h-9 w-24 text-right font-semibold tabular-nums"
                                    placeholder="—"
                                    value={draftCounts[line.id] ?? ""}
                                    disabled={savingLineId === line.id}
                                    onChange={(e) =>
                                      setDraftCounts((prev) => ({ ...prev, [line.id]: e.target.value }))
                                    }
                                    onBlur={(e) => void saveLineCount(line, e.target.value)}
                                    onKeyDown={(e) => {
                                      if (e.key === "Enter") {
                                        e.preventDefault();
                                        void saveLineCount(line, e.currentTarget.value);
                                        const nextLine = filteredAuditLines[idx + 1];
                                        if (nextLine) {
                                          const el = countInputsRef.current[nextLine.id];
                                          el?.focus();
                                          el?.select();
                                        }
                                      }
                                    }}
                                  />
                                  <button
                                    type="button"
                                    title="Confirmar igual al sistema"
                                    aria-label={`Marcar ${line.product.name} igual al sistema (${line.systemStock})`}
                                    onClick={() => void saveLineCount(line, String(line.systemStock))}
                                    className="inline-flex h-9 w-8 items-center justify-center rounded-lg border border-pf-border bg-pf-surface text-xs font-bold text-pf-text-secondary transition hover:border-pf-primary hover:bg-pf-primary-soft hover:text-pf-primary-hover"
                                  >
                                    =
                                  </button>
                                </div>
                              ) : (
                                <span className="font-semibold tabular-nums text-pf-text">
                                  {line.countedStock === null ? "Sin contar" : line.countedStock}
                                </span>
                              )}
                            </td>
                            <td className="whitespace-nowrap px-4 py-2.5 text-right font-semibold tabular-nums">
                              {diff === null ? (
                                <span className="text-xs font-normal text-pf-muted">Pendiente</span>
                              ) : Math.abs(diff) <= 1e-6 ? (
                                <span className="text-pf-muted">0</span>
                              ) : (
                                <span className={diff < 0 ? "text-pf-danger" : "text-pf-success"}>
                                  {diff > 0 ? `+${diff}` : diff}
                                </span>
                              )}
                            </td>
                            <td className="whitespace-nowrap px-4 py-2.5 text-right text-xs font-semibold tabular-nums">
                              {diffVal === null || Math.abs(diffVal) < 0.005 ? (
                                <span className="text-pf-muted">—</span>
                              ) : (
                                <span className={diffVal < 0 ? "text-pf-danger" : "text-pf-success"}>
                                  {diffVal > 0 ? "+" : ""}
                                  {formatMoney(sym, diffVal)}
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>

            <ConfirmDialog
              open={confirmZeroOpen}
              title="Poner sin contar en cero"
              confirmLabel="Poner en 0"
              danger={false}
              onConfirm={() => void zeroUncounted()}
              onClose={() => setConfirmZeroOpen(false)}
            >
              Se asignará conteo físico = 0 a los {activeAudit.summary.uncountedLines} productos pendientes. Luego podrá revisar o editar cualquier línea antes de finalizar.
            </ConfirmDialog>

            <ConfirmDialog
              open={confirmFinalizeOpen}
              title="Finalizar auditoría y aplicar ajustes"
              confirmLabel="Finalizar y ajustar"
              danger={false}
              onConfirm={() => void finalizeAudit()}
              onClose={() => setConfirmFinalizeOpen(false)}
            >
              Se actualizarán las existencias de todos los productos contados con diferencia ({activeAudit.summary.missingCount} faltantes, {activeAudit.summary.surplusCount} sobrantes; impacto neto {formatMoney(sym, activeAudit.summary.netDiffValue)}). Los {activeAudit.summary.uncountedLines} productos sin contar no se modificarán.
            </ConfirmDialog>
          </div>
        ) : (
          <Card className="overflow-hidden rounded-2xl p-0">
            <div className="flex items-center justify-between gap-2 border-b border-pf-border bg-pf-surface/50 px-5 py-3.5">
              <div className="flex items-center gap-2">
                <ClipboardList className="h-4 w-4 shrink-0 text-pf-primary-hover" strokeWidth={2} aria-hidden />
                <h2 className="text-sm font-semibold text-pf-text">Auditorías físicas</h2>
              </div>
              <span className="text-xs text-pf-muted">{audits.length} registradas</span>
            </div>
            {auditsLoading ? (
              <p className="p-8 text-center text-sm text-pf-muted">Cargando auditorías…</p>
            ) : audits.length === 0 ? (
              <div className="px-6 py-14 text-center">
                <p className="text-base font-semibold text-pf-text">Aún no ha iniciado una auditoría física</p>
                <p className="mx-auto mt-1 max-w-md text-sm text-pf-text-tertiary">
                  Inicie un conteo de todo el inventario o por categoría, imprima la hoja o cuente con escáner y aplique los ajustes al finalizar.
                </p>
                <Button type="button" className="mt-4" onClick={() => setNewAuditOpen(true)}>
                  <Plus className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                  Iniciar primera auditoría
                </Button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[700px] text-sm">
                  <thead>
                    <tr className="border-b border-pf-border bg-pf-surface/60 text-left text-[11px] font-semibold uppercase tracking-[0.04em] text-pf-muted">
                      <th className="px-4 py-2.5">Número</th>
                      <th className="px-4 py-2.5">Auditoría</th>
                      <th className="px-4 py-2.5">Estado</th>
                      <th className="px-4 py-2.5">Progreso</th>
                      <th className="px-4 py-2.5 text-right">Dif. neta (costo)</th>
                      <th className="px-4 py-2.5 text-right">Acciones</th>
                    </tr>
                  </thead>
                  <tbody>
                    {audits.map((a) => (
                      <tr key={a.id} className="border-b border-pf-border/70 last:border-0 hover:bg-pf-surface/50">
                        <td className="whitespace-nowrap px-4 py-3 font-mono text-xs text-pf-text-tertiary">
                          {a.auditNumber ?? "—"}
                        </td>
                        <td className="px-4 py-3">
                          <button
                            type="button"
                            onClick={() => void openAudit(a.id)}
                            className="text-left font-semibold text-pf-text hover:text-pf-primary-hover hover:underline"
                          >
                            {a.title}
                          </button>
                          <p className="text-xs text-pf-muted">
                            {new Date(a.createdAt).toLocaleString("es-HN", { dateStyle: "short", timeStyle: "short" })} · {a.user.displayName}
                            {a.categoryFilter ? ` · ${a.categoryFilter}` : ""}
                          </p>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3">
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                              a.status === "FINALIZADA"
                                ? "bg-pf-success-soft text-pf-success"
                                : "bg-pf-warning-soft text-pf-warning"
                            }`}
                          >
                            {a.status === "FINALIZADA" ? "Finalizada" : "En proceso"}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-xs tabular-nums text-pf-text-secondary">
                          {a.summary.countedLines}/{a.summary.totalLines} contados
                          {(a.summary.missingCount > 0 || a.summary.surplusCount > 0) && (
                            <span className="block text-[11px] text-pf-muted">
                              {a.summary.missingCount} falt. · {a.summary.surplusCount} sobr.
                            </span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-right font-semibold tabular-nums">
                          <span
                            className={
                              a.summary.netDiffValue < 0
                                ? "text-pf-danger"
                                : a.summary.netDiffValue > 0
                                  ? "text-pf-success"
                                  : "text-pf-text-secondary"
                            }
                          >
                            {a.summary.netDiffValue > 0 ? "+" : ""}
                            {formatMoney(sym, a.summary.netDiffValue)}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <Button type="button" variant="secondary" className="min-h-8 px-3 text-xs" onClick={() => void openAudit(a.id)}>
                              {a.status === "EN_PROCESO" ? "Continuar conteo" : "Ver resultado"}
                            </Button>
                            {a.status === "EN_PROCESO" && (
                              <button
                                type="button"
                                aria-label={`Eliminar auditoría ${a.title}`}
                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-pf-danger transition hover:bg-pf-danger-soft"
                                onClick={() => setDeleteAuditTarget(a)}
                              >
                                <Trash2 className="h-4 w-4" strokeWidth={2} aria-hidden />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        )
      ) : (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_390px]">
          <Card className="overflow-hidden rounded-2xl p-0">
            <div className="flex items-center justify-between gap-2 border-b border-pf-border bg-pf-surface/50 px-5 py-3.5">
              <div className="flex items-center gap-2">
                <History className="h-4 w-4 shrink-0 text-pf-muted" strokeWidth={2} aria-hidden />
                <h2 className="text-sm font-semibold text-pf-text">Ajustes recientes</h2>
              </div>
              <span className="text-xs text-pf-muted">{list.length} registros</span>
            </div>
            {loading ? (
              <p className="p-8 text-center text-sm font-medium text-pf-muted">Cargando…</p>
            ) : list.length === 0 ? (
              <div className="px-5 py-14 text-center">
                <p className="text-sm font-medium text-pf-text">Aún no hay ajustes registrados</p>
                <p className="mt-1 text-sm text-pf-text-tertiary">
                  Use el formulario a la derecha para registrar diferencias de conteo, mermas o daños.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[600px] text-sm">
                  <thead className="sticky top-0 z-10">
                    <tr className="border-b border-pf-border bg-pf-surface/60 text-left text-[11px] font-semibold text-pf-muted">
                      <th className="px-4 py-2.5">Número</th>
                      <th className="px-4 py-2.5">Fecha</th>
                      <th className="px-4 py-2.5">Motivo</th>
                      <th className="px-4 py-2.5">Usuario</th>
                      <th className="px-4 py-2.5">Líneas</th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.map((a) => (
                      <tr key={a.id} className="border-b border-pf-border last:border-0 align-top transition hover:bg-pf-surface/50">
                        <td className="px-4 py-3 font-mono text-xs text-pf-text-tertiary">{a.adjustmentNumber ?? "—"}</td>
                        <td className="px-4 py-3 text-xs whitespace-nowrap text-pf-text-secondary">
                          {new Date(a.createdAt).toLocaleString("es-HN", {
                            dateStyle: "short",
                            timeStyle: "short",
                          })}
                        </td>
                        <td className="px-4 py-3 text-xs">
                          <span className="font-semibold text-pf-text">{a.reason}</span>
                          {a.notes ? <span className="mt-0.5 block text-pf-muted">{a.notes}</span> : null}
                        </td>
                        <td className="px-4 py-3 text-xs text-pf-muted">{a.user.displayName}</td>
                        <td className="px-4 py-3 text-xs">
                          <ul className="space-y-1">
                            {a.lines.map((ln) => (
                              <li key={ln.id} className="text-pf-text-secondary">
                                <span className={`font-semibold tabular-nums ${ln.qtyDelta > 0 ? "text-pf-success" : "text-pf-danger"}`}>
                                  {ln.qtyDelta > 0 ? "+" : ""}
                                  {ln.qtyDelta}
                                </span>{" "}
                                <span className="font-mono text-[11px] text-pf-muted">{ln.product.sku}</span> — {ln.product.name}
                              </li>
                            ))}
                          </ul>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <Card className="h-fit space-y-4 rounded-2xl p-5 lg:sticky lg:top-[7rem]">
            <div className="flex items-center gap-2 text-pf-text">
              <ClipboardCheck className="h-4 w-4 shrink-0 text-pf-primary-hover" strokeWidth={2} aria-hidden />
              <h2 className="text-base font-semibold text-pf-text">Nuevo ajuste rápido</h2>
            </div>

            <Field label="Motivo" compact>
              <Select value={reason} onChange={(e) => setReason(e.target.value)}>
                {REASONS.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label}
                  </option>
                ))}
              </Select>
            </Field>

            <Field label="Notas (opcional)" compact>
              <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Detalle adicional…" />
            </Field>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-pf-text-secondary">Buscar producto</label>
              <div className="relative">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-pf-muted"
                  strokeWidth={2}
                  aria-hidden
                />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (hits.length === 0) return;
                    if (e.key === "ArrowDown") {
                      e.preventDefault();
                      setHitIdx((i) => Math.min(i + 1, hits.length - 1));
                    } else if (e.key === "ArrowUp") {
                      e.preventDefault();
                      setHitIdx((i) => Math.max(i - 1, 0));
                    } else if (e.key === "Escape") {
                      e.preventDefault();
                      setHits([]);
                    } else if (e.key === "Enter") {
                      e.preventDefault();
                      const chosen = hits[hitIdx] ?? hits[0];
                      if (chosen) addProduct(chosen);
                    }
                  }}
                  placeholder="Nombre o SKU… (↓ ↑ y Enter)"
                  className="!pl-9"
                />
              </div>
            </div>

            {hits.length > 0 ? (
              <ul className="max-h-44 divide-y divide-pf-border overflow-y-auto rounded-xl border border-pf-border bg-pf-surface-elevated text-sm">
                {hits.map((p, idx) => (
                  <li key={p.id}>
                    <button
                      type="button"
                      className={`flex min-h-10 w-full touch-manipulation items-center justify-between gap-2 px-3 py-2 text-left transition ${
                        idx === hitIdx ? "bg-pf-primary-soft shadow-[inset_4px_0_0_0_var(--pf-primary)]" : "hover:bg-pf-surface"
                      }`}
                      onClick={() => addProduct(p)}
                    >
                      <span className="truncate font-medium text-pf-text">{p.name}</span>
                      <span className="shrink-0 text-xs tabular-nums text-pf-muted">Stock {p.stock}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}

            {lines.length > 0 ? (
              <div className="divide-y divide-[var(--pf-border-soft)] rounded-xl border border-pf-border bg-pf-surface/35">
                {lines.map((l, i) => (
                  <div key={l.productId} className="flex items-center gap-2 px-3 py-2">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-pf-text">{l.product.name}</p>
                      <p className="font-mono text-[11px] text-pf-muted">Stock actual: {l.product.stock}</p>
                    </div>
                    <Input
                      type="number"
                      step="any"
                      aria-label={`Cambio para ${l.product.name}`}
                      className="!h-9 !min-h-9 w-24 text-right tabular-nums"
                      value={l.qtyDelta}
                      onChange={(e) =>
                        setLines((prev) => {
                          const next = [...prev];
                          next[i] = { ...next[i], qtyDelta: e.target.value };
                          return next;
                        })
                      }
                      placeholder="-2 o +5"
                    />
                    <button
                      type="button"
                      aria-label={`Quitar ${l.product.name}`}
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-pf-danger transition hover:bg-pf-danger-soft"
                      onClick={() => removeLine(i)}
                    >
                      <Trash2 className="h-4 w-4" strokeWidth={2} aria-hidden />
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <p className="rounded-xl border border-dashed border-pf-border px-3 py-4 text-center text-xs text-pf-muted">
                Agregue productos e indique el cambio (+ suma, − resta).
              </p>
            )}

            {err ? (
              <p className="rounded-xl border border-pf-danger-soft bg-pf-danger-soft px-3 py-2 text-sm font-medium text-pf-danger">{err}</p>
            ) : null}

            <Button
              type="button"
              className="min-h-11 w-full rounded-xl font-semibold"
              disabled={busy || lines.length === 0}
              onClick={() => void submitAdjustment()}
            >
              <Plus className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
              {busy ? "Guardando…" : "Registrar ajuste"}
            </Button>
          </Card>
        </div>
      )}

      <Modal open={newAuditOpen} title="Iniciar auditoría física de inventario" onClose={() => !auditBusy && setNewAuditOpen(false)} maxWidthClass="sm:max-w-lg">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void createAudit();
          }}
        >
          <p className="text-xs text-pf-text-tertiary">
            Se tomará una fotografía de las existencias actuales del sistema para comparar contra el conteo físico. No cambia el stock hasta que pulse Finalizar.
          </p>
          <Field label="Nombre de la auditoría (opcional)">
            <Input
              autoFocus
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="Ej. Conteo mensual de bodega"
            />
          </Field>
          <Field label="Alcance / categoría">
            <Select value={newCategory} onChange={(e) => setNewCategory(e.target.value)}>
              <option value="">Todo el catálogo inventariable</option>
              {categories.map((c) => (
                <option key={c} value={c}>
                  Solo categoría: {c}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Notas (opcional)">
            <Input value={newNotes} onChange={(e) => setNewNotes(e.target.value)} placeholder="Responsables o comentarios…" />
          </Field>
          {auditErr && (
            <p role="alert" className="rounded-xl border border-pf-danger-soft bg-pf-danger-soft px-3 py-2 text-sm font-medium text-pf-danger">
              {auditErr}
            </p>
          )}
          <div className="flex justify-end gap-2 border-t border-pf-border pt-4">
            <Button type="button" variant="secondary" disabled={auditBusy} onClick={() => setNewAuditOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={auditBusy}>
              {auditBusy ? "Creando…" : "Iniciar auditoría"}
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteAuditTarget)}
        title="Eliminar auditoría en proceso"
        confirmLabel="Eliminar"
        onConfirm={() => deleteAuditTarget && void deleteAudit(deleteAuditTarget)}
        onClose={() => setDeleteAuditTarget(null)}
      >
        ¿Desea eliminar la auditoría &ldquo;{deleteAuditTarget?.title ?? ""}&rdquo;? No se ha aplicado ningún ajuste al inventario.
      </ConfirmDialog>
    </div>
  );
}
