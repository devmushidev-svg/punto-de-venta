import {
  ArrowLeft,
  BarChart3,
  Eye,
  FileDown,
  FileSpreadsheet,
  FileText,
  FilterX,
  Package,
  Printer,
  Receipt,
  RefreshCw,
  Search,
  ShoppingBag,
  Sparkles,
  Wallet,
} from "lucide-react";
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { Navigate } from "react-router-dom";
import { apiDownload, apiFetch } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { Button, Card, Input, Select } from "../components/ui";
import { formatMoney } from "../lib/format";
import { hasPermission, PERMISSION_KEYS } from "../lib/permissions";
import { SALE_TERMS_OPTIONS } from "../lib/saleTerms";
import type { OrganizationFull } from "./CompanyInfoPage";

type ReportCategory = "ventas" | "productos" | "compras" | "administracion";

type ReportFilterKey =
  | "dateRange"
  | "term"
  | "seller"
  | "userId"
  | "customerId"
  | "supplierId"
  | "category"
  | "brand"
  | "location"
  | "productId"
  | "expiringDays";

type ReportDefinition = {
  id: string;
  category: ReportCategory;
  title: string;
  description: string;
  filters: ReportFilterKey[];
  featured?: boolean;
  landscape?: boolean;
};

type FilterOptions = {
  customers: { id: string; name: string }[];
  suppliers: { id: string; name: string }[];
  users: { id: string; name: string }[];
  sellers: string[];
  categories: string[];
  brands: string[];
  locations: string[];
  products: { id: string; label: string }[];
};

type ReportColumn = {
  key: string;
  label: string;
  align?: "left" | "right" | "center";
  format?: "text" | "money" | "number" | "percent" | "date";
};

type ReportKpi = {
  label: string;
  value: number | string;
  format?: "money" | "number" | "percent" | "text";
  hint?: string;
  tone?: "default" | "primary" | "success" | "warning" | "danger";
};

type ReportSection = {
  groupTitle?: string;
  rows: Record<string, string | number | null>[];
  subtotals?: Record<string, number>;
};

type ReportResult = {
  id: string;
  category: ReportCategory;
  title: string;
  subtitle: string;
  landscape: boolean;
  generatedAt: string;
  kpis: ReportKpi[];
  columns: ReportColumn[];
  sections: ReportSection[];
  totals?: Record<string, number>;
  rowCount: number;
};

type FilterState = {
  from: string;
  to: string;
  term: string;
  seller: string;
  userId: string;
  customerId: string;
  supplierId: string;
  category: string;
  brand: string;
  location: string;
  productId: string;
  expiringDays: string;
};

const EMPTY_FILTERS: FilterState = {
  from: "",
  to: "",
  term: "",
  seller: "",
  userId: "",
  customerId: "",
  supplierId: "",
  category: "",
  brand: "",
  location: "",
  productId: "",
  expiringDays: "30",
};

const CATEGORY_META: Record<
  ReportCategory,
  { label: string; short: string; icon: typeof Receipt; badgeClass: string }
> = {
  ventas: {
    label: "Ventas y Facturas",
    short: "Ventas",
    icon: Receipt,
    badgeClass: "bg-pf-primary-soft text-pf-primary-hover",
  },
  productos: {
    label: "Productos e Inventario",
    short: "Productos",
    icon: Package,
    badgeClass: "bg-pf-info-soft text-pf-info",
  },
  compras: {
    label: "Compras y Proveedores",
    short: "Compras",
    icon: ShoppingBag,
    badgeClass: "bg-pf-warning-soft text-pf-warning",
  },
  administracion: {
    label: "Gastos, Utilidad y Planillas",
    short: "Administración",
    icon: Wallet,
    badgeClass: "bg-pf-success-soft text-pf-success",
  },
};

const CATEGORY_ORDER: ReportCategory[] = ["ventas", "productos", "compras", "administracion"];

function toYmd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function formatCellValue(v: string | number | null | undefined, col: ReportColumn, sym: string): string {
  if (v === null || v === undefined || v === "") return "—";
  if (typeof v === "number") {
    if (!Number.isFinite(v)) return "—";
    if (col.format === "money") return formatMoney(sym, v);
    if (col.format === "percent") {
      return `${v.toLocaleString("es-HN", { minimumFractionDigits: 1, maximumFractionDigits: 2 })}%`;
    }
    if (col.format === "number") {
      return v.toLocaleString("es-HN", { maximumFractionDigits: 2 });
    }
  }
  return String(v);
}

function formatKpiValue(k: ReportKpi, sym: string): string {
  if (typeof k.value === "number") {
    if (k.format === "money") return formatMoney(sym, k.value);
    if (k.format === "percent") return `${k.value.toFixed(1)}%`;
    return k.value.toLocaleString("es-HN", { maximumFractionDigits: 2 });
  }
  return String(k.value);
}

function buildReportCsv(report: ReportResult): string {
  const esc = (v: unknown) => {
    const s = v === null || v === undefined ? "" : String(v);
    if (s.includes(",") || s.includes('"') || s.includes("\n")) return `"${s.replace(/"/g, '""')}"`;
    return s;
  };
  const hasGroups = report.sections.some((s) => Boolean(s.groupTitle));
  const headers = [...(hasGroups ? ["Grupo"] : []), ...report.columns.map((c) => c.label)];
  const lines = [headers.map(esc).join(",")];
  for (const sec of report.sections) {
    for (const r of sec.rows) {
      const cells = [
        ...(hasGroups ? [sec.groupTitle ?? ""] : []),
        ...report.columns.map((c) => r[c.key] ?? ""),
      ];
      lines.push(cells.map(esc).join(","));
    }
  }
  if (report.totals && Object.keys(report.totals).length > 0) {
    const totCells = [
      ...(hasGroups ? ["RESUMEN"] : []),
      ...report.columns.map((c, idx) =>
        !hasGroups && idx === 0 ? "RESUMEN" : report.totals && c.key in report.totals ? report.totals[c.key] : "",
      ),
    ];
    lines.push(totCells.map(esc).join(","));
  }
  return "\uFEFF" + lines.join("\n");
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function ReportsPage() {
  const { token, organization, user } = useAuth();
  const sym = organization?.currencySymbol ?? "L";

  const [catalog, setCatalog] = useState<ReportDefinition[]>([]);
  const [options, setOptions] = useState<FilterOptions>({
    customers: [],
    suppliers: [],
    users: [],
    sellers: [],
    categories: [],
    brands: [],
    locations: [],
    products: [],
  });
  const [company, setCompany] = useState<OrganizationFull | null>(null);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogErr, setCatalogErr] = useState("");

  const [categoryFilter, setCategoryFilter] = useState<"all" | ReportCategory>("all");
  const [catalogSearch, setCatalogSearch] = useState("");
  const [activeId, setActiveId] = useState<string | null>(null);
  const [filters, setFilters] = useState<FilterState>(EMPTY_FILTERS);
  const [result, setResult] = useState<ReportResult | null>(null);
  const [running, setRunning] = useState(false);
  const [runErr, setRunErr] = useState("");
  const [exportBusy, setExportBusy] = useState<"excel" | "pdf" | null>(null);
  const [previewMode, setPreviewMode] = useState(false);
  const [rowSearch, setRowSearch] = useState("");

  const canReports = hasPermission(user, PERMISSION_KEYS.REPORTS_VIEW);

  useEffect(() => {
    if (!token || !canReports) return;
    let cancelled = false;
    setCatalogLoading(true);
    setCatalogErr("");
    Promise.all([
      apiFetch<{ reports: ReportDefinition[]; options: FilterOptions }>("/api/reports/catalog", { token }),
      apiFetch<OrganizationFull>("/api/organizations/current", { token }).catch(() => null),
    ])
      .then(([cat, org]) => {
        if (cancelled) return;
        setCatalog(cat.reports ?? []);
        if (cat.options) setOptions(cat.options);
        if (org) setCompany(org);
      })
      .catch((e) => {
        if (!cancelled) setCatalogErr(e instanceof Error ? e.message : "No se pudo cargar el catálogo de reportes.");
      })
      .finally(() => {
        if (!cancelled) setCatalogLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token, canReports]);

  const activeDef = useMemo(() => catalog.find((r) => r.id === activeId) ?? null, [catalog, activeId]);

  const buildQueryString = useCallback(
    (def: ReportDefinition, f: FilterState) => {
      const p = new URLSearchParams();
      if (def.filters.includes("dateRange")) {
        if (f.from) p.set("from", f.from);
        if (f.to) p.set("to", f.to);
      }
      if (def.filters.includes("term") && f.term) p.set("term", f.term);
      if (def.filters.includes("seller") && f.seller) p.set("seller", f.seller);
      if (def.filters.includes("userId") && f.userId) p.set("userId", f.userId);
      if (def.filters.includes("customerId") && f.customerId) p.set("customerId", f.customerId);
      if (def.filters.includes("supplierId") && f.supplierId) p.set("supplierId", f.supplierId);
      if (def.filters.includes("category") && f.category) p.set("category", f.category);
      if (def.filters.includes("brand") && f.brand) p.set("brand", f.brand);
      if (def.filters.includes("location") && f.location) p.set("location", f.location);
      if (def.filters.includes("productId") && f.productId) p.set("productId", f.productId);
      if (def.filters.includes("expiringDays") && f.expiringDays) p.set("expiringDays", f.expiringDays);
      return p.toString();
    },
    [],
  );

  const loadReport = useCallback(
    async (def: ReportDefinition, f: FilterState) => {
      if (!token) return;
      setRunning(true);
      setRunErr("");
      try {
        const qs = buildQueryString(def, f);
        const data = await apiFetch<ReportResult>(`/api/reports/run/${def.id}${qs ? `?${qs}` : ""}`, { token });
        setResult(data);
      } catch (e) {
        setRunErr(e instanceof Error ? e.message : "No se pudo generar el reporte.");
        setResult(null);
      } finally {
        setRunning(false);
      }
    },
    [token, buildQueryString],
  );

  useEffect(() => {
    if (!activeDef) {
      setResult(null);
      setRunErr("");
      return;
    }
    void loadReport(activeDef, filters);
  }, [activeDef, filters, loadReport]);

  // Set page orientation for browser printing dynamically according to active report
  useEffect(() => {
    if (!result) return;
    const orientation = result.landscape || result.columns.length >= 8 ? "letter landscape" : "letter portrait";
    const style = document.createElement("style");
    style.textContent = `@media print { @page { size: ${orientation}; margin: 10mm; } }`;
    document.head.appendChild(style);
    return () => style.remove();
  }, [result]);

  async function handleExport(kind: "excel" | "pdf") {
    if (!token || !activeDef) return;
    setExportBusy(kind);
    setRunErr("");
    try {
      const qs = buildQueryString(activeDef, filters);
      const blob = await apiDownload(`/api/reports/run/${activeDef.id}/${kind}${qs ? `?${qs}` : ""}`, token);
      downloadBlob(blob, `reporte-${activeDef.id}.${kind === "excel" ? "xlsx" : "pdf"}`);
    } catch (e) {
      setRunErr(e instanceof Error ? e.message : `No se pudo exportar a ${kind.toUpperCase()}.`);
    } finally {
      setExportBusy(null);
    }
  }

  function handleExportCsv() {
    if (!result) return;
    const csv = buildReportCsv(result);
    downloadBlob(new Blob([csv], { type: "text/csv;charset=utf-8" }), `reporte-${result.id}.csv`);
  }

  function applyDatePreset(preset: "today" | "7d" | "month" | "prevMonth" | "all") {
    const now = new Date();
    if (preset === "all") {
      setFilters((f) => ({ ...f, from: "", to: "" }));
      return;
    }
    if (preset === "today") {
      const ymd = toYmd(now);
      setFilters((f) => ({ ...f, from: ymd, to: ymd }));
      return;
    }
    if (preset === "7d") {
      const start = new Date(now);
      start.setDate(start.getDate() - 6);
      setFilters((f) => ({ ...f, from: toYmd(start), to: toYmd(now) }));
      return;
    }
    if (preset === "month") {
      const start = new Date(now.getFullYear(), now.getMonth(), 1);
      setFilters((f) => ({ ...f, from: toYmd(start), to: toYmd(now) }));
      return;
    }
    const start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const end = new Date(now.getFullYear(), now.getMonth(), 0);
    setFilters((f) => ({ ...f, from: toYmd(start), to: toYmd(end) }));
  }

  function selectReport(id: string) {
    setActiveId(id);
    setRowSearch("");
    setPreviewMode(false);
  }

  const categoryCounts = useMemo(() => {
    const counts: Record<ReportCategory, number> = { ventas: 0, productos: 0, compras: 0, administracion: 0 };
    for (const r of catalog) counts[r.category] += 1;
    return counts;
  }, [catalog]);

  const filteredCatalog = useMemo(() => {
    const q = catalogSearch.trim().toLowerCase();
    return catalog.filter((r) => {
      if (categoryFilter !== "all" && r.category !== categoryFilter) return false;
      if (!q) return true;
      return r.title.toLowerCase().includes(q) || r.description.toLowerCase().includes(q);
    });
  }, [catalog, categoryFilter, catalogSearch]);

  const groupedCatalog = useMemo(() => {
    return CATEGORY_ORDER.map((cat) => ({
      category: cat,
      items: filteredCatalog.filter((r) => r.category === cat),
    })).filter((g) => g.items.length > 0);
  }, [filteredCatalog]);

  const visibleSections = useMemo(() => {
    if (!result) return [];
    const q = rowSearch.trim().toLowerCase();
    if (!q) return result.sections;
    return result.sections
      .map((sec) => {
        const groupMatch = (sec.groupTitle ?? "").toLowerCase().includes(q);
        const rows = groupMatch
          ? sec.rows
          : sec.rows.filter((r) => Object.values(r).some((v) => v != null && String(v).toLowerCase().includes(q)));
        return { ...sec, rows };
      })
      .filter((sec) => sec.rows.length > 0);
  }, [result, rowSearch]);

  if (!canReports) {
    return <Navigate to="/" replace />;
  }

  const activeFiltersSet = new Set(activeDef?.filters ?? []);
  const hasAnyNonDefaultFilter =
    Boolean(filters.from || filters.to || filters.term || filters.seller || filters.userId || filters.customerId || filters.supplierId || filters.category || filters.brand || filters.location || filters.productId);

  // ── CATALOG VIEW ──────────────────────────────────────────────────────────
  if (!activeDef) {
    return (
      <div className="space-y-5 pf-safe-page">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-pf-text">Reportes</h1>
            <p className="mt-1 text-sm text-pf-text-tertiary">
              {catalog.length > 0
                ? `${catalog.length} reportes disponibles de ventas, inventario, compras y administración. Con vista previa oficial y exportación a Excel, PDF y CSV.`
                : "Informes detallados de ventas, utilidades, inventario, compras y administración."}
            </p>
          </div>
        </div>

        <Card className="space-y-3 rounded-2xl p-3.5 sm:p-4">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <nav className="flex flex-wrap gap-1.5 rounded-xl bg-pf-surface p-1" aria-label="Categorías de reportes">
              <button
                type="button"
                onClick={() => setCategoryFilter("all")}
                className={`min-h-9 whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-semibold transition-all ${
                  categoryFilter === "all"
                    ? "bg-pf-surface-elevated text-pf-primary-hover shadow-[var(--pf-shadow-warm-sm)]"
                    : "text-pf-text-secondary hover:text-pf-text"
                }`}
              >
                Todos ({catalog.length})
              </button>
              {CATEGORY_ORDER.filter((c) => categoryCounts[c] > 0).map((cat) => {
                const meta = CATEGORY_META[cat];
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategoryFilter(cat)}
                    className={`min-h-9 whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-semibold transition-all ${
                      categoryFilter === cat
                        ? "bg-pf-surface-elevated text-pf-primary-hover shadow-[var(--pf-shadow-warm-sm)]"
                        : "text-pf-text-secondary hover:text-pf-text"
                    }`}
                  >
                    {meta.short} ({categoryCounts[cat]})
                  </button>
                );
              })}
            </nav>

            <div className="relative w-full lg:w-80">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-pf-muted"
                strokeWidth={2}
                aria-hidden
              />
              <Input
                type="search"
                value={catalogSearch}
                onChange={(e) => setCatalogSearch(e.target.value)}
                placeholder="Buscar reporte… (ej. utilidad, libro, proveedor)"
                className="!min-h-10 w-full pl-9 text-sm"
                aria-label="Buscar reporte"
              />
            </div>
          </div>
        </Card>

        {catalogErr ? (
          <Card className="rounded-2xl border-pf-danger-soft bg-pf-danger-soft/40 p-4 text-sm font-medium text-pf-danger">
            {catalogErr}
          </Card>
        ) : null}

        {catalogLoading ? (
          <Card className="rounded-2xl p-8 text-center text-sm font-medium text-pf-muted">
            Cargando catálogo de reportes…
          </Card>
        ) : groupedCatalog.length === 0 ? (
          <Card className="rounded-2xl p-8 text-center">
            <p className="text-sm font-semibold text-pf-text">No hay reportes que coincidan con “{catalogSearch}”</p>
            <Button
              type="button"
              variant="secondary"
              className="mt-3"
              onClick={() => {
                setCatalogSearch("");
                setCategoryFilter("all");
              }}
            >
              Ver todos los reportes
            </Button>
          </Card>
        ) : (
          <div className="space-y-6">
            {groupedCatalog.map((group) => {
              const meta = CATEGORY_META[group.category];
              const Icon = meta.icon;
              return (
                <section key={group.category} className="space-y-3">
                  <div className="flex items-center gap-2.5">
                    <span className={`inline-flex h-8 w-8 items-center justify-center rounded-xl ${meta.badgeClass}`}>
                      <Icon className="h-4 w-4" strokeWidth={2} aria-hidden />
                    </span>
                    <h2 className="text-base font-bold tracking-tight text-pf-text">{meta.label}</h2>
                    <span className="rounded-full bg-pf-surface-muted px-2.5 py-0.5 text-xs font-semibold text-pf-text-tertiary">
                      {group.items.length}
                    </span>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {group.items.map((rep) => (
                      <button
                        key={rep.id}
                        type="button"
                        onClick={() => selectReport(rep.id)}
                        className="group flex flex-col justify-between rounded-2xl border border-pf-border bg-pf-surface-elevated p-4 text-left shadow-[var(--pf-shadow-warm-sm)] transition-all hover:border-pf-primary/50 hover:shadow-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-primary"
                      >
                        <div className="space-y-1.5">
                          <div className="flex items-start justify-between gap-2">
                            <span className="text-sm font-bold text-pf-text group-hover:text-pf-primary-hover">
                              {rep.title}
                            </span>
                            {rep.featured ? (
                              <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-pf-primary-soft px-2 py-0.5 text-[11px] font-semibold text-pf-primary-hover">
                                <Sparkles className="h-3 w-3" aria-hidden />
                                Clave
                              </span>
                            ) : null}
                          </div>
                          <p className="text-xs leading-relaxed text-pf-text-tertiary">{rep.description}</p>
                        </div>
                        <div className="mt-3 flex items-center justify-between border-t border-[var(--pf-border-soft)] pt-2.5 text-xs font-semibold text-pf-primary-hover">
                          <span>Abrir reporte</span>
                          <BarChart3 className="h-3.5 w-3.5 opacity-60 transition-transform group-hover:translate-x-0.5 group-hover:opacity-100" aria-hidden />
                        </div>
                      </button>
                    ))}
                  </div>
                </section>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  // ── ACTIVE REPORT VIEW ────────────────────────────────────────────────────
  const todayStr = new Intl.DateTimeFormat("es-HN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(new Date());

  return (
    <div className="space-y-4 pf-safe-page">
      {/* Top navigation & export bar */}
      <div className="flex flex-col gap-3 print:hidden lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2.5">
          <Button
            type="button"
            variant="secondary"
            className="min-h-10 shrink-0"
            onClick={() => {
              setActiveId(null);
              setPreviewMode(false);
            }}
          >
            <ArrowLeft className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
            Catálogo
          </Button>

          <Select
            aria-label="Cambiar de reporte"
            value={activeDef.id}
            onChange={(e) => selectReport(e.target.value)}
            className="!min-h-10 w-full max-w-xs font-semibold sm:w-auto"
          >
            {CATEGORY_ORDER.map((cat) => {
              const items = catalog.filter((r) => r.category === cat);
              if (!items.length) return null;
              return (
                <optgroup key={cat} label={CATEGORY_META[cat].label}>
                  {items.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.title}
                    </option>
                  ))}
                </optgroup>
              );
            })}
          </Select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant={previewMode ? "primary" : "secondary"}
            className="min-h-10"
            onClick={() => setPreviewMode((v) => !v)}
            disabled={!result}
          >
            <Eye className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
            {previewMode ? "Salir vista previa" : "Vista previa"}
          </Button>
          <Button
            type="button"
            variant="secondary"
            className="min-h-10"
            onClick={() => window.print()}
            disabled={!result || running}
          >
            <Printer className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
            Imprimir
          </Button>
          <Button
            type="button"
            variant="secondary"
            className="min-h-10"
            onClick={() => void handleExport("excel")}
            disabled={!result || exportBusy !== null}
          >
            <FileSpreadsheet className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
            {exportBusy === "excel" ? "Excel…" : "Excel"}
          </Button>
          <Button
            type="button"
            variant="secondary"
            className="min-h-10"
            onClick={() => void handleExport("pdf")}
            disabled={!result || exportBusy !== null}
          >
            <FileText className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
            {exportBusy === "pdf" ? "PDF…" : "PDF"}
          </Button>
          <Button
            type="button"
            variant="ghost"
            className="min-h-10"
            onClick={handleExportCsv}
            disabled={!result}
            title="Descargar CSV"
          >
            <FileDown className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
            CSV
          </Button>
        </div>
      </div>

      {/* Contextual filter card */}
      {!previewMode ? (
        <Card className="space-y-3 rounded-2xl p-4 print:hidden">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h1 className="text-xl font-bold tracking-tight text-pf-text">{activeDef.title}</h1>
              <p className="mt-0.5 text-xs text-pf-text-tertiary">{activeDef.description}</p>
            </div>
            <div className="flex items-center gap-2">
              {hasAnyNonDefaultFilter ? (
                <Button
                  type="button"
                  variant="ghost"
                  className="min-h-9 text-xs"
                  onClick={() => setFilters(EMPTY_FILTERS)}
                >
                  <FilterX className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
                  Limpiar filtros
                </Button>
              ) : null}
              <Button
                type="button"
                variant="secondary"
                className="min-h-9"
                onClick={() => void loadReport(activeDef, filters)}
                disabled={running}
              >
                <RefreshCw className={`h-4 w-4 shrink-0 ${running ? "animate-spin" : ""}`} strokeWidth={2} aria-hidden />
                Actualizar
              </Button>
            </div>
          </div>

          {activeDef.filters.length > 0 ? (
            <div className="space-y-3 border-t border-[var(--pf-border-soft)] pt-3">
              {activeFiltersSet.has("dateRange") ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="mr-1 text-xs font-semibold text-pf-text-tertiary">Periodo rápido:</span>
                  {[
                    { id: "today", label: "Hoy" },
                    { id: "7d", label: "7 días" },
                    { id: "month", label: "Este mes" },
                    { id: "prevMonth", label: "Mes pasado" },
                    { id: "all", label: "Todo" },
                  ].map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => applyDatePreset(p.id as "today" | "7d" | "month" | "prevMonth" | "all")}
                      className="rounded-lg border border-pf-border bg-pf-surface px-2.5 py-1 text-xs font-semibold text-pf-text-secondary transition-colors hover:border-pf-primary/50 hover:text-pf-primary-hover"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              ) : null}

              <div className="flex flex-wrap items-end gap-2.5">
                {activeFiltersSet.has("dateRange") ? (
                  <>
                    <label className="flex min-w-[144px] flex-col text-[11px] font-semibold uppercase tracking-[0.04em] text-pf-text-tertiary">
                      Desde
                      <Input
                        type="date"
                        className="mt-1 !h-9 !min-h-9 cursor-pointer text-sm"
                        value={filters.from}
                        onChange={(e) => setFilters((f) => ({ ...f, from: e.target.value }))}
                        onClick={(e) => (e.target as HTMLInputElement).showPicker?.()}
                      />
                    </label>
                    <label className="flex min-w-[144px] flex-col text-[11px] font-semibold uppercase tracking-[0.04em] text-pf-text-tertiary">
                      Hasta
                      <Input
                        type="date"
                        className="mt-1 !h-9 !min-h-9 cursor-pointer text-sm"
                        value={filters.to}
                        onChange={(e) => setFilters((f) => ({ ...f, to: e.target.value }))}
                        onClick={(e) => (e.target as HTMLInputElement).showPicker?.()}
                      />
                    </label>
                  </>
                ) : null}

                {activeFiltersSet.has("term") ? (
                  <label className="flex min-w-[155px] flex-col text-[11px] font-semibold uppercase tracking-[0.04em] text-pf-text-tertiary">
                    Forma de pago
                    <Select
                      className="mt-1 !h-9 !min-h-9 text-sm"
                      value={filters.term}
                      onChange={(e) => setFilters((f) => ({ ...f, term: e.target.value }))}
                    >
                      <option value="">Todas</option>
                      {SALE_TERMS_OPTIONS.map((t) => (
                        <option key={t.value} value={t.value}>
                          {t.label}
                        </option>
                      ))}
                    </Select>
                  </label>
                ) : null}

                {activeFiltersSet.has("customerId") ? (
                  <label className="flex min-w-[180px] flex-col text-[11px] font-semibold uppercase tracking-[0.04em] text-pf-text-tertiary">
                    Cliente
                    <Select
                      className="mt-1 !h-9 !min-h-9 text-sm"
                      value={filters.customerId}
                      onChange={(e) => setFilters((f) => ({ ...f, customerId: e.target.value }))}
                    >
                      <option value="">Todos los clientes</option>
                      {options.customers.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </Select>
                  </label>
                ) : null}

                {activeFiltersSet.has("supplierId") ? (
                  <label className="flex min-w-[180px] flex-col text-[11px] font-semibold uppercase tracking-[0.04em] text-pf-text-tertiary">
                    Proveedor
                    <Select
                      className="mt-1 !h-9 !min-h-9 text-sm"
                      value={filters.supplierId}
                      onChange={(e) => setFilters((f) => ({ ...f, supplierId: e.target.value }))}
                    >
                      <option value="">Todos los proveedores</option>
                      {options.suppliers.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </Select>
                  </label>
                ) : null}

                {activeFiltersSet.has("seller") ? (
                  <label className="flex min-w-[165px] flex-col text-[11px] font-semibold uppercase tracking-[0.04em] text-pf-text-tertiary">
                    Vendedor
                    <Select
                      className="mt-1 !h-9 !min-h-9 text-sm"
                      value={filters.seller}
                      onChange={(e) => setFilters((f) => ({ ...f, seller: e.target.value }))}
                    >
                      <option value="">Todos</option>
                      {options.sellers.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                      <option value="__none__">Sin vendedor</option>
                    </Select>
                  </label>
                ) : null}

                {activeFiltersSet.has("userId") ? (
                  <label className="flex min-w-[165px] flex-col text-[11px] font-semibold uppercase tracking-[0.04em] text-pf-text-tertiary">
                    Usuario / Cajero
                    <Select
                      className="mt-1 !h-9 !min-h-9 text-sm"
                      value={filters.userId}
                      onChange={(e) => setFilters((f) => ({ ...f, userId: e.target.value }))}
                    >
                      <option value="">Todos</option>
                      {options.users.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name}
                        </option>
                      ))}
                    </Select>
                  </label>
                ) : null}

                {activeFiltersSet.has("category") ? (
                  <label className="flex min-w-[165px] flex-col text-[11px] font-semibold uppercase tracking-[0.04em] text-pf-text-tertiary">
                    Categoría
                    <Select
                      className="mt-1 !h-9 !min-h-9 text-sm"
                      value={filters.category}
                      onChange={(e) => setFilters((f) => ({ ...f, category: e.target.value }))}
                    >
                      <option value="">Todas</option>
                      {options.categories.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </Select>
                  </label>
                ) : null}

                {activeFiltersSet.has("brand") ? (
                  <label className="flex min-w-[155px] flex-col text-[11px] font-semibold uppercase tracking-[0.04em] text-pf-text-tertiary">
                    Marca
                    <Select
                      className="mt-1 !h-9 !min-h-9 text-sm"
                      value={filters.brand}
                      onChange={(e) => setFilters((f) => ({ ...f, brand: e.target.value }))}
                    >
                      <option value="">Todas</option>
                      {options.brands.map((b) => (
                        <option key={b} value={b}>
                          {b}
                        </option>
                      ))}
                    </Select>
                  </label>
                ) : null}

                {activeFiltersSet.has("location") ? (
                  <label className="flex min-w-[165px] flex-col text-[11px] font-semibold uppercase tracking-[0.04em] text-pf-text-tertiary">
                    Ubicación / Bodega
                    <Select
                      className="mt-1 !h-9 !min-h-9 text-sm"
                      value={filters.location}
                      onChange={(e) => setFilters((f) => ({ ...f, location: e.target.value }))}
                    >
                      <option value="">Todas</option>
                      {options.locations.map((l) => (
                        <option key={l} value={l}>
                          {l}
                        </option>
                      ))}
                    </Select>
                  </label>
                ) : null}

                {activeFiltersSet.has("productId") ? (
                  <label className="flex min-w-[220px] flex-col text-[11px] font-semibold uppercase tracking-[0.04em] text-pf-text-tertiary">
                    Producto
                    <Select
                      className="mt-1 !h-9 !min-h-9 text-sm"
                      value={filters.productId}
                      onChange={(e) => setFilters((f) => ({ ...f, productId: e.target.value }))}
                    >
                      <option value="">Todos los productos</option>
                      {options.products.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label}
                        </option>
                      ))}
                    </Select>
                  </label>
                ) : null}

                {activeFiltersSet.has("expiringDays") ? (
                  <label className="flex min-w-[155px] flex-col text-[11px] font-semibold uppercase tracking-[0.04em] text-pf-text-tertiary">
                    Ventana vencimiento
                    <Select
                      className="mt-1 !h-9 !min-h-9 text-sm"
                      value={filters.expiringDays}
                      onChange={(e) => setFilters((f) => ({ ...f, expiringDays: e.target.value }))}
                    >
                      <option value="0">Solo ya vencidos</option>
                      <option value="15">Próximos 15 días</option>
                      <option value="30">Próximos 30 días</option>
                      <option value="60">Próximos 60 días</option>
                      <option value="90">Próximos 90 días</option>
                      <option value="180">Próximos 6 meses</option>
                    </Select>
                  </label>
                ) : null}
              </div>
            </div>
          ) : null}
        </Card>
      ) : null}

      {runErr ? (
        <Card className="rounded-2xl border-pf-danger-soft bg-pf-danger-soft/40 p-4 text-sm font-medium text-pf-danger print:hidden">
          {runErr}
        </Card>
      ) : null}

      {/* KPI cards (screen mode) */}
      {!previewMode && result && result.kpis.length > 0 ? (
        <div
          className={`grid gap-3 print:hidden ${
            result.kpis.length === 2
              ? "sm:grid-cols-2"
              : result.kpis.length === 3
                ? "sm:grid-cols-3"
                : "sm:grid-cols-2 lg:grid-cols-4"
          }`}
        >
          {result.kpis.map((k) => {
            const cardTone =
              k.tone === "primary"
                ? "border-pf-primary/25 bg-pf-primary-soft/30"
                : k.tone === "warning"
                  ? "border-pf-warning-soft bg-pf-warning-soft/25"
                  : k.tone === "danger"
                    ? "border-pf-danger-soft bg-pf-danger-soft/25"
                    : "";
            const valTone =
              k.tone === "success"
                ? "text-pf-success"
                : k.tone === "warning"
                  ? "text-pf-warning"
                  : k.tone === "danger"
                    ? "text-pf-danger"
                    : "text-pf-text";
            return (
              <Card key={k.label} className={`rounded-2xl p-4 sm:p-5 ${cardTone}`}>
                <p className="text-xs font-semibold uppercase tracking-[0.06em] text-pf-text-tertiary">{k.label}</p>
                <p className={`mt-2 text-2xl font-bold tabular-nums tracking-tight sm:text-3xl ${valTone}`}>
                  {formatKpiValue(k, sym)}
                </p>
                {k.hint ? <p className="mt-1 text-xs text-pf-muted">{k.hint}</p> : null}
              </Card>
            );
          })}
        </div>
      ) : null}

      {/* Printable Report Sheet + Data Table */}
      <div
        className={`pf-report-print-root overflow-hidden rounded-2xl border border-pf-border bg-white shadow-[var(--pf-shadow-warm-sm)] ${
          previewMode ? "mx-auto max-w-[1100px] p-6 sm:p-8" : ""
        }`}
      >
        {/* Official document header: always visible in Print & Vista Previa */}
        <header
          className={`${
            previewMode ? "block" : "hidden print:block"
          } mb-5 border-b border-neutral-300 pb-4 text-neutral-900`}
        >
          <div className="flex items-start justify-between gap-4">
            <div className="w-28 shrink-0">
              {company?.logoUrl ? (
                <img src={company.logoUrl} alt="" className="max-h-14 max-w-[110px] object-contain" />
              ) : null}
            </div>
            <div className="flex-1 text-center">
              <p className="text-base font-bold uppercase tracking-wide">
                {company?.name ?? organization?.name ?? "Empresa"}
              </p>
              {company?.slogan ? <p className="text-xs text-neutral-600">{company.slogan}</p> : null}
              <p className="text-xs text-neutral-600">
                {[
                  company?.taxId ? `${company.taxIdType ?? "RTN"}: ${company.taxId}` : null,
                  company?.phone ? `TEL: ${company.phone}` : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              <h2 className="mt-2 text-sm font-extrabold uppercase tracking-wider text-neutral-900">
                {result?.title ?? activeDef.title}
              </h2>
              <p className="text-xs text-neutral-600">{result?.subtitle ?? ""}</p>
            </div>
            <div className="w-28 shrink-0 text-right text-xs">
              <p className="font-bold uppercase text-neutral-500">Fecha</p>
              <p className="font-semibold tabular-nums text-neutral-800">{todayStr}</p>
            </div>
          </div>

          {result && result.kpis.length > 0 ? (
            <div className="mt-3 grid grid-cols-2 gap-2 rounded-lg border border-neutral-200 bg-neutral-50 p-2.5 text-xs sm:grid-cols-4">
              {result.kpis.map((k) => (
                <div key={k.label}>
                  <p className="text-[10px] font-bold uppercase text-neutral-500">{k.label}</p>
                  <p className="font-bold tabular-nums text-neutral-900">{formatKpiValue(k, sym)}</p>
                </div>
              ))}
            </div>
          ) : null}
        </header>

        {/* Inline table search bar (screen mode only) */}
        {!previewMode && result && result.rowCount > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--pf-border-soft)] bg-pf-surface/50 px-4 py-2.5 print:hidden">
            <span className="text-xs font-semibold text-pf-text-tertiary">
              {result.rowCount} {result.rowCount === 1 ? "registro" : "registros"} · {result.subtitle}
            </span>
            <div className="relative w-full sm:w-64">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-pf-muted"
                aria-hidden
              />
              <Input
                type="search"
                value={rowSearch}
                onChange={(e) => setRowSearch(e.target.value)}
                placeholder="Filtrar filas en pantalla…"
                className="!h-8 !min-h-8 w-full pl-8 text-xs"
                aria-label="Filtrar filas del reporte"
              />
            </div>
          </div>
        ) : null}

        {running && !result ? (
          <p className="p-10 text-center text-sm font-medium text-pf-muted">Generando reporte…</p>
        ) : !result || visibleSections.length === 0 ? (
          <p className="p-10 text-center text-sm font-medium text-pf-muted">
            {rowSearch.trim()
              ? "Ninguna fila coincide con el texto buscado."
              : "No hay datos para los filtros seleccionados."}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead className="sticky top-0 z-10">
                <tr className="pf-table-thead border-b border-pf-border text-left text-xs print:bg-neutral-100">
                  {result.columns.map((col) => (
                    <th
                      key={col.key}
                      className={`whitespace-nowrap px-3.5 py-2.5 font-semibold ${
                        col.align === "right" ? "text-right" : col.align === "center" ? "text-center" : "text-left"
                      }`}
                    >
                      {col.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="pf-table-body">
                {visibleSections.map((sec, sIdx) => (
                  <Fragment key={`${sec.groupTitle ?? "sec"}-${sIdx}`}>
                    {sec.groupTitle ? (
                      <tr className="border-y border-pf-border bg-pf-surface/80 print:bg-neutral-100">
                        <td
                          colSpan={result.columns.length}
                          className="px-3.5 py-2 text-xs font-bold capitalize tracking-wide text-pf-text"
                        >
                          {sec.groupTitle}
                        </td>
                      </tr>
                    ) : null}

                    {sec.rows.map((row, rIdx) => (
                      <tr key={rIdx} className="pf-table-row pf-table-row-hoverable">
                        {result.columns.map((col) => (
                          <td
                            key={col.key}
                            className={`px-3.5 py-2 ${
                              col.align === "right"
                                ? "whitespace-nowrap text-right tabular-nums"
                                : col.align === "center"
                                  ? "whitespace-nowrap text-center tabular-nums"
                                  : "text-left"
                            } ${col.key === "sku" || col.key === "factura" || col.key === "referencia" ? "font-mono text-xs text-pf-text-secondary" : "text-pf-text"}`}
                          >
                            {formatCellValue(row[col.key], col, sym)}
                          </td>
                        ))}
                      </tr>
                    ))}

                    {sec.subtotals && Object.keys(sec.subtotals).length > 0 && !rowSearch.trim() ? (
                      <tr className="border-t border-pf-border-strong bg-pf-surface/40 font-semibold text-pf-text print:bg-neutral-50">
                        {result.columns.map((col, idx) => (
                          <td
                            key={col.key}
                            className={`whitespace-nowrap px-3.5 py-2 tabular-nums ${
                              col.align === "right" ? "text-right" : col.align === "center" ? "text-center" : "text-left"
                            }`}
                          >
                            {idx === 0
                              ? "Subtotal"
                              : sec.subtotals && col.key in sec.subtotals
                                ? formatCellValue(sec.subtotals[col.key], col, sym)
                                : ""}
                          </td>
                        ))}
                      </tr>
                    ) : null}
                  </Fragment>
                ))}
              </tbody>

              {result.totals && Object.keys(result.totals).length > 0 && !rowSearch.trim() ? (
                <tfoot>
                  <tr className="border-t-2 border-pf-text bg-pf-primary-soft/30 font-bold text-pf-text print:bg-neutral-100">
                    {result.columns.map((col, idx) => (
                      <td
                        key={col.key}
                        className={`whitespace-nowrap px-3.5 py-2.5 tabular-nums ${
                          col.align === "right" ? "text-right" : col.align === "center" ? "text-center" : "text-left"
                        }`}
                      >
                        {idx === 0
                          ? "RESUMEN"
                          : result.totals && col.key in result.totals
                            ? formatCellValue(result.totals[col.key], col, sym)
                            : ""}
                      </td>
                    ))}
                  </tr>
                </tfoot>
              ) : null}
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
