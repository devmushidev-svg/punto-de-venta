import { Columns3, FilterX, History, PackagePlus, PackageSearch, Pencil, Plus, Printer, RefreshCw, Save, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { apiDownload, apiFetch } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { ExcelImportButton } from "../components/ExcelImportButton";
import { hasPermission, PERMISSION_KEYS } from "../lib/permissions";
import { Button, Card, EmptyState, Field, Input, Modal, PaginationBar, Select, Textarea } from "../components/ui";
import { formatDateOnly, formatMoney } from "../lib/format";
import { parseVolumePricesJson } from "../lib/volumePrice";
import type { PaginatedResponse, Product, ProductMovement, Supplier } from "../types";

const PRODUCT_TYPES = ["PRODUCTO", "SERVICIO", "INSUMO", "KIT"] as const;

type FormTab = "product" | "prices" | "notes" | "kit";

type KitRow = { componentId: string; sku: string; name: string; qty: string };

type VolumeTierRow = { minQty: string; price: string };

type StockLocRow = {
  id: string;
  qty: number;
  location: { code: string; name: string };
};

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

const emptyForm = {
  sku: "",
  name: "",
  description: "",
  unit: "UNIDAD",
  price: "",
  price2: "",
  price3: "",
  price4: "",
  cost: "",
  taxPercent: "15",
  stock: "0",
  minStock: "0",
  category: "",
  barcode: "",
  quickCode: "",
  location: "GENERAL",
  brand: "",
  imageUrl: "",
  productType: "PRODUCTO",
  supplierId: "",
  esGranel: false,
  printOnKitchenOrder: true,
  volumeTiers: [] as VolumeTierRow[],
  lotCode: "",
  expiresAt: "",
};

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
  const [formTab, setFormTab] = useState<FormTab>("product");
  const [editing, setEditing] = useState<Product | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [kitRows, setKitRows] = useState<KitRow[]>([]);
  const [kitPickSearch, setKitPickSearch] = useState("");
  const [kitPickHits, setKitPickHits] = useState<Product[]>([]);
  const [err, setErr] = useState("");
  const [movementsFor, setMovementsFor] = useState<Product | null>(null);
  const [movements, setMovements] = useState<ProductMovement[]>([]);
  const [movementsLoading, setMovementsLoading] = useState(false);
  const [movementsErr, setMovementsErr] = useState("");
  const [labelPick, setLabelPick] = useState<Record<string, boolean>>({});
  const [labelsErr, setLabelsErr] = useState("");

  const labelSelectedCount = useMemo(() => Object.values(labelPick).filter(Boolean).length, [labelPick]);
  const [stockByLoc, setStockByLoc] = useState<StockLocRow[]>([]);
  const [stockByLocLoading, setStockByLocLoading] = useState(false);

  useEffect(() => {
    if (!token || !admin || modal !== "edit" || !editing?.id || form.productType === "KIT") {
      setStockByLoc([]);
      return;
    }
    let cancelled = false;
    setStockByLocLoading(true);
    apiFetch<StockLocRow[]>(`/api/products/stock-by-location?productId=${encodeURIComponent(editing.id)}`, { token })
      .then((rows) => {
        if (!cancelled) setStockByLoc(rows);
      })
      .catch(() => {
        if (!cancelled) setStockByLoc([]);
      })
      .finally(() => {
        if (!cancelled) setStockByLocLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token, admin, modal, editing?.id, form.productType]);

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

  useEffect(() => {
    if (formTab === "kit" && form.productType !== "KIT") setFormTab("product");
  }, [form.productType, formTab]);

  useEffect(() => {
    if (!token || modal !== "edit" || !editing?.id) return;
    let cancelled = false;
    apiFetch<Product>(`/api/products/${editing.id}`, { token })
      .then((full) => {
        if (cancelled) return;
        if (full.productType === "KIT" && full.kitLines?.length) {
          setKitRows(
            full.kitLines.map((kl) => ({
              componentId: kl.componentProductId,
              sku: kl.component.sku,
              name: kl.component.name,
              qty: String(kl.qty),
            }))
          );
        } else {
          setKitRows([]);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [token, modal, editing?.id]);

  const runKitPickSearch = useCallback(async () => {
    if (!token || !kitPickSearch.trim()) {
      setKitPickHits([]);
      return;
    }
    try {
      const data = await apiFetch<Product[]>(`/api/products?q=${encodeURIComponent(kitPickSearch.trim())}`, { token });
      const curId = editing?.id;
      setKitPickHits(
        data
          .filter(
            (p) =>
              p.active &&
              p.productType === "PRODUCTO" &&
              p.id !== curId &&
              !kitRows.some((r) => r.componentId === p.id)
          )
          .slice(0, 14)
      );
    } catch {
      setKitPickHits([]);
    }
  }, [token, kitPickSearch, editing?.id, kitRows]);

  useEffect(() => {
    const t = setTimeout(runKitPickSearch, 200);
    return () => clearTimeout(t);
  }, [runKitPickSearch]);

  function closeModal() {
    setModal(null);
    setKitPickSearch("");
    setKitPickHits([]);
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
    setForm(emptyForm);
    setKitRows([]);
    setKitPickSearch("");
    setKitPickHits([]);
    setEditing(null);
    setFormTab("product");
    setErr("");
    setModal("new");
  }

  function openEdit(p: Product) {
    setEditing(p);
    setKitRows([]);
    setForm({
      sku: p.sku,
      name: p.name,
      description: p.description ?? "",
      unit: p.unit,
      price: String(p.price),
      price2: p.price2 != null ? String(p.price2) : "",
      price3: p.price3 != null ? String(p.price3) : "",
      price4: p.price4 != null ? String(p.price4) : "",
      cost: String(p.cost),
      taxPercent: String(p.taxPercent),
      stock: String(p.stock),
      minStock: String(p.minStock),
      category: p.category ?? "",
      barcode: p.barcode ?? "",
      quickCode: p.quickCode ?? "",
      location: p.location ?? "GENERAL",
      brand: p.brand ?? "",
      imageUrl: p.imageUrl ?? "",
      productType: p.productType || "PRODUCTO",
      supplierId: p.supplierId ?? "",
      esGranel: Boolean(p.esGranel),
      printOnKitchenOrder: p.printOnKitchenOrder !== false,
      volumeTiers: parseVolumePricesJson(p.volumePricesJson).map((t) => ({
        minQty: String(t.minQty),
        price: String(t.price),
      })),
      lotCode: p.lotCode ?? "",
      expiresAt: p.expiresAt ? String(p.expiresAt).slice(0, 10) : "",
    });
    setFormTab("product");
    setErr("");
    setModal("edit");
  }

  async function save() {
    if (!token) return;
    setErr("");
    if (form.productType === "KIT") {
      if (kitRows.length === 0) {
        setErr("Agregue al menos un producto al combo (tipo PRODUCTO).");
        return;
      }
      for (const r of kitRows) {
        const q = Number(r.qty);
        if (!Number.isFinite(q) || q <= 0) {
          setErr("Cada componente debe tener cantidad mayor a cero.");
          return;
        }
      }
    }
    const payload = {
      sku: form.sku.trim(),
      name: form.name.trim(),
      description: form.description || undefined,
      unit: form.unit || "UND",
      price: Number(form.price),
      price2: form.price2 === "" ? null : Number(form.price2),
      price3: form.price3 === "" ? null : Number(form.price3),
      price4: form.price4 === "" ? null : Number(form.price4),
      cost: Number(form.cost),
      taxPercent: Number(form.taxPercent),
      stock: !editing || Number(form.stock) !== editing.stock ? Number(form.stock) : undefined,
      minStock: Number(form.minStock),
      category: form.category || undefined,
      barcode: form.barcode || undefined,
      quickCode: form.quickCode || undefined,
      location: form.location || undefined,
      brand: form.brand || undefined,
      imageUrl: form.imageUrl || undefined,
      productType: form.productType,
      supplierId: form.supplierId || null,
      esGranel: form.esGranel,
      printOnKitchenOrder: form.printOnKitchenOrder,
      lotCode: form.lotCode.trim() || undefined,
      expiresAt: form.expiresAt.trim() ? form.expiresAt.trim() : null,
      volumePricesJson: JSON.stringify(
        form.volumeTiers
          .map((r) => ({ minQty: Number(r.minQty), price: Number(r.price) }))
          .filter(
            (t) =>
              Number.isFinite(t.minQty) &&
              t.minQty > 0 &&
              Number.isFinite(t.price) &&
              t.price >= 0
          )
          .sort((a, b) => a.minQty - b.minQty)
      ),
      ...(form.productType === "KIT"
        ? {
            kitLines: kitRows.map((r) => ({
              productId: r.componentId,
              qty: Number(r.qty),
            })),
          }
        : {}),
    };
    try {
      if (modal === "new") {
        await apiFetch("/api/products", { method: "POST", body: JSON.stringify(payload), token });
      } else if (editing) {
        await apiFetch(`/api/products/${editing.id}`, {
          method: "PATCH",
          body: JSON.stringify(payload),
          token,
        });
      }
      closeModal();
      load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Error");
    }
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

  const tabBtn = (id: FormTab, label: string) => (
    <button
      key={id}
      type="button"
      onClick={() => setFormTab(id)}
      className={`-mb-px px-3 py-2 text-sm rounded-t-md transition-colors ${
        formTab === id
          ? "border-b-2 border-pf-text font-semibold text-pf-text tracking-tight"
          : "font-medium text-pf-muted hover:bg-[color:var(--pf-surface-soft)] hover:text-pf-text-secondary"
      }`}
    >
      {label}
    </button>
  );

  return (
    <div className="flex min-h-0 flex-col space-y-4 pf-safe-page">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-pf-text">Productos</h1>
          <p className="mt-1 text-sm text-pf-text-tertiary">
            {total} {total === 1 ? "artículo" : "artículos"} en catálogo · Use ↑ ↓ y Enter para abrir rápido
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
                      <Button type="button" variant="ghost" className="min-h-0 py-1 px-2" onClick={() => openEdit(p)}>
                        <Pencil className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
                        Editar
                      </Button>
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
        open={modal !== null}
        title={modal === "new" ? "Nuevo producto" : "Editar producto"}
        onClose={closeModal}
        wide
      >
        <nav className="mb-4 flex flex-wrap gap-1 border-b border-[var(--pf-border-soft)] pb-px" aria-label="Secciones del producto">
          {tabBtn("product", "Producto")}
          {tabBtn("prices", "Precios")}
          {form.productType === "KIT" ? tabBtn("kit", "Combo") : null}
          {tabBtn("notes", "Notas")}
        </nav>

        {formTab === "product" ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Código (SKU)">
              <Input autoFocus value={form.sku} onChange={(e) => setForm((f) => ({ ...f, sku: e.target.value }))} />
            </Field>
            <Field label="Código de barras">
              <Input value={form.barcode} onChange={(e) => setForm((f) => ({ ...f, barcode: e.target.value }))} />
            </Field>
            <Field label="Código rápido">
              <Input value={form.quickCode} onChange={(e) => setForm((f) => ({ ...f, quickCode: e.target.value }))} />
            </Field>
            <Field label="Lote (opc.)">
              <Input value={form.lotCode} onChange={(e) => setForm((f) => ({ ...f, lotCode: e.target.value }))} placeholder="ej. L-2026-A" />
            </Field>
            <Field label="Vencimiento (opc.)">
              <Input
                type="date"
                value={form.expiresAt}
                onChange={(e) => setForm((f) => ({ ...f, expiresAt: e.target.value }))}
              />
            </Field>
            <Field label="Tipo">
              <Select
                value={form.productType}
                onChange={(e) => {
                  const v = e.target.value;
                  setForm((f) => ({
                    ...f,
                    productType: v,
                    stock: v === "KIT" ? "0" : f.stock,
                    esGranel: v === "KIT" ? false : f.esGranel,
                  }));
                  if (v !== "KIT") setKitRows([]);
                }}
              >
                {PRODUCT_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </Select>
            </Field>
            {form.productType !== "KIT" ? (
              <label className="flex items-center gap-2 sm:col-span-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.esGranel}
                  onChange={(e) => setForm((f) => ({ ...f, esGranel: e.target.checked }))}
                  className="h-4 w-4 rounded border-pf-border"
                />
                <span className="text-sm font-medium text-pf-text-secondary">
                  Venta a granel (cantidades decimales en venta táctil)
                </span>
              </label>
            ) : null}
            {form.productType !== "KIT" && form.productType !== "INSUMO" ? (
              <label className="flex items-center gap-2 sm:col-span-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.printOnKitchenOrder}
                  onChange={(e) => setForm((f) => ({ ...f, printOnKitchenOrder: e.target.checked }))}
                  className="h-4 w-4 rounded border-pf-border"
                />
                <span className="text-sm font-medium text-pf-text-secondary">
                  Incluir en impresión de orden cocina / bodega (preventa y cotización)
                </span>
              </label>
            ) : null}
            {form.productType === "KIT" ? (
              <p className="sm:col-span-2 text-xs text-pf-muted">
                KIT / combo: precio e ISV de la línea; el inventario se descuenta de cada componente (solo productos tipo
                PRODUCTO).
              </p>
            ) : null}
            <Field label="Nombre" className="sm:col-span-2">
              <Input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} />
            </Field>
            <Field label="Unidad de medida">
              <Input value={form.unit} onChange={(e) => setForm((f) => ({ ...f, unit: e.target.value }))} />
            </Field>
            <Field label="Proveedor">
              <Select
                value={form.supplierId}
                onChange={(e) => setForm((f) => ({ ...f, supplierId: e.target.value }))}
              >
                <option value="">— Ninguno —</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Costo">
              <Input
                type="number"
                step="any"
                value={form.cost}
                onChange={(e) => setForm((f) => ({ ...f, cost: e.target.value }))}
              />
            </Field>
            <Field label="ISV %">
              <Input
                type="number"
                step="any"
                value={form.taxPercent}
                onChange={(e) => setForm((f) => ({ ...f, taxPercent: e.target.value }))}
              />
            </Field>
            <Field label="Precio venta (lista 1)">
              <Input
                type="number"
                step="any"
                value={form.price}
                onChange={(e) => setForm((f) => ({ ...f, price: e.target.value }))}
              />
            </Field>
            <Field label="Existencia actual">
              <Input
                type="number"
                step="any"
                value={form.productType === "KIT" ? "0" : form.stock}
                readOnly={form.productType === "KIT"}
                className={form.productType === "KIT" ? "bg-pf-surface-muted text-pf-muted" : undefined}
                onChange={(e) => setForm((f) => ({ ...f, stock: e.target.value }))}
              />
            </Field>
            <Field label="Existencia mínima">
              <Input
                type="number"
                step="any"
                value={form.minStock}
                onChange={(e) => setForm((f) => ({ ...f, minStock: e.target.value }))}
              />
            </Field>
            <Field label="Categoría">
              <Input value={form.category} onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))} />
            </Field>
            <Field label="Ubicación en bodega">
              <Input value={form.location} onChange={(e) => setForm((f) => ({ ...f, location: e.target.value }))} />
            </Field>
            <Field label="Marca">
              <Input value={form.brand} onChange={(e) => setForm((f) => ({ ...f, brand: e.target.value }))} />
            </Field>
            <Field label="URL imagen" className="sm:col-span-2">
              <Input value={form.imageUrl} onChange={(e) => setForm((f) => ({ ...f, imageUrl: e.target.value }))} />
            </Field>
            {form.imageUrl ? (
              <div className="sm:col-span-2 flex justify-center">
                <img
                  src={form.imageUrl}
                  alt=""
                  className="max-h-32 rounded-lg border border-pf-border object-contain"
                />
              </div>
            ) : null}
            {admin && modal === "edit" && form.productType !== "KIT" ? (
              <div className="sm:col-span-2 rounded-lg border border-pf-border bg-pf-surface-soft/80 p-3 space-y-2">
                <p className="text-sm font-semibold text-pf-text">Existencia por bodega / ubicación</p>
                {stockByLocLoading ? (
                  <p className="text-xs text-pf-muted">Cargando…</p>
                ) : stockByLoc.length === 0 ? (
                  <p className="text-xs text-pf-muted">
                    Sin desglose por ubicación. Use «Migrar existencias» en configuración avanzada del API o traslados
                    para repartir stock entre bodegas.
                  </p>
                ) : (
                  <div className="overflow-x-auto rounded-md border border-pf-border/80 bg-white/60">
                    <table className="w-full min-w-[280px] text-xs">
                      <thead>
                        <tr className="border-b border-pf-border text-left text-pf-muted">
                          <th className="p-2 font-semibold">Ubicación</th>
                          <th className="p-2 font-semibold text-right">Cantidad</th>
                        </tr>
                      </thead>
                      <tbody>
                        {stockByLoc.map((r) => (
                          <tr key={r.id} className="border-b border-pf-border/50">
                            <td className="p-2">
                              <span className="font-mono text-[11px]">{r.location.code}</span> — {r.location.name}
                            </td>
                            <td className="p-2 text-right font-medium tabular-nums">{r.qty}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                <p className="text-[11px] text-pf-muted">
                  El total del catálogo («Existencia actual») debe coincidir con la suma de bodegas tras migrar.
                </p>
              </div>
            ) : null}
            <p className="sm:col-span-2 text-xs text-pf-muted">
              SERVICIO: no descuenta inventario. INSUMO: no aparece en ventas POS. KIT: defina componentes en la pestaña «Combo».
            </p>
          </div>
        ) : null}

        {formTab === "prices" ? (
          <div className="space-y-4">
            <p className="text-sm text-pf-muted">
              Cuatro listas de precio (1–4). Si define tramos por cantidad, en venta se usa el precio del mayor mínimo
              alcanzado; si la cantidad no alcanza ningún mínimo, se aplica la lista elegida en la factura.
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Precio 1 (principal)">
                <Input
                  type="number"
                  step="any"
                  value={form.price}
                  onChange={(e) => setForm((f) => ({ ...f, price: e.target.value }))}
                />
              </Field>
              <Field label="Precio 2">
                <Input
                  type="number"
                  step="any"
                  value={form.price2}
                  onChange={(e) => setForm((f) => ({ ...f, price2: e.target.value }))}
                />
              </Field>
              <Field label="Precio 3">
                <Input
                  type="number"
                  step="any"
                  value={form.price3}
                  onChange={(e) => setForm((f) => ({ ...f, price3: e.target.value }))}
                />
              </Field>
              <Field label="Precio 4">
                <Input
                  type="number"
                  step="any"
                  value={form.price4}
                  onChange={(e) => setForm((f) => ({ ...f, price4: e.target.value }))}
                />
              </Field>
            </div>
            <div className="space-y-3 rounded-lg border border-pf-border bg-pf-surface-soft p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-medium text-pf-text">Precios por volumen (opcional)</p>
                <Button
                  type="button"
                  variant="secondary"
                  className="min-h-9 text-xs"
                  onClick={() =>
                    setForm((f) => ({ ...f, volumeTiers: [...f.volumeTiers, { minQty: "", price: "" }] }))
                  }
                >
                  <Plus className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
                  Añadir tramo
                </Button>
              </div>
              {form.volumeTiers.length === 0 ? (
                <p className="text-xs text-pf-muted">Sin tramos. Solo se usarán las listas 1–4 según la venta.</p>
              ) : (
                <ul className="space-y-2">
                  {form.volumeTiers.map((row, idx) => (
                    <li key={idx} className="flex flex-wrap items-end gap-2">
                      <Field label="Cant. mínima" className="min-w-[120px] flex-1">
                        <Input
                          type="number"
                          step="any"
                          min={1}
                          value={row.minQty}
                          onChange={(e) =>
                            setForm((f) => {
                              const next = [...f.volumeTiers];
                              next[idx] = { ...next[idx], minQty: e.target.value };
                              return { ...f, volumeTiers: next };
                            })
                          }
                        />
                      </Field>
                      <Field label="Precio unitario" className="min-w-[120px] flex-1">
                        <Input
                          type="number"
                          step="any"
                          min={0}
                          value={row.price}
                          onChange={(e) =>
                            setForm((f) => {
                              const next = [...f.volumeTiers];
                              next[idx] = { ...next[idx], price: e.target.value };
                              return { ...f, volumeTiers: next };
                            })
                          }
                        />
                      </Field>
                      <Button
                        type="button"
                        variant="ghost"
                        className="min-h-10 shrink-0 text-pf-danger hover:bg-pf-danger-soft"
                        aria-label="Quitar tramo"
                        onClick={() =>
                          setForm((f) => ({
                            ...f,
                            volumeTiers: f.volumeTiers.filter((_, j) => j !== idx),
                          }))
                        }
                      >
                        <Trash2 className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        ) : null}

        {formTab === "kit" ? (
          <div className="space-y-3">
            <p className="text-sm text-pf-muted">
              Por cada unidad vendida del combo se descuenta del inventario la cantidad indicada de cada componente.
            </p>
            <Field label="Buscar producto (solo tipo PRODUCTO)">
              <Input
                value={kitPickSearch}
                onChange={(e) => setKitPickSearch(e.target.value)}
                placeholder="Nombre o SKU…"
              />
            </Field>
            {kitPickHits.length > 0 ? (
              <ul className="max-h-36 overflow-y-auto rounded-lg border border-pf-border divide-y divide-pf-border text-sm">
                {kitPickHits.map((p) => (
                  <li key={p.id}>
                    <button
                      type="button"
                      className="flex w-full justify-between gap-2 px-3 py-2 text-left hover:bg-pf-primary-soft/50"
                      onClick={() => {
                        setKitRows((rows) => [
                          ...rows,
                          { componentId: p.id, sku: p.sku, name: p.name, qty: "1" },
                        ]);
                        setKitPickSearch("");
                        setKitPickHits([]);
                      }}
                    >
                      <span className="font-medium truncate">{p.name}</span>
                      <span className="shrink-0 text-xs text-pf-muted font-mono">{p.sku}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
            {kitRows.length === 0 ? (
              <p className="text-xs text-pf-muted">Agregue componentes con la búsqueda.</p>
            ) : (
              <ul className="space-y-2">
                {kitRows.map((row, idx) => (
                  <li
                    key={row.componentId}
                    className="flex flex-wrap items-end gap-2 rounded-lg border border-pf-border bg-pf-surface-soft p-2"
                  >
                    <div className="flex-1 min-w-[160px]">
                      <p className="text-xs text-pf-muted">Componente</p>
                      <p className="text-sm font-medium">
                        {row.sku} — {row.name}
                      </p>
                    </div>
                    <Field label="Cant. por kit" className="w-32">
                      <Input
                        type="number"
                        step="any"
                        min={0.0001}
                        value={row.qty}
                        onChange={(e) =>
                          setKitRows((rows) => {
                            const next = [...rows];
                            next[idx] = { ...next[idx], qty: e.target.value };
                            return next;
                          })
                        }
                      />
                    </Field>
                    <Button
                      type="button"
                      variant="ghost"
                      className="min-h-10 text-pf-danger shrink-0"
                      aria-label="Quitar componente"
                      onClick={() => setKitRows((rows) => rows.filter((_, j) => j !== idx))}
                    >
                      <Trash2 className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : null}

        {formTab === "notes" ? (
          <Field label="Descripción / notas internas">
            <Textarea
              rows={6}
              value={form.description}
              onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
            />
          </Field>
        ) : null}

        {err ? <p className="mt-3 text-sm text-pf-danger">{err}</p> : null}
        <div className="sticky -bottom-4 -mx-4 mt-4 flex justify-end gap-2 border-t border-pf-border bg-pf-surface-elevated px-4 py-3">
          <Button variant="secondary" type="button" onClick={closeModal}>
            Cancelar
          </Button>
          <Button type="button" onClick={save}>
            <Save className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
            Guardar
          </Button>
        </div>
      </Modal>
    </div>
  );
}
