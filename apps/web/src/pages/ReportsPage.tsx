import { FileDown, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Navigate } from "react-router-dom";
import { apiFetch } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { hasPermission, PERMISSION_KEYS } from "../lib/permissions";
import { Button, Card, Input } from "../components/ui";
import { formatMoney } from "../lib/format";

type SalesSummary = { count: number; subtotal: number; tax: number; total: number };
type InvRow = { id: string; sku: string; name: string; stock: number; cost: number; price: number; minStock: number };
type InventoryReport = {
  products: InvRow[];
  stockValueAtCost: number;
  lowStock: InvRow[];
};
type TopRow = { productId: string; sku: string; name: string; qty: number; lineTotal: number };
type SellerRow = { seller: string; count: number; total: number };

type ExpensesSummary = {
  count: number;
  total: number;
  byCategory: { category: string; total: number; count: number }[];
};

type PayrollPeriodRow = {
  id: string;
  year: number;
  month: number;
  status: string;
  lineCount: number;
  totalGross: number;
  totalDeductions: number;
  totalNet: number;
};

type TabId = "ventas" | "vendedores" | "inventario" | "top" | "gastos" | "planillas";

function toCsv(rows: Record<string, string | number>[], headers: string[]): string {
  const esc = (v: string | number) => {
    const s = String(v);
    if (s.includes(",") || s.includes('"') || s.includes("\n")) return `"${s.replace(/"/g, '""')}"`;
    return s;
  };
  const line = (obj: Record<string, string | number>) => headers.map((h) => esc(obj[h] ?? "")).join(",");
  return [headers.join(","), ...rows.map(line)].join("\n");
}

function downloadText(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

function monthLabel(year: number, month: number): string {
  const d = new Date(year, month - 1, 1);
  return d.toLocaleDateString("es-HN", { month: "long", year: "numeric" });
}

export function ReportsPage() {
  const { token, organization, user } = useAuth();
  const sym = organization?.currencySymbol ?? "L";
  const isAdmin = user?.role === "admin";
  const canExpensesTab = isAdmin || hasPermission(user, PERMISSION_KEYS.EXPENSES_VIEW);
  const canPayrollTab = isAdmin || hasPermission(user, PERMISSION_KEYS.PAYROLL_VIEW);
  const [tab, setTab] = useState<TabId>("ventas");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [salesSum, setSalesSum] = useState<SalesSummary | null>(null);
  const [inventory, setInventory] = useState<InventoryReport | null>(null);
  const [topRows, setTopRows] = useState<TopRow[]>([]);
  const [sellerRows, setSellerRows] = useState<SellerRow[]>([]);
  const [expensesSum, setExpensesSum] = useState<ExpensesSummary | null>(null);
  const [payrollRows, setPayrollRows] = useState<PayrollPeriodRow[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (tab === "gastos" && !canExpensesTab) setTab("ventas");
    if (tab === "planillas" && !canPayrollTab) setTab("ventas");
  }, [canExpensesTab, canPayrollTab, tab]);

  const loadSales = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (from) params.set("from", from);
      if (to) params.set("to", to);
      const qs = params.toString();
      const data = await apiFetch<SalesSummary>(`/api/reports/sales-summary${qs ? `?${qs}` : ""}`, { token });
      setSalesSum(data);
    } catch {
      setSalesSum(null);
    } finally {
      setLoading(false);
    }
  }, [token, from, to]);

  const loadInv = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      const data = await apiFetch<InventoryReport>("/api/reports/inventory", { token });
      setInventory(data);
    } catch {
      setInventory(null);
    } finally {
      setLoading(false);
    }
  }, [token]);

  const loadTop = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (from) params.set("from", from);
      if (to) params.set("to", to);
      params.set("limit", "30");
      const qs = params.toString();
      const data = await apiFetch<{ rows: TopRow[] }>(`/api/reports/top-products?${qs}`, { token });
      setTopRows(data.rows ?? []);
    } catch {
      setTopRows([]);
    } finally {
      setLoading(false);
    }
  }, [token, from, to]);

  const loadSellers = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (from) params.set("from", from);
      if (to) params.set("to", to);
      const qs = params.toString();
      const data = await apiFetch<{ rows: SellerRow[] }>(`/api/reports/sales-by-seller${qs ? `?${qs}` : ""}`, { token });
      setSellerRows(data.rows ?? []);
    } catch {
      setSellerRows([]);
    } finally {
      setLoading(false);
    }
  }, [token, from, to]);

  const loadExpenses = useCallback(async () => {
    if (!token || !canExpensesTab) return;
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (from) params.set("from", from);
      if (to) params.set("to", to);
      const qs = params.toString();
      const data = await apiFetch<ExpensesSummary>(`/api/reports/expenses-summary${qs ? `?${qs}` : ""}`, { token });
      setExpensesSum(data);
    } catch {
      setExpensesSum(null);
    } finally {
      setLoading(false);
    }
  }, [token, from, to, canExpensesTab]);

  const loadPayroll = useCallback(async () => {
    if (!token || !canPayrollTab) return;
    setLoading(true);
    try {
      const data = await apiFetch<{ periods: PayrollPeriodRow[] }>("/api/reports/payroll-summary", { token });
      setPayrollRows(data.periods ?? []);
    } catch {
      setPayrollRows([]);
    } finally {
      setLoading(false);
    }
  }, [token, canPayrollTab]);

  useEffect(() => {
    if (tab === "ventas") loadSales();
    if (tab === "inventario") loadInv();
    if (tab === "top") loadTop();
    if (tab === "vendedores") loadSellers();
    if (tab === "gastos") loadExpenses();
    if (tab === "planillas") loadPayroll();
  }, [tab, loadSales, loadInv, loadTop, loadExpenses, loadPayroll]);

  function exportSalesCsv() {
    if (!salesSum) return;
    const rows = [
      { concepto: "Ventas (conteo)", valor: salesSum.count },
      { concepto: "Subtotal", valor: salesSum.subtotal },
      { concepto: "Impuesto", valor: salesSum.tax },
      { concepto: "Total", valor: salesSum.total },
    ];
    downloadText("reporte-ventas-resumen.csv", toCsv(rows, ["concepto", "valor"]), "text/csv;charset=utf-8");
  }

  function exportTopCsv() {
    const rows = topRows.map((r) => ({
      sku: r.sku,
      nombre: r.name,
      cantidad: r.qty,
      importe: r.lineTotal,
    }));
    downloadText("top-productos.csv", toCsv(rows, ["sku", "nombre", "cantidad", "importe"]), "text/csv;charset=utf-8");
  }

  function exportSellersCsv() {
    const rows = sellerRows.map((r) => ({ vendedor: r.seller, ventas: r.count, total: r.total }));
    downloadText("ventas-por-vendedor.csv", toCsv(rows, ["vendedor", "ventas", "total"]), "text/csv;charset=utf-8");
  }

  function exportExpensesCsv() {
    if (!expensesSum) return;
    const rows = expensesSum.byCategory.map((r) => ({
      categoria: r.category,
      registros: r.count,
      total: r.total,
    }));
    downloadText(
      "reporte-gastos-por-categoria.csv",
      toCsv(rows, ["categoria", "registros", "total"]),
      "text/csv;charset=utf-8"
    );
  }

  function exportPayrollCsv() {
    const rows = payrollRows.map((p) => ({
      periodo: `${p.year}-${String(p.month).padStart(2, "0")}`,
      estado: p.status,
      empleados: p.lineCount,
      bruto: p.totalGross,
      deducciones: p.totalDeductions,
      neto: p.totalNet,
    }));
    downloadText("reporte-planillas-resumen.csv", toCsv(rows, ["periodo", "estado", "empleados", "bruto", "deducciones", "neto"]), "text/csv;charset=utf-8");
  }

  function exportInventoryCsv() {
    if (!inventory) return;
    const rows = inventory.products.map((p) => ({
      sku: p.sku,
      nombre: p.name,
      stock: p.stock,
      minimo: p.minStock,
      bajo_minimo: p.stock <= p.minStock ? "si" : "no",
      costo: p.cost,
      precio: p.price,
    }));
    downloadText(
      "reporte-inventario-productos.csv",
      toCsv(rows, ["sku", "nombre", "stock", "minimo", "bajo_minimo", "costo", "precio"]),
      "text/csv;charset=utf-8"
    );
  }

  if (!hasPermission(user, PERMISSION_KEYS.REPORTS_VIEW)) {
    return <Navigate to="/" replace />;
  }

  const tabs: { id: TabId; label: string; needsExpenses?: boolean; needsPayroll?: boolean }[] = [
    { id: "ventas", label: "Ventas" },
    { id: "inventario", label: "Inventario" },
    { id: "vendedores", label: "Por vendedor" },
    { id: "top", label: "Top productos" },
    { id: "gastos", label: "Gastos", needsExpenses: true },
    { id: "planillas", label: "Planillas (RH)", needsPayroll: true },
  ];

  const visibleTabs = tabs.filter((t) => {
    if (t.needsExpenses) return canExpensesTab;
    if (t.needsPayroll) return canPayrollTab;
    return true;
  });

  return (
    <div className="space-y-5 pf-safe-page">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-pf-text">Reportes</h1>
          <p className="mt-1 text-sm text-pf-text-tertiary">
            Resumen de ventas, existencias y productos más vendidos
            {canExpensesTab || canPayrollTab ? ", junto con gastos y planillas" : ""}. Filtre por fechas y exporte a CSV cuando lo necesite.
          </p>
        </div>
      </div>

      <Card className="space-y-3 rounded-2xl p-3 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <nav
            className="flex flex-wrap gap-1.5 rounded-xl bg-pf-surface p-1"
            aria-label="Tipo de reporte"
          >
            {visibleTabs.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`min-h-9 whitespace-nowrap touch-manipulation rounded-lg px-3.5 py-1.5 text-sm font-semibold transition-all ${
                  tab === t.id
                    ? "bg-pf-surface-elevated text-pf-primary-hover shadow-[var(--pf-shadow-warm-sm)]"
                    : "text-pf-text-secondary hover:text-pf-text"
                }`}
              >
                {t.label}
              </button>
            ))}
          </nav>

          {tab === "inventario" || tab === "planillas" ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                className="min-h-9 shrink-0"
                onClick={() => {
                  if (tab === "inventario") loadInv();
                  if (tab === "planillas") loadPayroll();
                }}
              >
                <RefreshCw className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                Actualizar
              </Button>
              {tab === "inventario" ? (
                <Button type="button" variant="secondary" className="min-h-9 shrink-0" onClick={exportInventoryCsv} disabled={!inventory?.products.length}>
                  <FileDown className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                  CSV inventario
                </Button>
              ) : null}
              {tab === "planillas" && canPayrollTab ? (
                <Button type="button" variant="secondary" className="min-h-9 shrink-0" onClick={exportPayrollCsv} disabled={payrollRows.length === 0}>
                  <FileDown className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                  CSV resumen
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>

        {(tab === "ventas" || tab === "vendedores" || tab === "top" || tab === "gastos") && (
          <div className="flex flex-wrap items-end justify-between gap-3 border-t border-[var(--pf-border-soft)] pt-3">
            <div className="flex flex-wrap items-end gap-2.5">
              <label className="flex min-w-[144px] flex-1 flex-col text-[11px] font-semibold uppercase tracking-[0.04em] text-pf-text-tertiary sm:flex-none">
                Desde
                <Input
                  type="date"
                  className="mt-1 !h-9 !min-h-9 text-sm"
                  value={from}
                  onChange={(e) => setFrom(e.target.value)}
                />
              </label>
              <label className="flex min-w-[144px] flex-1 flex-col text-[11px] font-semibold uppercase tracking-[0.04em] text-pf-text-tertiary sm:flex-none">
                Hasta
                <Input
                  type="date"
                  className="mt-1 !h-9 !min-h-9 text-sm"
                  value={to}
                  onChange={(e) => setTo(e.target.value)}
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                className="min-h-9 shrink-0"
                onClick={() => {
                  if (tab === "ventas") loadSales();
                  if (tab === "top") loadTop();
                  if (tab === "vendedores") loadSellers();
                  if (tab === "gastos") loadExpenses();
                }}
              >
                <RefreshCw className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                Actualizar
              </Button>
              {tab === "ventas" && (
                <Button type="button" variant="secondary" className="min-h-9 shrink-0" onClick={exportSalesCsv} disabled={!salesSum}>
                  <FileDown className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                  Exportar CSV
                </Button>
              )}
              {tab === "vendedores" && (
                <Button type="button" variant="secondary" className="min-h-9 shrink-0" onClick={exportSellersCsv} disabled={sellerRows.length === 0}>
                  <FileDown className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                  Exportar CSV
                </Button>
              )}
              {tab === "top" && (
                <Button type="button" variant="secondary" className="min-h-9 shrink-0" onClick={exportTopCsv} disabled={topRows.length === 0}>
                  <FileDown className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                  Exportar CSV
                </Button>
              )}
              {tab === "gastos" && canExpensesTab && (
                <Button type="button" variant="secondary" className="min-h-9 shrink-0" onClick={exportExpensesCsv} disabled={!expensesSum?.byCategory.length}>
                  <FileDown className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                  CSV por categoría
                </Button>
              )}
            </div>
          </div>
        )}
      </Card>

      {loading ? (
        <p className="pf-card-surface rounded-2xl px-4 py-6 text-center text-sm font-medium text-pf-muted">
          Cargando…
        </p>
      ) : null}

      {tab === "ventas" && salesSum ? (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Card className="rounded-2xl p-5">
              <p className="text-xs font-semibold uppercase tracking-[0.06em] text-pf-text-tertiary">
                Tickets / ventas
              </p>
              <p className="mt-2 text-3xl font-bold tabular-nums tracking-tight text-pf-text">
                {salesSum.count}
              </p>
              <p className="mt-1 text-xs text-pf-muted">Documentos emitidos en el rango</p>
            </Card>
            <Card className="rounded-2xl p-5">
              <p className="text-xs font-semibold uppercase tracking-[0.06em] text-pf-text-tertiary">
                Subtotal gravado
              </p>
              <p className="mt-2 text-3xl font-bold tabular-nums tracking-tight text-pf-text">
                {formatMoney(sym, salesSum.subtotal)}
              </p>
              <p className="mt-1 text-xs text-pf-muted">Base antes de impuestos</p>
            </Card>
            <Card className="rounded-2xl p-5">
              <p className="text-xs font-semibold uppercase tracking-[0.06em] text-pf-text-tertiary">
                Impuesto (ISV)
              </p>
              <p className="mt-2 text-3xl font-bold tabular-nums tracking-tight text-pf-text">
                {formatMoney(sym, salesSum.tax)}
              </p>
              <p className="mt-1 text-xs text-pf-muted">Total de impuestos recaudados</p>
            </Card>
            <Card className="rounded-2xl border-pf-primary/25 bg-pf-primary-soft/35 p-5">
              <p className="text-xs font-semibold uppercase tracking-[0.06em] text-pf-primary-hover">
                Total vendido
              </p>
              <p className="mt-2 text-3xl font-bold tabular-nums tracking-tight text-pf-text">
                {formatMoney(sym, salesSum.total)}
              </p>
              <p className="mt-1 text-xs text-pf-text-secondary">
                Ticket promedio: {formatMoney(sym, salesSum.count ? salesSum.total / salesSum.count : 0)}
              </p>
            </Card>
          </div>
          <Card className="rounded-2xl px-5 py-3.5 text-sm text-pf-text-secondary">
            Mostrando todas las ventas activas
            {from || to ? ` entre ${from || "el inicio"} y ${to || "hoy"}` : " del historial completo"}.
          </Card>
        </div>
      ) : null}

      {tab === "inventario" && inventory ? (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Card className="rounded-2xl p-5">
              <p className="text-xs font-semibold uppercase tracking-[0.06em] text-pf-text-tertiary">
                Valor inventario a costo
              </p>
              <p className="mt-2 text-3xl font-bold tabular-nums tracking-tight text-pf-text">
                {formatMoney(sym, inventory.stockValueAtCost)}
              </p>
              <p className="mt-1 text-xs text-pf-muted">{inventory.products.length} productos activos</p>
            </Card>
            <Card className="rounded-2xl p-5">
              <p className="text-xs font-semibold uppercase tracking-[0.06em] text-pf-text-tertiary">
                Artículos bajo mínimo
              </p>
              <p className={`mt-2 text-3xl font-bold tabular-nums tracking-tight ${inventory.lowStock.length > 0 ? "text-pf-warning" : "text-pf-success"}`}>
                {inventory.lowStock.length}
              </p>
              <p className="mt-1 text-xs text-pf-muted">
                {inventory.lowStock.length > 0 ? "Requieren reposición pronta" : "Todo el stock sobre el mínimo"}
              </p>
            </Card>
          </div>
          <Card className="pf-table-shell overflow-x-auto rounded-2xl p-0">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="sticky top-0 z-10">
                <tr className="pf-table-thead text-left text-xs">
                  <th className="px-4 py-3">SKU</th>
                  <th className="px-4 py-3">Nombre</th>
                  <th className="px-4 py-3 text-right">Stock</th>
                  <th className="px-4 py-3 text-right">Costo</th>
                  <th className="px-4 py-3 text-right">Precio</th>
                </tr>
              </thead>
              <tbody className="pf-table-body">
                {inventory.products.slice(0, 200).map((p) => (
                  <tr key={p.id} className="pf-table-row pf-table-row-hoverable">
                    <td className="px-4 py-2.5 font-mono text-xs text-pf-muted">{p.sku}</td>
                    <td className="px-4 py-2.5 font-medium text-pf-text">{p.name}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{p.stock}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{formatMoney(sym, p.cost)}</td>
                    <td className="px-4 py-2.5 text-right font-semibold tabular-nums">{formatMoney(sym, p.price)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </div>
      ) : null}

      {tab === "vendedores" ? (
        <Card className="pf-table-shell overflow-x-auto rounded-2xl p-0">
          <div className="border-b border-[var(--pf-border-soft)] bg-pf-surface/50 px-4 py-2.5">
            <p className="text-xs text-pf-muted">Ventas registradas por cada vendedor en el rango seleccionado. Útil para cálculo de comisiones.</p>
          </div>
          <table className="w-full min-w-[420px] text-sm">
            <thead className="sticky top-0 z-10">
              <tr className="pf-table-thead text-left text-xs">
                <th className="px-4 py-3">Vendedor</th>
                <th className="px-4 py-3 text-right">Ventas</th>
                <th className="px-4 py-3 text-right">Total vendido</th>
                <th className="px-4 py-3 text-right">Promedio por venta</th>
              </tr>
            </thead>
            <tbody className="pf-table-body">
              {sellerRows.map((r) => (
                <tr key={r.seller} className="pf-table-row pf-table-row-hoverable">
                  <td className={`px-4 py-2.5 ${r.seller === "Sin vendedor" ? "text-pf-muted" : "font-medium text-pf-text"}`}>{r.seller}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums">{r.count}</td>
                  <td className="px-4 py-2.5 text-right font-semibold tabular-nums">{formatMoney(sym, r.total)}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums">{formatMoney(sym, r.count ? r.total / r.count : 0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!loading && sellerRows.length === 0 ? <p className="p-8 text-center text-sm font-medium text-pf-muted">Sin ventas en el rango</p> : null}
        </Card>
      ) : null}

      {tab === "top" ? (
        <Card className="pf-table-shell overflow-x-auto rounded-2xl p-0">
          <table className="w-full min-w-[520px] text-sm">
            <thead className="sticky top-0 z-10">
              <tr className="pf-table-thead text-left text-xs">
                <th className="px-4 py-3">SKU</th>
                <th className="px-4 py-3">Producto</th>
                <th className="px-4 py-3 text-right">Cant. vendida</th>
                <th className="px-4 py-3 text-right">Importe líneas</th>
              </tr>
            </thead>
            <tbody className="pf-table-body">
              {topRows.map((r) => (
                <tr key={r.productId} className="pf-table-row pf-table-row-hoverable">
                  <td className="px-4 py-2.5 font-mono text-xs text-pf-muted">{r.sku}</td>
                  <td className="px-4 py-2.5 font-medium text-pf-text">{r.name}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums">{r.qty}</td>
                  <td className="px-4 py-2.5 text-right font-semibold tabular-nums">{formatMoney(sym, r.lineTotal)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!loading && topRows.length === 0 ? (
            <p className="p-8 text-center text-sm font-medium text-pf-muted">Sin datos en el rango</p>
          ) : null}
        </Card>
      ) : null}

      {tab === "gastos" && canExpensesTab && expensesSum ? (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Card className="rounded-2xl p-5">
              <p className="text-xs font-semibold uppercase tracking-[0.06em] text-pf-text-tertiary">
                Total gastos (rango)
              </p>
              <p className="mt-2 text-3xl font-bold tabular-nums tracking-tight text-pf-text">
                {formatMoney(sym, expensesSum.total)}
              </p>
              <p className="mt-1 text-xs text-pf-muted">Suma de todos los movimientos</p>
            </Card>
            <Card className="rounded-2xl p-5">
              <p className="text-xs font-semibold uppercase tracking-[0.06em] text-pf-text-tertiary">
                Movimientos registrados
              </p>
              <p className="mt-2 text-3xl font-bold tabular-nums tracking-tight text-pf-text">
                {expensesSum.count}
              </p>
              <p className="mt-1 text-xs text-pf-muted">{expensesSum.byCategory.length} categorías con actividad</p>
            </Card>
          </div>
          <Card className="pf-table-shell overflow-x-auto rounded-2xl p-0">
            <table className="w-full min-w-[480px] text-sm">
              <thead className="sticky top-0 z-10">
                <tr className="pf-table-thead text-left text-xs">
                  <th className="px-4 py-3">Categoría</th>
                  <th className="px-4 py-3 text-right">Registros</th>
                  <th className="px-4 py-3 text-right">Total</th>
                </tr>
              </thead>
              <tbody className="pf-table-body">
                {expensesSum.byCategory.map((r) => (
                  <tr key={r.category} className="pf-table-row pf-table-row-hoverable">
                    <td className="px-4 py-2.5 font-medium text-pf-text">{r.category}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{r.count}</td>
                    <td className="px-4 py-2.5 text-right font-semibold tabular-nums">{formatMoney(sym, r.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!loading && expensesSum.byCategory.length === 0 ? (
              <p className="p-8 text-center text-sm font-medium text-pf-muted">Sin gastos en el rango</p>
            ) : null}
          </Card>
        </div>
      ) : null}

      {tab === "planillas" && canPayrollTab ? (
        <Card className="pf-table-shell overflow-x-auto rounded-2xl p-0">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="sticky top-0 z-10">
              <tr className="pf-table-thead text-left text-xs">
                <th className="px-4 py-3">Periodo</th>
                <th className="px-4 py-3">Estado</th>
                <th className="px-4 py-3 text-right">Empleados</th>
                <th className="px-4 py-3 text-right">Bruto</th>
                <th className="px-4 py-3 text-right">Deducciones</th>
                <th className="px-4 py-3 text-right">Neto</th>
              </tr>
            </thead>
            <tbody className="pf-table-body">
              {payrollRows.map((p) => (
                <tr key={p.id} className="pf-table-row pf-table-row-hoverable">
                  <td className="px-4 py-2.5 capitalize font-medium text-pf-text">{monthLabel(p.year, p.month)}</td>
                  <td className="px-4 py-2.5">{p.status}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums">{p.lineCount}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums">{formatMoney(sym, p.totalGross)}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums">{formatMoney(sym, p.totalDeductions)}</td>
                  <td className="px-4 py-2.5 text-right font-semibold tabular-nums">{formatMoney(sym, p.totalNet)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!loading && payrollRows.length === 0 ? (
            <p className="p-8 text-center text-sm font-medium text-pf-muted">Sin planillas registradas</p>
          ) : null}
        </Card>
      ) : null}
    </div>
  );
}
