import {
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle2,
  Copy,
  FileSpreadsheet,
  FileText,
  PackagePlus,
  Pencil,
  Plus,
  Search,
  Send,
  Sparkles,
  Trash2,
  Truck,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { apiDownload, apiFetch } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { SaleCashOpening } from "../components/CashOpeningForm";
import { NewProductModal } from "../components/NewProductModal";
import { SupplierModal } from "../components/SupplierModal";
import { Button, Card, Field, Input, Modal, Select } from "../components/ui";
import { calendarDateLocal } from "../lib/dateOnly";
import { formatDate, formatDateOnly, formatMoney } from "../lib/format";
import { hasPermission, PERMISSION_KEYS } from "../lib/permissions";
import type { Product, Supplier } from "../types";

type OrderLine = {
  id: string;
  qty: number;
  unitPrice: number | null;
  notes: string | null;
  product: Product;
};

type SupplierOrderRow = {
  id: string;
  orderNumber: string | null;
  status: string;
  expectedDate: string | null;
  notes: string | null;
  createdAt: string;
  supplier: Supplier | null;
  lines: OrderLine[];
};

type DraftLine = {
  productId: string;
  sku: string;
  name: string;
  qty: number;
  unitPrice: string;
  notes: string;
};

type SuggestedResponse = {
  items: {
    productId: string;
    sku: string;
    name: string;
    stock: number;
    minStock: number;
    suggestedQty: number;
    unitPrice: number;
  }[];
  totalLowStockCount?: number;
};

const STATUSES = [
  { value: "PENDIENTE", label: "Pendiente de enviar" },
  { value: "ENVIADO", label: "Enviado al proveedor" },
  { value: "RECIBIDO", label: "Recibido" },
  { value: "CANCELADO", label: "Cancelado" },
];

const DAY_MS = 86_400_000;

function statusLabel(status: string): string {
  return STATUSES.find((s) => s.value === (status ?? "").toUpperCase())?.label ?? status ?? "—";
}

/** Un pedido sigue esperando mientras no se reciba ni se cancele. */
function isOpen(status: string): boolean {
  const s = (status ?? "").toUpperCase();
  return s === "PENDIENTE" || s === "ENVIADO";
}

function startOfToday(): number {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** Dias de retraso respecto de la entrega esperada; null si no hay fecha. */
function daysLate(expectedDate: string | null): number | null {
  if (!expectedDate) return null;
  const d = calendarDateLocal(expectedDate);
  if (!d) return null;
  d.setHours(0, 0, 0, 0);
  return Math.round((startOfToday() - d.getTime()) / DAY_MS);
}

function deliveryLabel(
  expectedDate: string | null,
  status: string,
): { text: string; tone: "danger" | "warning" | "neutral" } {
  if (!isOpen(status)) return { text: "—", tone: "neutral" };
  const late = daysLate(expectedDate);
  if (late === null) return { text: "Sin fecha", tone: "neutral" };
  if (late > 0) return { text: `Atrasado ${late} ${late === 1 ? "día" : "días"}`, tone: "danger" };
  if (late === 0) return { text: "Llega hoy", tone: "warning" };
  const left = -late;
  return { text: `Llega en ${left} ${left === 1 ? "día" : "días"}`, tone: left <= 3 ? "warning" : "neutral" };
}

function orderEstimate(lines: OrderLine[]): number {
  return (lines ?? []).reduce((sum, l) => {
    const price = l.unitPrice != null ? Number(l.unitPrice) : Number(l.product?.cost) || 0;
    return sum + price * l.qty;
  }, 0);
}

function dateInputValue(iso: string | null): string {
  if (!iso) return "";
  const m = String(iso).match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : "";
}

export function SupplierOrdersPage() {
  const { token, user, organization } = useAuth();
  const sym = organization?.currencySymbol ?? "L";
  const isAdmin = user?.role === "admin";
  const canRecordPurchase = hasPermission(user, PERMISSION_KEYS.PURCHASES_RECORD);
  const canEditProducts = hasPermission(user, PERMISSION_KEYS.PRODUCTS_EDIT);

  const [orders, setOrders] = useState<SupplierOrderRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [newSupplierOpen, setNewSupplierOpen] = useState(false);
  const [newProductOpen, setNewProductOpen] = useState(false);
  const [editingOrder, setEditingOrder] = useState<SupplierOrderRow | null>(null);
  const [supplierId, setSupplierId] = useState("");
  const [expectedDate, setExpectedDate] = useState("");
  const [orderNotes, setOrderNotes] = useState("");
  const [search, setSearch] = useState("");
  const [hits, setHits] = useState<Product[]>([]);
  const [hitIdx, setHitIdx] = useState(0);
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [busy, setBusy] = useState(false);
  const [suggestBusy, setSuggestBusy] = useState(false);
  const [suggestFallbackCount, setSuggestFallbackCount] = useState<number | null>(null);
  const [rowBusyId, setRowBusyId] = useState<string | null>(null);
  const [excelBusy, setExcelBusy] = useState(false);
  const [err, setErr] = useState("");
  const [toast, setToast] = useState("");
  const [toastShowPurchasesLink, setToastShowPurchasesLink] = useState(false);

  // Delete modal
  const [deleteTarget, setDeleteTarget] = useState<SupplierOrderRow | null>(null);

  // Convert-to-purchase modal
  const [convertTarget, setConvertTarget] = useState<SupplierOrderRow | null>(null);
  const [convRef, setConvRef] = useState("");
  const [convStatus, setConvStatus] = useState<"RECIBIDA" | "SIN_RECIBIR">("RECIBIDA");
  const [convTerms, setConvTerms] = useState<"CONTADO" | "CREDITO">("CONTADO");
  const [convPaid, setConvPaid] = useState("");
  const [convNotes, setConvNotes] = useState("");
  const [convErr, setConvErr] = useState("");
  const [convBusy, setConvBusy] = useState(false);
  const [cashState, setCashState] = useState<"loading" | "closed" | "open" | "error">("loading");
  const [cashError, setCashError] = useState("");

  const formRef = useRef<HTMLDivElement | null>(null);

  function showToast(msg: string, withPurchasesLink = false) {
    setToast(msg);
    setToastShowPurchasesLink(withPurchasesLink);
    window.setTimeout(() => {
      setToast("");
      setToastShowPurchasesLink(false);
    }, 4500);
  }

  const loadOrders = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      const data = await apiFetch<SupplierOrderRow[]>("/api/orders", { token });
      setOrders(data);
    } catch {
      setOrders([]);
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    if (!token) return;
    apiFetch<Supplier[]>("/api/suppliers", { token }).then((s) => {
      setSuppliers(s);
      if (s[0] && !supplierId) setSupplierId(s[0].id);
    });
    loadOrders();
  }, [token, loadOrders]);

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

  const verifyCash = useCallback(async () => {
    if (!token) return;
    setCashState("loading");
    setCashError("");
    try {
      const session = await apiFetch<{ id: string } | null>("/api/cash-sessions/current", { token });
      setCashState(session ? "open" : "closed");
    } catch (error) {
      setCashState("error");
      setCashError(error instanceof Error ? error.message : "No se pudo verificar la caja.");
    }
  }, [token]);

  function addProduct(p: Product) {
    setLines((prev) => {
      const i = prev.findIndex((l) => l.productId === p.id);
      if (i >= 0) {
        const next = [...prev];
        next[i] = { ...next[i], qty: next[i].qty + 1 };
        return next;
      }
      return [
        ...prev,
        {
          productId: p.id,
          sku: p.sku,
          name: p.name,
          qty: 1,
          unitPrice: p.cost ? String(p.cost) : "",
          notes: "",
        },
      ];
    });
    setSearch("");
    setHits([]);
  }

  function updateDraft(i: number, patch: Partial<DraftLine>) {
    setLines((prev) => {
      const next = [...prev];
      next[i] = { ...next[i], ...patch };
      return next;
    });
  }

  function removeDraft(i: number) {
    setLines((prev) => prev.filter((_, j) => j !== i));
  }

  function resetForm() {
    setEditingOrder(null);
    setLines([]);
    setOrderNotes("");
    setExpectedDate("");
    setSuggestFallbackCount(null);
    setErr("");
  }

  function startEditOrder(order: SupplierOrderRow) {
    setEditingOrder(order);
    setSupplierId(order.supplier?.id ?? "");
    setExpectedDate(dateInputValue(order.expectedDate));
    setOrderNotes(order.notes ?? "");
    setLines(
      (order.lines ?? []).map((l) => ({
        productId: l.product.id,
        sku: l.product.sku,
        name: l.product.name,
        qty: l.qty,
        unitPrice: l.unitPrice != null ? String(l.unitPrice) : "",
        notes: l.notes ?? "",
      })),
    );
    setSuggestFallbackCount(null);
    setErr("");
    formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  async function loadSuggestedProducts(forceAll = false) {
    if (!token) return;
    setSuggestBusy(true);
    setSuggestFallbackCount(null);
    setErr("");
    try {
      const qs = new URLSearchParams();
      if (forceAll || !supplierId) {
        qs.set("all", "1");
      } else {
        qs.set("supplierId", supplierId);
      }
      const res = await apiFetch<SuggestedResponse>(`/api/orders/suggested?${qs.toString()}`, { token });
      if (res.items.length === 0) {
        if (!forceAll && supplierId && (res.totalLowStockCount ?? 0) > 0) {
          setSuggestFallbackCount(res.totalLowStockCount ?? 0);
        } else {
          showToast("No hay productos con existencia por debajo del mínimo.");
        }
        return;
      }
      let addedCount = 0;
      setLines((prev) => {
        const existingIds = new Set(prev.map((l) => l.productId));
        const toAdd: DraftLine[] = [];
        for (const item of res.items) {
          if (existingIds.has(item.productId)) continue;
          addedCount += 1;
          toAdd.push({
            productId: item.productId,
            sku: item.sku,
            name: item.name,
            qty: item.suggestedQty,
            unitPrice: item.unitPrice > 0 ? String(item.unitPrice) : "",
            notes: `Stock ${item.stock} / mín ${item.minStock}`,
          });
        }
        return [...prev, ...toAdd];
      });
      showToast(
        addedCount > 0
          ? `Se agregaron ${addedCount} ${addedCount === 1 ? "producto sugerido" : "productos sugeridos"} bajo mínimo.`
          : "Todos los productos sugeridos ya estaban en el pedido.",
      );
    } catch (e) {
      setErr(e instanceof Error ? e.message : "No se pudieron cargar los productos sugeridos.");
    } finally {
      setSuggestBusy(false);
    }
  }

  const draftTotal = useMemo(
    () => lines.reduce((sum, l) => sum + (l.unitPrice === "" ? 0 : Number(l.unitPrice)) * l.qty, 0),
    [lines],
  );

  /** Lo accionable: cuantos siguen esperando y cuantos ya se pasaron de fecha. */
  const summary = useMemo(() => {
    const open = orders.filter((o) => isOpen(o.status));
    const late = open.filter((o) => {
      const d = daysLate(o.expectedDate);
      return d !== null && d > 0;
    });
    const openTotal = open.reduce((sum, o) => sum + orderEstimate(o.lines), 0);
    return { open: open.length, late: late.length, openTotal };
  }, [orders]);

  /** Lo mas atrasado primero; los cerrados al final. */
  const sorted = useMemo(() => {
    return [...orders].sort((a, b) => {
      const ao = isOpen(a.status);
      const bo = isOpen(b.status);
      if (ao !== bo) return ao ? -1 : 1;
      const da = daysLate(a.expectedDate);
      const db = daysLate(b.expectedDate);
      if (da === null && db === null) return 0;
      if (da === null) return 1;
      if (db === null) return -1;
      return db - da;
    });
  }, [orders]);

  async function downloadOrderPdf(order: { id: string; orderNumber: string | null }) {
    if (!token) return;
    setRowBusyId(order.id);
    setErr("");
    try {
      const blob = await apiDownload(`/api/orders/${order.id}/pdf`, token);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `pedido-${(order.orderNumber ?? order.id.slice(0, 8)).replace(/[^\w.-]+/g, "_")}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "No se pudo generar el PDF del pedido.");
    } finally {
      setRowBusyId(null);
    }
  }

  async function exportOrdersExcel() {
    if (!token) return;
    setExcelBusy(true);
    setErr("");
    try {
      const blob = await apiDownload("/api/orders/export.xlsx", token);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "pedidos-proveedor.xlsx";
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "No se pudo exportar Excel.");
    } finally {
      setExcelBusy(false);
    }
  }

  async function submitOrder(andDownloadPdf = false) {
    if (!token || lines.length === 0) return;
    setErr("");
    setBusy(true);
    try {
      const payload = {
        supplierId: supplierId || null,
        expectedDate: expectedDate || null,
        notes: orderNotes.trim() || null,
        lines: lines.map((l) => ({
          productId: l.productId,
          qty: l.qty,
          unitPrice: l.unitPrice === "" ? null : Number(l.unitPrice),
          notes: l.notes || undefined,
        })),
      };
      const saved = editingOrder
        ? await apiFetch<SupplierOrderRow>(`/api/orders/${editingOrder.id}`, {
            method: "PATCH",
            body: JSON.stringify(payload),
            token,
          })
        : await apiFetch<SupplierOrderRow>("/api/orders", {
            method: "POST",
            body: JSON.stringify(payload),
            token,
          });
      const wasEdit = Boolean(editingOrder);
      resetForm();
      await loadOrders();
      showToast(
        wasEdit
          ? `Pedido ${saved.orderNumber ?? ""} actualizado.`
          : `Pedido ${saved.orderNumber ?? ""} registrado.`,
      );
      if (andDownloadPdf) {
        await downloadOrderPdf(saved);
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Error al guardar el pedido.");
    } finally {
      setBusy(false);
    }
  }

  async function patchStatus(id: string, status: string) {
    if (!token) return;
    try {
      await apiFetch(`/api/orders/${id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
        token,
      });
      await loadOrders();
    } catch {
      /* ignore */
    }
  }

  async function duplicateOrder(order: SupplierOrderRow) {
    if (!token) return;
    setRowBusyId(order.id);
    setErr("");
    try {
      const dup = await apiFetch<SupplierOrderRow>(`/api/orders/${order.id}/duplicate`, {
        method: "POST",
        token,
      });
      showToast(`Pedido duplicado como ${dup.orderNumber ?? "nuevo pedido"}.`);
      await loadOrders();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "No se pudo duplicar el pedido.");
    } finally {
      setRowBusyId(null);
    }
  }

  async function confirmDeleteOrder() {
    if (!token || !deleteTarget) return;
    setRowBusyId(deleteTarget.id);
    setErr("");
    try {
      await apiFetch(`/api/orders/${deleteTarget.id}`, { method: "DELETE", token });
      if (editingOrder?.id === deleteTarget.id) resetForm();
      setDeleteTarget(null);
      showToast("Pedido eliminado.");
      await loadOrders();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "No se pudo eliminar el pedido.");
    } finally {
      setRowBusyId(null);
    }
  }

  function openConvertModal(order: SupplierOrderRow) {
    setConvertTarget(order);
    setConvRef(order.orderNumber ?? "");
    setConvStatus("RECIBIDA");
    setConvTerms("CONTADO");
    setConvPaid("");
    setConvNotes(`Desde pedido ${order.orderNumber ?? order.id.slice(0, 8)}`);
    setConvErr("");
    void verifyCash();
  }

  const convertNeedsCash =
    convStatus === "RECIBIDA" &&
    (convTerms === "CONTADO" || (convTerms === "CREDITO" && Number(convPaid) > 0));

  async function confirmConvertToPurchase() {
    if (!token || !convertTarget) return;
    setConvErr("");
    if (convertNeedsCash && cashState !== "open") {
      setConvErr("Abra una caja antes de recibir una compra pagada en efectivo.");
      return;
    }
    setConvBusy(true);
    try {
      const body: {
        reference?: string;
        terms: "CONTADO" | "CREDITO";
        status: "RECIBIDA" | "SIN_RECIBIR";
        paid?: number;
        notes?: string;
      } = {
        reference: convRef.trim() || undefined,
        terms: convTerms,
        status: convStatus,
        notes: convNotes.trim() || undefined,
      };
      if (convStatus === "RECIBIDA" && convTerms === "CREDITO" && convPaid.trim() !== "") {
        body.paid = Math.max(0, Number(convPaid) || 0);
      }
      await apiFetch(`/api/orders/${convertTarget.id}/convert-to-purchase`, {
        method: "POST",
        body: JSON.stringify(body),
        token,
      });
      const label = convertTarget.orderNumber ?? convertTarget.id.slice(0, 8);
      setConvertTarget(null);
      await loadOrders();
      showToast(
        convStatus === "RECIBIDA"
          ? `Pedido ${label} ingresado como compra recibida (inventario actualizado).`
          : `Pedido ${label} guardado como compra sin recibir para revisión.`,
        true,
      );
    } catch (e) {
      setConvErr(e instanceof Error ? e.message : "No se pudo convertir el pedido en compra.");
    } finally {
      setConvBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-[78rem] space-y-5 pf-safe-page">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-pf-text">Pedidos a proveedor</h1>
          <p className="mt-1 text-sm text-pf-text-tertiary">
            Genere órdenes sugeridas por bajo inventario, envíe el PDF al proveedor y convierta en compra al recibir.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="secondary"
            className="min-h-10 shrink-0"
            disabled={excelBusy || orders.length === 0}
            onClick={() => void exportOrdersExcel()}
          >
            <FileSpreadsheet className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
            {excelBusy ? "Exportando…" : "Excel"}
          </Button>
          {canRecordPurchase ? (
            <Link to="/compras" className="shrink-0">
              <Button variant="secondary" type="button" className="min-h-10">
                <Truck className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                Ir a compras
              </Button>
            </Link>
          ) : null}
        </div>
      </div>

      {toast ? (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-pf-success/40 bg-pf-success-soft px-4 py-2.5 text-sm font-medium text-pf-success"
        >
          <span className="inline-flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
            {toast}
          </span>
          {toastShowPurchasesLink ? (
            <Link to="/compras" className="underline underline-offset-2 hover:opacity-80">
              Ver en Compras →
            </Link>
          ) : null}
        </div>
      ) : null}

      {err ? (
        <p className="rounded-xl border border-pf-danger-soft bg-pf-danger-soft px-4 py-2.5 text-sm font-medium text-pf-danger">
          {err}
        </p>
      ) : null}

      <section className="grid gap-3 sm:grid-cols-3">
        <Card className="rounded-2xl p-5">
          <p className="text-xs font-semibold uppercase tracking-[0.06em] text-pf-text-tertiary">Esperando mercancía</p>
          <p className="mt-2 text-3xl font-bold tabular-nums tracking-tight text-pf-text">{summary.open}</p>
          <p className="mt-1 text-xs text-pf-muted">
            {summary.open === 0 ? "Ningún pedido abierto" : summary.open === 1 ? "Pedido sin recibir" : "Pedidos sin recibir"}
          </p>
        </Card>
        <Card className={`rounded-2xl p-5 ${summary.late > 0 ? "border-pf-danger-soft bg-pf-danger-soft/30" : ""}`}>
          <p className="text-xs font-semibold uppercase tracking-[0.06em] text-pf-text-tertiary">Atrasados</p>
          <p
            className={`mt-2 text-3xl font-bold tabular-nums tracking-tight ${
              summary.late > 0 ? "text-pf-danger" : "text-pf-text"
            }`}
          >
            {summary.late}
          </p>
          <p className="mt-1 text-xs text-pf-muted">
            {summary.late === 0 ? "Ninguno pasó la fecha acordada" : "Pasaron la fecha acordada"}
          </p>
        </Card>
        <Card className="rounded-2xl p-5">
          <p className="text-xs font-semibold uppercase tracking-[0.06em] text-pf-text-tertiary">Estimado en tránsito</p>
          <p className="mt-2 text-3xl font-bold tabular-nums tracking-tight text-pf-text">
            {formatMoney(sym, summary.openTotal)}
          </p>
          <p className="mt-1 text-xs text-pf-muted">Costo referencial de pedidos abiertos</p>
        </Card>
      </section>

      <Card className="overflow-hidden rounded-2xl p-0">
        {loading ? (
          <p className="p-8 text-center text-sm text-pf-muted">Cargando…</p>
        ) : sorted.length === 0 ? (
          <div className="px-5 py-12 text-center">
            <p className="text-sm font-medium text-pf-text">Todavía no hay pedidos</p>
            <p className="mt-1 text-sm text-pf-text-tertiary">
              Un pedido deja constancia de lo que le encargó al proveedor. Puede cargar productos sugeridos por bajo stock
              abajo y convertir el pedido en compra con un clic al recibirlo.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-sm">
              <caption className="sr-only">Pedidos a proveedor, los más atrasados primero</caption>
              <thead>
                <tr className="border-b border-pf-border text-left text-[11px] font-semibold text-pf-muted">
                  <th scope="col" className="px-3 py-2.5 font-semibold">N°</th>
                  <th scope="col" className="px-3 py-2.5 font-semibold">Proveedor</th>
                  <th scope="col" className="px-3 py-2.5 font-semibold">Pidió</th>
                  <th scope="col" className="px-3 py-2.5 text-right font-semibold">Estimado</th>
                  <th scope="col" className="px-3 py-2.5 font-semibold">Entrega</th>
                  <th scope="col" className="w-[174px] px-2.5 py-2.5 font-semibold">Estado</th>
                  <th scope="col" className="px-3 py-2.5 text-right font-semibold">Acciones</th>
                </tr>
              </thead>
              <tbody>
                {sorted.map((o) => {
                  const delivery = deliveryLabel(o.expectedDate, o.status);
                  const names = (o.lines ?? []).map((l) => l.product?.name).filter(Boolean);
                  const content =
                    names.length === 0
                      ? "Sin productos"
                      : names.length > 2
                        ? `${names.slice(0, 2).join(", ")} y ${names.length - 2} más`
                        : names.join(", ");
                  const est = orderEstimate(o.lines);
                  const st = (o.status ?? "").toUpperCase();
                  const busyThis = rowBusyId === o.id;
                  const canEdit = isOpen(st);
                  const canDelete = st !== "RECIBIDO";
                  // Un pedido recibido ya es compra: convertirlo otra vez duplicaba el inventario.
                  const canConvert = canRecordPurchase && st !== "CANCELADO" && st !== "RECIBIDO" && (o.lines?.length ?? 0) > 0;
                  return (
                    <tr key={o.id} className="border-b border-pf-border last:border-0 hover:bg-pf-surface">
                      <td className="whitespace-nowrap px-3 py-3 font-mono text-xs text-pf-text-tertiary">
                        {o.orderNumber ?? o.id.slice(0, 8)}
                        <span className="mt-0.5 block font-sans text-xs text-pf-muted">{formatDate(o.createdAt)}</span>
                      </td>
                      <td
                        className="max-w-[165px] truncate px-3 py-3 font-medium text-pf-text"
                        title={o.supplier?.name ?? "Sin proveedor"}
                      >
                        {o.supplier?.name ?? "Sin proveedor"}
                      </td>
                      <td className="max-w-[185px] truncate px-3 py-3 text-pf-text-tertiary" title={content}>
                        {content}
                        <span className="mt-0.5 block text-xs text-pf-muted">
                          {o.lines?.length ?? 0} {(o.lines?.length ?? 0) === 1 ? "producto" : "productos"}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-right font-semibold tabular-nums text-pf-text">
                        {formatMoney(sym, est)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-xs">
                        <span
                          className={`inline-flex items-center gap-1 font-medium ${
                            delivery.tone === "danger"
                              ? "text-pf-danger"
                              : delivery.tone === "warning"
                                ? "text-pf-warning"
                                : "text-pf-text-tertiary"
                          }`}
                        >
                          {delivery.tone === "danger" ? (
                            <AlertTriangle className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
                          ) : null}
                          {delivery.text}
                        </span>
                        {o.expectedDate && isOpen(o.status) ? (
                          <span className="mt-0.5 block text-[11px] text-pf-muted">
                            {formatDateOnly(calendarDateLocal(o.expectedDate) ?? o.expectedDate)}
                          </span>
                        ) : null}
                      </td>
                      <td className="w-[174px] whitespace-nowrap px-2.5 py-3">
                        <Select
                          className="!min-h-9 min-w-[158px] !py-1 !pl-2.5 !pr-6 text-xs font-medium"
                          aria-label={`Estado del pedido ${o.orderNumber ?? ""}`}
                          value={st}
                          onChange={(e) => void patchStatus(o.id, e.target.value)}
                        >
                          {STATUSES.map((s) => (
                            <option key={s.value} value={s.value}>
                              {s.label}
                            </option>
                          ))}
                        </Select>
                        <span className="sr-only">{statusLabel(o.status)}</span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-right">
                        <div className="inline-flex items-center justify-end gap-0.5">
                          {canConvert ? (
                            <Button
                              type="button"
                              variant={st === "RECIBIDO" ? "secondary" : "primary"}
                              className="!min-h-8 px-2.5 py-1 text-xs"
                              disabled={busyThis}
                              onClick={() => openConvertModal(o)}
                              title="Convertir este pedido en compra"
                            >
                              <ArrowRightLeft className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
                              {st === "RECIBIDO" ? "Compra" : "Recibir"}
                            </Button>
                          ) : null}
                          <button
                            type="button"
                            disabled={busyThis}
                            onClick={() => void downloadOrderPdf(o)}
                            title="Descargar PDF oficial"
                            aria-label={`Descargar PDF de ${o.orderNumber ?? "pedido"}`}
                            className="flex h-8 w-8 items-center justify-center rounded-lg text-pf-text-secondary transition-colors hover:bg-pf-surface-muted hover:text-pf-text disabled:opacity-40"
                          >
                            <FileText className="h-4 w-4" strokeWidth={2} aria-hidden />
                          </button>
                          {canEdit ? (
                            <button
                              type="button"
                              disabled={busyThis}
                              onClick={() => startEditOrder(o)}
                              title="Editar pedido"
                              aria-label={`Editar ${o.orderNumber ?? "pedido"}`}
                              className="flex h-8 w-8 items-center justify-center rounded-lg text-pf-text-secondary transition-colors hover:bg-pf-surface-muted hover:text-pf-text disabled:opacity-40"
                            >
                              <Pencil className="h-4 w-4" strokeWidth={2} aria-hidden />
                            </button>
                          ) : null}
                          <button
                            type="button"
                            disabled={busyThis}
                            onClick={() => void duplicateOrder(o)}
                            title="Duplicar pedido"
                            aria-label={`Duplicar ${o.orderNumber ?? "pedido"}`}
                            className="flex h-8 w-8 items-center justify-center rounded-lg text-pf-text-secondary transition-colors hover:bg-pf-surface-muted hover:text-pf-text disabled:opacity-40"
                          >
                            <Copy className="h-4 w-4" strokeWidth={2} aria-hidden />
                          </button>
                          {canDelete ? (
                            <button
                              type="button"
                              disabled={busyThis}
                              onClick={() => setDeleteTarget(o)}
                              title="Eliminar pedido"
                              aria-label={`Eliminar ${o.orderNumber ?? "pedido"}`}
                              className="flex h-8 w-8 items-center justify-center rounded-lg text-pf-danger transition-colors hover:bg-pf-danger-soft disabled:opacity-40"
                            >
                              <Trash2 className="h-4 w-4" strokeWidth={2} aria-hidden />
                            </button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <div ref={formRef}>
        <Card className="space-y-4 rounded-2xl p-5">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-base font-semibold text-pf-text">
                {editingOrder ? `Editando pedido ${editingOrder.orderNumber ?? editingOrder.id.slice(0, 8)}` : "Nuevo pedido"}
              </h2>
              <p className="mt-0.5 text-xs text-pf-text-tertiary">
                Agregue productos manualmente o cargue sugeridos por existencia mínima.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                className="min-h-10 text-xs"
                disabled={suggestBusy}
                onClick={() => void loadSuggestedProducts(false)}
              >
                <Sparkles className="h-4 w-4 shrink-0 text-pf-primary" strokeWidth={2} aria-hidden />
                {suggestBusy ? "Buscando…" : "Cargar productos sugeridos"}
              </Button>
              {editingOrder ? (
                <Button type="button" variant="ghost" className="min-h-10 text-xs" onClick={resetForm}>
                  <X className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                  Cancelar edición
                </Button>
              ) : null}
            </div>
          </div>

          {suggestFallbackCount !== null && suggestFallbackCount > 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-pf-warning/40 bg-pf-warning-soft/40 px-3.5 py-2.5 text-xs text-pf-text-secondary">
              <span>
                Este proveedor no tiene productos bajo mínimo asignados, pero hay{" "}
                <strong className="text-pf-text">{suggestFallbackCount}</strong> en todo el inventario.
              </span>
              <Button
                type="button"
                variant="secondary"
                className="min-h-9 px-3 py-1 text-xs"
                disabled={suggestBusy}
                onClick={() => void loadSuggestedProducts(true)}
              >
                Cargar todos los bajo mínimo
              </Button>
            </div>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-3">
            <Field
              label="Proveedor"
              htmlFor="order-supplier-select"
              labelAction={
                isAdmin ? (
                  <button
                    type="button"
                    onClick={() => setNewSupplierOpen(true)}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-pf-primary-hover hover:underline underline-offset-2"
                  >
                    <Plus className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden />
                    Nuevo proveedor
                  </button>
                ) : undefined
              }
            >
              <Select
                id="order-supplier-select"
                value={supplierId}
                onChange={(e) => {
                  if (e.target.value === "__ADD_NEW__") {
                    setNewSupplierOpen(true);
                    return;
                  }
                  setSupplierId(e.target.value);
                  setSuggestFallbackCount(null);
                }}
              >
                <option value="">Sin proveedor asignado</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
                {isAdmin ? <option value="__ADD_NEW__">＋ Añadir nuevo proveedor…</option> : null}
              </Select>
            </Field>
            <Field label="Entrega esperada">
              <Input type="date" value={expectedDate} onChange={(e) => setExpectedDate(e.target.value)} />
            </Field>
            <Field label="Notas (opcional)">
              <Input
                value={orderNotes}
                onChange={(e) => setOrderNotes(e.target.value)}
                placeholder="Ej. entregar por la mañana"
              />
            </Field>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-0 flex-1">
              <Search
                className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-pf-muted"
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
                placeholder="Buscar producto por nombre o SKU… (↓ ↑ y Enter)"
                aria-label="Buscar producto para agregar al pedido"
                className="!h-11 !rounded-xl !pl-10"
              />
            </div>
            {canEditProducts ? (
              <Button
                type="button"
                variant="secondary"
                className="min-h-11 shrink-0 rounded-xl text-xs"
                onClick={() => setNewProductOpen(true)}
              >
                <PackagePlus className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                Nuevo producto
              </Button>
            ) : null}
          </div>

          {hits.length > 0 ? (
            <ul className="max-h-48 divide-y divide-pf-border overflow-y-auto rounded-[var(--radius-pf)] border border-pf-border">
              {hits.map((p, idx) => (
                <li key={p.id}>
                  <button
                    type="button"
                    className={`flex min-h-11 w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm font-medium text-pf-text transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[color:var(--pf-primary-mid)] ${
                      idx === hitIdx ? "bg-pf-primary-soft shadow-[inset_4px_0_0_0_var(--pf-primary)]" : "hover:bg-pf-surface"
                    }`}
                    onClick={() => addProduct(p)}
                  >
                    <span className="truncate">
                      {p.name}{" "}
                      <span className="font-mono text-xs font-normal text-pf-muted">{p.sku}</span>
                    </span>
                    <span className="shrink-0 text-xs tabular-nums text-pf-text-tertiary">
                      Stock {p.stock} · Costo {formatMoney(sym, p.cost)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}

          {lines.length > 0 ? (
            <div className="overflow-x-auto rounded-[var(--radius-pf)] border border-pf-border">
              <table className="w-full min-w-[580px] text-sm">
                <thead>
                  <tr className="border-b border-pf-border text-left text-[11px] font-semibold text-pf-muted">
                    <th scope="col" className="px-3 py-2 font-semibold">Producto</th>
                    <th scope="col" className="w-24 px-3 py-2 font-semibold">Cant.</th>
                    <th scope="col" className="w-28 px-3 py-2 font-semibold">Costo ref.</th>
                    <th scope="col" className="w-40 px-3 py-2 font-semibold">Nota</th>
                    <th scope="col" className="w-12 px-3 py-2">
                      <span className="sr-only">Quitar</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((l, i) => (
                    <tr key={l.productId} className="border-b border-pf-border last:border-0">
                      <td className="px-3 py-2">
                        <p className="font-medium text-pf-text">{l.name}</p>
                        {l.sku ? <p className="font-mono text-[11px] text-pf-muted">{l.sku}</p> : null}
                      </td>
                      <td className="px-3 py-2">
                        <Input
                          type="number"
                          step="any"
                          aria-label={`Cantidad de ${l.name}`}
                          className="min-h-10"
                          value={l.qty}
                          onChange={(e) => updateDraft(i, { qty: Math.max(0.0001, Number(e.target.value) || 0) })}
                        />
                      </td>
                      <td className="px-3 py-2">
                        <Input
                          type="number"
                          step="any"
                          aria-label={`Precio de referencia de ${l.name}`}
                          className="min-h-10"
                          value={l.unitPrice}
                          onChange={(e) => updateDraft(i, { unitPrice: e.target.value })}
                        />
                      </td>
                      <td className="px-3 py-2">
                        <Input
                          aria-label={`Nota para ${l.name}`}
                          className="min-h-10"
                          value={l.notes}
                          onChange={(e) => updateDraft(i, { notes: e.target.value })}
                        />
                      </td>
                      <td className="px-3 py-2">
                        <button
                          type="button"
                          aria-label={`Quitar ${l.name}`}
                          className="flex h-10 w-10 items-center justify-center rounded-lg text-pf-danger transition-colors hover:bg-pf-danger-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--pf-primary-mid)]"
                          onClick={() => removeDraft(i)}
                        >
                          <Trash2 className="h-4 w-4" strokeWidth={2} aria-hidden />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="border-t border-pf-border px-3 py-2 text-xs text-pf-text-tertiary">
                Costo estimado:{" "}
                <span className="font-semibold tabular-nums text-pf-text">{formatMoney(sym, draftTotal)}</span>. Es
                referencial; el costo real se fija al registrar o recibir la compra.
              </p>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              className="min-h-11 sm:w-auto"
              onClick={() => void submitOrder(false)}
              disabled={busy || lines.length === 0}
            >
              <Send className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
              {busy ? "Guardando…" : editingOrder ? "Guardar cambios" : "Registrar pedido"}
            </Button>
            <Button
              type="button"
              variant="secondary"
              className="min-h-11 sm:w-auto"
              onClick={() => void submitOrder(true)}
              disabled={busy || lines.length === 0}
            >
              <FileText className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
              Guardar y descargar PDF
            </Button>
          </div>
        </Card>
      </div>

      {/* Modal convertir pedido en compra */}
      <Modal
        open={convertTarget != null}
        title={`Convertir pedido ${convertTarget?.orderNumber ?? ""} en compra`}
        onClose={() => !convBusy && setConvertTarget(null)}
        maxWidthClass="sm:max-w-lg"
      >
        {convertTarget ? (
          <div className="space-y-4">
            <div className="rounded-xl border border-pf-border bg-pf-surface px-3.5 py-2.5 text-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="text-pf-text-tertiary">Proveedor</span>
                <strong className="text-pf-text">{convertTarget.supplier?.name ?? "Sin proveedor"}</strong>
              </div>
              <div className="mt-1 flex items-center justify-between gap-2">
                <span className="text-pf-text-tertiary">Productos / Estimado</span>
                <strong className="tabular-nums text-pf-text">
                  {convertTarget.lines.length} ítems · {formatMoney(sym, orderEstimate(convertTarget.lines))}
                </strong>
              </div>
            </div>

            <Field label="¿Cómo desea ingresar la compra?">
              <Select
                value={convStatus}
                onChange={(e) => setConvStatus(e.target.value as "RECIBIDA" | "SIN_RECIBIR")}
              >
                <option value="RECIBIDA">Recibir ahora (actualiza stock y costo de inmediato)</option>
                <option value="SIN_RECIBIR">Guardar sin recibir (editar y revisar antes de subir stock)</option>
              </Select>
            </Field>

            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="N° Factura / Referencia">
                <Input
                  value={convRef}
                  onChange={(e) => setConvRef(e.target.value)}
                  placeholder="Ej. FAC-00123"
                />
              </Field>
              <Field label="Condición de pago">
                <Select
                  value={convTerms}
                  onChange={(e) => setConvTerms(e.target.value as "CONTADO" | "CREDITO")}
                >
                  <option value="CONTADO">Contado</option>
                  <option value="CREDITO">Crédito</option>
                </Select>
              </Field>
            </div>

            {convStatus === "RECIBIDA" && convTerms === "CREDITO" ? (
              <Field label={`Abono inicial opcional (${sym})`}>
                <Input
                  type="number"
                  step="any"
                  min={0}
                  value={convPaid}
                  onChange={(e) => setConvPaid(e.target.value)}
                  placeholder="0.00"
                />
              </Field>
            ) : null}

            <Field label="Notas (opcional)">
              <Input value={convNotes} onChange={(e) => setConvNotes(e.target.value)} />
            </Field>

            {convertNeedsCash ? (
              <>
                {cashState === "loading" ? (
                  <p role="status" className="text-sm text-pf-muted">Verificando caja abierta…</p>
                ) : null}
                {token && (cashState === "closed" || cashState === "error") ? (
                  <SaleCashOpening
                    token={token}
                    symbol={sym}
                    error={cashState === "error" ? cashError : ""}
                    retry={verifyCash}
                    onOpened={() => void verifyCash()}
                  />
                ) : null}
              </>
            ) : null}

            {convErr ? (
              <p className="rounded-xl border border-pf-danger-soft bg-pf-danger-soft px-3 py-2 text-sm font-medium text-pf-danger">
                {convErr}
              </p>
            ) : null}

            <div className="flex flex-wrap justify-end gap-2 border-t border-pf-border pt-3">
              <Button type="button" variant="ghost" disabled={convBusy} onClick={() => setConvertTarget(null)}>
                Cancelar
              </Button>
              <Button
                type="button"
                disabled={convBusy || (convertNeedsCash && cashState !== "open")}
                onClick={() => void confirmConvertToPurchase()}
              >
                <ArrowRightLeft className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                {convBusy
                  ? "Convirtiendo…"
                  : convStatus === "RECIBIDA"
                    ? "Recibir e ingresar stock"
                    : "Crear compra sin recibir"}
              </Button>
            </div>
          </div>
        ) : null}
      </Modal>

      {/* Modal confirmar eliminación */}
      <Modal
        open={deleteTarget != null}
        title="Eliminar pedido"
        onClose={() => setDeleteTarget(null)}
        maxWidthClass="sm:max-w-sm"
      >
        <div className="space-y-4">
          <p className="text-sm text-pf-text-secondary">
            ¿Eliminar definitivamente el pedido{" "}
            <strong className="text-pf-text">{deleteTarget?.orderNumber ?? "seleccionado"}</strong>? Esta acción no se
            puede deshacer.
          </p>
          <div className="flex justify-end gap-2 border-t border-pf-border pt-3">
            <Button type="button" variant="ghost" onClick={() => setDeleteTarget(null)}>
              Cancelar
            </Button>
            <Button
              type="button"
              variant="danger"
              disabled={rowBusyId != null}
              onClick={() => void confirmDeleteOrder()}
            >
              <Trash2 className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
              Eliminar
            </Button>
          </div>
        </div>
      </Modal>

      <SupplierModal
        open={newSupplierOpen}
        onClose={() => setNewSupplierOpen(false)}
        onSaved={(created) => {
          setSuppliers((prev) =>
            [...prev.filter((s) => s.id !== created.id), created].sort((a, b) => a.name.localeCompare(b.name))
          );
          setSupplierId(created.id);
          setSuggestFallbackCount(null);
          showToast(`Proveedor creado y seleccionado: ${created.name}`);
        }}
      />

      <NewProductModal
        open={newProductOpen}
        onClose={() => setNewProductOpen(false)}
        initialValues={search.trim() ? { name: search.trim() } : undefined}
        onSaved={(created) => {
          addProduct(created);
          showToast(`Producto creado y agregado al pedido: ${created.name}`);
        }}
      />
    </div>
  );
}
