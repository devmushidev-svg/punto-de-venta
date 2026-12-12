import { Columns3, FilterX, History, PackagePlus, PackageSearch, Pencil, Printer, RefreshCw, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { apiDownload, apiFetch } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { ExcelImportButton } from "../components/ExcelImportButton";
import { NewProductModal } from "../components/NewProductModal";
import { hasPermission, PERMISSION_KEYS } from "../lib/permissions";
import { Button, Card, EmptyState, Input, Modal, PaginationBar, Select } from "../components/ui";
import { formatDateOnly, formatMoney } from "../lib/format";
import type { PaginatedResponse, Product, ProductMovement, Supplier } from "../types";

function productAvailability(product: Product) {
  if (!product.active) {
    return { label: "Inactivo", className: "border-pf-border bg-pf-surface-muted text-pf-muted" };
  }
  if (product.productType === "SERVICIO") {
    return { label: "Servicio", className: "border-pf-primary/25 bg-pf-primary-soft/60 text-pf-primary-hover" };
  }
  if (product.productType === "KIT") {
    return { label: "Combo", className: "border-pf-primary/25 bg-pf-primary-soft/60 text-pf-primary-hover" };
  }
  if (product.stock <= 0) {
    return { label: "Agotado", className: "border-pf-danger-soft bg-pf-danger-soft/70 text-pf-danger" };
  }
  if (product.stock <= product.minStock) {
    return { label: "Bajo mínimo", className: "border-pf-warning-soft bg-pf-warning-soft/70 text-pf-warning" };
  }
  return { label: "Disponible", className: "border-pf-success-soft bg-pf-success-soft/70 text-pf-success" };
}

function productStockValue(product: Product) {
  if (product.productType === "SERVICIO") return "No aplica";
  if (product.productType === "KIT") return "Por componentes";
  return `${product.stock} ${product.unit}`;
}

export function ProductsPage() {
  const { token, user, organization } = useAuth();
  const sym = organization?.currencySymbol ?? "L";
  const admin = user?.role === "admin";
  /** Crear y editar productos: admin o permiso products.edit. Etiquetas, bodegas y borrar siguen siendo de admin. */
  const canEditProducts = hasPermission(user, PERMISSION_KEYS.PRODUCTS_EDIT);
  const [q, setQ] = useState("");
  const [stockFilter, setStockFilter] = useState<"" | "with" | "without" | "low">("");
  const [supplierId, setSupplierId] = useState("");
  const [expiresAfter, setExpiresAfter] = useState("");
  const [expiresBefore, setExpiresBefore] = useState("");
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [list, setList] = useState<Product[]>([]);
  const [selectedIdx, setSelectedIdx] = useState<number>(-1);
  const [showExtraCols, setShowExtraCols] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize] = useState(50);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [modal, setModal] = useState<"new" | "edit" | null>(null);
  const [editing, setEditing] = useState<Product | null>(null);
  const [movementsFor, setMovementsFor] = useState<Product | null>(null);
  /** Borrar es solo de administradores (la API usa requireAdmin). */
  const [deleting, setDeleting] = useState<Product | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteErr, setDeleteErr] = useState("");
  const [deleteNotice, setDeleteNotice] = useState("");
  const [movements, setMovements] = useState<ProductMovement[]>([]);
  const [movementsLoading, setMovementsLoading] = useState(false);
  const [movementsErr, setMovementsErr] = useState("");
  const [labelPick, setLabelPick] = useState<Record<string, boolean>>({});
  const [labelsErr, setLabelsErr] = useState("");

  const labelSelectedCount = useMemo(() => Object.values(labelPick).filter(Boolean).length, [labelPick]);
  const productSuggestions = useMemo(() => {
    const categories = new Set<string>();
    const locations = new Set<string>();
    const brands = new Set<string>();
    for (const p of list) {
      if (p.category?.trim()) categories.add(p.category.trim());
      if (p.location?.trim()) locations.add(p.location.trim());
      if (p.brand?.trim()) brands.add(p.brand.trim());
    }
    return {
      categories: [...categories],
      locations: [...locations],
      brands: [...brands],
    };
  }, [list]);

  useEffect(() => {
    if (!token) return;
    apiFetch<Supplier[]>("/api/suppliers", { token }).then(setSuppliers).catch(() => setSuppliers([]));
  }, [token]);

  const load = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (q.trim()) params.set("q", q.trim());
      if (stockFilter) params.set("stock", stockFilter);
      if (supplierId) params.set("supplierId", supplierId);
      params.set("paginated", "1");
      params.set("page", String(page));
      params.set("pageSize", String(pageSize));
      if (expiresAfter.trim()) params.set("expiresAfter", expiresAfter.trim());
      if (expiresBefore.trim()) params.set("expiresBefore", expiresBefore.trim());
      const qs = params.toString();
      const path = `/api/products${qs ? `?${qs}` : ""}`;
      const data = await apiFetch<PaginatedResponse<Product>>(path, { token });
      setList(data.items);
      setTotal(data.total);
    } catch {
      setList([]);
      setTotal(0);
    } finally {
      setLoading(false);
    }
  }, [token, q, stockFilter, supplierId, page, pageSize, expiresAfter, expiresBefore]);

  useEffect(() => {
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
  }, [load]);

  function askDelete(p: Product) {
    setDeleteErr("");
    setDeleting(p);
  }

  async function confirmDelete() {
    if (!token || !deleting || deleteBusy) return;
    setDeleteBusy(true);
    setDeleteErr("");
    try {
      const res = await apiFetch<{ ok: boolean; deactivated?: boolean }>(`/api/products/${deleting.id}`, {
        method: "DELETE",
        token,
      });
      setDeleteNotice(
        res.deactivated
          ? `«${deleting.name}» tiene ventas o compras: se desactivó para no perder el historial.`
          : `«${deleting.name}» se borró del catálogo.`,
      );
      setDeleting(null);
      void load();
    } catch (e) {
      setDeleteErr(e instanceof Error ? e.message : "No se pudo borrar el producto.");
    } finally {
      setDeleteBusy(false);
    }
  }

  useEffect(() => {
    setPage(1);
  }, [q, stockFilter, supplierId, expiresAfter, expiresBefore]);

  useEffect(() => {
    if (!token || !movementsFor?.id) return;
    let cancelled = false;
    setMovementsLoading(true);
    setMovementsErr("");
    apiFetch<{ movements: ProductMovement[] }>(`/api/products/${movementsFor.id}/movements?limit=100`, { token })
      .then((r) => {
        if (!cancelled) setMovements(r.movements);
      })
      .catch((e) => {
        if (!cancelled) setMovementsErr(e instanceof Error ? e.message : "Error");
      })
      .finally(() => {
        if (!cancelled) setMovementsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token, movementsFor?.id]);

  function closeModal() {
    setModal(null);
    setEditing(null);
  }

  function closeMovementsModal() {
    setMovementsFor(null);
    setMovements([]);
    setMovementsErr("");
  }

  function clearFilters() {
    setQ("");
    setStockFilter("");
    setSupplierId("");
    setExpiresAfter("");
    setExpiresBefore("");
    setLabelPick({});
    setLabelsErr("");
  }

  async function openLabelsPreview() {
    setLabelsErr("");
    if (!token || !admin) return;
    const ids = Object.keys(labelPick).filter((id) => labelPick[id]);
    if (!ids.length) {
      setLabelsErr("Seleccione al menos un producto para imprimir etiquetas.");
      return;
    }
    try {
      const blob = await apiDownload(`/api/products/labels/preview?ids=${encodeURIComponent(ids.slice(0, 200).join(","))}`, token);
      const url = URL.createObjectURL(blob);
      const w = window.open(url, "_blank", "noopener,noreferrer");
      if (!w) setLabelsErr("Permita ventanas emergentes para ver la vista previa de etiquetas.");
      setTimeout(() => URL.revokeObjectURL(url), 120_000);
    } catch (e) {
      setLabelsErr(e instanceof Error ? e.message : "Error al generar etiquetas");
    }
  }

  function openNew() {
    setEditing(null);
    setModal("new");
  }

  function openEdit(p: Product) {
    setEditing(p);
    setModal("edit");
  }

  useEffect(() => {
    if (!canEditProducts) return;
    function onKey(e: KeyboardEvent) {
      if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === "n" || e.key === "N")) {
        e.preventDefault();
        openNew();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [canEditProducts]);

  const allVisibleLabeled = admin && list.length > 0 && list.every((p) => labelPick[p.id]);
  const someVisibleLabeled = admin && list.some((p) => labelPick[p.id]);
  const hasFilters = Boolean(q.trim() || stockFilter || supplierId || expiresAfter || expiresBefore);

  return (
    <div className="flex min-h-0 flex-col space-y-4 pf-safe-page">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-pf-text">Productos</h1>
          <p className="mt-1 text-sm text-pf-text-tertiary">
            {total} {total === 1 ? "artículo" : "artículos"} en catálogo<span className="pf-keyboard-hint"> · Use ↑ ↓ y Enter para abrir rápido</span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {admin ? (
            <Button
              type="button"
              variant="secondary"
              className="min-h-10 shrink-0"
              onClick={() => void openLabelsPreview()}
            >
              <Printer className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
              Etiquetas{labelSelectedCount ? ` (${labelSelectedCount})` : ""}
            </Button>
          ) : null}
          <Button
            type="button"
            variant="secondary"
            className="!hidden min-h-10 shrink-0 sm:!inline-flex 2xl:!hidden"
            aria-pressed={showExtraCols}
            onClick={() => setShowExtraCols((v) => !v)}
            title="Mostrar u ocultar Ubicación, Vencimiento, Tipo y Granel"
          >
            <Columns3 className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
            {showExtraCols ? "Menos columnas" : "Más columnas"}
          </Button>
          {canEditProducts ? (
            <Button type="button" onClick={openNew} title="Nuevo producto (Alt+N)" className="min-h-10 shrink-0">
              <PackagePlus className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
              Nuevo producto
            </Button>
          ) : null}
        </div>
      </div>

      {deleteNotice ? (
        <div
          role="status"
          className="mb-3 flex items-start justify-between gap-3 rounded-[var(--radius-pf)] border border-pf-success-soft bg-pf-success-soft px-3 py-2.5 text-sm font-medium text-pf-success"
        >
          <span>{deleteNotice}</span>
          <button
            type="button"
            onClick={() => setDeleteNotice("")}
            className="shrink-0 text-xs font-semibold underline-offset-2 hover:underline"
          >
            Cerrar
          </button>
        </div>
      ) : null}

      <Card className="space-y-2.5 rounded-2xl p-3 sm:p-4">
        <div className="grid grid-cols-2 items-end gap-2.5 lg:flex lg:flex-nowrap">
          <div className="col-span-2 min-w-0 lg:min-w-[210px] lg:flex-1">
            <label
              htmlFor="products-search"
              className="mb-1 block text-xs font-semibold text-pf-text-secondary"
            >
              Buscar
            </label>
            <Input
              id="products-search"
              placeholder="Nombre, SKU o código…"
              title="Separe con coma para buscar cualquiera de los términos; use ↓ ↑ y Enter para abrir"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setSelectedIdx(0);
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || list.length === 0) return;
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  const next = selectedIdx < 0 ? 0 : Math.min(selectedIdx + 1, list.length - 1);
                  setSelectedIdx(next);
                  document.querySelector<HTMLElement>(`[data-product-row-idx="${next}"]`)?.scrollIntoView({ block: "nearest" });
                  return;
                }
                if (e.key === "ArrowUp") {
                  e.preventDefault();
                  const prev = selectedIdx <= 0 ? 0 : selectedIdx - 1;
                  setSelectedIdx(prev);
                  document.querySelector<HTMLElement>(`[data-product-row-idx="${prev}"]`)?.scrollIntoView({ block: "nearest" });
                  return;
                }
                if (e.key === "Enter") {
                  e.preventDefault();
                  const chosen = list[selectedIdx >= 0 && selectedIdx < list.length ? selectedIdx : 0];
                  if (!chosen) return;
                  if (canEditProducts) openEdit(chosen);
                  else setMovementsFor(chosen);
                }
              }}
              className="min-w-0"
              autoFocus
            />
          </div>
          <label className="block min-w-0 text-xs font-semibold text-pf-text-secondary lg:w-[140px] lg:shrink-0">
            Existencia
            <Select
              className="mt-1 min-h-10"
              value={stockFilter}
              onChange={(e) => setStockFilter(e.target.value as "" | "with" | "without" | "low")}
            >
              <option value="">Todas</option>
              <option value="with">Con existencia</option>
              <option value="without">Sin existencia</option>
              <option value="low">Bajo mínimo</option>
            </Select>
          </label>
          <label className="block min-w-0 text-xs font-semibold text-pf-text-secondary lg:w-[155px] lg:shrink-0">
            Proveedor
            <Select className="mt-1 min-h-10" value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
              <option value="">Todos</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </label>
          <label className="flex min-w-0 flex-col text-xs font-semibold text-pf-text-secondary lg:w-[138px] lg:shrink-0">
            Vence desde
            <Input
              type="date"
              value={expiresAfter}
              onChange={(e) => setExpiresAfter(e.target.value)}
              className="mt-1 min-h-10 w-full"
            />
          </label>
          <label className="flex min-w-0 flex-col text-xs font-semibold text-pf-text-secondary lg:w-[138px] lg:shrink-0">
            Vence hasta
            <Input
              type="date"
              value={expiresBefore}
              onChange={(e) => setExpiresBefore(e.target.value)}
              className="mt-1 min-h-10 w-full"
            />
          </label>

          <div className="col-span-2 flex items-center gap-2 lg:col-span-1 lg:shrink-0">
            <Button
              type="button"
              variant="secondary"
              className="min-h-10 shrink-0"
              title="Recargar la lista"
              aria-label="Recargar la lista"
              onClick={() => load()}
            >
              <RefreshCw className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
            </Button>
            {hasFilters ? (
              <Button type="button" variant="ghost" className="min-h-10 shrink-0" onClick={clearFilters}>
                <FilterX className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                Limpiar
              </Button>
            ) : null}
          </div>
        </div>

        {admin ? (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--pf-border-soft)] pt-2 text-xs">
            {labelSelectedCount > 0 || labelsErr ? (
              <div className="flex flex-wrap items-center gap-3">
                <span className="font-semibold text-pf-text">
                  {labelSelectedCount} {labelSelectedCount === 1 ? "producto marcado" : "productos marcados"} para etiquetas
                </span>
                <button
                  type="button"
                  className="font-semibold text-pf-primary-hover hover:underline underline-offset-2"
                  onClick={() =>
                    setLabelPick((m) => ({
                      ...m,
                      ...Object.fromEntries(list.map((p) => [p.id, true])),
                    }))
                  }
                >
                  Marcar todos los visibles
                </button>
                <button
                  type="button"
                  className="font-semibold text-pf-text-tertiary hover:underline underline-offset-2"
                  onClick={() => {
                    setLabelPick((m) => {
                      const n = { ...m };
                      for (const p of list) delete n[p.id];
                      return n;
                    });
                    setLabelsErr("");
                  }}
                >
                  Quitar marcas
                </button>
                {labelsErr ? <p className="font-medium text-pf-danger">{labelsErr}</p> : null}
              </div>
            ) : null}
            {/* Se usa casi una sola vez (carga inicial): enlace discreto, no un botón principal. */}
            <ExcelImportButton kind="products" variant="link" onImported={() => void load()} className="ml-auto !min-h-8 !text-xs" />
          </div>
        ) : null}
      </Card>

      <Card className="pf-table-shell min-h-0 flex-1 overflow-hidden p-0">
        {loading ? (
          <p className="p-4 text-center font-medium text-pf-muted">Cargando…</p>
        ) : list.length === 0 ? (
          <EmptyState
            icon={<PackageSearch className="h-5 w-5" strokeWidth={2} aria-hidden />}
            title={hasFilters ? "No encontramos productos con esos filtros" : "Todavia no hay productos"}
            description={
              hasFilters
                ? "Ajuste la busqueda, quite filtros o revise si el producto esta inactivo."
                : "Cree el primer producto para empezar a vender y controlar inventario."
            }
            action={
              hasFilters ? (
                <Button type="button" variant="secondary" onClick={clearFilters}>
                  <FilterX className="h-4 w-4" strokeWidth={2} aria-hidden />
                  Limpiar filtros
                </Button>
              ) : canEditProducts ? (
                <div className="flex flex-wrap justify-center gap-2">
                  <Button type="button" onClick={openNew}>
                    <PackagePlus className="h-4 w-4" strokeWidth={2} aria-hidden />
                    Nuevo producto
                  </Button>
                  {admin ? <ExcelImportButton kind="products" onImported={() => void load()} /> : null}
                </div>
              ) : null
            }
          />
        ) : (
          <>
          <div className="space-y-2 p-2 sm:hidden" role="list" aria-label="Productos">
            {list.map((p) => {
              const availability = productAvailability(p);
              return (
                <article
                  key={p.id}
                  role="listitem"
                  className="rounded-xl border border-pf-border bg-pf-surface-elevated p-3 shadow-[var(--pf-shadow-sm)]"
                >
                  <div className="flex items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <p className={`truncate text-sm font-semibold ${p.active ? "text-pf-text" : "text-pf-muted line-through"}`}>
                        {p.name}
                      </p>
                      <p className="mt-0.5 truncate font-mono text-[11px] text-pf-muted">{p.sku}</p>
                    </div>
                    {admin ? (
                      <label className="flex min-h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg px-1 text-xs font-medium text-pf-text-secondary">
                        <input
                          type="checkbox"
                          checked={Boolean(labelPick[p.id])}
                          onChange={(e) => {
                            const on = e.target.checked;
                            setLabelPick((m) => {
                              const next = { ...m };
                              if (on) next[p.id] = true;
                              else delete next[p.id];
                              return next;
                            });
                            setLabelsErr("");
                          }}
                          aria-label={`Incluir ${p.name} en etiquetas`}
                          className="h-4 w-4 rounded border-pf-border"
                        />
                        <span>Etiqueta</span>
                      </label>
                    ) : null}
                  </div>

                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <div className="rounded-lg bg-pf-surface-soft px-2.5 py-2">
                      <p className="text-xs font-semibold text-pf-text-tertiary">Precio</p>
                      <p className="mt-0.5 text-sm font-semibold tabular-nums text-pf-text">{formatMoney(sym, p.price)}</p>
                    </div>
                    <div className="rounded-lg bg-pf-surface-soft px-2.5 py-2">
                      <p className="text-xs font-semibold text-pf-text-tertiary">Existencia</p>
                      <p className="mt-0.5 truncate text-sm font-semibold tabular-nums text-pf-text" title={productStockValue(p)}>
                        {productStockValue(p)}
                      </p>
                    </div>
                  </div>

                  <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
                    <span className={`inline-flex items-center rounded-full border px-2 py-1 font-semibold ${availability.className}`}>
                      {availability.label}
                    </span>
                    {p.category ? <span className="truncate text-pf-text-tertiary">{p.category}</span> : null}
                    {p.location ? <span className="truncate text-pf-muted">· {p.location}</span> : null}
                  </div>

                  <div className="mt-3 flex gap-2 border-t border-pf-border/70 pt-3">
                    <Button
                      type="button"
                      variant="secondary"
                      className="min-h-10 flex-1 px-3 text-xs"
                      onClick={() => setMovementsFor(p)}
                      aria-label={`Movimientos de ${p.name}`}
                    >
                      <History className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
                      Movimientos
                    </Button>
                    {canEditProducts ? (
                      <Button
                        type="button"
                        variant="ghost"
                        className="min-h-10 flex-1 px-3 text-xs"
                        onClick={() => openEdit(p)}
                      >
                        <Pencil className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
                        Editar
                      </Button>
                    ) : null}
                    {admin ? (
                      <Button
                        type="button"
                        variant="ghost"
                        className="min-h-10 px-3 text-xs text-pf-danger"
                        onClick={() => askDelete(p)}
                        aria-label={`Borrar ${p.name}`}
                      >
                        <Trash2 className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
                        Borrar
                      </Button>
                    ) : null}
                  </div>
                </article>
              );
            })}
          </div>

          <div className="hidden overflow-x-auto rounded-2xl sm:block md:rounded-none">
            <table className="w-full border-collapse text-sm">
            <thead className="sticky top-0 z-[1]">
              <tr className="pf-table-thead text-left">
                {admin ? (
                  <th className="p-2 w-10 font-semibold">
                    <input
                      type="checkbox"
                      title="Marcar o desmarcar todos los visibles"
                      checked={allVisibleLabeled}
                      ref={(el) => {
                        if (el) el.indeterminate = someVisibleLabeled && !allVisibleLabeled;
                      }}
                      onChange={(e) => {
                        if (e.target.checked) {
                          setLabelPick((m) => ({
                            ...m,
                            ...Object.fromEntries(list.map((p) => [p.id, true])),
                          }));
                        } else {
                          setLabelPick((m) => {
                            const n = { ...m };
                            for (const p of list) delete n[p.id];
                            return n;
                          });
                        }
                        setLabelsErr("");
                      }}
                      className="h-4 w-4 rounded border-pf-border"
                    />
                  </th>
                ) : null}
                <th className="p-2 font-semibold">Código</th>
                <th className="p-2 font-semibold">Descripción</th>
                <th className="p-2 font-semibold">Und.</th>
                <th className="p-2 font-semibold text-right">Exist.</th>
                <th className="p-2 font-semibold text-right">Precio</th>
                <th className="p-2 font-semibold">Categoría</th>
                <th className={`p-2 font-semibold ${showExtraCols ? "" : "hidden 2xl:table-cell"}`}>Ubic.</th>
                <th className="p-2 font-semibold">Cód. rápido</th>
                <th className="p-2 font-semibold text-right">ISV %</th>
                <th className={`p-2 font-semibold whitespace-nowrap ${showExtraCols ? "" : "hidden 2xl:table-cell"}`}>Vence</th>
                <th className={`p-2 font-semibold ${showExtraCols ? "" : "hidden 2xl:table-cell"}`}>Tipo</th>
                <th className={`p-2 font-semibold ${showExtraCols ? "" : "hidden 2xl:table-cell"}`}>Granel</th>
                <th className="p-2 w-24 font-semibold">Historial</th>
                {canEditProducts ? <th className="p-2 w-20" /> : null}
              </tr>
            </thead>
            <tbody className="pf-table-body">
              {list.map((p, idx) => (
                <tr
                  key={p.id}
                  data-product-row-idx={idx}
                  aria-selected={idx === selectedIdx}
                  onClick={() => setSelectedIdx(idx)}
                  onDoubleClick={() => (canEditProducts ? openEdit(p) : setMovementsFor(p))}
                  className={`pf-table-row pf-table-row-hoverable cursor-pointer ${
                    idx === selectedIdx
                      ? "bg-pf-primary-soft shadow-[inset_4px_0_0_0_var(--pf-primary)] ring-1 ring-inset ring-pf-primary/60"
                      : ""
                  }`}
                >
                  {admin ? (
                    <td className="p-2 w-10">
                      <input
                        type="checkbox"
                        checked={Boolean(labelPick[p.id])}
                        onChange={(e) => {
                          const on = e.target.checked;
                          setLabelPick((m) => {
                            const n = { ...m };
                            if (on) n[p.id] = true;
                            else delete n[p.id];
                            return n;
                          });
                          setLabelsErr("");
                        }}
                        aria-label={`Incluir ${p.name} en etiquetas`}
                        className="h-4 w-4 rounded border-pf-border"
                      />
                    </td>
                  ) : null}
                  <td className="p-2 font-mono text-xs">{p.sku}</td>
                  <td className="p-2 max-w-[220px]">
                    <span className={p.active ? "" : "text-pf-muted line-through"}>{p.name}</span>
                    {p.barcode ? <span className="block font-mono text-xs text-pf-muted">BC {p.barcode}</span> : null}
                  </td>
                  <td className="p-2">{p.unit}</td>
                  <td className="p-2 text-right font-medium">{p.stock}</td>
                  <td className="p-2 text-right whitespace-nowrap">{formatMoney(sym, p.price)}</td>
                  <td className="p-2 truncate max-w-[120px]">{p.category ?? "—"}</td>
                  <td className={`p-2 truncate max-w-[80px] ${showExtraCols ? "" : "hidden 2xl:table-cell"}`}>{p.location ?? "—"}</td>
                  <td className="p-2 font-mono text-xs">{p.quickCode ?? "—"}</td>
                  <td className="p-2 text-right">{p.taxPercent}%</td>
                  <td className={`p-2 text-xs whitespace-nowrap text-pf-muted ${showExtraCols ? "" : "hidden 2xl:table-cell"}`}>
                    {p.expiresAt ? formatDateOnly(p.expiresAt) : "—"}
                  </td>
                  <td className={`p-2 text-xs ${showExtraCols ? "" : "hidden 2xl:table-cell"}`}>{p.productType}</td>
                  <td className={`p-2 text-xs ${showExtraCols ? "" : "hidden 2xl:table-cell"}`}>{p.esGranel ? "Sí" : "—"}</td>
                  <td className="p-2">
                    <Button
                      type="button"
                      variant="ghost"
                      className="min-h-0 py-1 px-2 text-xs"
                      onClick={() => setMovementsFor(p)}
                      aria-label={`Movimientos de ${p.name}`}
                    >
                      <History className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
                      Mov.
                    </Button>
                  </td>
                  {canEditProducts ? (
                    <td className="p-2">
                      <div className="flex items-center gap-1">
                        <Button type="button" variant="ghost" className="min-h-0 py-1 px-2" onClick={() => openEdit(p)}>
                          <Pencil className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
                          Editar
                        </Button>
                        {admin ? (
                          <Button
                            type="button"
                            variant="ghost"
                            className="min-h-0 py-1 px-2 text-pf-danger"
                            onClick={() => askDelete(p)}
                            aria-label={`Borrar ${p.name}`}
                            title="Borrar producto"
                          >
                            <Trash2 className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
                          </Button>
                        ) : null}
                      </div>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
          </div>
          <div className="hidden">
            <span>
              PÃ¡gina {page} de {Math.max(1, Math.ceil(total / pageSize))}
            </span>
            <div className="flex gap-2">
              <Button type="button" variant="secondary" className="min-h-0 px-2 py-1 text-xs" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                Anterior
              </Button>
              <Button
                type="button"
                variant="secondary"
                className="min-h-0 px-2 py-1 text-xs"
                disabled={page >= Math.max(1, Math.ceil(total / pageSize))}
                onClick={() => setPage((p) => p + 1)}
              >
                Siguiente
              </Button>
            </div>
          </div>
          <PaginationBar page={page} pageSize={pageSize} total={total} itemLabel="productos" onPageChange={setPage} />
          </>
        )}
      </Card>

      <Modal
        open={movementsFor !== null}
        title={movementsFor ? `Movimientos: ${movementsFor.name}` : "Movimientos"}
        onClose={closeMovementsModal}
        wide
      >
        {movementsLoading ? (
          <p className="text-sm text-pf-muted py-6 text-center">Cargando historial…</p>
        ) : movementsErr ? (
          <p className="text-sm text-pf-danger">{movementsErr}</p>
        ) : movements.length === 0 ? (
          <p className="text-sm text-pf-muted py-4">No hay movimientos registrados para este producto.</p>
        ) : (
          <div className="pf-table-shell max-h-[min(60vh,420px)] overflow-y-auto overflow-x-auto rounded-lg">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="sticky top-0 z-10">
                <tr className="pf-table-thead text-left">
                  <th className="p-2 font-semibold">Fecha</th>
                  <th className="p-2 font-semibold">Tipo</th>
                  <th className="p-2 font-semibold text-right">Cambio</th>
                  <th className="p-2 font-semibold">Ref.</th>
                  <th className="p-2 font-semibold">Detalle</th>
                  <th className="p-2 font-semibold">Usuario</th>
                </tr>
              </thead>
              <tbody className="pf-table-body">
                {movements.map((m, i) => (
                  <tr key={`${m.at}-${m.ref}-${i}`} className="pf-table-row pf-table-row-hoverable">
                    <td className="p-2 text-xs whitespace-nowrap">
                      {new Date(m.at).toLocaleString("es-HN", { dateStyle: "short", timeStyle: "short" })}
                    </td>
                    <td className="p-2 text-xs">{m.typeLabel}</td>
                    <td
                      className={`p-2 text-right font-mono tabular-nums font-medium ${
                        m.qtyDelta > 0 ? "text-pf-success" : m.qtyDelta < 0 ? "text-pf-danger" : ""
                      }`}
                    >
                      {m.qtyDelta > 0 ? "+" : ""}
                      {m.qtyDelta}
                    </td>
                    <td className="p-2 text-xs font-mono">{m.ref}</td>
                    <td className="p-2 text-xs text-pf-muted max-w-[200px]">{m.detail}</td>
                    <td className="p-2 text-xs text-pf-muted">{m.userName ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="mt-3 flex justify-end">
          <Button type="button" variant="secondary" onClick={closeMovementsModal}>
            Cerrar
          </Button>
        </div>
      </Modal>

      <Modal
        open={deleting !== null}
        title="Borrar producto"
        onClose={() => {
          if (!deleteBusy) setDeleting(null);
        }}
        footer={
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setDeleting(null)} disabled={deleteBusy}>
              Cancelar
            </Button>
            <Button type="button" variant="danger" onClick={() => void confirmDelete()} disabled={deleteBusy}>
              <Trash2 className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
              {deleteBusy ? "Borrando…" : "Borrar"}
            </Button>
          </div>
        }
      >
        <p className="text-sm text-pf-text">
          ¿Borrar <strong>{deleting?.name}</strong>
          {deleting?.sku ? <span className="font-mono text-xs text-pf-muted"> ({deleting.sku})</span> : null}?
        </p>
        <p className="mt-2 text-sm text-pf-text-tertiary">
          Si ya tiene ventas, compras o traslados, no se borra: se desactiva para que salga del catálogo sin perder el historial.
        </p>
        {deleteErr ? (
          <p role="alert" className="mt-3 rounded-lg bg-pf-danger-soft px-3 py-2 text-sm font-medium text-pf-danger">
            {deleteErr}
          </p>
        ) : null}
      </Modal>

      <NewProductModal
        open={modal !== null}
        existingProductId={modal === "edit" ? editing?.id ?? null : null}
        onClose={closeModal}
        onSaved={() => void load()}
        onUpdated={() => void load()}
        allowSaveAndNew
        suggestions={productSuggestions}
      />
    </div>
  );
}
