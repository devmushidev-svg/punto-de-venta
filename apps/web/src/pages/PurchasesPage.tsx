import {
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Copy,
  FileSpreadsheet,
  FileText,
  PackageCheck,
  PackagePlus,
  Pencil,
  Percent,
  Plus,
  RefreshCw,
  Search,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiDownload, apiFetch } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { SaleCashOpening } from "../components/CashOpeningForm";
import { NewProductModal } from "../components/NewProductModal";
import { SupplierModal } from "../components/SupplierModal";
import { Button, Card, Field, Input, Modal, Select } from "../components/ui";
import { formatDateOnly, formatMoney } from "../lib/format";
import { hasPermission, PERMISSION_KEYS } from "../lib/permissions";
import type { Product, Supplier } from "../types";

type Line = {
  productId: string;
  sku: string;
  name: string;
  qty: number;
  unitCost: number;
  taxPercent: number;
};

type PurchaseProductSummary = {
  id: string;
  name: string;
  sku: string;
  cost?: number;
  price?: number;
  price2?: number | null;
  price3?: number | null;
  price4?: number | null;
};

type PurchaseRow = {
  id: string;
  purchaseDate: string;
  reference: string | null;
  terms: string;
  status?: string;
  notes?: string | null;
  subtotal: number;
  tax: number;
  total: number;
  paid: number;
  supplier: { id: string; name: string } | null;
  lines: {
    id: string;
    productId?: string;
    qty: number;
    unitCost: number;
    taxPercent: number;
    lineTotal: number;
    product: PurchaseProductSummary;
  }[];
};

type PriceEditItem = {
  productId: string;
  sku: string;
  name: string;
  unitCost: number;
  price: string;
  price2: string;
  price3: string;
  price4: string;
};

/** Que trajo la compra, en palabras. Un conteo de items no dice nada. */
function contentSummary(lines: PurchaseRow["lines"]): string {
  if (!lines?.length) return "Sin productos";
  const names = lines.map((l) => l.product?.name).filter(Boolean);
  const shown = names.slice(0, 2).join(", ");
  const rest = names.length - 2;
  return rest > 0 ? `${shown} y ${rest} más` : shown;
}

function termsLabel(terms: string): string {
  const t = (terms ?? "").trim().toUpperCase();
  if (t === "CONTADO") return "Contado";
  if (t === "CREDITO") return "Crédito";
  const days = t.match(/^(\d+)\s*DIAS?$/);
  if (days) return `${days[1]} días`;
  return terms || "—";
}

function isPendingReceipt(p: { status?: string }): boolean {
  return (p.status ?? "RECIBIDA").toUpperCase() === "SIN_RECIBIR";
}

export function PurchasesPage() {
  const { token, organization, user } = useAuth();
  const canRecord = hasPermission(user, PERMISSION_KEYS.PURCHASES_RECORD);
  const canEditPrices = hasPermission(user, PERMISSION_KEYS.PRODUCTS_EDIT);
  const isAdmin = user?.role === "admin";
  const sym = organization?.currencySymbol ?? "L";

  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [newSupplierOpen, setNewSupplierOpen] = useState(false);
  const [newProductOpen, setNewProductOpen] = useState(false);
  const [editingPurchase, setEditingPurchase] = useState<PurchaseRow | null>(null);
  const [supplierId, setSupplierId] = useState("");
  const [reference, setReference] = useState("");
  const [terms, setTerms] = useState<"CONTADO" | "CREDITO">("CONTADO");
  const [notes, setNotes] = useState("");
  const [search, setSearch] = useState("");
  const [hits, setHits] = useState<Product[]>([]);
  const [hitIdx, setHitIdx] = useState(0);
  const [lines, setLines] = useState<Line[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [toast, setToast] = useState("");
  const [toastPricePurchase, setToastPricePurchase] = useState<PurchaseRow | null>(null);

  const [purchases, setPurchases] = useState<PurchaseRow[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<"ALL" | "SIN_RECIBIR" | "RECIBIDA">("ALL");
  const [rowBusyId, setRowBusyId] = useState<string | null>(null);
  const [excelBusy, setExcelBusy] = useState(false);

  const [cashState, setCashState] = useState<"loading" | "closed" | "open" | "error">("loading");
  const [cashError, setCashError] = useState("");

  // Modal: Finalizar / Recibir compra SIN_RECIBIR
  const [receiveTarget, setReceiveTarget] = useState<PurchaseRow | null>(null);
  const [recvRef, setRecvRef] = useState("");
  const [recvTerms, setRecvTerms] = useState<"CONTADO" | "CREDITO">("CONTADO");
  const [recvPaid, setRecvPaid] = useState("");
  const [recvOpenPrices, setRecvOpenPrices] = useState(false);
  const [recvBusy, setRecvBusy] = useState(false);
  const [recvErr, setRecvErr] = useState("");

  // Modal: Eliminar compra
  const [deleteTarget, setDeleteTarget] = useState<PurchaseRow | null>(null);

  // Modal: Actualizar precios de venta
  const [priceTarget, setPriceTarget] = useState<PurchaseRow | null>(null);
  const [priceItems, setPriceItems] = useState<PriceEditItem[]>([]);
  const [globalMargin, setGlobalMargin] = useState("30");
  const [priceBusy, setPriceBusy] = useState(false);
  const [priceErr, setPriceErr] = useState("");

  const formTopRef = useRef<HTMLDivElement | null>(null);

  function showToast(msg: string, priceRow: PurchaseRow | null = null) {
    setToast(msg);
    setToastPricePurchase(priceRow);
    window.setTimeout(() => {
      setToast("");
      setToastPricePurchase(null);
    }, 6000);
  }

  const loadPurchases = useCallback(async () => {
    if (!token) return;
    setListLoading(true);
    try {
      const data = await apiFetch<PurchaseRow[]>("/api/purchases", { token });
      setPurchases(data);
    } catch {
      setPurchases([]);
    } finally {
      setListLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadPurchases();
  }, [loadPurchases]);

  useEffect(() => {
    if (!token || !canRecord) return;
    apiFetch<Supplier[]>("/api/suppliers", { token }).then((s) => {
      setSuppliers(s);
      if (s[0] && !supplierId) setSupplierId(s[0].id);
    });
  }, [token, canRecord]);

  const refreshCashSession = useCallback(async () => {
    if (!token || !canRecord) {
      setCashState("closed");
      return;
    }
    setCashState("loading");
    setCashError("");
    try {
      const session = await apiFetch<{ id: string } | null>("/api/cash-sessions/current", { token });
      setCashState(session ? "open" : "closed");
    } catch (error) {
      setCashState("error");
      setCashError(error instanceof Error ? error.message : "No se pudo verificar la caja.");
    }
  }, [token, canRecord]);

  useEffect(() => {
    void refreshCashSession();
  }, [refreshCashSession]);

  const runSearch = useCallback(async () => {
    if (!token || !canRecord || !search.trim()) {
      setHits([]);
      return;
    }
    const data = await apiFetch<Product[]>(`/api/products?q=${encodeURIComponent(search.trim())}`, { token });
    setHits(data.filter((p) => p.active && p.productType !== "KIT" && p.productType !== "SERVICIO").slice(0, 12));
    setHitIdx(0);
  }, [token, canRecord, search]);

  useEffect(() => {
    if (!canRecord) return;
    const t = setTimeout(runSearch, 200);
    return () => clearTimeout(t);
  }, [runSearch, canRecord]);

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
          unitCost: p.cost || 0,
          taxPercent: p.taxPercent,
        },
      ];
    });
    setSearch("");
    setHits([]);
  }

  function updateLine(i: number, patch: Partial<Line>) {
    setLines((prev) => {
      const next = [...prev];
      next[i] = { ...next[i], ...patch };
      return next;
    });
  }

  function removeLine(i: number) {
    setLines((prev) => prev.filter((_, j) => j !== i));
  }

  function resetForm() {
    setEditingPurchase(null);
    setReference("");
    setTerms("CONTADO");
    setNotes("");
    setLines([]);
    setErr("");
  }

  function startEditPurchase(p: PurchaseRow) {
    setEditingPurchase(p);
    setSupplierId(p.supplier?.id ?? "");
    setReference(p.reference ?? "");
    setTerms((p.terms ?? "").toUpperCase() === "CREDITO" ? "CREDITO" : "CONTADO");
    setNotes(p.notes ?? "");
    setLines(
      (p.lines ?? []).map((l) => ({
        productId: l.productId ?? l.product.id,
        sku: l.product.sku,
        name: l.product.name,
        qty: l.qty,
        unitCost: l.unitCost,
        taxPercent: l.taxPercent,
      })),
    );
    setErr("");
    formTopRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  const totals = useMemo(() => {
    let sub = 0;
    let tax = 0;
    for (const l of lines) {
      const base = l.unitCost * l.qty;
      sub += base;
      tax += base * (l.taxPercent / 100);
    }
    return { subtotal: sub, tax, total: sub + tax };
  }, [lines]);

  /** Resumen: total comprado (recibidas), borradores sin recibir y saldo pendiente. */
  const summary = useMemo(() => {
    let spent = 0;
    let receivedCount = 0;
    let pendingCount = 0;
    let pendingTotal = 0;
    let owed = 0;
    let owedCount = 0;
    for (const p of purchases) {
      if (isPendingReceipt(p)) {
        pendingCount += 1;
        pendingTotal += p.total;
        continue;
      }
      receivedCount += 1;
      spent += p.total;
      const balance = p.total - p.paid;
      if (balance > 0.009) {
        owed += balance;
        owedCount += 1;
      }
    }
    return { spent, receivedCount, pendingCount, pendingTotal, owed, owedCount };
  }, [purchases]);

  const filteredPurchases = useMemo(() => {
    if (statusFilter === "SIN_RECIBIR") return purchases.filter((p) => isPendingReceipt(p));
    if (statusFilter === "RECIBIDA") return purchases.filter((p) => !isPendingReceipt(p));
    return purchases;
  }, [purchases, statusFilter]);

  const purchaseNeedsCash = !editingPurchase && terms === "CONTADO";
  const cashBlockedForReceiveNow = canRecord && purchaseNeedsCash && cashState !== "open";

  async function submitPurchase(status: "RECIBIDA" | "SIN_RECIBIR") {
    if (!token || lines.length === 0) return;
    setErr("");
    if (!editingPurchase && status === "RECIBIDA" && terms === "CONTADO" && cashState !== "open") {
      setErr("Abra una caja antes de registrar y recibir compras de contado (o guárdela sin recibir).");
      return;
    }
    setBusy(true);
    try {
      const payload = {
        supplierId: supplierId || null,
        reference: reference.trim() || null,
        terms,
        notes: notes.trim() || null,
        lines: lines.map((l) => ({
          productId: l.productId,
          qty: l.qty,
          unitCost: l.unitCost,
          taxPercent: l.taxPercent,
        })),
      };
      if (editingPurchase) {
        await apiFetch<PurchaseRow>(`/api/purchases/${editingPurchase.id}`, {
          method: "PATCH",
          body: JSON.stringify(payload),
          token,
        });
        resetForm();
        await loadPurchases();
        showToast("Compra sin recibir actualizada.");
      } else {
        const created = await apiFetch<PurchaseRow>("/api/purchases", {
          method: "POST",
          body: JSON.stringify({ ...payload, status }),
          token,
        });
        resetForm();
        await loadPurchases();
        if (status === "RECIBIDA") {
          showToast(
            "Compra registrada y recibida (inventario y costos actualizados).",
            canEditPrices && created.lines.length > 0 ? created : null,
          );
        } else {
          showToast("Compra guardada sin recibir. Puede editarla o finalizarla cuando llegue la mercancía.");
        }
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Error al guardar la compra.");
    } finally {
      setBusy(false);
    }
  }

  async function exportPurchasesExcel() {
    if (!token) return;
    setExcelBusy(true);
    setErr("");
    try {
      const blob = await apiDownload("/api/purchases/export.xlsx", token);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "compras.xlsx";
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "No se pudo exportar Excel.");
    } finally {
      setExcelBusy(false);
    }
  }

  async function downloadPurchasePdf(p: PurchaseRow) {
    if (!token) return;
    setRowBusyId(p.id);
    setErr("");
    try {
      const blob = await apiDownload(`/api/purchases/${p.id}/pdf`, token);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `compra-${(p.reference ?? p.id.slice(0, 8)).replace(/[^\w.-]+/g, "_")}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "No se pudo generar el PDF de la compra.");
    } finally {
      setRowBusyId(null);
    }
  }

  async function duplicatePurchase(p: PurchaseRow) {
    if (!token) return;
    setRowBusyId(p.id);
    setErr("");
    try {
      await apiFetch<PurchaseRow>(`/api/purchases/${p.id}/duplicate`, { method: "POST", token });
      await loadPurchases();
      showToast("Compra duplicada en estado «Sin recibir».");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "No se pudo duplicar la compra.");
    } finally {
      setRowBusyId(null);
    }
  }

  function openReceiveModal(p: PurchaseRow) {
    setReceiveTarget(p);
    setRecvRef(p.reference ?? "");
    setRecvTerms((p.terms ?? "").toUpperCase() === "CREDITO" ? "CREDITO" : "CONTADO");
    setRecvPaid("");
    setRecvOpenPrices(false);
    setRecvErr("");
    void refreshCashSession();
  }

  const receiveNeedsCash =
    recvTerms === "CONTADO" || (recvTerms === "CREDITO" && Number(recvPaid) > 0);

  async function confirmReceivePurchase() {
    if (!token || !receiveTarget) return;
    setRecvErr("");
    if (receiveNeedsCash && cashState !== "open") {
      setRecvErr("Abra una caja antes de finalizar una compra pagada.");
      return;
    }
    setRecvBusy(true);
    try {
      const body: { reference?: string; terms: "CONTADO" | "CREDITO"; paid?: number } = {
        reference: recvRef.trim() || undefined,
        terms: recvTerms,
      };
      if (recvTerms === "CREDITO" && recvPaid.trim() !== "") {
        body.paid = Math.max(0, Number(recvPaid) || 0);
      }
      const received = await apiFetch<PurchaseRow>(`/api/purchases/${receiveTarget.id}/receive`, {
        method: "POST",
        body: JSON.stringify(body),
        token,
      });
      if (editingPurchase?.id === receiveTarget.id) resetForm();
      const shouldOpenPrices = recvOpenPrices && canEditPrices && received.lines.length > 0;
      setReceiveTarget(null);
      await loadPurchases();
      if (shouldOpenPrices) {
        openPriceModal(received);
      } else {
        showToast(
          "Compra recibida: inventario y costos actualizados.",
          canEditPrices && received.lines.length > 0 ? received : null,
        );
      }
    } catch (e) {
      setRecvErr(e instanceof Error ? e.message : "No se pudo finalizar la compra.");
    } finally {
      setRecvBusy(false);
    }
  }

  async function confirmDeletePurchase() {
    if (!token || !deleteTarget) return;
    setRowBusyId(deleteTarget.id);
    setErr("");
    try {
      await apiFetch(`/api/purchases/${deleteTarget.id}`, { method: "DELETE", token });
      if (editingPurchase?.id === deleteTarget.id) resetForm();
      const wasPending = isPendingReceipt(deleteTarget);
      setDeleteTarget(null);
      await loadPurchases();
      showToast(
        wasPending
          ? "Borrador de compra eliminado."
          : "Compra eliminada y existencias revertidas en inventario.",
      );
    } catch (e) {
      setErr(e instanceof Error ? e.message : "No se pudo eliminar la compra.");
    } finally {
      setRowBusyId(null);
    }
  }

  function openPriceModal(p: PurchaseRow) {
    const byProd = new Map<string, PriceEditItem>();
    for (const l of p.lines) {
      const pid = l.productId ?? l.product.id;
      byProd.set(pid, {
        productId: pid,
        sku: l.product.sku,
        name: l.product.name,
        unitCost: l.unitCost,
        price: String(l.product.price ?? 0),
        price2: l.product.price2 != null ? String(l.product.price2) : "",
        price3: l.product.price3 != null ? String(l.product.price3) : "",
        price4: l.product.price4 != null ? String(l.product.price4) : "",
      });
    }
    setPriceTarget(p);
    setPriceItems([...byProd.values()]);
    setPriceErr("");
  }

  function updatePriceItem(idx: number, patch: Partial<PriceEditItem>) {
    setPriceItems((prev) => {
      const next = [...prev];
      next[idx] = { ...next[idx], ...patch };
      return next;
    });
  }

  function applyGlobalMarginToPrice1() {
    const pct = Number(globalMargin);
    if (!Number.isFinite(pct) || pct < 0) return;
    setPriceItems((prev) =>
      prev.map((item) => ({
        ...item,
        price: (Math.round(item.unitCost * (1 + pct / 100) * 100) / 100).toFixed(2),
      })),
    );
  }

  async function saveUpdatedPrices() {
    if (!token || !priceTarget || priceItems.length === 0) return;
    setPriceErr("");
    const items = [];
    for (const item of priceItems) {
      const p1 = Number(item.price);
      if (!Number.isFinite(p1) || p1 < 0) {
        setPriceErr(`Precio 1 inválido en ${item.name}.`);
        return;
      }
      const parseOpt = (raw: string): number | null => {
        if (raw.trim() === "") return null;
        const n = Number(raw);
        if (!Number.isFinite(n) || n < 0) throw new Error(`Precio inválido en ${item.name}.`);
        return n;
      };
      try {
        items.push({
          productId: item.productId,
          price: p1,
          price2: parseOpt(item.price2),
          price3: parseOpt(item.price3),
          price4: parseOpt(item.price4),
        });
      } catch (e) {
        setPriceErr(e instanceof Error ? e.message : "Precio inválido.");
        return;
      }
    }
    setPriceBusy(true);
    try {
      const res = await apiFetch<{ ok: boolean; updatedCount: number }>(
        `/api/purchases/${priceTarget.id}/update-prices`,
        {
          method: "POST",
          body: JSON.stringify({ items }),
          token,
        },
      );
      setPriceTarget(null);
      await loadPurchases();
      showToast(
        `Precios de venta actualizados (${res.updatedCount} ${res.updatedCount === 1 ? "producto" : "productos"}).`,
      );
    } catch (e) {
      setPriceErr(e instanceof Error ? e.message : "No se pudieron actualizar los precios.");
    } finally {
      setPriceBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-[78rem] space-y-5 pf-safe-page">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-pf-text">Compras</h1>
          <p className="mt-1 text-sm text-pf-text-tertiary">
            Registre compras recibidas o borradores sin recibir, exporte PDF/Excel y actualice precios de venta al instante.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="secondary"
            className="min-h-10 shrink-0"
            onClick={() => void exportPurchasesExcel()}
            disabled={excelBusy || purchases.length === 0}
          >
            <FileSpreadsheet className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
            {excelBusy ? "Exportando…" : "Excel"}
          </Button>
          <Button
            type="button"
            variant="secondary"
            className="min-h-10 shrink-0"
            onClick={() => void loadPurchases()}
            disabled={listLoading}
            title="Recargar el listado"
          >
            <RefreshCw className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
            Actualizar
          </Button>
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
          {toastPricePurchase ? (
            <Button
              type="button"
              variant="secondary"
              className="min-h-8 px-3 py-1 text-xs"
              onClick={() => {
                const target = toastPricePurchase;
                setToast("");
                setToastPricePurchase(null);
                openPriceModal(target);
              }}
            >
              <Tag className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
              Actualizar precios de venta
            </Button>
          ) : null}
        </div>
      ) : null}

      <section className="grid gap-3 sm:grid-cols-3">
        <Card className="rounded-2xl p-5">
          <p className="text-xs font-semibold uppercase tracking-[0.06em] text-pf-text-tertiary">Total comprado</p>
          <p className="mt-2 text-3xl font-bold tabular-nums tracking-tight text-pf-text">
            {formatMoney(sym, summary.spent)}
          </p>
          <p className="mt-1 text-xs text-pf-muted">
            {summary.receivedCount} {summary.receivedCount === 1 ? "compra recibida" : "compras recibidas"}
          </p>
        </Card>
        <Card className={`rounded-2xl p-5 ${summary.pendingCount > 0 ? "border-pf-warning/50 bg-pf-warning-soft/25" : ""}`}>
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold uppercase tracking-[0.06em] text-pf-text-tertiary">Sin recibir</p>
            {summary.pendingCount > 0 ? (
              <button
                type="button"
                className="text-xs font-semibold text-pf-primary hover:underline"
                onClick={() => setStatusFilter((f) => (f === "SIN_RECIBIR" ? "ALL" : "SIN_RECIBIR"))}
              >
                {statusFilter === "SIN_RECIBIR" ? "Ver todas" : "Filtrar"}
              </button>
            ) : null}
          </div>
          <p
            className={`mt-2 text-3xl font-bold tabular-nums tracking-tight ${
              summary.pendingCount > 0 ? "text-pf-warning" : "text-pf-text"
            }`}
          >
            {summary.pendingCount}
          </p>
          <p className="mt-1 text-xs text-pf-muted">
            {summary.pendingCount === 0
              ? "Sin borradores pendientes de recepción"
              : `Pendientes de subir stock (${formatMoney(sym, summary.pendingTotal)})`}
          </p>
        </Card>
        <Card className={`rounded-2xl p-5 ${summary.owed > 0 ? "border-pf-warning-soft bg-pf-warning-soft/25" : ""}`}>
          <p className="text-xs font-semibold uppercase tracking-[0.06em] text-pf-text-tertiary">Debe a proveedores</p>
          <p
            className={`mt-2 text-3xl font-bold tabular-nums tracking-tight ${
              summary.owed > 0 ? "text-pf-warning" : "text-pf-text"
            }`}
          >
            {formatMoney(sym, summary.owed)}
          </p>
          <p className="mt-1 text-xs text-pf-muted">
            {summary.owedCount === 0
              ? "Todas las compras recibidas saldadas"
              : `${summary.owedCount} ${summary.owedCount === 1 ? "compra con saldo pendiente" : "compras con saldo pendiente"}`}
          </p>
        </Card>
      </section>

      {canRecord ? (
        <div ref={formTopRef}>
          <section className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_370px]">
            <Card className="min-w-0 space-y-4 rounded-2xl p-5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold text-pf-text">
                    {editingPurchase
                      ? `Editando compra sin recibir ${editingPurchase.reference ? `(${editingPurchase.reference})` : ""}`
                      : "Registrar una compra"}
                  </h2>
                  <p className="mt-0.5 text-xs text-pf-text-tertiary">
                    {editingPurchase
                      ? "Modifique cantidades, costos o productos y guarde. El inventario sube hasta que pulse «Recibir»."
                      : "Reciba de inmediato para subir inventario y costos, o guarde «Sin recibir» para revisar después."}
                  </p>
                </div>
                {editingPurchase ? (
                  <Button type="button" variant="ghost" className="min-h-9 text-xs" onClick={resetForm}>
                    <X className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                    Cancelar edición
                  </Button>
                ) : null}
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
                    aria-label="Buscar producto para agregar a la compra"
                    className="!h-11 !rounded-xl !pl-10"
                  />
                </div>
                {canEditPrices ? (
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
                <ul className="max-h-52 divide-y divide-pf-border overflow-y-auto rounded-xl border border-pf-border bg-pf-surface-elevated">
                  {hits.map((p, idx) => (
                    <li key={p.id}>
                      <button
                        type="button"
                        className={`flex min-h-11 w-full items-center justify-between gap-3 px-3.5 py-2 text-left text-sm transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[color:var(--pf-primary-mid)] ${
                          idx === hitIdx ? "bg-pf-primary-soft shadow-[inset_4px_0_0_0_var(--pf-primary)]" : "hover:bg-pf-surface"
                        }`}
                        onClick={() => addProduct(p)}
                      >
                        <span className="min-w-0 truncate font-medium text-pf-text">
                          {p.name}{" "}
                          <span className="font-mono text-xs font-normal text-pf-muted">{p.sku}</span>
                        </span>
                        <span className="shrink-0 text-xs tabular-nums text-pf-text-tertiary">
                          Costo ref. {formatMoney(sym, p.cost)}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}

              <div className="overflow-x-auto rounded-xl border border-pf-border">
                <table className="w-full min-w-[540px] text-sm">
                  <thead>
                    <tr className="border-b border-pf-border text-left text-[11px] font-semibold text-pf-muted">
                      <th scope="col" className="px-3 py-2 font-semibold">Producto</th>
                      <th scope="col" className="w-24 px-3 py-2 font-semibold">Cant.</th>
                      <th scope="col" className="w-28 px-3 py-2 font-semibold">Costo</th>
                      <th scope="col" className="w-24 px-3 py-2 font-semibold">ISV %</th>
                      <th scope="col" className="w-28 px-3 py-2 text-right font-semibold">Importe</th>
                      <th scope="col" className="w-12 px-3 py-2">
                        <span className="sr-only">Quitar</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {lines.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-3 py-8 text-center text-sm text-pf-muted">
                          Busque un producto arriba para empezar.
                        </td>
                      </tr>
                    ) : (
                      lines.map((l, i) => {
                        const lineImport = l.unitCost * l.qty * (1 + l.taxPercent / 100);
                        return (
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
                                onChange={(e) => updateLine(i, { qty: Math.max(0.0001, Number(e.target.value) || 0) })}
                              />
                            </td>
                            <td className="px-3 py-2">
                              <Input
                                type="number"
                                step="any"
                                aria-label={`Costo de ${l.name}`}
                                className="min-h-10"
                                value={l.unitCost}
                                onChange={(e) => updateLine(i, { unitCost: Number(e.target.value) || 0 })}
                              />
                            </td>
                            <td className="px-3 py-2">
                              <Input
                                type="number"
                                step="any"
                                aria-label={`ISV de ${l.name}`}
                                className="min-h-10"
                                value={l.taxPercent}
                                onChange={(e) => updateLine(i, { taxPercent: Number(e.target.value) || 0 })}
                              />
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 text-right font-semibold tabular-nums text-pf-text">
                              {formatMoney(sym, lineImport)}
                            </td>
                            <td className="px-3 py-2">
                              <button
                                type="button"
                                aria-label={`Quitar ${l.name}`}
                                className="flex h-10 w-10 items-center justify-center rounded-lg text-pf-danger transition-colors hover:bg-pf-danger-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--pf-primary-mid)]"
                                onClick={() => removeLine(i)}
                              >
                                <Trash2 className="h-4 w-4" strokeWidth={2} aria-hidden />
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </Card>

            <Card className="h-fit space-y-4 rounded-2xl p-5 lg:sticky lg:top-[7rem]">
              <Field
                label="Proveedor"
                htmlFor="purchase-supplier-select"
                labelAction={
                  isAdmin ? (
                    <button
                      type="button"
                      onClick={() => setNewSupplierOpen(true)}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-pf-primary-hover hover:underline underline-offset-2"
                    >
                      <Plus className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden />
                      Nuevo
                    </button>
                  ) : undefined
                }
              >
                <Select
                  id="purchase-supplier-select"
                  value={supplierId}
                  onChange={(e) => {
                    if (e.target.value === "__ADD_NEW__") {
                      setNewSupplierOpen(true);
                      return;
                    }
                    setSupplierId(e.target.value);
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
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-1">
                <Field label="N° Factura / Referencia">
                  <Input
                    value={reference}
                    onChange={(e) => setReference(e.target.value)}
                    placeholder="Ej. FAC-00145"
                  />
                </Field>
                <Field label="¿Cómo se paga?">
                  <Select value={terms} onChange={(e) => setTerms(e.target.value as "CONTADO" | "CREDITO")}>
                    <option value="CONTADO">Contado</option>
                    <option value="CREDITO">Crédito</option>
                  </Select>
                </Field>
              </div>
              <Field label="Notas (opcional)">
                <Input
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Ej. entrega parcial, flete incluido"
                />
              </Field>

              {purchaseNeedsCash && cashState === "loading" ? (
                <p role="status" className="text-xs text-pf-muted">Verificando caja abierta…</p>
              ) : null}

              {purchaseNeedsCash && token && (cashState === "closed" || cashState === "error") ? (
                <div className="space-y-2">
                  <SaleCashOpening
                    token={token}
                    symbol={sym}
                    error={cashState === "error" ? cashError : ""}
                    retry={refreshCashSession}
                    onOpened={() => void refreshCashSession()}
                  />
                  <p className="text-xs text-pf-text-tertiary">
                    También puede usar <strong>Guardar sin recibir</strong> sin abrir caja todavía.
                  </p>
                </div>
              ) : null}

              <div className="space-y-1.5 border-t border-[var(--pf-border-soft)] pt-3 text-sm">
                <div className="flex justify-between text-pf-text-tertiary">
                  <span>Subtotal</span>
                  <span className="tabular-nums text-pf-text-secondary">{formatMoney(sym, totals.subtotal)}</span>
                </div>
                <div className="flex justify-between text-pf-text-tertiary">
                  <span>Impuesto (ISV)</span>
                  <span className="tabular-nums text-pf-text-secondary">{formatMoney(sym, totals.tax)}</span>
                </div>
                <div className="mt-2.5 flex items-baseline justify-between border-t border-dashed border-pf-border-strong pt-3">
                  <span className="text-base font-bold text-pf-text">Total</span>
                  <span className="text-3xl font-bold tabular-nums tracking-tight text-pf-text">
                    {formatMoney(sym, totals.total)}
                  </span>
                </div>
              </div>

              {err ? (
                <p className="rounded-xl border border-pf-danger-soft bg-pf-danger-soft px-3 py-2 text-sm font-medium text-pf-danger">
                  {err}
                </p>
              ) : null}

              {editingPurchase ? (
                <div className="space-y-2">
                  <Button
                    type="button"
                    className="min-h-12 w-full rounded-xl text-base font-semibold"
                    onClick={() => void submitPurchase("SIN_RECIBIR")}
                    disabled={busy || lines.length === 0}
                  >
                    <ClipboardCheck className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                    {busy ? "Guardando…" : "Guardar cambios"}
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    className="min-h-10 w-full rounded-xl text-sm"
                    onClick={resetForm}
                  >
                    Cancelar edición
                  </Button>
                </div>
              ) : (
                <div className="space-y-2">
                  <Button
                    type="button"
                    className="min-h-12 w-full rounded-xl text-base font-semibold"
                    onClick={() => void submitPurchase("RECIBIDA")}
                    disabled={busy || lines.length === 0 || cashBlockedForReceiveNow}
                  >
                    <ClipboardCheck className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                    {busy ? "Guardando…" : "Registrar y recibir"}
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    className="min-h-11 w-full rounded-xl text-sm font-semibold"
                    onClick={() => void submitPurchase("SIN_RECIBIR")}
                    disabled={busy || lines.length === 0}
                  >
                    <Clock className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                    Guardar sin recibir
                  </Button>
                </div>
              )}
            </Card>
          </section>
        </div>
      ) : null}

      <Card className="overflow-hidden rounded-2xl p-0">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-pf-border bg-pf-surface/50 px-5 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold text-pf-text">Historial de compras</h2>
            <div className="inline-flex rounded-lg border border-pf-border bg-pf-surface-elevated p-0.5 text-xs">
              {(
                [
                  { id: "ALL", label: `Todas (${purchases.length})` },
                  { id: "SIN_RECIBIR", label: `Sin recibir (${summary.pendingCount})` },
                  { id: "RECIBIDA", label: `Recibidas (${summary.receivedCount})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                    statusFilter === tab.id
                      ? "bg-pf-primary text-white"
                      : "text-pf-text-tertiary hover:text-pf-text"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
          <span className="text-xs text-pf-muted">{filteredPurchases.length} mostradas</span>
        </div>

        {listLoading ? (
          <p className="p-8 text-center text-sm text-pf-muted">Cargando…</p>
        ) : filteredPurchases.length === 0 ? (
          <div className="px-5 py-12 text-center">
            <p className="text-sm font-medium text-pf-text">
              {statusFilter === "SIN_RECIBIR"
                ? "No hay compras pendientes de recibir"
                : "Todavía no hay compras registradas"}
            </p>
            <p className="mt-1 text-sm text-pf-text-tertiary">
              {canRecord
                ? "Registre su primera compra arriba o convierta un pedido a proveedor."
                : "Para registrar compras necesita el permiso «Registrar compras»."}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[980px] text-sm">
              <caption className="sr-only">Compras registradas</caption>
              <thead className="sticky top-0 z-[1] bg-pf-surface-elevated">
                <tr className="border-b border-pf-border text-left text-[11px] font-semibold text-pf-muted">
                  <th scope="col" className="px-4 py-2.5 font-semibold">Fecha</th>
                  <th scope="col" className="px-4 py-2.5 font-semibold">Proveedor</th>
                  <th scope="col" className="px-4 py-2.5 font-semibold">Contiene</th>
                  <th scope="col" className="px-4 py-2.5 font-semibold">Estado</th>
                  <th scope="col" className="px-4 py-2.5 font-semibold">Condición</th>
                  <th scope="col" className="px-4 py-2.5 text-right font-semibold">Total</th>
                  <th scope="col" className="px-4 py-2.5 text-right font-semibold">Pendiente</th>
                  <th scope="col" className="px-4 py-2.5 text-right font-semibold">Acciones</th>
                </tr>
              </thead>
              <tbody>
                {filteredPurchases.map((p) => {
                  const pending = isPendingReceipt(p);
                  const balance = p.total - p.paid;
                  const ref = p.reference?.trim();
                  const busyThis = rowBusyId === p.id;
                  const canDelete = (pending && canRecord) || (!pending && isAdmin);
                  return (
                    <tr key={p.id} className="border-b border-pf-border last:border-0 hover:bg-pf-surface">
                      <td className="whitespace-nowrap px-4 py-3 text-pf-text-secondary">
                        {formatDateOnly(p.purchaseDate)}
                        {ref ? <span className="block font-mono text-xs text-pf-muted">{ref}</span> : null}
                      </td>
                      <td
                        className="min-w-[150px] max-w-[220px] truncate px-4 py-3 font-medium text-pf-text"
                        title={p.supplier?.name ?? "Sin proveedor"}
                      >
                        {p.supplier?.name ?? "Sin proveedor"}
                      </td>
                      <td
                        className="min-w-[180px] max-w-[260px] truncate px-4 py-3 text-pf-text-tertiary"
                        title={contentSummary(p.lines)}
                      >
                        {contentSummary(p.lines)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        {pending ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-pf-warning-soft px-2.5 py-0.5 text-xs font-semibold text-pf-warning">
                            <Clock className="h-3 w-3 shrink-0" strokeWidth={2} aria-hidden />
                            Sin recibir
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-pf-success-soft px-2.5 py-0.5 text-xs font-semibold text-pf-success">
                            Recibida
                          </span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-pf-text-tertiary">{termsLabel(p.terms)}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-right font-semibold tabular-nums text-pf-text">
                        {formatMoney(sym, p.total)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">
                        {pending ? (
                          <span className="text-xs text-pf-muted">Pend. recepción</span>
                        ) : balance > 0.009 ? (
                          <span className="font-semibold text-pf-warning">{formatMoney(sym, balance)}</span>
                        ) : (
                          <span className="text-pf-success">Pagada</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right">
                        <div className="inline-flex items-center justify-end gap-1">
                          {pending && canRecord ? (
                            <Button
                              type="button"
                              className="min-h-9 px-2.5 py-1.5 text-xs"
                              disabled={busyThis}
                              onClick={() => openReceiveModal(p)}
                              title="Finalizar y recibir mercancía en inventario"
                            >
                              <PackageCheck className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
                              Recibir
                            </Button>
                          ) : null}
                          {pending && canRecord ? (
                            <button
                              type="button"
                              disabled={busyThis}
                              onClick={() => startEditPurchase(p)}
                              title="Editar compra sin recibir"
                              aria-label="Editar compra sin recibir"
                              className="flex h-9 w-9 items-center justify-center rounded-lg text-pf-text-secondary transition-colors hover:bg-pf-surface-muted hover:text-pf-text disabled:opacity-40"
                            >
                              <Pencil className="h-4 w-4" strokeWidth={2} aria-hidden />
                            </button>
                          ) : null}
                          <button
                            type="button"
                            disabled={busyThis}
                            onClick={() => void downloadPurchasePdf(p)}
                            title="Descargar PDF de compra"
                            aria-label="Descargar PDF de compra"
                            className="flex h-9 w-9 items-center justify-center rounded-lg text-pf-text-secondary transition-colors hover:bg-pf-surface-muted hover:text-pf-text disabled:opacity-40"
                          >
                            <FileText className="h-4 w-4" strokeWidth={2} aria-hidden />
                          </button>
                          {canEditPrices && p.lines.length > 0 ? (
                            <button
                              type="button"
                              disabled={busyThis}
                              onClick={() => openPriceModal(p)}
                              title="Actualizar precios de venta de estos productos"
                              aria-label="Actualizar precios de venta"
                              className="flex h-9 w-9 items-center justify-center rounded-lg text-pf-text-secondary transition-colors hover:bg-pf-surface-muted hover:text-pf-text disabled:opacity-40"
                            >
                              <Tag className="h-4 w-4" strokeWidth={2} aria-hidden />
                            </button>
                          ) : null}
                          {canRecord ? (
                            <button
                              type="button"
                              disabled={busyThis}
                              onClick={() => void duplicatePurchase(p)}
                              title="Duplicar compra como borrador sin recibir"
                              aria-label="Duplicar compra"
                              className="flex h-9 w-9 items-center justify-center rounded-lg text-pf-text-secondary transition-colors hover:bg-pf-surface-muted hover:text-pf-text disabled:opacity-40"
                            >
                              <Copy className="h-4 w-4" strokeWidth={2} aria-hidden />
                            </button>
                          ) : null}
                          {canDelete ? (
                            <button
                              type="button"
                              disabled={busyThis}
                              onClick={() => setDeleteTarget(p)}
                              title={pending ? "Eliminar borrador" : "Eliminar compra y revertir stock"}
                              aria-label="Eliminar compra"
                              className="flex h-9 w-9 items-center justify-center rounded-lg text-pf-danger transition-colors hover:bg-pf-danger-soft disabled:opacity-40"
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

      {/* Modal Finalizar / Recibir compra SIN_RECIBIR */}
      <Modal
        open={receiveTarget != null}
        title="Finalizar y recibir compra"
        onClose={() => !recvBusy && setReceiveTarget(null)}
        maxWidthClass="sm:max-w-lg"
      >
        {receiveTarget ? (
          <div className="space-y-4">
            <div className="rounded-xl border border-pf-border bg-pf-surface px-3.5 py-2.5 text-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="text-pf-text-tertiary">Proveedor</span>
                <strong className="text-pf-text">{receiveTarget.supplier?.name ?? "Sin proveedor"}</strong>
              </div>
              <div className="mt-1 flex items-center justify-between gap-2">
                <span className="text-pf-text-tertiary">Total de la compra</span>
                <strong className="tabular-nums text-pf-text">{formatMoney(sym, receiveTarget.total)}</strong>
              </div>
            </div>

            <p className="text-xs text-pf-text-tertiary">
              Al recibir, las unidades ingresarán al inventario y se actualizará el costo de cada producto.
            </p>

            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="N° Factura / Referencia">
                <Input
                  value={recvRef}
                  onChange={(e) => setRecvRef(e.target.value)}
                  placeholder="Ej. FAC-00145"
                />
              </Field>
              <Field label="Condición de pago">
                <Select
                  value={recvTerms}
                  onChange={(e) => setRecvTerms(e.target.value as "CONTADO" | "CREDITO")}
                >
                  <option value="CONTADO">Contado</option>
                  <option value="CREDITO">Crédito</option>
                </Select>
              </Field>
            </div>

            {recvTerms === "CREDITO" ? (
              <Field label={`Abono inicial opcional (${sym})`}>
                <Input
                  type="number"
                  step="any"
                  min={0}
                  value={recvPaid}
                  onChange={(e) => setRecvPaid(e.target.value)}
                  placeholder="0.00"
                />
              </Field>
            ) : null}

            {canEditPrices && receiveTarget.lines.length > 0 ? (
              <label className="flex items-center gap-2.5 text-sm text-pf-text-secondary">
                <input
                  type="checkbox"
                  checked={recvOpenPrices}
                  onChange={(e) => setRecvOpenPrices(e.target.checked)}
                  className="h-4 w-4 rounded border-pf-border accent-[color:var(--pf-primary)]"
                />
                <span>Abrir ventana para actualizar precios de venta al finalizar</span>
              </label>
            ) : null}

            {receiveNeedsCash ? (
              <>
                {cashState === "loading" ? (
                  <p role="status" className="text-sm text-pf-muted">Verificando caja abierta…</p>
                ) : null}
                {token && (cashState === "closed" || cashState === "error") ? (
                  <SaleCashOpening
                    token={token}
                    symbol={sym}
                    error={cashState === "error" ? cashError : ""}
                    retry={refreshCashSession}
                    onOpened={() => void refreshCashSession()}
                  />
                ) : null}
              </>
            ) : null}

            {recvErr ? (
              <p className="rounded-xl border border-pf-danger-soft bg-pf-danger-soft px-3 py-2 text-sm font-medium text-pf-danger">
                {recvErr}
              </p>
            ) : null}

            <div className="flex flex-wrap justify-end gap-2 border-t border-pf-border pt-3">
              <Button type="button" variant="ghost" disabled={recvBusy} onClick={() => setReceiveTarget(null)}>
                Cancelar
              </Button>
              <Button
                type="button"
                disabled={recvBusy || (receiveNeedsCash && cashState !== "open")}
                onClick={() => void confirmReceivePurchase()}
              >
                <PackageCheck className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                {recvBusy ? "Recibiendo…" : "Finalizar y recibir"}
              </Button>
            </div>
          </div>
        ) : null}
      </Modal>

      {/* Modal Actualizar precios de venta */}
      <Modal
        open={priceTarget != null}
        title="Actualizar precios de venta"
        onClose={() => !priceBusy && setPriceTarget(null)}
        maxWidthClass="sm:max-w-5xl"
      >
        <div className="space-y-4">
          <div className="flex flex-col gap-3 rounded-xl border border-pf-border bg-pf-surface px-3.5 py-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-sm font-medium text-pf-text">
                Ajuste precios 1 a 4 con base en el nuevo costo de compra.
              </p>
              <p className="text-xs text-pf-text-tertiary">
                Deje en blanco Precio 2, 3 o 4 si no utiliza esa tarifa para el producto.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <div className="w-24">
                <Input
                  type="number"
                  step="any"
                  min={0}
                  aria-label="Margen global en porcentaje"
                  value={globalMargin}
                  onChange={(e) => setGlobalMargin(e.target.value)}
                  className="min-h-10 text-right tabular-nums"
                />
              </div>
              <Button
                type="button"
                variant="secondary"
                className="min-h-10 shrink-0 px-3 text-xs"
                onClick={applyGlobalMarginToPrice1}
              >
                <Percent className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
                Aplicar % a Precio 1
              </Button>
            </div>
          </div>

          <div className="overflow-x-auto rounded-xl border border-pf-border">
            <table className="w-full min-w-[740px] text-sm">
              <thead>
                <tr className="border-b border-pf-border text-left text-[11px] font-semibold text-pf-muted">
                  <th scope="col" className="px-3 py-2 font-semibold">Producto</th>
                  <th scope="col" className="w-28 px-3 py-2 text-right font-semibold">Costo</th>
                  <th scope="col" className="w-32 px-3 py-2 font-semibold">Precio 1</th>
                  <th scope="col" className="w-28 px-3 py-2 font-semibold">Precio 2</th>
                  <th scope="col" className="w-28 px-3 py-2 font-semibold">Precio 3</th>
                  <th scope="col" className="w-28 px-3 py-2 font-semibold">Precio 4</th>
                </tr>
              </thead>
              <tbody>
                {priceItems.map((item, idx) => {
                  const p1Num = Number(item.price);
                  const marginPct =
                    item.unitCost > 0 && Number.isFinite(p1Num)
                      ? ((p1Num - item.unitCost) / item.unitCost) * 100
                      : null;
                  return (
                    <tr key={item.productId} className="border-b border-pf-border last:border-0">
                      <td className="px-3 py-2">
                        <p className="font-medium text-pf-text">{item.name}</p>
                        <p className="font-mono text-[11px] text-pf-muted">{item.sku}</p>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-semibold tabular-nums text-pf-text-secondary">
                        {formatMoney(sym, item.unitCost)}
                      </td>
                      <td className="px-3 py-2">
                        <Input
                          type="number"
                          step="any"
                          min={0}
                          aria-label={`Precio 1 de ${item.name}`}
                          className="min-h-10 tabular-nums"
                          value={item.price}
                          onChange={(e) => updatePriceItem(idx, { price: e.target.value })}
                        />
                        {marginPct !== null ? (
                          <span
                            className={`mt-0.5 block text-[11px] tabular-nums ${
                              marginPct < 0 ? "font-semibold text-pf-danger" : "text-pf-muted"
                            }`}
                          >
                            Margen: {marginPct.toFixed(1)}%
                          </span>
                        ) : null}
                      </td>
                      <td className="px-3 py-2">
                        <Input
                          type="number"
                          step="any"
                          min={0}
                          placeholder="—"
                          aria-label={`Precio 2 de ${item.name}`}
                          className="min-h-10 tabular-nums"
                          value={item.price2}
                          onChange={(e) => updatePriceItem(idx, { price2: e.target.value })}
                        />
                      </td>
                      <td className="px-3 py-2">
                        <Input
                          type="number"
                          step="any"
                          min={0}
                          placeholder="—"
                          aria-label={`Precio 3 de ${item.name}`}
                          className="min-h-10 tabular-nums"
                          value={item.price3}
                          onChange={(e) => updatePriceItem(idx, { price3: e.target.value })}
                        />
                      </td>
                      <td className="px-3 py-2">
                        <Input
                          type="number"
                          step="any"
                          min={0}
                          placeholder="—"
                          aria-label={`Precio 4 de ${item.name}`}
                          className="min-h-10 tabular-nums"
                          value={item.price4}
                          onChange={(e) => updatePriceItem(idx, { price4: e.target.value })}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {priceErr ? (
            <p className="rounded-xl border border-pf-danger-soft bg-pf-danger-soft px-3 py-2 text-sm font-medium text-pf-danger">
              {priceErr}
            </p>
          ) : null}

          <div className="flex flex-wrap justify-end gap-2 border-t border-pf-border pt-3">
            <Button type="button" variant="ghost" disabled={priceBusy} onClick={() => setPriceTarget(null)}>
              Cancelar
            </Button>
            <Button type="button" disabled={priceBusy} onClick={() => void saveUpdatedPrices()}>
              <Tag className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
              {priceBusy ? "Guardando precios…" : "Guardar precios"}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Modal confirmar eliminación */}
      <Modal
        open={deleteTarget != null}
        title={deleteTarget && isPendingReceipt(deleteTarget) ? "Eliminar compra sin recibir" : "Eliminar compra recibida"}
        onClose={() => setDeleteTarget(null)}
        maxWidthClass="sm:max-w-sm"
      >
        {deleteTarget ? (
          <div className="space-y-4">
            <p className="text-sm text-pf-text-secondary">
              {isPendingReceipt(deleteTarget) ? (
                <>
                  ¿Eliminar el borrador de compra{" "}
                  <strong className="text-pf-text">{deleteTarget.reference ?? deleteTarget.id.slice(0, 8)}</strong>? Como
                  aún no fue recibida, el inventario no cambiará.
                </>
              ) : (
                <>
                  ¿Eliminar la compra{" "}
                  <strong className="text-pf-text">{deleteTarget.reference ?? deleteTarget.id.slice(0, 8)}</strong>? Se{" "}
                  <strong className="text-pf-danger">revertirán del inventario</strong> todas las unidades ingresadas en
                  esta compra.
                </>
              )}
            </p>
            <div className="flex justify-end gap-2 border-t border-pf-border pt-3">
              <Button type="button" variant="ghost" onClick={() => setDeleteTarget(null)}>
                Cancelar
              </Button>
              <Button
                type="button"
                variant="danger"
                disabled={rowBusyId != null}
                onClick={() => void confirmDeletePurchase()}
              >
                <Trash2 className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                Eliminar
              </Button>
            </div>
          </div>
        ) : null}
      </Modal>

      <SupplierModal
        open={newSupplierOpen}
        onClose={() => setNewSupplierOpen(false)}
        onSaved={(created) => {
          setSuppliers((prev) =>
            [...prev.filter((s) => s.id !== created.id), created].sort((a, b) => a.name.localeCompare(b.name))
          );
          setSupplierId(created.id);
          showToast(`Proveedor creado y seleccionado: ${created.name}`);
        }}
      />

      <NewProductModal
        open={newProductOpen}
        onClose={() => setNewProductOpen(false)}
        initialValues={search.trim() ? { name: search.trim() } : undefined}
        onSaved={(created) => {
          addProduct(created);
          showToast(`Producto creado y agregado a la compra: ${created.name}`);
        }}
      />
    </div>
  );
}
