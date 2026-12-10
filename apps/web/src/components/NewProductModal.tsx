import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  Eraser,
  ImageIcon,
  Plus,
  Save,
  SaveAll,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiFetch } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { handleEnterFieldNav } from "../lib/formFieldNav";
import { formatMoney } from "../lib/format";
import { parsePosBehavior } from "../lib/posBehavior";
import {
  formatCompactDecimal,
  marginPercentFromCostAndPrice,
  parseNumericInput,
  priceFromCostAndMargin,
  profitFromCostAndPrice,
  taxBreakdownFromGrossPrice,
} from "../lib/productPricing";
import { parseVolumePricesJson } from "../lib/volumePrice";
import { SupplierModal } from "./SupplierModal";
import { Button, Field, Input, Modal, Select, Textarea } from "./ui";
import type { Product, Supplier } from "../types";

const NP_SAVE_SELECTOR = "#new-product-modal-save";
/** Control compacto en escritorio para que toda la pestaña Producto quepa sin scroll. */
const COMPACT_CTRL = "md:!min-h-[36px] md:!py-1.5 md:!px-2.5 md:text-sm";
/** Input numérico sin flechas del navegador para alineación exacta a la derecha. */
const NO_SPIN =
  "[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none";
const COMPACT_NUM_CTRL = `!min-h-[34px] !py-1 !px-2.5 text-right text-sm tabular-nums ${NO_SPIN}`;

const PRODUCT_TYPES = ["PRODUCTO", "SERVICIO", "INSUMO", "KIT"] as const;

const COMMON_UNITS = [
  "UNIDAD",
  "LIBRA",
  "CAJA",
  "PAQUETE",
  "BOTELLA",
  "BOLSA",
  "LITRO",
  "METRO",
  "KG",
  "DOCENA",
  "SERVICIO",
] as const;

const SECONDARY_PRICE_LISTS = [
  { key: "price2" as const, label: "Lista 2", hint: "Mayoreo / alt." },
  { key: "price3" as const, label: "Lista 3", hint: "Opcional" },
  { key: "price4" as const, label: "Lista 4", hint: "Opcional" },
] as const;

type PriceFieldKey = "price" | "price2" | "price3" | "price4";
type FormTab = "product" | "volume" | "kit" | "config";
type KitRow = { componentId: string; sku: string; name: string; qty: string };
type VolumeTierRow = { minQty: string; price: string };
type StockLocRow = { id: string; qty: number; location: { code: string; name: string } };

type ProductFormState = {
  sku: string;
  name: string;
  description: string;
  unit: string;
  price: string;
  price2: string;
  price3: string;
  price4: string;
  cost: string;
  taxPercent: string;
  stock: string;
  minStock: string;
  category: string;
  barcode: string;
  quickCode: string;
  location: string;
  brand: string;
  imageUrl: string;
  productType: string;
  supplierId: string;
  esGranel: boolean;
  printOnKitchenOrder: boolean;
  lotCode: string;
  expiresAt: string;
  active: boolean;
  volumeTiers: VolumeTierRow[];
};

function createEmptyForm(defaultTaxPercent = 15): ProductFormState {
  return {
    sku: "",
    name: "",
    description: "",
    unit: "UNIDAD",
    price: "",
    price2: "",
    price3: "",
    price4: "",
    cost: "",
    taxPercent: String(defaultTaxPercent),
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
    lotCode: "",
    expiresAt: "",
    active: true,
    volumeTiers: [],
  };
}

function productFromApiToForm(p: Product): ProductFormState {
  return {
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
    productType: (p.productType || "PRODUCTO") as (typeof PRODUCT_TYPES)[number],
    supplierId: p.supplierId ?? "",
    esGranel: Boolean(p.esGranel),
    printOnKitchenOrder: p.printOnKitchenOrder !== false,
    lotCode: p.lotCode ?? "",
    expiresAt: p.expiresAt ? String(p.expiresAt).slice(0, 10) : "",
    active: p.active !== false,
    volumeTiers: parseVolumePricesJson(p.volumePricesJson).map((t) => ({
      minQty: String(t.minQty),
      price: String(t.price),
    })),
  };
}

function kitRowsFromProduct(p: Product): KitRow[] {
  if (p.productType !== "KIT" || !p.kitLines?.length) return [];
  return p.kitLines.map((kl) => ({
    componentId: kl.componentProductId,
    sku: kl.component.sku,
    name: kl.component.name,
    qty: String(kl.qty),
  }));
}

function productTypeHint(type: string): string | null {
  switch (type) {
    case "SERVICIO":
      return "Servicio: no descuenta existencia al vender.";
    case "INSUMO":
      return "Insumo interno: no aparece en el punto de venta.";
    case "KIT":
      return "Combo: descuenta existencia de cada componente en «Combo / Kit».";
    default:
      return null;
  }
}

export type NewProductModalProps = {
  open: boolean;
  onClose: () => void;
  /** Si está definido, el modal carga y actualiza ese producto (PATCH). */
  existingProductId?: string | null;
  /** Se llama con el producto creado (respuesta del POST). */
  onSaved?: (product: Product) => void;
  /** Se llama tras PATCH exitoso (p. ej. refrescar líneas de venta o catálogo). */
  onUpdated?: (product: Product) => void;
  /** Al crear: datos ya escritos (p. ej. lo buscado en "Buscar producto"). */
  initialValues?: { sku?: string; name?: string };
  /** Muestra botón «Guardar y nuevo» en modo creación para carga rápida del catálogo. */
  allowSaveAndNew?: boolean;
  /** Sugerencias de autocompletado (datalist) para categoría, ubicación y marca. */
  suggestions?: {
    categories?: string[];
    locations?: string[];
    brands?: string[];
  };
};

export function NewProductModal({
  open,
  onClose,
  existingProductId = null,
  onSaved,
  onUpdated,
  initialValues,
  allowSaveAndNew = false,
  suggestions,
}: NewProductModalProps) {
  const { token, user, organization } = useAuth();
  const sym = organization?.currencySymbol ?? "L";
  const isAdmin = user?.role === "admin";

  const [defaultTaxPercent, setDefaultTaxPercent] = useState(15);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [newSupplierOpen, setNewSupplierOpen] = useState(false);
  const [formTab, setFormTab] = useState<FormTab>("product");
  const [form, setForm] = useState<ProductFormState>(() => createEmptyForm(15));
  const [marginDrafts, setMarginDrafts] = useState<Partial<Record<PriceFieldKey, string>>>({});
  const [imageBroken, setImageBroken] = useState(false);

  const [kitRows, setKitRows] = useState<KitRow[]>([]);
  const [kitPickSearch, setKitPickSearch] = useState("");
  const [kitPickHits, setKitPickHits] = useState<Product[]>([]);

  const [stockByLoc, setStockByLoc] = useState<StockLocRow[]>([]);
  const [stockByLocLoading, setStockByLocLoading] = useState(false);

  const [err, setErr] = useState("");
  const [savedNotice, setSavedNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const [loadingProduct, setLoadingProduct] = useState(false);

  /** Existencia al cargar el producto (edición), para enviar `stock` solo si cambió. */
  const loadedStockRef = useRef<number | null>(null);
  const defaultTaxRef = useRef(15);

  useEffect(() => {
    if (!token) return;
    apiFetch<Supplier[]>("/api/suppliers", { token })
      .then(setSuppliers)
      .catch(() => setSuppliers([]));
    apiFetch<{ general?: { posBehavior?: unknown } }>("/api/settings", { token })
      .then((s) => {
        const tax = parsePosBehavior(s?.general?.posBehavior).defaultTaxPercent;
        defaultTaxRef.current = tax;
        setDefaultTaxPercent(tax);
      })
      .catch(() => {});
  }, [token]);

  useEffect(() => {
    setImageBroken(false);
  }, [form.imageUrl]);

  useEffect(() => {
    if (!open || !token) return;
    setSavedNotice("");
    setMarginDrafts({});
    if (!existingProductId) {
      loadedStockRef.current = null;
      setForm({ ...createEmptyForm(defaultTaxRef.current), ...initialValues });
      setKitRows([]);
      setKitPickSearch("");
      setKitPickHits([]);
      setStockByLoc([]);
      setFormTab("product");
      setErr("");
      setLoadingProduct(false);
      return;
    }
    let cancelled = false;
    setLoadingProduct(true);
    setErr("");
    setKitPickSearch("");
    setKitPickHits([]);
    setFormTab("product");
    apiFetch<Product>(`/api/products/${existingProductId}`, { token })
      .then((full) => {
        if (cancelled) return;
        loadedStockRef.current = full.stock;
        setForm(productFromApiToForm(full));
        setKitRows(kitRowsFromProduct(full));
      })
      .catch((e) => {
        if (!cancelled) setErr(e instanceof Error ? e.message : "No se pudo cargar el producto");
      })
      .finally(() => {
        if (!cancelled) setLoadingProduct(false);
      });
    return () => {
      cancelled = true;
    };
    // initialValues queda fuera a propósito: solo se aplica al abrir el modal.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, existingProductId, token]);

  // Si defaultTaxPercent carga después de abrir en modo nuevo y el usuario aún no tocó nada
  useEffect(() => {
    if (!open || existingProductId) return;
    setForm((prev) => {
      if (prev.sku || prev.name || prev.price || prev.cost) return prev;
      if (prev.taxPercent === String(defaultTaxPercent)) return prev;
      return { ...prev, taxPercent: String(defaultTaxPercent) };
    });
  }, [defaultTaxPercent, open, existingProductId]);

  // Desglose por bodega (solo admin en modo edición)
  useEffect(() => {
    if (!open || !token || !isAdmin || !existingProductId || form.productType === "KIT") {
      setStockByLoc([]);
      return;
    }
    let cancelled = false;
    setStockByLocLoading(true);
    apiFetch<StockLocRow[]>(
      `/api/products/stock-by-location?productId=${encodeURIComponent(existingProductId)}`,
      { token }
    )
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
  }, [open, token, isAdmin, existingProductId, form.productType]);

  useEffect(() => {
    if (formTab === "kit" && form.productType !== "KIT") setFormTab("product");
  }, [form.productType, formTab]);

  const runKitPickSearch = useCallback(async () => {
    if (!token || !kitPickSearch.trim()) {
      setKitPickHits([]);
      return;
    }
    try {
      const data = await apiFetch<Product[]>(
        `/api/products?q=${encodeURIComponent(kitPickSearch.trim())}`,
        { token }
      );
      setKitPickHits(
        data
          .filter(
            (p) =>
              p.active &&
              p.productType === "PRODUCTO" &&
              p.id !== existingProductId &&
              !kitRows.some((r) => r.componentId === p.id)
          )
          .slice(0, 14)
      );
    } catch {
      setKitPickHits([]);
    }
  }, [token, kitPickSearch, kitRows, existingProductId]);

  useEffect(() => {
    const t = setTimeout(runKitPickSearch, 200);
    return () => clearTimeout(t);
  }, [runKitPickSearch]);

  useEffect(() => {
    if (!open || loadingProduct || formTab !== "product") return;
    const t = window.setTimeout(() => {
      document.getElementById("np-f-sku")?.focus();
    }, 40);
    return () => window.clearTimeout(t);
  }, [open, loadingProduct, formTab]);

  const costNum = parseNumericInput(form.cost);
  const taxNum = parseNumericInput(form.taxPercent);
  const price1Num = parseNumericInput(form.price);
  const hasPositiveCost = costNum !== null && costNum > 0;
  const isKit = form.productType === "KIT";

  /** Camino rápido al pulsar Enter en la pestaña Producto (salta Listas 2–4 vacías y campos deshabilitados). */
  const productFastOrder = useMemo(() => {
    const ids = [
      "np-f-sku",
      "np-f-barcode",
      "np-f-quickCode",
      "np-f-productType",
      "np-f-name",
      "np-f-cost",
      "np-f-tax",
    ];
    if (hasPositiveCost) ids.push("np-pr-price-margin");
    ids.push("np-pr-price");
    if (!isKit) ids.push("np-f-stock");
    ids.push(
      "np-f-minStock",
      "np-f-unit",
      "np-f-location",
      "np-f-category",
      "np-f-brand",
      "np-f-supplier"
    );
    return ids;
  }, [hasPositiveCost, isKit]);

  /** Orden Enter al editar las listas secundarias (2, 3 y 4). */
  const secondaryPricesOrder = useMemo(() => {
    const ids: string[] = [];
    for (const key of ["price2", "price3", "price4"] as const) {
      if (hasPositiveCost) ids.push(`np-pr-${key}-margin`);
      ids.push(`np-pr-${key}`);
    }
    ids.push(isKit ? "np-f-minStock" : "np-f-stock");
    return ids;
  }, [hasPositiveCost, isKit]);

  const volumeTabEnterOrder = useMemo(() => {
    const ids: string[] = [];
    for (let i = 0; i < form.volumeTiers.length; i++) {
      ids.push(`np-vol-${i}-min`, `np-vol-${i}-price`);
    }
    return ids;
  }, [form.volumeTiers.length]);

  const kitTabEnterOrder = useMemo(
    () => ["np-kit-search", ...kitRows.map((_, i) => `np-kit-qty-${i}`)],
    [kitRows.length]
  );

  const configTabEnterOrder = ["np-cfg-lotCode", "np-cfg-expiresAt", "np-cfg-desc"] as const;

  const extraConfigIndicators = useMemo(() => {
    const tags: string[] = [];
    if (form.esGranel && !isKit) tags.push("Granel");
    if (!form.printOnKitchenOrder) tags.push("Sin orden cocina");
    if (form.lotCode.trim()) tags.push(`Lote ${form.lotCode.trim()}`);
    if (form.expiresAt.trim()) tags.push(`Vence ${form.expiresAt.trim()}`);
    if (existingProductId && !form.active) tags.push("Inactivo");
    return tags;
  }, [
    form.esGranel,
    isKit,
    form.printOnKitchenOrder,
    form.lotCode,
    form.expiresAt,
    existingProductId,
    form.active,
  ]);

  const stockDelta = useMemo(() => {
    if (!existingProductId || isKit || loadedStockRef.current === null) return 0;
    const current = parseNumericInput(form.stock);
    if (current === null) return 0;
    const diff = current - loadedStockRef.current;
    return Math.abs(diff) > 1e-9 ? diff : 0;
  }, [existingProductId, isKit, form.stock]);

  const price1Breakdown = useMemo(
    () => taxBreakdownFromGrossPrice(price1Num, taxNum),
    [price1Num, taxNum]
  );
  const price1Margin = useMemo(
    () => marginPercentFromCostAndPrice(costNum, price1Num),
    [costNum, price1Num]
  );
  const price1Profit = useMemo(
    () => profitFromCostAndPrice(costNum, price1Num),
    [costNum, price1Num]
  );
  const price1MarginDisplay =
    "price" in marginDrafts
      ? (marginDrafts.price ?? "")
      : formatCompactDecimal(price1Margin, 2);

  const price1BelowCost =
    costNum !== null && costNum > 0 && price1Num !== null && price1Num < costNum;

  const categoryOptions = useMemo(
    () => [...new Set((suggestions?.categories ?? []).map((s) => s.trim()).filter(Boolean))].sort(),
    [suggestions?.categories]
  );
  const locationOptions = useMemo(
    () =>
      [...new Set(["GENERAL", ...(suggestions?.locations ?? []).map((s) => s.trim()).filter(Boolean)])].sort(),
    [suggestions?.locations]
  );
  const brandOptions = useMemo(
    () => [...new Set((suggestions?.brands ?? []).map((s) => s.trim()).filter(Boolean))].sort(),
    [suggestions?.brands]
  );

  function clearForm() {
    setErr("");
    setSavedNotice("");
    setMarginDrafts({});
    if (!existingProductId) {
      setForm(createEmptyForm(defaultTaxRef.current));
      setKitRows([]);
      setKitPickSearch("");
      setKitPickHits([]);
      setFormTab("product");
      window.setTimeout(() => document.getElementById("np-f-sku")?.focus(), 20);
      return;
    }
    if (!token) return;
    setLoadingProduct(true);
    apiFetch<Product>(`/api/products/${existingProductId}`, { token })
      .then((full) => {
        loadedStockRef.current = full.stock;
        setForm(productFromApiToForm(full));
        setKitRows(kitRowsFromProduct(full));
        setKitPickSearch("");
        setKitPickHits([]);
        setFormTab("product");
      })
      .catch((e) => setErr(e instanceof Error ? e.message : "No se pudo recargar"))
      .finally(() => setLoadingProduct(false));
  }

  function handlePriceChange(key: PriceFieldKey, nextVal: string) {
    setMarginDrafts((d) => {
      if (!(key in d)) return d;
      const copy = { ...d };
      delete copy[key];
      return copy;
    });
    setForm((f) => ({ ...f, [key]: nextVal }));
  }

  function handleMarginChange(key: PriceFieldKey, rawMargin: string) {
    setMarginDrafts((d) => ({ ...d, [key]: rawMargin }));
    const parsedMargin = parseNumericInput(rawMargin);
    if (parsedMargin === null) {
      if (rawMargin.trim() === "" && key !== "price") {
        setForm((f) => ({ ...f, [key]: "" }));
      }
      return;
    }
    const computedPrice = priceFromCostAndMargin(costNum, parsedMargin);
    if (computedPrice !== null) {
      setForm((f) => ({ ...f, [key]: formatCompactDecimal(computedPrice, 2) }));
    }
  }

  async function save(mode: "close" | "new" = "close") {
    if (!token) return;
    setErr("");
    setSavedNotice("");

    const sku = form.sku.trim();
    const name = form.name.trim();
    if (!sku) {
      setErr("Ingrese el código (SKU) del producto.");
      setFormTab("product");
      window.setTimeout(() => document.getElementById("np-f-sku")?.focus(), 20);
      return;
    }
    if (!name) {
      setErr("Ingrese el nombre del producto o servicio.");
      setFormTab("product");
      window.setTimeout(() => document.getElementById("np-f-name")?.focus(), 20);
      return;
    }

    const parsedCost = form.cost.trim() === "" ? 0 : parseNumericInput(form.cost);
    const parsedTax = form.taxPercent.trim() === "" ? 0 : parseNumericInput(form.taxPercent);
    const parsedPrice = form.price.trim() === "" ? 0 : parseNumericInput(form.price);
    const parsedPrice2 = form.price2.trim() === "" ? null : parseNumericInput(form.price2);
    const parsedPrice3 = form.price3.trim() === "" ? null : parseNumericInput(form.price3);
    const parsedPrice4 = form.price4.trim() === "" ? null : parseNumericInput(form.price4);
    const parsedStock = form.stock.trim() === "" ? 0 : parseNumericInput(form.stock);
    const parsedMinStock = form.minStock.trim() === "" ? 0 : parseNumericInput(form.minStock);

    if (parsedCost === null || parsedCost < 0) {
      setErr("El costo debe ser un número mayor o igual a cero.");
      setFormTab("product");
      return;
    }
    if (parsedTax === null || parsedTax < 0 || parsedTax > 100) {
      setErr("El ISV % debe estar entre 0 y 100.");
      setFormTab("product");
      return;
    }
    if (parsedPrice === null || parsedPrice < 0) {
      setErr("El precio de venta (Lista 1) debe ser mayor o igual a cero.");
      setFormTab("product");
      return;
    }
    for (const [label, val, raw] of [
      ["Lista 2", parsedPrice2, form.price2],
      ["Lista 3", parsedPrice3, form.price3],
      ["Lista 4", parsedPrice4, form.price4],
    ] as const) {
      if (raw.trim() !== "" && (val === null || val < 0)) {
        setErr(`El precio de ${label} no es válido.`);
        setFormTab("product");
        return;
      }
    }
    if (parsedStock === null || parsedStock < 0) {
      setErr("La existencia no puede ser negativa.");
      setFormTab("product");
      return;
    }
    if (parsedMinStock === null || parsedMinStock < 0) {
      setErr("La existencia mínima no puede ser negativa.");
      setFormTab("product");
      return;
    }

    if (form.productType === "KIT") {
      if (kitRows.length === 0) {
        setErr("Agregue al menos un producto al combo (tipo PRODUCTO).");
        setFormTab("kit");
        return;
      }
      for (const r of kitRows) {
        const q = Number(r.qty);
        if (!Number.isFinite(q) || q <= 0) {
          setErr("Cada componente del combo debe tener cantidad mayor a cero.");
          setFormTab("kit");
          return;
        }
      }
    }

    const optText = (val: string) => {
      const t = val.trim();
      if (t) return t;
      return existingProductId ? null : undefined;
    };

    const payload: Record<string, unknown> = {
      sku,
      name,
      description: optText(form.description),
      unit: form.unit.trim() || "UNIDAD",
      price: parsedPrice,
      price2: parsedPrice2,
      price3: parsedPrice3,
      price4: parsedPrice4,
      cost: parsedCost,
      taxPercent: parsedTax,
      // Al editar, la existencia solo se envía si el usuario la cambió: así no se pisan
      // las ventas hechas mientras el formulario estaba abierto.
      stock:
        !existingProductId || parsedStock !== loadedStockRef.current ? parsedStock : undefined,
      minStock: parsedMinStock,
      category: optText(form.category),
      barcode: optText(form.barcode),
      quickCode: optText(form.quickCode),
      location: optText(form.location),
      brand: optText(form.brand),
      imageUrl: optText(form.imageUrl),
      productType: form.productType,
      supplierId: form.supplierId || null,
      esGranel: form.productType === "KIT" ? false : form.esGranel,
      printOnKitchenOrder: form.printOnKitchenOrder,
      lotCode: optText(form.lotCode),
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
      ...(existingProductId ? { active: form.active } : {}),
      ...(form.productType === "KIT"
        ? {
            kitLines: kitRows.map((r) => ({
              productId: r.componentId,
              qty: Number(r.qty),
            })),
          }
        : {}),
    };

    setSaving(true);
    try {
      if (existingProductId) {
        const updated = await apiFetch<Product>(`/api/products/${existingProductId}`, {
          method: "PATCH",
          body: JSON.stringify(payload),
          token,
        });
        onUpdated?.(updated);
        onClose();
      } else {
        const created = await apiFetch<Product>("/api/products", {
          method: "POST",
          body: JSON.stringify(payload),
          token,
        });
        onSaved?.(created);
        if (mode === "new" && allowSaveAndNew) {
          const keepLocation = form.location.trim() || "GENERAL";
          const keepUnit = form.unit.trim() || "UNIDAD";
          setForm({
            ...createEmptyForm(defaultTaxRef.current),
            location: keepLocation,
            unit: keepUnit,
          });
          setMarginDrafts({});
          setKitRows([]);
          setKitPickSearch("");
          setKitPickHits([]);
          setFormTab("product");
          setSavedNotice(`Guardado: ${created.name} (${created.sku})`);
          window.setTimeout(() => document.getElementById("np-f-sku")?.focus(), 25);
        } else {
          onClose();
        }
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Error al guardar");
    } finally {
      setSaving(false);
    }
  }

  const tabBtn = (id: FormTab, label: string, count?: number) => {
    const active = formTab === id;
    return (
      <button
        key={id}
        type="button"
        role="tab"
        aria-selected={active}
        onClick={() => setFormTab(id)}
        className={`-mb-px inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-sm transition-colors ${
          active
            ? "border-pf-primary font-semibold text-pf-text"
            : "border-transparent font-medium text-pf-muted hover:text-pf-text-secondary"
        }`}
      >
        <span>{label}</span>
        {typeof count === "number" && count > 0 ? (
          <span
            className={`rounded-full px-1.5 py-0.5 text-[11px] font-semibold tabular-nums leading-none ${
              active
                ? "bg-pf-primary-soft text-pf-primary-hover"
                : "bg-pf-surface-soft text-pf-text-tertiary"
            }`}
          >
            {count}
          </span>
        ) : null}
      </button>
    );
  };

  const modalTitle = existingProductId
    ? `Editar producto${form.name ? ` — ${form.name}` : ""}`
    : "Nuevo producto";

  const typeHint = productTypeHint(form.productType);

  const modalFooter = (
    <div className="space-y-2">
      {err ? (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-lg border border-pf-danger/30 bg-pf-danger-soft/70 px-3 py-2 text-sm font-medium text-pf-danger"
        >
          <AlertTriangle className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
          <span>{err}</span>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <Button
            type="button"
            variant="ghost"
            className="min-h-10 gap-1.5 px-3 text-sm"
            onClick={() => void clearForm()}
            disabled={saving || loadingProduct}
          >
            <Eraser className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
            {existingProductId ? "Restablecer" : "Limpiar"}
          </Button>
          {savedNotice ? (
            <span
              role="status"
              className="inline-flex items-center gap-1.5 rounded-full bg-pf-success-soft px-3 py-1 text-xs font-semibold text-pf-success"
            >
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
              {savedNotice}
            </span>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button
            type="button"
            variant="secondary"
            className="min-h-10"
            onClick={onClose}
            disabled={saving || loadingProduct}
          >
            Cancelar
          </Button>
          {!existingProductId && allowSaveAndNew ? (
            <Button
              type="button"
              variant="secondary"
              className="min-h-10 gap-1.5"
              onClick={() => void save("new")}
              disabled={saving || loadingProduct}
              title="Guarda este producto y limpia el formulario para cargar el siguiente"
            >
              <SaveAll className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
              Guardar y nuevo
            </Button>
          ) : null}
          <Button
            id="new-product-modal-save"
            type="button"
            className="min-h-10 gap-1.5"
            onClick={() => void save("close")}
            disabled={saving || loadingProduct}
          >
            <Save className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
            {saving
              ? "Guardando…"
              : existingProductId
                ? "Guardar cambios"
                : "Guardar y cerrar"}
          </Button>
        </div>
      </div>
    </div>
  );

  return (
    <Modal
      open={open}
      title={modalTitle}
      onClose={onClose}
      footer={modalFooter}
      wide
      maxWidthClass="sm:max-w-5xl lg:max-w-[1060px]"
    >
      {/* Datalists para autocompletado limpio sin restringir valores nuevos */}
      <datalist id="np-unit-options">
        {COMMON_UNITS.map((u) => (
          <option key={u} value={u} />
        ))}
      </datalist>
      <datalist id="np-category-options">
        {categoryOptions.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>
      <datalist id="np-location-options">
        {locationOptions.map((l) => (
          <option key={l} value={l} />
        ))}
      </datalist>
      <datalist id="np-brand-options">
        {brandOptions.map((b) => (
          <option key={b} value={b} />
        ))}
      </datalist>

      <nav
        role="tablist"
        aria-label="Secciones del producto"
        className="mb-2.5 flex flex-wrap gap-1 border-b border-pf-border-soft"
      >
        {tabBtn("product", "Producto")}
        {tabBtn("volume", "Precios por volumen", form.volumeTiers.length)}
        {isKit ? tabBtn("kit", "Combo / Kit", kitRows.length) : null}
        {tabBtn("config", "Configuración y notas")}
      </nav>

      {loadingProduct ? (
        <div className="py-12 text-center text-sm text-pf-muted">Cargando datos del producto…</div>
      ) : null}

      {!loadingProduct && formTab === "product" ? (
        <div className="grid gap-3 lg:grid-cols-12">
          {/* COLUMNA PRINCIPAL (IZQUIERDA): Identificación, Precios y Existencia */}
          <div className="min-w-0 space-y-2.5 lg:col-span-8">
            {/* 1. IDENTIFICACIÓN */}
            <section className="rounded-xl border border-pf-border bg-pf-surface-elevated px-3 py-2.5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-sm font-semibold text-pf-text">Identificación</h3>
                {typeHint ? (
                  <p className="text-xs text-pf-text-tertiary">{typeHint}</p>
                ) : null}
              </div>

              <div className="mt-1.5 grid gap-2 sm:grid-cols-12">
                <Field compact label="Código (SKU) *" className="sm:col-span-3">
                  <Input
                    id="np-f-sku"
                    className={COMPACT_CTRL}
                    placeholder="Ej. P-001"
                    value={form.sku}
                    onChange={(e) => setForm((f) => ({ ...f, sku: e.target.value }))}
                    onKeyDown={(e) =>
                      handleEnterFieldNav(e, productFastOrder, "np-f-sku", NP_SAVE_SELECTOR)
                    }
                  />
                </Field>
                <Field compact label="Código de barras" className="sm:col-span-3">
                  <Input
                    id="np-f-barcode"
                    className={COMPACT_CTRL}
                    placeholder="EAN / UPC"
                    value={form.barcode}
                    onChange={(e) => setForm((f) => ({ ...f, barcode: e.target.value }))}
                    onKeyDown={(e) =>
                      handleEnterFieldNav(e, productFastOrder, "np-f-barcode", NP_SAVE_SELECTOR)
                    }
                  />
                </Field>
                <Field compact label="Código rápido" className="sm:col-span-3">
                  <Input
                    id="np-f-quickCode"
                    className={COMPACT_CTRL}
                    placeholder="Opcional"
                    value={form.quickCode}
                    onChange={(e) => setForm((f) => ({ ...f, quickCode: e.target.value }))}
                    onKeyDown={(e) =>
                      handleEnterFieldNav(e, productFastOrder, "np-f-quickCode", NP_SAVE_SELECTOR)
                    }
                  />
                </Field>
                <Field compact label="Tipo" className="sm:col-span-3">
                  <Select
                    id="np-f-productType"
                    className={COMPACT_CTRL}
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
                    onKeyDown={(e) =>
                      handleEnterFieldNav(
                        e,
                        productFastOrder,
                        "np-f-productType",
                        NP_SAVE_SELECTOR
                      )
                    }
                  >
                    {PRODUCT_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </Select>
                </Field>

                <Field compact label="Nombre del producto / servicio *" className="sm:col-span-12">
                  <Input
                    id="np-f-name"
                    className={COMPACT_CTRL}
                    placeholder="Ej. Café molido artesanal 400 g"
                    value={form.name}
                    onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                    onKeyDown={(e) =>
                      handleEnterFieldNav(e, productFastOrder, "np-f-name", NP_SAVE_SELECTOR)
                    }
                  />
                </Field>
              </div>
            </section>

            {/* 2. PRECIO FINAL Y MARGEN (Diseño propio MultiPOS: precio principal protagonista + listas secundarias en tarjetas) */}
            <section className="rounded-xl border border-pf-border bg-pf-surface-elevated px-3.5 py-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-sm font-semibold text-pf-text">Precio de venta y margen</h3>
                <p className="text-xs text-pf-text-tertiary">
                  Todos los precios de venta ya incluyen ISV.
                </p>
              </div>

              {/* Fila principal: Costo -> ISV % -> Utilidad % -> Precio final al cliente */}
              <div className="mt-2.5 grid grid-cols-2 gap-2.5 sm:grid-cols-12">
                <Field compact label={`Costo (${sym})`} className="sm:col-span-3">
                  <Input
                    id="np-f-cost"
                    type="number"
                    step="any"
                    min={0}
                    placeholder="0.00"
                    className={`${COMPACT_NUM_CTRL} font-medium`}
                    value={form.cost}
                    onChange={(e) => {
                      setMarginDrafts({});
                      setForm((f) => ({ ...f, cost: e.target.value }));
                    }}
                    onKeyDown={(e) =>
                      handleEnterFieldNav(e, productFastOrder, "np-f-cost", NP_SAVE_SELECTOR)
                    }
                  />
                </Field>

                <Field compact label="ISV %" className="sm:col-span-2">
                  <Input
                    id="np-f-tax"
                    type="number"
                    step="any"
                    min={0}
                    max={100}
                    placeholder="15"
                    className={`${COMPACT_NUM_CTRL} font-medium`}
                    value={form.taxPercent}
                    onChange={(e) => setForm((f) => ({ ...f, taxPercent: e.target.value }))}
                    onKeyDown={(e) =>
                      handleEnterFieldNav(e, productFastOrder, "np-f-tax", NP_SAVE_SELECTOR)
                    }
                  />
                </Field>

                <Field compact label="Utilidad %" className="sm:col-span-3">
                  <Input
                    id="np-pr-price-margin"
                    type="number"
                    step="any"
                    disabled={!hasPositiveCost}
                    placeholder={hasPositiveCost ? "Ej. 35" : "Ingrese costo"}
                    title={
                      hasPositiveCost
                        ? "Porcentaje de utilidad sobre el costo (calcula el precio final)"
                        : "Ingrese el costo para calcular por utilidad %"
                    }
                    className={`${COMPACT_NUM_CTRL} ${
                      price1BelowCost
                        ? "font-semibold text-pf-danger"
                        : hasPositiveCost && price1Num !== null
                          ? "font-semibold text-pf-success"
                          : ""
                    }`}
                    value={hasPositiveCost ? price1MarginDisplay : ""}
                    onChange={(e) => handleMarginChange("price", e.target.value)}
                    onBlur={() =>
                      setMarginDrafts((d) => {
                        if (!("price" in d)) return d;
                        const copy = { ...d };
                        delete copy.price;
                        return copy;
                      })
                    }
                    onKeyDown={(e) =>
                      handleEnterFieldNav(
                        e,
                        productFastOrder,
                        "np-pr-price-margin",
                        NP_SAVE_SELECTOR
                      )
                    }
                  />
                </Field>

                <Field compact label={`Precio final (${sym}) *`} className="sm:col-span-4">
                  <Input
                    id="np-pr-price"
                    type="number"
                    step="any"
                    min={0}
                    placeholder="0.00"
                    className={`${COMPACT_NUM_CTRL} !border-pf-primary/55 !bg-pf-primary-soft/20 !text-base font-bold text-pf-text`}
                    value={form.price}
                    onChange={(e) => handlePriceChange("price", e.target.value)}
                    onKeyDown={(e) =>
                      handleEnterFieldNav(e, productFastOrder, "np-pr-price", NP_SAVE_SELECTOR)
                    }
                  />
                </Field>
              </div>

              {/* Resumen inequívoco del precio que se cobra en caja */}
              <div
                className={`mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 ${
                  price1BelowCost
                    ? "border-pf-danger/35 bg-pf-danger-soft/55"
                    : "border-pf-border-soft bg-pf-surface-soft/75"
                }`}
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    <span className="text-xs font-medium text-pf-text-secondary">
                      Precio final al público:
                    </span>
                    <span className="text-base font-bold tabular-nums text-pf-text">
                      {price1Num !== null ? formatMoney(sym, price1Num) : `${sym} 0.00`}
                    </span>
                    <span className="text-xs text-pf-text-tertiary tabular-nums">
                      {price1Breakdown
                        ? taxNum && taxNum > 0
                          ? `(ISV ${taxNum}% incluido · Base ${formatMoney(sym, price1Breakdown.netBase)} + ISV ${formatMoney(sym, price1Breakdown.taxAmount)})`
                          : "(Exento de ISV)"
                        : "(Lista 1 · precio por defecto en caja)"}
                    </span>
                  </div>
                </div>

                <div className="shrink-0 text-right tabular-nums">
                  {price1BelowCost ? (
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-pf-danger">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
                      Pérdida {formatMoney(sym, price1Profit ?? 0)}
                    </span>
                  ) : price1Profit !== null ? (
                    <span
                      className={`text-xs font-semibold ${
                        price1Profit > 0 ? "text-pf-success" : "text-pf-muted"
                      }`}
                    >
                      Ganancia: {price1Profit > 0 ? "+" : ""}
                      {formatMoney(sym, price1Profit)}
                      {price1Margin !== null ? ` (${formatCompactDecimal(price1Margin, 1)}%)` : ""}
                    </span>
                  ) : (
                    <span className="text-xs text-pf-muted">Sin ganancia calculada</span>
                  )}
                </div>
              </div>

              {/* Listas secundarias en 3 tarjetas horizontales (Lista 2, 3 y 4) */}
              <div className="mt-2.5 border-t border-pf-border-soft pt-2.5">
                <div className="mb-1.5 flex items-baseline justify-between gap-2">
                  <span className="text-xs font-semibold text-pf-text-secondary">
                    Otras listas de precio (opcional)
                  </span>
                  <span className="text-[11px] text-pf-text-tertiary">
                    Escriba % utilidad o precio final para mayoreo / clientes especiales
                  </span>
                </div>

                <div className="grid gap-2 sm:grid-cols-3">
                  {SECONDARY_PRICE_LISTS.map(({ key, label }) => {
                    const rowPrice = parseNumericInput(form[key]);
                    const computedMargin = marginPercentFromCostAndPrice(costNum, rowPrice);
                    const marginDisplay =
                      key in marginDrafts
                        ? (marginDrafts[key] ?? "")
                        : formatCompactDecimal(computedMargin, 1);
                    const profit = profitFromCostAndPrice(costNum, rowPrice);
                    const isLoss = profit !== null && profit < 0;

                    return (
                      <div
                        key={key}
                        className="rounded-lg border border-pf-border-soft bg-pf-surface-soft/40 p-2"
                      >
                        <div className="flex items-center justify-between gap-1 text-xs">
                          <span className="font-semibold text-pf-text-secondary">{label}</span>
                          {profit !== null ? (
                            <span
                              className={`font-semibold tabular-nums ${
                                profit > 0
                                  ? "text-pf-success"
                                  : profit < 0
                                    ? "text-pf-danger"
                                    : "text-pf-muted"
                              }`}
                            >
                              {profit > 0 ? "+" : ""}
                              {formatMoney(sym, profit)}
                            </span>
                          ) : (
                            <span className="text-[11px] text-pf-muted">Sin definir</span>
                          )}
                        </div>

                        <div className="mt-1.5 flex items-center gap-1.5">
                          <div className="relative w-[64px] shrink-0">
                            <Input
                              id={`np-pr-${key}-margin`}
                              type="number"
                              step="any"
                              disabled={!hasPositiveCost}
                              aria-label={`Utilidad % ${label}`}
                              title={
                                hasPositiveCost
                                  ? `Utilidad % para ${label}`
                                  : "Ingrese el costo para usar %"
                              }
                              placeholder="%"
                              className={`${COMPACT_NUM_CTRL} !min-h-[32px] !px-2 text-xs ${
                                isLoss
                                  ? "font-semibold text-pf-danger"
                                  : hasPositiveCost && rowPrice !== null
                                    ? "font-semibold text-pf-success"
                                    : ""
                              }`}
                              value={hasPositiveCost ? marginDisplay : ""}
                              onChange={(e) => handleMarginChange(key, e.target.value)}
                              onBlur={() =>
                                setMarginDrafts((d) => {
                                  if (!(key in d)) return d;
                                  const copy = { ...d };
                                  delete copy[key];
                                  return copy;
                                })
                              }
                              onKeyDown={(e) =>
                                handleEnterFieldNav(
                                  e,
                                  secondaryPricesOrder,
                                  `np-pr-${key}-margin`,
                                  NP_SAVE_SELECTOR
                                )
                              }
                            />
                          </div>
                          <div className="min-w-0 flex-1">
                            <Input
                              id={`np-pr-${key}`}
                              type="number"
                              step="any"
                              min={0}
                              aria-label={`Precio final ${label}`}
                              title={`Precio final de venta (${label}, ISV incluido)`}
                              placeholder={`${sym} 0.00`}
                              className={`${COMPACT_NUM_CTRL} !min-h-[32px] !px-2 font-medium`}
                              value={form[key]}
                              onChange={(e) => handlePriceChange(key, e.target.value)}
                              onKeyDown={(e) =>
                                handleEnterFieldNav(
                                  e,
                                  secondaryPricesOrder,
                                  `np-pr-${key}`,
                                  NP_SAVE_SELECTOR
                                )
                              }
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </section>

            {/* 3. EXISTENCIA EN ALMACÉN */}
            <section className="rounded-xl border border-pf-border bg-pf-surface-elevated px-3 py-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-pf-text">Existencia en almacén</h3>
                <button
                  type="button"
                  onClick={() => setFormTab("config")}
                  className="inline-flex items-center gap-1 text-xs font-medium text-pf-primary-hover hover:underline underline-offset-2"
                >
                  <span>Lote, vencimiento y opciones</span>
                  <ChevronRight className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
                </button>
              </div>

              <div className="mt-1.5 grid gap-2 sm:grid-cols-2">
                <Field compact label={existingProductId ? "Existencia actual" : "Existencia inicial"}>
                  <Input
                    id="np-f-stock"
                    type="number"
                    step="any"
                    min={0}
                    value={isKit ? "0" : form.stock}
                    readOnly={isKit}
                    className={`${COMPACT_CTRL} tabular-nums ${
                      isKit ? "bg-pf-surface-muted text-pf-muted" : ""
                    }`}
                    onChange={(e) => setForm((f) => ({ ...f, stock: e.target.value }))}
                    onKeyDown={(e) =>
                      handleEnterFieldNav(e, productFastOrder, "np-f-stock", NP_SAVE_SELECTOR)
                    }
                  />
                  {stockDelta !== 0 ? (
                    <p
                      className={`mt-1 text-xs font-medium tabular-nums ${
                        stockDelta > 0 ? "text-pf-success" : "text-pf-warning"
                      }`}
                    >
                      Ajuste: {stockDelta > 0 ? `+${stockDelta}` : stockDelta} (se registrará en
                      movimientos)
                    </p>
                  ) : null}
                </Field>

                <Field compact label="Existencia mínima">
                  <Input
                    id="np-f-minStock"
                    type="number"
                    step="any"
                    min={0}
                    className={`${COMPACT_CTRL} tabular-nums`}
                    value={form.minStock}
                    onChange={(e) => setForm((f) => ({ ...f, minStock: e.target.value }))}
                    onKeyDown={(e) =>
                      handleEnterFieldNav(e, productFastOrder, "np-f-minStock", NP_SAVE_SELECTOR)
                    }
                  />
                </Field>
              </div>

              {extraConfigIndicators.length > 0 ? (
                <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-pf-border-soft pt-2 text-xs text-pf-text-tertiary">
                  <span>Configuración activa:</span>
                  {extraConfigIndicators.map((tag) => (
                    <span
                      key={tag}
                      className="rounded-md border border-pf-border bg-pf-surface-soft px-2 py-0.5 font-medium text-pf-text-secondary"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              ) : null}
            </section>
          </div>

          {/* COLUMNA LATERAL (DERECHA): Clasificación primero (uso diario) + Imagen compacta debajo */}
          <div className="min-w-0 space-y-2.5 lg:col-span-4">
            {/* 4. CLASIFICACIÓN */}
            <section className="rounded-xl border border-pf-border bg-pf-surface-elevated px-3.5 py-3">
              <h3 className="text-sm font-semibold text-pf-text">Clasificación</h3>
              <div className="mt-2 space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <Field compact label="Unidad">
                    <Input
                      id="np-f-unit"
                      className={COMPACT_CTRL}
                      list="np-unit-options"
                      value={form.unit}
                      onChange={(e) => setForm((f) => ({ ...f, unit: e.target.value }))}
                      onKeyDown={(e) =>
                        handleEnterFieldNav(e, productFastOrder, "np-f-unit", NP_SAVE_SELECTOR)
                      }
                    />
                  </Field>
                  <Field compact label="Ubicación">
                    <Input
                      id="np-f-location"
                      className={COMPACT_CTRL}
                      list="np-location-options"
                      value={form.location}
                      onChange={(e) => setForm((f) => ({ ...f, location: e.target.value }))}
                      onKeyDown={(e) =>
                        handleEnterFieldNav(
                          e,
                          productFastOrder,
                          "np-f-location",
                          NP_SAVE_SELECTOR
                        )
                      }
                    />
                  </Field>
                </div>

                <Field compact label="Categoría">
                  <Input
                    id="np-f-category"
                    className={COMPACT_CTRL}
                    list="np-category-options"
                    placeholder="Ej. Bebidas, Ferretería…"
                    value={form.category}
                    onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}
                    onKeyDown={(e) =>
                      handleEnterFieldNav(e, productFastOrder, "np-f-category", NP_SAVE_SELECTOR)
                    }
                  />
                </Field>

                <Field compact label="Marca">
                  <Input
                    id="np-f-brand"
                    className={COMPACT_CTRL}
                    list="np-brand-options"
                    placeholder="Opcional"
                    value={form.brand}
                    onChange={(e) => setForm((f) => ({ ...f, brand: e.target.value }))}
                    onKeyDown={(e) =>
                      handleEnterFieldNav(e, productFastOrder, "np-f-brand", NP_SAVE_SELECTOR)
                    }
                  />
                </Field>

                <Field
                  compact
                  label="Proveedor"
                  htmlFor="np-f-supplier"
                  labelAction={
                    isAdmin ? (
                      <button
                        type="button"
                        onClick={() => setNewSupplierOpen(true)}
                        className="inline-flex items-center gap-0.5 text-xs font-semibold text-pf-primary-hover hover:underline underline-offset-2"
                      >
                        <Plus className="h-3 w-3" strokeWidth={2.2} aria-hidden />
                        Nuevo
                      </button>
                    ) : undefined
                  }
                >
                  <Select
                    id="np-f-supplier"
                    className={COMPACT_CTRL}
                    value={form.supplierId}
                    onChange={(e) => {
                      if (e.target.value === "__ADD_NEW__") {
                        setNewSupplierOpen(true);
                        return;
                      }
                      setForm((f) => ({ ...f, supplierId: e.target.value }));
                    }}
                    onKeyDown={(e) =>
                      handleEnterFieldNav(e, productFastOrder, "np-f-supplier", NP_SAVE_SELECTOR)
                    }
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
              </div>
            </section>

            {/* 5. IMAGEN (compacta horizontal debajo de clasificación) */}
            <section className="rounded-xl border border-pf-border bg-pf-surface-elevated px-3.5 py-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-pf-text">Imagen</h3>
                {form.imageUrl.trim() ? (
                  <button
                    type="button"
                    onClick={() => setForm((f) => ({ ...f, imageUrl: "" }))}
                    className="inline-flex items-center gap-1 text-xs font-medium text-pf-text-tertiary hover:text-pf-danger"
                  >
                    <X className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
                    Quitar
                  </button>
                ) : null}
              </div>

              <div className="mt-2 flex items-center gap-2.5">
                <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-dashed border-pf-border bg-pf-surface-soft/50 p-1">
                  {form.imageUrl.trim() && !imageBroken ? (
                    <img
                      src={form.imageUrl.trim()}
                      alt={form.name || "Vista previa"}
                      onError={() => setImageBroken(true)}
                      className="max-h-full max-w-full rounded object-contain"
                    />
                  ) : (
                    <ImageIcon className="h-5 w-5 text-pf-muted opacity-60" strokeWidth={1.75} aria-hidden />
                  )}
                </div>

                <div className="min-w-0 flex-1">
                  <Field compact label="URL de imagen">
                    <Input
                      id="np-f-imageUrl"
                      className={COMPACT_CTRL}
                      placeholder="https://…"
                      value={form.imageUrl}
                      onChange={(e) => setForm((f) => ({ ...f, imageUrl: e.target.value }))}
                      onKeyDown={(e) =>
                        handleEnterFieldNav(
                          e,
                          ["np-f-imageUrl", "np-f-unit"],
                          "np-f-imageUrl",
                          NP_SAVE_SELECTOR
                        )
                      }
                    />
                  </Field>
                  {imageBroken ? (
                    <p className="mt-1 text-[11px] text-pf-danger">No se pudo cargar la vista previa</p>
                  ) : null}
                </div>
              </div>
            </section>
          </div>
        </div>
      ) : null}

      {/* PESTAÑA: PRECIOS POR VOLUMEN */}
      {!loadingProduct && formTab === "volume" ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-pf-border bg-pf-surface-elevated p-4">
            <div className="max-w-2xl">
              <h3 className="text-sm font-semibold text-pf-text">Descuentos por cantidad</h3>
              <p className="mt-1 text-xs text-pf-text-tertiary">
                Al facturar una cantidad igual o mayor al mínimo definido, el sistema aplica
                automáticamente el precio del mayor tramo alcanzado. Si no alcanza ningún mínimo, se
                usa la lista de precio elegida en la venta.
              </p>
            </div>
            <Button
              type="button"
              variant="secondary"
              className="min-h-10 shrink-0 text-sm"
              onClick={() =>
                setForm((f) => ({
                  ...f,
                  volumeTiers: [...f.volumeTiers, { minQty: "", price: "" }],
                }))
              }
            >
              <Plus className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
              Añadir tramo
            </Button>
          </div>

          {form.volumeTiers.length === 0 ? (
            <div className="rounded-xl border border-dashed border-pf-border bg-pf-surface-soft/40 px-4 py-8 text-center">
              <p className="text-sm font-medium text-pf-text-secondary">
                Sin tramos por volumen configurados
              </p>
              <p className="mt-1 text-xs text-pf-muted">
                Por ejemplo: desde 6 unidades a un precio menor, o desde 12 unidades precio de caja.
              </p>
            </div>
          ) : (
            <ul className="space-y-2.5">
              {form.volumeTiers.map((row, idx) => {
                const tierPrice = parseNumericInput(row.price);
                const tierMargin = marginPercentFromCostAndPrice(costNum, tierPrice);
                return (
                  <li
                    key={idx}
                    className="flex flex-wrap items-end gap-3 rounded-xl border border-pf-border bg-pf-surface-elevated p-3"
                  >
                    <Field label="Desde cantidad" className="min-w-[140px] flex-1">
                      <Input
                        id={`np-vol-${idx}-min`}
                        type="number"
                        step="any"
                        min={1}
                        placeholder="Ej. 6"
                        className="tabular-nums"
                        value={row.minQty}
                        onChange={(e) =>
                          setForm((f) => {
                            const next = [...f.volumeTiers];
                            next[idx] = { ...next[idx], minQty: e.target.value };
                            return { ...f, volumeTiers: next };
                          })
                        }
                        onKeyDown={(e) =>
                          handleEnterFieldNav(
                            e,
                            volumeTabEnterOrder,
                            `np-vol-${idx}-min`,
                            NP_SAVE_SELECTOR
                          )
                        }
                      />
                    </Field>
                    <Field label={`Precio unitario (${sym})`} className="min-w-[150px] flex-1">
                      <Input
                        id={`np-vol-${idx}-price`}
                        type="number"
                        step="any"
                        min={0}
                        placeholder="0.00"
                        className="tabular-nums"
                        value={row.price}
                        onChange={(e) =>
                          setForm((f) => {
                            const next = [...f.volumeTiers];
                            next[idx] = { ...next[idx], price: e.target.value };
                            return { ...f, volumeTiers: next };
                          })
                        }
                        onKeyDown={(e) =>
                          handleEnterFieldNav(
                            e,
                            volumeTabEnterOrder,
                            `np-vol-${idx}-price`,
                            NP_SAVE_SELECTOR
                          )
                        }
                      />
                    </Field>
                    <div className="min-w-[100px] pb-2 text-right text-xs tabular-nums">
                      <p className="text-pf-text-tertiary">Utilidad</p>
                      <p
                        className={`font-semibold ${
                          tierMargin === null
                            ? "text-pf-muted"
                            : tierMargin >= 0
                              ? "text-pf-success"
                              : "text-pf-danger"
                        }`}
                      >
                        {tierMargin !== null ? `${formatCompactDecimal(tierMargin, 1)}%` : "—"}
                      </p>
                    </div>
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
                );
              })}
            </ul>
          )}
        </div>
      ) : null}

      {/* PESTAÑA: COMBO / KIT */}
      {!loadingProduct && formTab === "kit" ? (
        <div className="space-y-4">
          <div className="rounded-xl border border-pf-border bg-pf-surface-elevated p-4 space-y-3">
            <p className="text-sm text-pf-text-secondary">
              Por cada unidad vendida del combo se descuenta del inventario la cantidad indicada de
              cada componente (solo artículos tipo PRODUCTO).
            </p>
            <Field label="Buscar componente por nombre o SKU">
              <Input
                id="np-kit-search"
                value={kitPickSearch}
                onChange={(e) => setKitPickSearch(e.target.value)}
                placeholder="Escriba nombre o código para agregar…"
                onKeyDown={(e) =>
                  handleEnterFieldNav(e, kitTabEnterOrder, "np-kit-search", NP_SAVE_SELECTOR)
                }
              />
            </Field>
            {kitPickHits.length > 0 ? (
              <ul className="max-h-44 divide-y divide-pf-border-soft overflow-y-auto rounded-lg border border-pf-border text-sm">
                {kitPickHits.map((p) => (
                  <li key={p.id}>
                    <button
                      type="button"
                      className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left hover:bg-pf-primary-soft/45"
                      onClick={() => {
                        setKitRows((rows) => [
                          ...rows,
                          { componentId: p.id, sku: p.sku, name: p.name, qty: "1" },
                        ]);
                        setKitPickSearch("");
                        setKitPickHits([]);
                      }}
                    >
                      <span className="truncate font-medium text-pf-text">{p.name}</span>
                      <span className="shrink-0 font-mono text-xs text-pf-muted">{p.sku}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>

          {kitRows.length === 0 ? (
            <div className="rounded-xl border border-dashed border-pf-border bg-pf-surface-soft/40 px-4 py-6 text-center text-sm text-pf-muted">
              Aún no ha agregado componentes a este combo.
            </div>
          ) : (
            <ul className="space-y-2">
              {kitRows.map((row, idx) => (
                <li
                  key={row.componentId}
                  className="flex flex-wrap items-end gap-3 rounded-xl border border-pf-border bg-pf-surface-elevated p-3"
                >
                  <div className="min-w-[180px] flex-1">
                    <p className="text-xs text-pf-text-tertiary">Componente</p>
                    <p className="text-sm font-medium text-pf-text">
                      <span className="font-mono text-xs text-pf-muted">{row.sku}</span> —{" "}
                      {row.name}
                    </p>
                  </div>
                  <Field label="Cant. por kit" className="w-32">
                    <Input
                      id={`np-kit-qty-${idx}`}
                      type="number"
                      step="any"
                      min={0.0001}
                      className="tabular-nums"
                      value={row.qty}
                      onChange={(e) =>
                        setKitRows((rows) => {
                          const next = [...rows];
                          next[idx] = { ...next[idx], qty: e.target.value };
                          return next;
                        })
                      }
                      onKeyDown={(e) =>
                        handleEnterFieldNav(
                          e,
                          kitTabEnterOrder,
                          `np-kit-qty-${idx}`,
                          NP_SAVE_SELECTOR
                        )
                      }
                    />
                  </Field>
                  <Button
                    type="button"
                    variant="ghost"
                    className="min-h-10 shrink-0 text-pf-danger hover:bg-pf-danger-soft"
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

      {/* PESTAÑA: CONFIGURACIÓN Y NOTAS (Opciones operativas, lote/vencimiento, notas y bodegas) */}
      {!loadingProduct && formTab === "config" ? (
        <div className="grid gap-4 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-6">
            <section className="rounded-xl border border-pf-border bg-pf-surface-elevated p-4 space-y-3">
              <h3 className="text-sm font-semibold text-pf-text">Opciones de operación</h3>

              {!isKit ? (
                <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-pf-border-soft bg-pf-surface-soft/40 p-3 hover:bg-pf-surface-soft/75">
                  <input
                    id="np-cfg-esGranel"
                    type="checkbox"
                    checked={form.esGranel}
                    onChange={(e) => setForm((f) => ({ ...f, esGranel: e.target.checked }))}
                    className="mt-0.5 h-4 w-4 rounded border-pf-border accent-[var(--pf-primary)]"
                  />
                  <div>
                    <p className="text-sm font-medium text-pf-text">Venta a granel</p>
                    <p className="text-xs text-pf-text-tertiary">
                      Permite ingresar cantidades decimales (peso, volumen o fracción) en venta
                      táctil y caja.
                    </p>
                  </div>
                </label>
              ) : null}

              <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-pf-border-soft bg-pf-surface-soft/40 p-3 hover:bg-pf-surface-soft/75">
                <input
                  id="np-cfg-kitchen"
                  type="checkbox"
                  checked={form.printOnKitchenOrder}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, printOnKitchenOrder: e.target.checked }))
                  }
                  className="mt-0.5 h-4 w-4 rounded border-pf-border accent-[var(--pf-primary)]"
                />
                <div>
                  <p className="text-sm font-medium text-pf-text">
                    Incluir en orden de cocina / bodega
                  </p>
                  <p className="text-xs text-pf-text-tertiary">
                    Imprime este artículo en comandas y órdenes de entrega desde preventas o
                    cotizaciones.
                  </p>
                </div>
              </label>

              {existingProductId ? (
                <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-pf-border-soft bg-pf-surface-soft/40 p-3 hover:bg-pf-surface-soft/75">
                  <input
                    id="np-cfg-active"
                    type="checkbox"
                    checked={form.active}
                    onChange={(e) => setForm((f) => ({ ...f, active: e.target.checked }))}
                    className="mt-0.5 h-4 w-4 rounded border-pf-border accent-[var(--pf-primary)]"
                  />
                  <div>
                    <p className="text-sm font-medium text-pf-text">Producto activo en catálogo</p>
                    <p className="text-xs text-pf-text-tertiary">
                      Si se desactiva, no aparecerá al facturar pero conservará su historial.
                    </p>
                  </div>
                </label>
              ) : null}
            </section>

            <section className="rounded-xl border border-pf-border bg-pf-surface-elevated p-4 space-y-3">
              <div>
                <h3 className="text-sm font-semibold text-pf-text">Lote y vencimiento</h3>
                <p className="mt-0.5 text-xs text-pf-text-tertiary">
                  Opcional. Útil para productos perecederos, farmacia o control de lotes.
                </p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Código de lote">
                  <Input
                    id="np-cfg-lotCode"
                    placeholder="Ej. L-2026-04"
                    value={form.lotCode}
                    onChange={(e) => setForm((f) => ({ ...f, lotCode: e.target.value }))}
                    onKeyDown={(e) =>
                      handleEnterFieldNav(
                        e,
                        configTabEnterOrder,
                        "np-cfg-lotCode",
                        NP_SAVE_SELECTOR
                      )
                    }
                  />
                </Field>
                <Field label="Fecha de vencimiento">
                  <Input
                    id="np-cfg-expiresAt"
                    type="date"
                    value={form.expiresAt}
                    onChange={(e) => setForm((f) => ({ ...f, expiresAt: e.target.value }))}
                    onKeyDown={(e) =>
                      handleEnterFieldNav(
                        e,
                        configTabEnterOrder,
                        "np-cfg-expiresAt",
                        NP_SAVE_SELECTOR
                      )
                    }
                  />
                </Field>
              </div>
            </section>
          </div>

          <div className="space-y-4 lg:col-span-6">
            <section className="rounded-xl border border-pf-border bg-pf-surface-elevated p-4 space-y-3">
              <h3 className="text-sm font-semibold text-pf-text">Descripción y notas internas</h3>
              <Field label="Notas o especificaciones">
                <Textarea
                  id="np-cfg-desc"
                  rows={6}
                  placeholder="Detalles del artículo, equivalencias, instrucciones de empaque…"
                  value={form.description}
                  onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
                  onKeyDown={(e) =>
                    handleEnterFieldNav(
                      e,
                      configTabEnterOrder,
                      "np-cfg-desc",
                      NP_SAVE_SELECTOR,
                      { textarea: true }
                    )
                  }
                />
              </Field>
            </section>

            {isAdmin && existingProductId && !isKit ? (
              <section className="rounded-xl border border-pf-border bg-pf-surface-elevated p-4 space-y-2.5">
                <h3 className="text-sm font-semibold text-pf-text">
                  Existencia por bodega / ubicación
                </h3>
                {stockByLocLoading ? (
                  <p className="text-xs text-pf-muted">Cargando desglose…</p>
                ) : stockByLoc.length === 0 ? (
                  <p className="text-xs text-pf-muted">
                    Sin desglose multi-bodega. Use traslados entre bodegas para repartir existencia
                    por ubicación.
                  </p>
                ) : (
                  <div className="overflow-x-auto rounded-lg border border-pf-border-soft">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-pf-border-soft bg-pf-surface-soft text-left text-pf-text-tertiary">
                          <th className="px-3 py-2 font-semibold">Ubicación</th>
                          <th className="px-3 py-2 text-right font-semibold">Cantidad</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-pf-border-soft">
                        {stockByLoc.map((r) => (
                          <tr key={r.id}>
                            <td className="px-3 py-2 text-pf-text">
                              <span className="font-mono text-[11px] text-pf-muted">
                                {r.location.code}
                              </span>{" "}
                              — {r.location.name}
                            </td>
                            <td className="px-3 py-2 text-right font-semibold tabular-nums">
                              {r.qty}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            ) : null}
          </div>
        </div>
      ) : null}

      <SupplierModal
        open={newSupplierOpen}
        onClose={() => setNewSupplierOpen(false)}
        onSaved={(created) => {
          setSuppliers((prev) =>
            [...prev.filter((s) => s.id !== created.id), created].sort((a, b) => a.name.localeCompare(b.name))
          );
          setForm((f) => ({ ...f, supplierId: created.id }));
        }}
      />
    </Modal>
  );
}
