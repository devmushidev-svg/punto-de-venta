import {
  AlertTriangle,
  ArrowLeft,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  Eraser,
  FileText,
  LayoutGrid,
  Pencil,
  Plus,
  Printer,
  Receipt,
  Save,
  Search,
  UserPlus,
  Users,
  WalletCards,
  X,
  LockKeyhole,
  LockKeyholeOpen,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { flushSync } from "react-dom";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { ApiError, apiFetch } from "../api/client";
import { SaleCashOpening } from "../components/CashOpeningForm";
import { defaultSaleCustomer } from "../lib/defaultCustomer";
import { loadSaleCashSessions, type CashSessionOption } from "../lib/saleCashSessions";
import { submitSale, isOfflineError } from "../lib/offlineSales";
import { useAuth } from "../auth/AuthContext";
import { hasPermission, PERMISSION_KEYS } from "../lib/permissions";
import { SellerPicker } from "../components/SellerPicker";
import { AdminPasswordDialog } from "../components/AdminPasswordDialog";
import { useSaleDocumentToolbarSetter } from "../layouts/SaleDocumentToolbarContext";
import { CustomerModal } from "../components/CustomerModal";
import { NewProductModal } from "../components/NewProductModal";
import { Button, Field, Input, Modal, Select } from "../components/ui";
import { formatMoney } from "../lib/format";
import {
  printSaleComprobanteInHiddenFrame,
  printSaleTicketInHiddenFrame,
} from "../lib/ticketPrint";
import {
  PF_PRODUCT_PICK_CHANNEL,
  PF_PRODUCT_PICK_TYPE,
} from "../lib/saleProductPick";
import {
  isCreditSaleTerm,
  isNonCashImmediateSaleTerm,
  nonCashCheckoutCopy,
  SALE_TERMS_OPTIONS,
  saleTermsLabel,
} from "../lib/saleTerms";
import { defaultQtyForNewLine, tracksStock } from "../lib/saleLineHelpers";
import {
  DEFAULT_POS_BEHAVIOR,
  parsePosBehavior,
  type PosBehavior,
} from "../lib/posBehavior";
import { resolveProductUnitPrice } from "../lib/volumePrice";
import { planSaleCustomer } from "../lib/saleCustomer";
import { SaleTermsOptions } from "../components/SaleTermsOptions";
import { ConfirmDialog } from "../components/ConfirmDialog";
import type { Customer, Product, Sale, Supplier } from "../types";

function roundMoney2(n: number): number {
  return Math.round(n * 100) / 100;
}

type Line = {
  lineKey: string;
  productId: string;
  product: Product;
  qty: number;
  unitPrice: number;
  discountPercent: number;
};

type CatalogModalState =
  | { kind: "closed" }
  | { kind: "new"; prefill?: { sku?: string; name?: string } }
  | { kind: "edit"; productId: string };

type CustomerCatalogModal =
  | { kind: "closed" }
  | { kind: "new"; prefill?: { name?: string; phone?: string; taxId?: string } }
  | { kind: "edit" };

/** Lo escrito en "Buscar cliente" pasa al formulario nuevo: números largos = RTN, cortos = teléfono, texto = nombre. */
function customerPrefillFromSearch(q: string): { name?: string; phone?: string; taxId?: string } {
  const t = q.trim();
  if (!t) return {};
  const digits = t.replace(/[\s-]/g, "");
  if (/^\d+$/.test(digits)) return digits.length >= 13 ? { taxId: digits } : { phone: t };
  return { name: t };
}

/** Lo escrito en "Buscar producto" pasa al formulario nuevo: una sola palabra con números = código, lo demás = nombre. */
function productPrefillFromSearch(q: string): { sku?: string; name?: string } {
  const t = q.trim();
  if (!t) return {};
  return !/\s/.test(t) && /\d/.test(t) ? { sku: t } : { name: t };
}

const SALE_LINE_FIELDS = ["qty", "price", "disc"] as const;
type SaleLineField = (typeof SALE_LINE_FIELDS)[number];

type SaleDraft = {
  customerId: string;
  customerName: string;
  customerAddress: string;
  customerPhone: string;
  customerTaxId: string;
  priceTier: number;
  terms: string;
  paid: string;
  notes: string;
  taxExempt?: boolean;
  exemptOrderNumber?: string;
  exemptConstancyNumber?: string;
  exemptSagNumber?: string;
  sellerName: string;
  documentSaleDate: string;
  /** Usuario que dejó la venta a medias: en caja compartida, el siguiente no la hereda. */
  userId?: string;
  /** true solo si el administrador cambió la fecha a mano («Editar fecha»). */
  saleDateManual?: boolean;
  lines: Line[];
  selectedLineIndex: number | null;
};

type SaveSaleOptions = {
  destination?: "ticket" | "comprobante";
  autoPrintTicket?: boolean;
  termsOverride?: string;
  paidOverride?: number;
  cashReceived?: number;
  cashChange?: number;
  /** Número de la transferencia (pago por TRANSFERENCIA). */
  paymentReference?: string;
  /** Efectivo que entregó el cliente: la factura imprime EFECTIVO y CAMBIO. */
  amountTendered?: number;
};


/** Campos del encabezado para navegar con flechas (cuadrícula visual). */
type SaleHeaderArrowField =
  | "invoice"
  | "terms"
  | "fecha"
  | "customer"
  | "address"
  | "phone"
  | "taxId"
  | "notes"
  | "priceTier";

type SaleHeaderArrowDest = SaleHeaderArrowField | "quickAdd";

type ArrowDir = "up" | "down" | "left" | "right";

/** Cabecera: en estos campos las flechas siempre cambian de celda (texto suele ser corto). */
const HEADER_ARROW_ALWAYS_LEAVE_FIELD: ReadonlySet<SaleHeaderArrowField> =
  new Set(["notes", "address", "phone", "taxId"]);

function arrowKeyToDir(key: string): ArrowDir | null {
  if (key === "ArrowUp") return "up";
  if (key === "ArrowDown") return "down";
  if (key === "ArrowLeft") return "left";
  if (key === "ArrowRight") return "right";
  return null;
}

function shouldMoveFromTextInput(
  el: HTMLInputElement | HTMLTextAreaElement,
  dir: ArrowDir,
): boolean {
  if (el.readOnly) return true;
  const v = el.value;
  const s = el.selectionStart;
  const e = el.selectionEnd;
  if (s === null || e === null) return true;
  if (s !== e) return false;
  const p = s;
  switch (dir) {
    case "left":
    case "up":
      return p <= 0;
    case "right":
    case "down":
      return p >= v.length;
    default:
      return false;
  }
}

function headerArrowNeighbor(
  from: SaleHeaderArrowField,
  dir: ArrowDir,
): SaleHeaderArrowDest | null {
  switch (from) {
    case "invoice":
      if (dir === "right") return "customer";
      if (dir === "down") return "terms";
      return null;
    case "terms":
      if (dir === "up") return "invoice";
      if (dir === "down") return "fecha";
      if (dir === "right") return "address";
      return null;
    case "fecha":
      if (dir === "up") return "terms";
      if (dir === "right") return "address";
      if (dir === "down") return "quickAdd";
      if (dir === "left") return "invoice";
      return null;
    case "customer":
      if (dir === "left") return "invoice";
      if (dir === "right") return "notes";
      if (dir === "down") return "address";
      if (dir === "up") return "invoice";
      return null;
    case "address":
      if (dir === "left") return "terms";
      if (dir === "right") return "phone";
      if (dir === "up") return "customer";
      if (dir === "down") return "quickAdd";
      return null;
    case "phone":
      if (dir === "left") return "address";
      if (dir === "right") return "taxId";
      if (dir === "up") return "customer";
      if (dir === "down") return "quickAdd";
      return null;
    case "taxId":
      if (dir === "left") return "phone";
      if (dir === "right") return "priceTier";
      if (dir === "up") return "customer";
      if (dir === "down") return "quickAdd";
      return null;
    case "notes":
      /* Izquierda → RTN (columna central); abajo/derecha → lista de precios */
      if (dir === "left") return "taxId";
      if (dir === "right") return "priceTier";
      if (dir === "down") return "priceTier";
      if (dir === "up") return "customer";
      return null;
    case "priceTier":
      if (dir === "left") return "taxId";
      if (dir === "up") return "notes";
      if (dir === "down") return "quickAdd";
      return null;
    default:
      return null;
  }
}

function newLineKey(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `l-${Date.now()}-${Math.random()}`;
}

function computeLineTotal(l: Line): number {
  // El precio de catálogo ya incluye ISV; el descuento se aplica sobre ese total.
  return l.unitPrice * l.qty * (1 - l.discountPercent / 100);
}

function saleLineQtyError(l: Line, posBehavior: PosBehavior): string | null {
  if (!Number.isFinite(l.qty) || l.qty <= 0) {
    return `«${l.product.name}»: indique una cantidad mayor que cero.`;
  }
  if (!posBehavior.warnOutOfStock && tracksStock(l.product) && l.qty > l.product.stock) {
    return l.product.stock <= 0
      ? `«${l.product.name}» no tiene existencia disponible.`
      : `«${l.product.name}»: pide ${l.qty}, pero solo hay ${l.product.stock}.`;
  }
  return null;
}

function saleLineQtyErrorDetail(lines: Line[], posBehavior: PosBehavior): string {
  return lines
    .map((line) => saleLineQtyError(line, posBehavior))
    .filter((msg): msg is string => Boolean(msg))
    .join("; ");
}

function splitTaxIncluded(gross: number, taxPercent: number): { net: number; tax: number } {
  if (!Number.isFinite(taxPercent) || taxPercent <= 0) return { net: gross, tax: 0 };
  const tax = gross * (taxPercent / (100 + taxPercent));
  return { net: gross - tax, tax };
}

function normProductLookup(s: string | null | undefined): string {
  return (s ?? "").trim().toLowerCase();
}

function parseOptionalAmount(raw: string): number {
  const t = raw.trim();
  if (!t) return 0;
  const n = Number(t);
  return Number.isFinite(n) ? n : Number.NaN;
}

/** Valor para input `datetime-local` en hora local. */
function toDatetimeLocalValue(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const y = d.getFullYear();
  const m = pad(d.getMonth() + 1);
  const day = pad(d.getDate());
  const h = pad(d.getHours());
  const min = pad(d.getMinutes());
  return `${y}-${m}-${day}T${h}:${min}`;
}

export function NewSalePage() {
  const setSaleToolbar = useSaleDocumentToolbarSetter();
  const { token, organization, user } = useAuth();
  const admin = user?.role === "admin";
  /** Admin siempre; otros con el permiso sales.price_override (antes la pantalla lo ignoraba). */
  const hasPriceOverride = hasPermission(user, PERMISSION_KEYS.SALES_PRICE_OVERRIDE);
  /** Clave de un administrador que desbloqueó precio y descuento solo para esta venta. */
  const [priceAuth, setPriceAuth] = useState<string | null>(null);
  const [priceAuthOpen, setPriceAuthOpen] = useState(false);
  const canOverridePrice = hasPriceOverride || priceAuth !== null;
  const canEditProducts = hasPermission(user, PERMISSION_KEYS.PRODUCTS_EDIT);
  const { id: editSaleId } = useParams();
  const isEditMode = Boolean(editSaleId);
  const sym = organization?.currencySymbol ?? "L";
  const navigate = useNavigate();
  const location = useLocation();
  const saleDraftStorageKey = useMemo(() => {
    if (isEditMode) return null;
    const tab = new URLSearchParams(location.search).get("tab") || "default";
    return `pf-sale-draft:${tab}`;
  }, [isEditMode, location.search]);
  /** Id del cliente en BD (p. ej. consumidor final); no se muestra lista, solo se usa al guardar. */
  const [customerId, setCustomerId] = useState<string>("");
  const [customerName, setCustomerName] = useState("");
  const [customerAddress, setCustomerAddress] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [customerTaxId, setCustomerTaxId] = useState("");
  const [priceTier, setPriceTier] = useState(1);
  const priceTierRef = useRef(priceTier);
  priceTierRef.current = priceTier;
  const [terms, setTerms] = useState("CONTADO");
  const [paid, setPaid] = useState("");
  const [notes, setNotes] = useState("");
  const [taxExempt, setTaxExempt] = useState(false);
  const [exemptOrderNumber, setExemptOrderNumber] = useState("");
  const [exemptConstancyNumber, setExemptConstancyNumber] = useState("");
  const [exemptSagNumber, setExemptSagNumber] = useState("");
  const [sellerName, setSellerName] = useState("");
  const [lines, setLines] = useState<Line[]>([]);
  const [busy, setBusy] = useState(false);
  const [loadingSale, setLoadingSale] = useState(false);
  const [err, setErr] = useState("");
  /** Solo en edición: número de factura para mostrar en cabecera */
  const [loadedInvoiceNumber, setLoadedInvoiceNumber] = useState<string | null>(
    null,
  );
  const [quickAddCode, setQuickAddCode] = useState("");
  const [quickAddErr, setQuickAddErr] = useState("");
  const [quickAddBusy, setQuickAddBusy] = useState(false);
  const [catalogModal, setCatalogModal] = useState<CatalogModalState>({
    kind: "closed",
  });
  const [pickLineForEditOpen, setPickLineForEditOpen] = useState(false);
  const [customerCatalogModal, setCustomerCatalogModal] =
    useState<CustomerCatalogModal>({ kind: "closed" });
  const [customerSearchOpen, setCustomerSearchOpen] = useState(false);
  const customerSearchInputRef = useRef<HTMLInputElement | null>(null);
  const [customerSuggestionsOpen, setCustomerSuggestionsOpen] = useState(false);
  const [customerPickList, setCustomerPickList] = useState<Customer[]>([]);
  const [customerSearchQ, setCustomerSearchQ] = useState("");
  const [productSearchOpen, setProductSearchOpen] = useState(false);
  const productSearchInputRef = useRef<HTMLInputElement | null>(null);
  const [productSearchQ, setProductSearchQ] = useState("");
  const [productSupplierId, setProductSupplierId] = useState("");
  const [productInStockOnly, setProductInStockOnly] = useState(false);
  const [productSuppliers, setProductSuppliers] = useState<Supplier[]>([]);
  const [productSearchRows, setProductSearchRows] = useState<Product[]>([]);
  const [productSearchLoading, setProductSearchLoading] = useState(false);
  const [productSearchErr, setProductSearchErr] = useState("");
  const productCacheRef = useRef<Map<string, Product>>(new Map());
  const productLookupCacheRef = useRef<Map<string, string>>(new Map());
  const [selectedLineIndex, setSelectedLineIndex] = useState<number | null>(
    null,
  );
  const [toast, setToast] = useState<{
    message: string;
    type: "success" | "print";
  } | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showToast = useCallback(
    (message: string, type: "success" | "print") => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      setToast({ message, type });
      toastTimerRef.current = setTimeout(() => setToast(null), 3500);
    },
    [],
  );
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [headerDetailsOpen, setHeaderDetailsOpen] = useState(false);
  const [lastSavedSale, setLastSavedSale] = useState<{
    id: string;
    invoiceNumber: string;
    total: number;
    cashReceived?: number;
    cashChange?: number;
  } | null>(null);
  const [checkoutAmountReceived, setCheckoutAmountReceived] = useState("");
  const [checkoutReference, setCheckoutReference] = useState("");
  const [checkoutOpts, setCheckoutOpts] = useState<SaveSaleOptions>({
    destination: "ticket",
  });
  const [creditFullPaymentConfirmOpen, setCreditFullPaymentConfirmOpen] =
    useState(false);
  const [authorizedEdit, setAuthorizedEdit] = useState<SaveSaleOptions | null>(null);
  const [editPassword, setEditPassword] = useState("");
  const checkoutAmountInputRef = useRef<HTMLInputElement | null>(null);
  /** Fecha/hora del documento (nueva venta editable; en editar venta viene del API). */
  const [documentSaleDate, setDocumentSaleDate] = useState(() => new Date());
  // Sin «Editar fecha», la venta lleva la hora del cobro, no la de cuando se vació la pantalla.
  const [saleDateManual, setSaleDateManual] = useState(false);
  const [saleDatePickerOpen, setSaleDatePickerOpen] = useState(false);
  const [saleDateDraft, setSaleDateDraft] = useState("");
  const quickAddInputRef = useRef<HTMLInputElement | null>(null);
  /** Evita un segundo Enter (lector) mientras el primero aún procesa; el estado `quickAddBusy` llega tarde en el mismo tick. */
  const quickAddBusyRef = useRef(false);
  /** Tras agregar línea, decide si el flujo vuelve al código o pasa a editar cantidad. */
  const pendingLineFieldFocusRef = useRef<{
    lineIndex: number;
    field: SaleLineField;
  } | null>(null);
  const pendingLineScrollRef = useRef<number | null>(null);
  const pendingQuickAddFocusRef = useRef(false);
  const saleTermsRef = useRef<HTMLSelectElement | null>(null);
  const saleCustomerRef = useRef<HTMLInputElement | null>(null);
  const saleAddressRef = useRef<HTMLInputElement | null>(null);
  const salePhoneRef = useRef<HTMLInputElement | null>(null);
  const saleTaxIdRef = useRef<HTMLInputElement | null>(null);
  const saleNotesRef = useRef<HTMLInputElement | null>(null);
  const salePriceTierRef = useRef<HTMLSelectElement | null>(null);
  const saleInvoiceRef = useRef<HTMLInputElement | null>(null);
  const saleFechaRef = useRef<HTMLDivElement | null>(null);
  const bottomQuickAddInputRef = useRef<HTMLInputElement | null>(null);
  const getQuickAddInput = () => {
    const bottom = bottomQuickAddInputRef.current;
    if (bottom && bottom.offsetParent !== null) return bottom;
    return quickAddInputRef.current;
  };
  const [customerPickHighlight, setCustomerPickHighlight] = useState(0);
  const [productSearchHighlight, setProductSearchHighlight] = useState(0);
  const [inlineHits, setInlineHits] = useState<Product[]>([]);
  const [inlineHitIdx, setInlineHitIdx] = useState(0);
  const [pickLineHighlight, setPickLineHighlight] = useState(0);
  const pickLinePanelRef = useRef<HTMLDivElement | null>(null);
  const [posBehavior, setPosBehavior] =
    useState<PosBehavior>(DEFAULT_POS_BEHAVIOR);
  const saleDraftReadyRef = useRef(false);
  const [cashSessionChecked, setCashSessionChecked] = useState(false);
  const [cashSessionOpen, setCashSessionOpen] = useState(false);
  const [cashSessions, setCashSessions] = useState<CashSessionOption[]>([]);
  const [cashSessionId, setCashSessionId] = useState("");
  const [cashSessionError, setCashSessionError] = useState("");
  const cashRequiredBlocked = !isEditMode && cashSessionChecked && !cashSessionOpen;
  const cashRequiredLoading = !isEditMode && !cashSessionChecked;

  const refreshCashSession = useCallback(async () => {
    if (!token || !user || isEditMode) {
      setCashSessionChecked(true);
      setCashSessionOpen(isEditMode);
      return;
    }
    setCashSessionChecked(false);
    setCashSessionError("");
    try {
      let sessions: CashSessionOption[];
      try {
        sessions = await loadSaleCashSessions(token, user);
      } catch (firstError) {
        const isTransient = !(firstError instanceof ApiError) || firstError.status >= 500;
        if (!isTransient) throw firstError;
        await new Promise((resolve) => window.setTimeout(resolve, 700));
        sessions = await loadSaleCashSessions(token, user);
      }
      setCashSessions(sessions);
      setCashSessionId((current) => sessions.some((s) => s.id === current) ? current : sessions[0]?.id ?? "");
      setCashSessionOpen(sessions.length > 0);
    } catch (error) {
      setCashSessionOpen(false);
      const msg = error instanceof Error ? error.message : "";
      setCashSessionError(
        !msg || /internal server error/i.test(msg)
          ? "No se pudo conectar con la caja en este momento. Intente de nuevo."
          : msg,
      );
    } finally {
      setCashSessionChecked(true);
    }
  }, [isEditMode, token, user]);

  const allowedSaleTermOptions = useMemo(() => {
    const allowed = new Set(posBehavior.allowedSaleTerms);
    return SALE_TERMS_OPTIONS.filter((option) => allowed.has(option.value));
  }, [posBehavior.allowedSaleTerms]);

  useEffect(() => {
    if (allowedSaleTermOptions.length === 0) return;
    if (!allowedSaleTermOptions.some((option) => option.value === terms)) {
      setTerms(allowedSaleTermOptions[0].value);
    }
  }, [allowedSaleTermOptions, terms]);

  const rememberProduct = useCallback((p: Product) => {
    const previous = productCacheRef.current.get(p.id);
    if (previous) {
      for (const key of [previous.sku, previous.barcode, previous.quickCode]) {
        const normalized = normProductLookup(key);
        if (productLookupCacheRef.current.get(normalized) === p.id) productLookupCacheRef.current.delete(normalized);
      }
    }
    productCacheRef.current.set(p.id, p);
    for (const key of [p.sku, p.barcode, p.quickCode]) {
      const normalized = normProductLookup(key);
      if (normalized) productLookupCacheRef.current.set(normalized, p.id);
    }
  }, []);

  const rememberProducts = useCallback(
    (list: Product[]) => {
      for (const p of list) rememberProduct(p);
    },
    [rememberProduct],
  );

  const loadPosBehavior = useCallback(() => {
    if (!token) return;
    apiFetch<{ general?: { posBehavior?: unknown } }>("/api/settings", {
      token,
    })
      .then((s) => setPosBehavior(parsePosBehavior(s.general?.posBehavior)))
      .catch(() => setPosBehavior(DEFAULT_POS_BEHAVIOR));
  }, [token]);

  useEffect(() => {
    loadPosBehavior();
    window.addEventListener("pf-settings-saved", loadPosBehavior);
    return () => window.removeEventListener("pf-settings-saved", loadPosBehavior);
  }, [loadPosBehavior]);

  useEffect(() => {
    refreshCashSession();
  }, [refreshCashSession]);

  useEffect(() => {
    if (!token || isEditMode) return;
    const id = window.setTimeout(() => {
      apiFetch<Product[]>("/api/products?touch=1&forPos=1&limit=120", { token })
        .then(rememberProducts)
        .catch(() => {
          /* precarga opcional */
        });
    }, 250);
    return () => window.clearTimeout(id);
  }, [isEditMode, rememberProducts, token]);

  useEffect(() => {
    if (!token) return;
    if (isEditMode) return;
    saleDraftReadyRef.current = false;
    setLoadedInvoiceNumber(null);
    apiFetch<Customer[]>("/api/customers", { token }).then((list) => {
      setCustomerPickList(list);
      const def = defaultSaleCustomer(list);
      if (def) {
        setCustomerId(def.id);
        setCustomerName(def.name);
        setCustomerAddress(def.address ?? "");
        setCustomerPhone(def.phone ?? "");
        setCustomerTaxId(def.taxId ?? "");
      } else {
        setCustomerId("");
        setCustomerName("");
        setCustomerAddress("");
        setCustomerPhone("");
        setCustomerTaxId("");
      }
      if (saleDraftStorageKey) {
        try {
          const raw = sessionStorage.getItem(saleDraftStorageKey);
          const draft = raw ? (JSON.parse(raw) as SaleDraft) : null;
          // Otro cajero en la misma ventana: no hereda la venta ni el vendedor del turno anterior.
          if (draft && draft.userId === user?.id) {
            setCustomerId(draft.customerId);
            setCustomerName(draft.customerName);
            setCustomerAddress(draft.customerAddress);
            setCustomerPhone(draft.customerPhone);
            setCustomerTaxId(draft.customerTaxId);
            setPriceTier(draft.priceTier);
            priceTierRef.current = draft.priceTier;
            setTerms(draft.terms);
            setPaid(draft.paid);
            setNotes(draft.notes);
            setTaxExempt(Boolean(draft.taxExempt));
            setExemptOrderNumber(draft.exemptOrderNumber ?? "");
            setExemptConstancyNumber(draft.exemptConstancyNumber ?? "");
            setExemptSagNumber(draft.exemptSagNumber ?? "");
            setSellerName(draft.sellerName);
            if (draft.saleDateManual) {
              setDocumentSaleDate(new Date(draft.documentSaleDate));
              setSaleDateManual(true);
            }
            setLines(draft.lines);
            setSelectedLineIndex(draft.selectedLineIndex);
          }
        } catch {
          /* borrador inválido: se ignora */
        }
      }
      saleDraftReadyRef.current = true;
    });
  }, [token, isEditMode, saleDraftStorageKey, user?.id]);

  useEffect(() => {
    if (!token || !isEditMode || !editSaleId) return;
    setLoadingSale(true);
    setErr("");
    apiFetch<Sale>(`/api/sales/${editSaleId}`, { token })
      .then((sale) => {
        setLoadedInvoiceNumber(sale.invoiceNumber ?? null);
        setCustomerId(sale.customer?.id ?? "");
        if (sale.customer) {
          setCustomerName(sale.customer.name);
          setCustomerAddress(sale.customer.address ?? "");
          setCustomerPhone(sale.customer.phone ?? "");
          setCustomerTaxId(sale.customer.taxId ?? "");
        } else {
          setCustomerName("");
          setCustomerAddress("");
          setCustomerPhone("");
          setCustomerTaxId("");
        }
        setPriceTier(sale.priceTier ?? 1);
        setTerms(sale.terms || "CONTADO");
        setTaxExempt(Boolean(sale.taxExempt));
        setExemptOrderNumber(sale.exemptOrderNumber ?? "");
        setExemptConstancyNumber(sale.exemptConstancyNumber ?? "");
        setExemptSagNumber(sale.exemptSagNumber ?? "");
        setCheckoutReference(sale.paymentReference ?? "");
        setPaid(String(sale.paid ?? 0));
        setNotes(sale.notes ?? "");
        setSellerName(
          (sale.sellerName && String(sale.sellerName).trim()) ||
            user?.displayName?.trim() ||
            user?.username?.trim() ||
            "",
        );
        setDocumentSaleDate(new Date(sale.saleDate));
        setLines(
          sale.lines.map((l) => ({
            lineKey: newLineKey(),
            productId: l.product.id,
            product: l.product,
            qty: l.qty,
            unitPrice: l.unitPrice,
            discountPercent: l.discountPercent ?? 0,
          })),
        );
        setLoadingSale(false);
      })
      .catch((e) => {
        setErr(e instanceof Error ? e.message : "No se pudo cargar la venta");
        setLoadingSale(false);
      });
  }, [token, isEditMode, editSaleId, user?.displayName, user?.username]);

  useEffect(() => {
    if (!saleDraftStorageKey || !saleDraftReadyRef.current) return;
    const draft: SaleDraft = {
      userId: user?.id,
      customerId,
      customerName,
      customerAddress,
      customerPhone,
      customerTaxId,
      priceTier,
      terms,
      paid,
      notes,
      taxExempt,
      exemptOrderNumber,
      exemptConstancyNumber,
      exemptSagNumber,
      sellerName,
      documentSaleDate: documentSaleDate.toISOString(),
      saleDateManual,
      lines,
      selectedLineIndex,
    };
    try {
      sessionStorage.setItem(saleDraftStorageKey, JSON.stringify(draft));
    } catch {
      /* sin almacenamiento disponible */
    }
  }, [
    saleDraftStorageKey,
    user?.id,
    customerId,
    customerName,
    customerAddress,
    customerPhone,
    customerTaxId,
    priceTier,
    terms,
    paid,
    notes,
    sellerName,
    documentSaleDate,
    saleDateManual,
    lines,
    selectedLineIndex,
  ]);

  const addProductToSale = useCallback(
    (p: Product, opts?: { focusAfterAdd?: "qty" | "quickAdd" }) => {
      if (cashRequiredBlocked || cashRequiredLoading) {
        setErr("Abra una caja antes de agregar productos a una venta.");
        return;
      }
      if (!p.active || p.productType === "INSUMO") return;
      rememberProduct(p);

      const tier = priceTierRef.current;
      const focusAfterAdd = opts?.focusAfterAdd ?? "qty";
      let focusLineAfter: number | null = null;
      let lineErr = "";
      const queueFocus = (lineIndex: number) => {
        pendingLineScrollRef.current = lineIndex;
        if (focusAfterAdd === "quickAdd") {
          pendingQuickAddFocusRef.current = true;
          pendingLineFieldFocusRef.current = null;
          return;
        }
        pendingQuickAddFocusRef.current = false;
        pendingLineFieldFocusRef.current = { lineIndex, field: "qty" };
      };
      flushSync(() => {
        setLines((prev) => {
          const i = prev.findIndex((l) => l.productId === p.id);
          if (i >= 0) {
            focusLineAfter = i;
            queueFocus(i);
            const next = [...prev];
            let qty = next[i].qty + 1;
            if (!posBehavior.warnOutOfStock && tracksStock(p) && qty > p.stock) {
              lineErr =
                p.stock <= 0
                  ? `«${p.name}» no tiene existencia disponible.`
                  : `«${p.name}»: no puede vender más de ${p.stock} (existencia).`;
              qty = next[i].qty;
            }
            next[i] = {
              ...next[i],
              product: p,
              qty,
              unitPrice: resolveProductUnitPrice(p, qty, tier),
            };
            return next;
          }

          const idx = prev.length;
          focusLineAfter = idx;
          queueFocus(idx);
          const qty = defaultQtyForNewLine(p, { allowOutOfStock: posBehavior.warnOutOfStock });
          if (!posBehavior.warnOutOfStock && tracksStock(p) && qty <= 0) {
            lineErr = `«${p.name}» no tiene existencia disponible.`;
          }
          return [
            ...prev,
            {
              lineKey: newLineKey(),
              productId: p.id,
              product: p,
              qty,
              unitPrice: resolveProductUnitPrice(p, qty, tier),
              discountPercent: 0,
            },
          ];
        });
        if (focusLineAfter !== null) {
          setSelectedLineIndex(focusLineAfter);
        }
      });
      setErr(lineErr);
    },
    [cashRequiredBlocked, cashRequiredLoading, posBehavior.warnOutOfStock, rememberProduct],
  );

  const addProductById = useCallback(
    async (productId: string) => {
      const cached = productCacheRef.current.get(productId);
      if (cached) {
        addProductToSale(cached);
        return;
      }
      if (!token) return;
      try {
        const p = await apiFetch<Product>(`/api/products/${productId}`, {
          token,
        });
        addProductToSale(p);
      } catch {
        /* ignorar */
      }
    },
    [addProductToSale, token],
  );

  const openProductSearchModal = useCallback(
    (opts?: { initialQuery?: string }) => {
      if (opts?.initialQuery !== undefined)
        setProductSearchQ(opts.initialQuery);
      setProductSearchOpen(true);
    },
    [],
  );

  /** Desde "Buscar cliente": cierra el buscador y abre el formulario nuevo con lo escrito. */
  function openNewCustomerFromSearch() {
    const prefill = customerPrefillFromSearch(customerSearchQ);
    setCustomerSearchOpen(false);
    setCustomerCatalogModal({ kind: "new", prefill: Object.keys(prefill).length ? prefill : undefined });
  }

  /** Desde "Buscar producto": igual, con lo escrito como código o nombre. */
  function openNewProductFromSearch() {
    const prefill = productPrefillFromSearch(productSearchQ);
    setProductSearchOpen(false);
    setCatalogModal({ kind: "new", prefill: Object.keys(prefill).length ? prefill : undefined });
  }

  const refreshLinesWithProduct = useCallback((p: Product) => {
    rememberProduct(p);
    const tier = priceTierRef.current;
    setLines((prev) =>
      prev.map((l) =>
        l.productId === p.id
          ? {
              ...l,
              product: p,
              unitPrice: resolveProductUnitPrice(p, l.qty, tier),
            }
          : l,
      ),
    );
  }, [rememberProduct]);

  const lastProductTapRef = useRef<{ index: number; at: number } | null>(null);

  const openProductEditorFromLine = useCallback(
    (lineIndex: number) => {
      if (!canEditProducts) {
        setErr("No tiene permiso para editar productos.");
        return;
      }
      const line = lines[lineIndex];
      if (!line) return;
      setSelectedLineIndex(lineIndex);
      setCatalogModal({ kind: "edit", productId: line.productId });
    },
    [canEditProducts, lines],
  );

  const handleProductHeaderTap = useCallback(
    (lineIndex: number) => {
      setSelectedLineIndex(lineIndex);
      const now = Date.now();
      const prev = lastProductTapRef.current;
      if (prev && prev.index === lineIndex && now - prev.at < 360) {
        lastProductTapRef.current = null;
        openProductEditorFromLine(lineIndex);
        return;
      }
      lastProductTapRef.current = { index: lineIndex, at: now };
    },
    [openProductEditorFromLine],
  );

  const changePriceTier = useCallback((tier: number) => {
    const current = priceTierRef.current;
    if (current === tier) return;
    priceTierRef.current = tier;
    setPriceTier(tier);
    setLines((prev) => prev.map((line) => {
      const oldPrice = resolveProductUnitPrice(line.product, line.qty, current);
      if (line.unitPrice !== oldPrice) return line;
      return { ...line, unitPrice: resolveProductUnitPrice(line.product, line.qty, tier) };
    }));
  }, []);

  const applyCustomer = useCallback((c: Customer) => {
    setCustomerId(c.id);
    setCustomerName(c.name);
    setCustomerSearchQ(c.name);
    setCustomerSuggestionsOpen(false);
    setCustomerAddress(c.address ?? "");
    setCustomerPhone(c.phone ?? "");
    setCustomerTaxId(c.taxId ?? "");
    const dt = c.defaultPriceTier;
    if (dt != null && dt >= 1 && dt <= 4) {
      changePriceTier(Math.trunc(dt));
    }
    if (c.defaultTerms && posBehavior.allowedSaleTerms.includes(c.defaultTerms)) {
      const customerTerms = c.defaultTerms;
      // Si el cajero ya eligió crédito, un cliente «de contado» no lo devuelve a efectivo:
      // la venta se cobraría como pagada sin que nadie lo note.
      setTerms((current) =>
        isCreditSaleTerm(current) && !isCreditSaleTerm(customerTerms) ? current : customerTerms,
      );
    }
    if (c.taxExempt) {
      setTaxExempt(true);
    } else {
      setTaxExempt(false);
      setExemptOrderNumber("");
      setExemptConstancyNumber("");
      setExemptSagNumber("");
    }
  }, [changePriceTier, posBehavior.allowedSaleTerms]);

  useEffect(() => {
    if (!customerSearchOpen || !token) return;
    setCustomerSearchQ("");
    apiFetch<Customer[]>("/api/customers", { token })
      .then(setCustomerPickList)
      .catch(() => setCustomerPickList([]));
  }, [customerSearchOpen, token]);

  useEffect(() => {
    if (!token || customerPickList.length > 0) return;
    apiFetch<Customer[]>("/api/customers", { token })
      .then(setCustomerPickList)
      .catch(() => setCustomerPickList([]));
  }, [customerPickList.length, token]);

  useEffect(() => {
    if (!token || customerPickList.length > 0) return;
    apiFetch<Customer[]>("/api/customers", { token })
      .then(setCustomerPickList)
      .catch(() => setCustomerPickList([]));
  }, [customerPickList.length, token]);

  useEffect(() => {
    if (!productSearchOpen || !token) return;
    apiFetch<Supplier[]>("/api/suppliers", { token })
      .then(setProductSuppliers)
      .catch(() => setProductSuppliers([]));
  }, [productSearchOpen, token]);

  useEffect(() => {
    if (!productSearchOpen || !token) return;
    const t = window.setTimeout(async () => {
      setProductSearchErr("");
      setProductSearchLoading(true);
      try {
        const params = new URLSearchParams();
        if (productSearchQ.trim()) params.set("q", productSearchQ.trim());
        params.set("touch", "1");
        params.set("forPos", "1");
        params.set("limit", "250");
        if (productInStockOnly) params.set("stock", "with");
        if (productSupplierId.trim())
          params.set("supplierId", productSupplierId.trim());
        const data = await apiFetch<Product[]>(
          `/api/products?${params.toString()}`,
          { token },
        );
        rememberProducts(data);
        setProductSearchRows(
          data.filter((p) => p.active && p.productType !== "INSUMO"),
        );
      } catch (e) {
        setProductSearchErr(
          e instanceof Error ? e.message : "Error al cargar productos",
        );
        setProductSearchRows([]);
      } finally {
        setProductSearchLoading(false);
      }
    }, 220);
    return () => window.clearTimeout(t);
  }, [
    productSearchOpen,
    token,
    productSearchQ,
    productSupplierId,
    productInStockOnly,
    rememberProducts,
  ]);

  const filteredPickCustomers = useMemo(() => {
    const q = customerSearchQ.trim().toLowerCase();
    if (!q) return customerPickList;
    return customerPickList.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (c.code && c.code.toLowerCase().includes(q)) ||
        (c.taxId && c.taxId.toLowerCase().includes(q)) ||
        (c.phone && c.phone.toLowerCase().includes(q)),
    );
  }, [customerPickList, customerSearchQ]);

  const customerCreateInitialValues = useMemo(
    () => customerId ? undefined : ({
      name: customerName.trim(),
      address: customerAddress.trim(),
      phone: customerPhone.trim(),
      taxId: customerTaxId.trim(),
    }),
    [customerAddress, customerId, customerName, customerPhone, customerTaxId],
  );

  const customerSearchHasQuery = customerSearchQ.trim().length >= 2;
  const customerHasExactMatch = filteredPickCustomers.some(
    (c) => c.name.trim().toLowerCase() === customerSearchQ.trim().toLowerCase(),
  );

  useEffect(() => {
    if (!customerSearchOpen) return;
    setCustomerPickHighlight(0);
    const t = window.setTimeout(() => {
      customerSearchInputRef.current?.focus({ preventScroll: true });
      customerSearchInputRef.current?.select();
    }, 50);
    return () => window.clearTimeout(t);
  }, [customerSearchOpen, customerSearchQ]);

  useLayoutEffect(() => {
    if (!customerSearchOpen) return;
    setCustomerPickHighlight((h) => {
      const n = filteredPickCustomers.length;
      if (n === 0) return 0;
      return Math.min(Math.max(h, 0), n - 1);
    });
  }, [customerSearchOpen, filteredPickCustomers.length]);

  useLayoutEffect(() => {
    if (!customerSearchOpen || filteredPickCustomers.length === 0) return;
    document
      .querySelector<HTMLElement>(
        `[data-customer-pick-index="${customerPickHighlight}"]`,
      )
      ?.scrollIntoView({ block: "nearest" });
  }, [customerPickHighlight, filteredPickCustomers, customerSearchOpen]);

  useEffect(() => {
    if (!productSearchOpen) return;
    const t = window.setTimeout(() => {
      productSearchInputRef.current?.focus({ preventScroll: true });
    }, 50);
    return () => window.clearTimeout(t);
  }, [productSearchOpen]);

  useEffect(() => {
    if (!productSearchOpen) return;
    setProductSearchHighlight(0);
  }, [
    productSearchOpen,
    productSearchQ,
    productSupplierId,
    productInStockOnly,
  ]);

  useLayoutEffect(() => {
    if (!productSearchOpen) return;
    setProductSearchHighlight((h) => {
      const n = productSearchRows.length;
      if (n === 0) return 0;
      return Math.min(Math.max(h, 0), n - 1);
    });
  }, [productSearchOpen, productSearchRows.length]);

  useLayoutEffect(() => {
    if (
      !productSearchOpen ||
      productSearchLoading ||
      productSearchRows.length === 0
    )
      return;
    document
      .querySelector<HTMLElement>(
        `[data-product-search-row="${productSearchHighlight}"]`,
      )
      ?.scrollIntoView({ block: "nearest" });
  }, [
    productSearchHighlight,
    productSearchRows,
    productSearchOpen,
    productSearchLoading,
  ]);

  useEffect(() => {
    if (!pickLineForEditOpen) return;
    setPickLineHighlight(0);
    const id = window.setTimeout(() => pickLinePanelRef.current?.focus(), 0);
    return () => clearTimeout(id);
  }, [pickLineForEditOpen]);

  useLayoutEffect(() => {
    if (!pickLineForEditOpen) return;
    setPickLineHighlight((h) => {
      const n = lines.length;
      if (n === 0) return 0;
      return Math.min(Math.max(h, 0), n - 1);
    });
  }, [pickLineForEditOpen, lines.length]);

  useLayoutEffect(() => {
    if (!pickLineForEditOpen || lines.length === 0) return;
    document
      .querySelector<HTMLElement>(
        `[data-pick-line-index="${pickLineHighlight}"]`,
      )
      ?.scrollIntoView({ block: "nearest" });
  }, [pickLineHighlight, lines, pickLineForEditOpen]);

  /** F9: no duplica producto; solo lleva el foco al campo código/barras para añadir otra línea. */
  const insertRowAfterSelection = useCallback(() => {
    setQuickAddErr("");
    queueMicrotask(() => {
      const el = getQuickAddInput();
      if (!el) return;
      el.focus({ preventScroll: true });
      el.select();
    });
  }, []);

  const deleteSelectedOrLastRow = useCallback(() => {
    if (lines.length === 0) return;
    const delIdx =
      selectedLineIndex !== null &&
      selectedLineIndex >= 0 &&
      selectedLineIndex < lines.length
        ? selectedLineIndex
        : lines.length - 1;
    const next = lines.filter((_, j) => j !== delIdx);
    const wasSel =
      selectedLineIndex !== null &&
      selectedLineIndex >= 0 &&
      selectedLineIndex < lines.length
        ? selectedLineIndex
        : lines.length - 1;
    let newSel: number | null;
    if (next.length === 0) newSel = null;
    else if (delIdx < wasSel) newSel = wasSel - 1;
    else if (delIdx === wasSel) newSel = Math.min(wasSel, next.length - 1);
    else newSel = wasSel;
    setLines(next);
    setSelectedLineIndex(newSel);
  }, [lines, selectedLineIndex]);

  const focusSaleLineField = useCallback(
    (lineIndex: number, field: SaleLineField): boolean => {
      const el = Array.from(
        document.querySelectorAll<HTMLInputElement>(
          `[data-sale-form-line="${lineIndex}"][data-sale-form-field="${field}"]`,
        ),
      ).find((candidate) => candidate.offsetParent !== null);
      if (!el) return false;
      el.focus();
      el.select();
      return true;
    },
    [],
  );

  const focusHeaderArrowTarget = useCallback((dest: SaleHeaderArrowDest) => {
    if (dest === "quickAdd") {
      queueMicrotask(() => getQuickAddInput()?.focus());
      return;
    }
    switch (dest) {
      case "invoice":
        saleInvoiceRef.current?.focus();
        break;
      case "terms":
        saleTermsRef.current?.focus();
        break;
      case "fecha":
        saleFechaRef.current?.focus();
        break;
      case "customer":
        saleCustomerRef.current?.focus();
        break;
      case "address":
        saleAddressRef.current?.focus();
        break;
      case "phone":
        salePhoneRef.current?.focus();
        break;
      case "taxId":
        saleTaxIdRef.current?.focus();
        break;
      case "notes":
        saleNotesRef.current?.focus();
        break;
      case "priceTier":
        salePriceTierRef.current?.focus();
        break;
      default:
        break;
    }
  }, []);

  const tryHeaderArrowNav = useCallback(
    (e: ReactKeyboardEvent, from: SaleHeaderArrowField): boolean => {
      if (e.nativeEvent.isComposing) return false;
      if (e.ctrlKey || e.metaKey || e.altKey) return false;
      const dir = arrowKeyToDir(e.key);
      if (!dir) return false;

      const tgt = e.currentTarget;
      if (tgt instanceof HTMLInputElement) {
        if (tgt.readOnly) {
          /* siempre navegar */
        } else if (tgt.type === "number") {
          /* abono: flechas solo cambian de campo */
        } else if (
          !HEADER_ARROW_ALWAYS_LEAVE_FIELD.has(from) &&
          !shouldMoveFromTextInput(tgt, dir)
        ) {
          return false;
        }
      }

      const next = headerArrowNeighbor(from, dir);
      if (!next) return false;
      e.preventDefault();
      focusHeaderArrowTarget(next);
      return true;
    },
    [terms, focusHeaderArrowTarget],
  );

  const handleSaleHeaderInputKeyDown = useCallback(
    (
      e: ReactKeyboardEvent<HTMLInputElement>,
      field: "customer" | "address" | "phone" | "taxId" | "notes",
    ) => {
      if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const next: Record<typeof field, () => void> = {
        customer: () => saleAddressRef.current?.focus(),
        address: () => salePhoneRef.current?.focus(),
        phone: () => saleTaxIdRef.current?.focus(),
        taxId: () => saleNotesRef.current?.focus(),
        notes: () => salePriceTierRef.current?.focus(),
      };
      const prev: Record<typeof field, () => void> = {
        customer: () => saleTermsRef.current?.focus(),
        address: () => saleCustomerRef.current?.focus(),
        phone: () => saleAddressRef.current?.focus(),
        taxId: () => salePhoneRef.current?.focus(),
        notes: () => saleTaxIdRef.current?.focus(),
      };
      if (e.shiftKey) {
        e.preventDefault();
        prev[field]();
      } else {
        e.preventDefault();
        next[field]();
      }
    },
    [],
  );

  const handleSaleLineInputKeyDown = useCallback(
    (
      e: ReactKeyboardEvent<HTMLInputElement>,
      lineIndex: number,
      field: SaleLineField,
    ) => {
      const n = lines.length;
      if (e.nativeEvent.isComposing) return;

      if (e.key === "ArrowDown" && e.altKey) {
        e.preventDefault();
        if (lineIndex < n - 1) focusSaleLineField(lineIndex + 1, field);
        else queueMicrotask(() => getQuickAddInput()?.focus());
        return;
      }
      if (e.key === "ArrowUp" && e.altKey) {
        e.preventDefault();
        if (lineIndex > 0) focusSaleLineField(lineIndex - 1, field);
        else salePriceTierRef.current?.focus();
        return;
      }

      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (e.key !== "Enter") return;

      const fi = SALE_LINE_FIELDS.indexOf(field);
      if (fi < 0) return;

      if (e.shiftKey) {
        e.preventDefault();
        e.stopPropagation();
        for (let prev = fi - 1; prev >= 0; prev--) {
          if (focusSaleLineField(lineIndex, SALE_LINE_FIELDS[prev])) return;
        }
        if (lineIndex > 0) {
          for (let prev = SALE_LINE_FIELDS.length - 1; prev >= 0; prev--) {
            if (focusSaleLineField(lineIndex - 1, SALE_LINE_FIELDS[prev])) return;
          }
        }
        salePriceTierRef.current?.focus();
        return;
      }

      e.preventDefault();
      e.stopPropagation();
      /* Precio y descuento no se pintan sin permiso de precios: saltar al siguiente campo que exista. */
      for (let next = fi + 1; next < SALE_LINE_FIELDS.length; next++) {
        if (focusSaleLineField(lineIndex, SALE_LINE_FIELDS[next])) return;
      }
      /* Tras el último campo de la fila ir siempre al código nuevo (no recorrer fila por fila). */
      queueMicrotask(() => getQuickAddInput()?.focus());
    },
    [lines.length, terms, focusSaleLineField],
  );

  const handleSalePriceTierKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLSelectElement>) => {
      if (tryHeaderArrowNav(e, "priceTier")) return;
      if (e.nativeEvent.isComposing) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key !== "Enter") return;
      e.preventDefault();
      if (e.shiftKey) {
        saleNotesRef.current?.focus();
        return;
      }
      if (lines.length > 0) focusSaleLineField(0, "qty");
      else getQuickAddInput()?.focus();
    },
    [tryHeaderArrowNav, terms, lines.length, focusSaleLineField],
  );

  const startEditCustomerFlow = useCallback(() => {
    if (!customerId.trim()) {
      setErr("Elija un cliente con F2 o cree uno con F6 antes de editar.");
      return;
    }
    setErr("");
    setCustomerCatalogModal({ kind: "edit" });
  }, [customerId]);

  const submitQuickAddByCode = useCallback(async () => {
    const raw = quickAddCode.trim();
    setQuickAddErr("");
    if (!raw || !token) return;
    if (quickAddBusyRef.current) return;
    quickAddBusyRef.current = true;
    setQuickAddBusy(true);
    let focusLineAfter: number | null = null;
    let openedCatalog = false;
    try {
      const key = raw.toLowerCase();
      const cachedId = productLookupCacheRef.current.get(key);
      const cached = cachedId ? productCacheRef.current.get(cachedId) : undefined;
      if (cached && cached.active && cached.productType !== "INSUMO") {
        if (!posBehavior.barcodeAddsLineDirectly) {
          openedCatalog = true;
          setQuickAddCode("");
          setQuickAddErr("");
          quickAddBusyRef.current = false;
          setQuickAddBusy(false);
          setProductSearchQ(raw);
          setProductSearchOpen(true);
          return;
        }
        addProductToSale(cached, { focusAfterAdd: posBehavior.barcodeFocusAfterAdd });
        focusLineAfter = 0;
        setQuickAddCode("");
        return;
      }
      const exactList = await apiFetch<Product[]>(
        `/api/products?code=${encodeURIComponent(raw)}&forPos=1&limit=10`,
        { token },
      );
      rememberProducts(exactList);
      let exact = exactList.find(
        (p) =>
          normProductLookup(p.sku) === key ||
          normProductLookup(p.barcode) === key ||
          normProductLookup(p.quickCode) === key,
      );
      if (!exact) {
        const hasLetter = /[a-zA-ZáéíóúñÁÉÍÓÚÑ]/.test(raw);
        if (hasLetter) {
          const list = await apiFetch<Product[]>(
            `/api/products?q=${encodeURIComponent(raw)}&touch=1&forPos=1&limit=120`,
            { token },
          );
          rememberProducts(list);
          exact = list.find(
            (p) =>
              normProductLookup(p.sku) === key ||
              normProductLookup(p.barcode) === key ||
              normProductLookup(p.quickCode) === key,
          );
          if (!exact && list.length > 0) {
            openedCatalog = true;
            setQuickAddCode("");
            setQuickAddErr("");
            quickAddBusyRef.current = false;
            setQuickAddBusy(false);
            setProductSearchQ(raw);
            setProductSearchOpen(true);
            return;
          }
        }
      }
      if (!exact || !exact.active || exact.productType === "INSUMO") {
        setQuickAddErr(`No encontramos ningún producto con «${raw}».`);
        return;
      }
      if (!posBehavior.barcodeAddsLineDirectly) {
        openedCatalog = true;
        setQuickAddCode("");
        setQuickAddErr("");
        quickAddBusyRef.current = false;
        setQuickAddBusy(false);
        setProductSearchQ(raw);
        setProductSearchOpen(true);
        return;
      }
      rememberProduct(exact);
      addProductToSale(exact, { focusAfterAdd: posBehavior.barcodeFocusAfterAdd });
      focusLineAfter = 0;
      setQuickAddCode("");
    } catch {
      setQuickAddErr("No se pudo buscar el producto.");
    } finally {
      /* Si la línea se agregó bien, el campo código sigue «ocupado» hasta useLayoutEffect. */
      if (focusLineAfter === null) {
        quickAddBusyRef.current = false;
        setQuickAddBusy(false);
        if (!openedCatalog) {
          window.setTimeout(() => {
            const el = getQuickAddInput();
            if (!el || el.disabled) return;
            el.focus({ preventScroll: true });
            el.select();
          }, 0);
        }
      }
    }
  }, [
    addProductToSale,
    rememberProduct,
    rememberProducts,
    token,
    quickAddCode,
    posBehavior.barcodeAddsLineDirectly,
    posBehavior.barcodeFocusAfterAdd,
  ]);

  useEffect(() => {
    function onMessage(e: MessageEvent) {
      if (e.origin !== window.location.origin) return;
      if (
        e.data?.type === PF_PRODUCT_PICK_TYPE &&
        typeof e.data?.productId === "string"
      ) {
        void addProductById(e.data.productId);
      }
    }
    window.addEventListener("message", onMessage);
    let bc: BroadcastChannel | undefined;
    try {
      bc = new BroadcastChannel(PF_PRODUCT_PICK_CHANNEL);
      bc.onmessage = (ev: MessageEvent) => {
        const id = ev.data?.productId;
        if (typeof id === "string") void addProductById(id);
      };
    } catch {
      /* */
    }
    return () => {
      window.removeEventListener("message", onMessage);
      bc?.close();
    };
  }, [addProductById]);

  /**
   * Única regla para cambiar la cantidad de una línea (campo, − y +): tope de existencia,
   * enteros si no es granel y precio por volumen según la nueva cantidad.
   */
  function changeLineQty(i: number, l: Line, raw: number) {
    let qty = Number.isFinite(raw) ? Math.max(0, raw) : l.qty;
    if (!posBehavior.warnOutOfStock && tracksStock(l.product)) {
      const cap = l.product.stock;
      if (!l.product.esGranel) qty = Math.round(qty);
      if (qty > cap) {
        setErr(`«${l.product.name}»: no puede vender más de ${cap} (existencia). Aumente el stock en Productos antes de continuar.`);
        qty = cap;
      }
      if (qty > 0) {
        const floor = l.product.esGranel ? 0.0001 : 1;
        if (qty < floor) qty = Math.min(floor, cap);
      }
    } else if (qty > 0 && qty < 0.0001) {
      qty = 0.0001;
    }
    updateLine(i, { qty, unitPrice: resolveProductUnitPrice(l.product, qty, priceTier) });
  }

  /** − / + junto a la cantidad. tabIndex −1: no rompen el recorrido con Enter (código → cantidad → precio). */
  function qtyStepButton(i: number, l: Line, delta: 1 | -1) {
    const disabled = delta < 0 && l.qty <= 1;
    return (
      <button
        type="button"
        tabIndex={-1}
        aria-label={delta > 0 ? `Sumar uno a ${l.product.name}` : `Restar uno a ${l.product.name}`}
        disabled={disabled}
        onClick={(e) => {
          e.stopPropagation();
          setSelectedLineIndex(i);
          changeLineQty(i, l, delta > 0 ? l.qty + 1 : Math.max(1, l.qty - 1));
        }}
        onDoubleClick={(e) => e.stopPropagation()}
        className="inline-flex h-9 w-8 shrink-0 items-center justify-center rounded-lg border border-pf-border bg-pf-surface-soft text-base font-bold text-pf-text-secondary transition hover:border-pf-primary/50 hover:bg-pf-surface hover:text-pf-text disabled:cursor-not-allowed disabled:opacity-40 sm:h-10 sm:w-9"
      >
        {delta > 0 ? "+" : "−"}
      </button>
    );
  }

  function updateLine(i: number, patch: Partial<Line>) {
    setLines((prev) => {
      const next = [...prev];
      next[i] = { ...next[i], ...patch };
      return next;
    });
  }

  function removeLine(i: number) {
    const next = lines.filter((_, j) => j !== i);
    const wasSel =
      selectedLineIndex !== null &&
      selectedLineIndex >= 0 &&
      selectedLineIndex < lines.length
        ? selectedLineIndex
        : lines.length - 1;
    let newSel: number | null;
    if (next.length === 0) newSel = null;
    else if (i < wasSel) newSel = wasSel - 1;
    else if (i === wasSel) newSel = Math.min(wasSel, next.length - 1);
    else newSel = wasSel;
    setLines(next);
    setSelectedLineIndex(newSel);
  }

  const clearLines = useCallback(() => {
    setLines([]);
    setSelectedLineIndex(null);
    setErr("");
    setQuickAddCode("");
    setQuickAddErr("");
  }, []);
  /** Vaciar (botón o F11) pide confirmación si hay productos: evita perder la venta por un toque. */
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const requestClearLines = useCallback(() => {
    if (lines.length === 0) return;
    setConfirmClearOpen(true);
  }, [lines.length]);

  const totals = useMemo(() => {
    let exento = 0;
    let exonerado = 0;
    let gravado = 0;
    let tax = 0;
    for (const l of lines) {
      const gross = computeLineTotal(l);
      const split = splitTaxIncluded(gross, l.product.taxPercent);
      if (taxExempt) {
        exonerado += roundMoney2(split.net);
      } else if (l.product.taxPercent > 0) {
        gravado += split.net;
        tax += split.tax;
      } else {
        exento += gross;
      }
    }
    const subtotal = exento + exonerado + gravado;
    const rawTotal = subtotal + tax;
    if (!posBehavior.roundTotals)
      return { exento, exonerado, gravado, subtotal, tax, total: rawTotal };
    return {
      exento: roundMoney2(exento),
      exonerado: roundMoney2(exonerado),
      gravado: roundMoney2(gravado),
      subtotal: roundMoney2(subtotal),
      tax: roundMoney2(tax),
      total: roundMoney2(rawTotal),
    };
  }, [lines, posBehavior.roundTotals, taxExempt]);

  const canSubmitSaleLines = useMemo(
    () => lines.length > 0 && lines.every((l) => saleLineQtyError(l, posBehavior) === null),
    [lines, posBehavior],
  );

  const stockIssueCount = useMemo(
    () =>
      lines.filter((l) => tracksStock(l.product) && l.qty > l.product.stock)
        .length,
    [lines],
  );

  const validateInitialPayment = useCallback((raw = paid): number | null => {
    const amount = parseOptionalAmount(raw);
    if (!Number.isFinite(amount) || amount < 0) {
      setErr("El abono inicial debe ser un monto válido.");
      return null;
    }
    if (amount > totals.total) {
      setErr(
        `El abono inicial (${formatMoney(sym, amount)}) no puede ser mayor que el total de la factura (${formatMoney(sym, totals.total)}).`,
      );
      return null;
    }
    if (posBehavior.creditRequiresInitialPayment && amount <= 0) {
      setErr("Esta empresa exige un abono inicial para las ventas a plazo.");
      return null;
    }
    return amount;
  }, [paid, sym, totals.total]);

  const saveSale = useCallback(
    async (opts?: SaveSaleOptions, adminPassword?: string) => {
      if (!token || !user || !organization || lines.length === 0) return;
      if (cashRequiredBlocked || cashRequiredLoading) {
        setErr("Abra una caja antes de cobrar o guardar esta venta.");
        return;
      }
      const saleTerms = opts?.termsOverride ?? terms;
      setErr("");
      if (!posBehavior.allowedSaleTerms.includes(saleTerms)) {
        setErr("Este tipo de venta no está permitido en configuración.");
        return;
      }
      const qtyErrorDetail = saleLineQtyErrorDetail(lines, posBehavior);
      if (qtyErrorDetail) {
        setErr(`Revise las cantidades antes de guardar: ${qtyErrorDetail}`);
        return;
      }
      if (isCreditSaleTerm(saleTerms) && !customerId.trim()) {
        setErr("Las ventas a crédito requieren un cliente registrado.");
        return;
      }
      if (posBehavior.requireSeller && !sellerName.trim()) {
        setErr("Elija el vendedor que atendió la venta.");
        return;
      }
      if (saleTerms === "TRANSFERENCIA" && !isEditMode && !opts?.paymentReference?.trim()) {
        setErr("Escriba el número de la transferencia.");
        return;
      }
      if (taxExempt && !exemptOrderNumber.trim() && !exemptConstancyNumber.trim()) {
        setErr("En una venta exonerada indique al menos el N° de Orden de Compra Exenta o Constancia de Registro Exonerado.");
        return;
      }
      const initialPayment = isCreditSaleTerm(saleTerms)
        ? opts?.paidOverride ?? validateInitialPayment()
        : 0;
      if (initialPayment === null) return;
      if (isEditMode && posBehavior.requireAdminPasswordForSaleChanges && !adminPassword) {
        setAuthorizedEdit(opts ?? {});
        return;
      }
      setBusy(true);
      try {
        // Nunca se pisa "Consumidor final": si el comprador escribió sus datos se crea su propio cliente.
        let saleCustomerId: string | null = customerId.trim() || null;
        const customerPlan = planSaleCustomer(
          {
            customerId: customerId.trim(),
            name: customerName,
            taxId: customerTaxId,
            phone: customerPhone,
            address: customerAddress,
          },
          customerPickList,
        );
        try {
          if (customerPlan.kind === "use") {
            saleCustomerId = customerPlan.customerId;
          } else if (customerPlan.kind === "patch") {
            await apiFetch(`/api/customers/${customerPlan.customerId}`, {
              method: "PATCH",
              body: JSON.stringify(customerPlan.data),
              token,
            });
            saleCustomerId = customerPlan.customerId;
          } else {
            const created = await apiFetch<Customer>("/api/customers", {
              method: "POST",
              body: JSON.stringify(customerPlan.data),
              token,
            });
            saleCustomerId = created.id;
            setCustomerPickList((prev) => [...prev, created]);
            setCustomerId(created.id);
          }
        } catch (e) {
          if (!isOfflineError(e)) throw e; // sin red: la venta sigue; el cambio de cliente se omite
        }
        const body = {
          customerId: saleCustomerId,
          terms: saleTerms,
          priceTier,
          notes: notes.trim() || undefined,
          sellerName: sellerName.trim() || undefined,
          // Edición: clave para cambiar la factura. Venta nueva: clave que autorizó el precio especial.
          ...((adminPassword ?? (isEditMode ? null : priceAuth)) ? { adminPassword: adminPassword ?? priceAuth ?? undefined } : {}),
          cashSessionId: cashSessionId || undefined,
          paid: isCreditSaleTerm(saleTerms) ? initialPayment : undefined,
          paymentReference: saleTerms === "TRANSFERENCIA" ? opts?.paymentReference?.trim() || undefined : undefined,
          amountTendered: opts?.amountTendered,
          taxExempt,
          exemptOrderNumber: taxExempt ? exemptOrderNumber.trim() || null : null,
          exemptConstancyNumber: taxExempt ? exemptConstancyNumber.trim() || null : null,
          exemptSagNumber: taxExempt ? exemptSagNumber.trim() || null : null,
          saleDate: (isEditMode || saleDateManual ? documentSaleDate : new Date()).toISOString(),
          lines: lines
            .map((l) => ({
              productId: l.productId,
              qty: l.qty,
              ...(canOverridePrice
                ? {
                    unitPrice: l.unitPrice,
                    discountPercent: l.discountPercent,
                  }
                : {}),
            })),
        };
        let sale: Sale = { id: "" } as Sale;
        let offline = false;
        if (isEditMode) {
          sale = await apiFetch<Sale>(`/api/sales/${editSaleId}`, {
            method: "PATCH",
            body: JSON.stringify(body),
            token,
          });
        } else {
          const res = await submitSale<Sale>(body, { token, userId: user.id, organizationId: organization.id });
          offline = res.offline;
          if (!res.offline) sale = res.sale;
        }

        if (isEditMode) {
          setAuthorizedEdit(null);
          setEditPassword("");
          if (opts?.destination === "comprobante") {
            showToast("Factura actualizada correctamente", "success");
            navigate(`/ventas/${sale.id}/comprobante`);
          } else {
            if (opts?.autoPrintTicket) {
              printSaleTicketInHiddenFrame(sale.id);
              showToast("Factura actualizada. Aparecerá el cuadro de impresión.", "print");
            } else {
              showToast("Factura actualizada correctamente", "success");
            }
            navigate("/ventas");
          }
        } else if (offline) {
          showToast(
            "Sin conexión: venta guardada y se enviará al reconectar.",
            "success",
          );
        } else if (opts?.destination === "comprobante") {
          setLastSavedSale({
            id: sale.id,
            invoiceNumber: sale.invoiceNumber ?? sale.id.slice(0, 8),
            total: sale.total,
            cashReceived: opts?.cashReceived,
            cashChange: opts?.cashChange,
          });
          showToast("Factura guardada. Enviando formato carta a impresión…", "print");
          printSaleComprobanteInHiddenFrame(sale.id);
          window.setTimeout(() => getQuickAddInput()?.focus({ preventScroll: true }), 80);
        } else if (opts?.autoPrintTicket) {
          setLastSavedSale({
            id: sale.id,
            invoiceNumber: sale.invoiceNumber ?? sale.id.slice(0, 8),
            total: sale.total,
            cashReceived: opts?.cashReceived,
            cashChange: opts?.cashChange,
          });
          showToast(
            "Factura guardada. Aparecerá el cuadro de impresión (siga en esta pantalla).",
            "print",
          );
          printSaleTicketInHiddenFrame(sale.id);
          window.setTimeout(() => getQuickAddInput()?.focus({ preventScroll: true }), 80);
        } else if (!isCreditSaleTerm(saleTerms) && posBehavior.immediateSaleDocument === "comprobante") {
          showToast("Factura guardada correctamente", "success");
          navigate(`/ventas/${sale.id}/comprobante`);
        } else if (!isCreditSaleTerm(saleTerms) && posBehavior.immediateSaleDocument === "ticket") {
          showToast("Factura guardada correctamente", "success");
          navigate(`/ventas/${sale.id}/ticket${posBehavior.autoPrintImmediateSale ? "?print=1" : ""}`, {
            state:
              typeof opts?.cashReceived === "number"
                ? { cashReceived: opts.cashReceived, cashChange: opts.cashChange ?? 0 }
                : undefined,
          });
        } else {
          setLastSavedSale({
            id: sale.id,
            invoiceNumber: sale.invoiceNumber ?? sale.id.slice(0, 8),
            total: sale.total,
            cashReceived: opts?.cashReceived,
            cashChange: opts?.cashChange,
          });
          window.setTimeout(() => getQuickAddInput()?.focus({ preventScroll: true }), 60);
        }

        if (!isEditMode) {
          if (saleDraftStorageKey) {
            try {
              sessionStorage.removeItem(saleDraftStorageKey);
            } catch {
              /* sin almacenamiento disponible */
            }
            saleDraftReadyRef.current = false;
          }
          setLines([]);
          setSelectedLineIndex(null);
          setNotes("");
          setTaxExempt(false);
          setExemptOrderNumber("");
          setExemptConstancyNumber("");
          setExemptSagNumber("");
          // Vacío: el selector propone el último vendedor de esta PC (o lo pide, si es obligatorio).
          setSellerName("");
          setPriceAuth(null);
          setPaid("");
          setTerms(allowedSaleTermOptions[0]?.value ?? "CONTADO");
          setQuickAddCode("");
          setQuickAddErr("");
          setErr("");
          setLoadedInvoiceNumber(null);
          setDocumentSaleDate(new Date());
          setSaleDateManual(false);
          saleDraftReadyRef.current = true;

          const def = defaultSaleCustomer(customerPickList);
          setCustomerId(def?.id ?? "");
          setCustomerName(def?.name ?? "");
          setCustomerAddress(def?.address ?? "");
          setCustomerPhone(def?.phone ?? "");
          setCustomerTaxId(def?.taxId ?? "");
          setCustomerSuggestionsOpen(false);
        }
      } catch (e) {
        if (isEditMode) setEditPassword("");
        setErr(e instanceof Error ? e.message : "Error");
        if (!isEditMode && e instanceof ApiError && e.code === "CASH_SESSION_REQUIRED") {
          void refreshCashSession();
        }
      } finally {
        setBusy(false);
      }
    },
    [
      token,
      cashSessionId,
      refreshCashSession,
      cashRequiredBlocked,
      cashRequiredLoading,
      lines,
      customerId,
      customerName,
      customerAddress,
      customerPhone,
      customerTaxId,
      customerPickList,
      terms,
      priceTier,
      paid,
      notes,
      taxExempt,
      exemptOrderNumber,
      exemptConstancyNumber,
      exemptSagNumber,
      sellerName,
      documentSaleDate,
      saleDateManual,
      isEditMode,
      editSaleId,
      navigate,
      showToast,
      user,
      organization?.id,
      canOverridePrice,
      priceAuth,
      allowedSaleTermOptions,
      posBehavior,
      saleDraftStorageKey,
      validateInitialPayment,
    ],
  );

  const openCheckout = useCallback(
    (opts: {
      destination: "ticket" | "comprobante";
      autoPrintTicket?: boolean;
    }) => {
      if (!token || lines.length === 0) return;
      if (cashRequiredBlocked || cashRequiredLoading) {
        setErr("Abra una caja antes de cobrar esta venta.");
        return;
      }
      setErr("");
      const qtyErrorDetail = saleLineQtyErrorDetail(lines, posBehavior);
      if (qtyErrorDetail) {
        setErr(`Revise las cantidades antes de cobrar: ${qtyErrorDetail}`);
        return;
      }
      const isConsumidorFinal = /^consumidor\s+final$/i.test(customerName.trim());
      if (isCreditSaleTerm(terms) && (!customerId.trim() || isConsumidorFinal)) {
        setErr("Las ventas a crédito requieren un cliente registrado (elija o cree uno).");
        setCustomerSearchQ("");
        setCustomerSearchOpen(true);
        return;
      }
      if (taxExempt && !exemptOrderNumber.trim() && !exemptConstancyNumber.trim()) {
        setErr("En una venta exonerada indique al menos el N° de Orden de Compra Exenta o Constancia de Registro Exonerado.");
        return;
      }
      if (posBehavior.requireSeller && !sellerName.trim()) {
        setErr("Elija el vendedor que atendió la venta.");
        return;
      }
      // Al editar no se vuelve a cobrar, salvo la transferencia (hay que confirmar su número).
      if (isEditMode && !isCreditSaleTerm(terms) && terms !== "TRANSFERENCIA") {
        void saveSale(opts);
        return;
      }
      if (!isEditMode) setCheckoutReference("");
      setCheckoutOpts(opts);
      setCheckoutAmountReceived(
        isCreditSaleTerm(terms) ? paid.trim() : totals.total.toFixed(2),
      );
      setCheckoutOpen(true);
      setTimeout(() => {
        if (isNonCashImmediateSaleTerm(terms)) {
          (document.getElementById("checkout-confirm-btn") as HTMLButtonElement | null)?.focus();
        } else {
          checkoutAmountInputRef.current?.focus();
          checkoutAmountInputRef.current?.select();
        }
      }, 80);
    },
    [
      token,
      cashRequiredBlocked,
      cashRequiredLoading,
      lines,
      terms,
      customerId,
      posBehavior,
      sellerName,
      paid,
      isEditMode,
      taxExempt,
      exemptOrderNumber,
      exemptConstancyNumber,
      saveSale,
      totals.total,
    ],
  );

  const confirmCheckout = useCallback(() => {
    if (terms === "TRANSFERENCIA") {
      const reference = checkoutReference.trim();
      if (!reference) {
        setErr("Escriba el número de la transferencia.");
        return;
      }
      setCheckoutOpen(false);
      void saveSale({ ...checkoutOpts, paymentReference: reference });
      return;
    }
    const nonCash = isNonCashImmediateSaleTerm(terms);
    const received = nonCash ? totals.total : Number(checkoutAmountReceived);
    if (!Number.isFinite(received) || received < 0) {
      setErr("Ingrese una cantidad recibida válida.");
      return;
    }
    if (received < totals.total) {
      setErr(
        `Cantidad recibida insuficiente: faltan ${formatMoney(sym, totals.total - received)} para completar la factura.`,
      );
      return;
    }
    setCheckoutOpen(false);
    void saveSale({
      ...checkoutOpts,
      amountTendered: nonCash ? undefined : received,
      cashReceived: nonCash ? undefined : received,
      cashChange: nonCash ? undefined : Math.max(0, received - totals.total),
    });
  }, [checkoutAmountReceived, checkoutOpts, checkoutReference, saveSale, sym, terms, totals.total]);

  const confirmCreditCheckout = useCallback(() => {
    const amount = validateInitialPayment(checkoutAmountReceived);
    if (amount === null) return;
    if (amount === totals.total && totals.total > 0) {
      setCreditFullPaymentConfirmOpen(true);
      return;
    }
    setPaid(amount > 0 ? String(amount) : "");
    setCheckoutOpen(false);
    void saveSale({ ...checkoutOpts, paidOverride: amount });
  }, [checkoutAmountReceived, checkoutOpts, saveSale, totals.total, validateInitialPayment]);

  useEffect(() => {
    const raw = quickAddCode.trim();
    const hasLetter = /[a-zA-ZáéíóúñÁÉÍÓÚÑ]/.test(raw);
    if (!token || !hasLetter || raw.length < 2 || productSearchOpen || cashRequiredBlocked || cashRequiredLoading) {
      setInlineHits([]);
      setInlineHitIdx(0);
      return;
    }
    let cancelled = false;
    const t = window.setTimeout(() => {
      apiFetch<Product[]>(
        `/api/products?q=${encodeURIComponent(raw)}&touch=1&forPos=1&limit=8`,
        { token },
      )
        .then((rows) => {
          if (cancelled) return;
          const active = rows.filter((p) => p.active && p.productType !== "INSUMO").slice(0, 6);
          rememberProducts(active);
          setInlineHits(active);
          setInlineHitIdx(0);
        })
        .catch(() => {
          if (!cancelled) setInlineHits([]);
        });
    }, 150);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [quickAddCode, token, productSearchOpen, cashRequiredBlocked, cashRequiredLoading, rememberProducts]);

  useEffect(() => {
    if (!lastSavedSale) return;
    function onReprintKey(e: KeyboardEvent) {
      if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === "p" || e.key === "P")) {
        e.preventDefault();
        if (lastSavedSale) printSaleTicketInHiddenFrame(lastSavedSale.id);
      }
    }
    window.addEventListener("keydown", onReprintKey);
    return () => window.removeEventListener("keydown", onReprintKey);
  }, [lastSavedSale]);

  const didInitialScannerFocusRef = useRef(false);
  useEffect(() => {
    if (didInitialScannerFocusRef.current) return;
    if (loadingSale || cashRequiredBlocked || cashRequiredLoading || !token) return;
    didInitialScannerFocusRef.current = true;
    const t = window.setTimeout(() => {
      const el = getQuickAddInput();
      if (el && !el.disabled) el.focus({ preventScroll: true });
    }, 60);
    return () => window.clearTimeout(t);
  }, [loadingSale, cashRequiredBlocked, cashRequiredLoading, token]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const commandKey = e.ctrlKey || e.metaKey;
      const isSaleFunctionKey = /^F(?:2|3|4|5|6|8|9|10|11)$/.test(e.key);
      const isSaleCommand =
        (commandKey && (e.key.toLowerCase() === "k" || e.key === "Enter")) || isSaleFunctionKey;

      // Los F-keys no escriben dentro de un campo: deben seguir funcionando
      // mientras el cajero escanea o edita una línea. También bloqueamos la
      // acción nativa del navegador cuando el evento todavía es cancelable.
      if (isSaleCommand) e.preventDefault();
      if ((cashRequiredBlocked || cashRequiredLoading) && isSaleCommand) return;
      // Con una ventana abierta (cobro, clientes, confirmaciones…) los atajos de la venta no actúan:
      // F11 no puede vaciar la venta mientras se está cobrando.
      if (isSaleCommand && (checkoutOpen || document.querySelector('[role="dialog"][aria-modal]'))) return;

      // Atajos alternativos para Chrome/Edge, que pueden reservar F4/F5.
      if (commandKey && e.key.toLowerCase() === "k") {
        if (e.shiftKey) setCustomerSearchOpen(true);
        else openProductSearchModal();
        return;
      }
      if (commandKey && e.key === "Enter") {
        if (busy || loadingSale || lines.length === 0) return;
        // Crédito sin cliente: openCheckout explica el problema y abre el buscador de clientes.
        openCheckout({ destination: "ticket", autoPrintTicket: !e.shiftKey });
        return;
      }

      const t = e.target;
      if (
        !isSaleFunctionKey &&
        t instanceof HTMLElement &&
        t.closest("input, textarea, select, [contenteditable=true]")
      )
        return;
      if (e.key === "F2") {
        setCustomerSearchOpen(true);
        return;
      }
      if (e.key === "F3") {
        if (canEditProducts) setCatalogModal({ kind: "new" });
        return;
      }
      if (e.key === "F4") {
        openProductSearchModal();
        return;
      }
      if (e.key === "F6") {
        setCustomerCatalogModal({ kind: "new" });
        return;
      }
      if (e.key === "F9") {
        insertRowAfterSelection();
        return;
      }
      if (e.key === "F10") {
        deleteSelectedOrLastRow();
        return;
      }
      if (e.key === "F11") {
        requestClearLines();
        return;
      }
      if (e.key !== "F5" && e.key !== "F8") return;
      if (busy || loadingSale || lines.length === 0) return;
      // Crédito sin cliente: openCheckout explica el problema y abre el buscador de clientes.
      if (e.key === "F8")
        openCheckout({ destination: "ticket", autoPrintTicket: true });
      else openCheckout({ destination: "ticket" });
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    canEditProducts,
    busy,
    cashRequiredBlocked,
    cashRequiredLoading,
    loadingSale,
    lines.length,
    checkoutOpen,
    requestClearLines,
    openCheckout,
    openProductSearchModal,
    insertRowAfterSelection,
    deleteSelectedOrLastRow,
  ]);

  useEffect(() => {
    // El reloj de la pantalla sigue la hora real mientras nadie fije la fecha a mano.
    if (saleDateManual || isEditMode) return;
    const id = window.setInterval(() => setDocumentSaleDate(new Date()), 30_000);
    return () => window.clearInterval(id);
  }, [saleDateManual, isEditMode]);

  const saleDateDisplayStr = useMemo(
    () =>
      documentSaleDate.toLocaleString("es-HN", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      }),
    [documentSaleDate],
  );

  useLayoutEffect(() => {
    const lineToReveal = pendingLineScrollRef.current;
    pendingLineScrollRef.current = null;
    if (lineToReveal !== null) {
      const row = Array.from(
        document.querySelectorAll<HTMLElement>(
          `[data-sale-form-line-row="${lineToReveal}"]`,
        ),
      ).find((candidate) => candidate.offsetParent !== null);
      row?.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
    }
    if (pendingQuickAddFocusRef.current) {
      pendingQuickAddFocusRef.current = false;
      quickAddBusyRef.current = false;
      setQuickAddBusy(false);
      const el = getQuickAddInput();
      if (el && !el.disabled) {
        el.focus({ preventScroll: true });
        el.select();
      }
      return;
    }
    const p = pendingLineFieldFocusRef.current;
    if (!p) return;
    pendingLineFieldFocusRef.current = null;
    const focusLineField = (): boolean => {
      const el = Array.from(
        document.querySelectorAll<HTMLInputElement>(
          `[data-sale-form-line="${p.lineIndex}"][data-sale-form-field="${p.field}"]`,
        ),
      ).find((candidate) => candidate.offsetParent !== null);
      if (!el) return false;
      quickAddInputRef.current?.blur();
      bottomQuickAddInputRef.current?.blur();
      el.focus({ preventScroll: true });
      el.select();
      return true;
    };
    const releaseQuickAdd = () => {
      quickAddBusyRef.current = false;
      setQuickAddBusy(false);
    };
    if (focusLineField()) {
      releaseQuickAdd();
      return;
    }
    requestAnimationFrame(() => {
      if (!focusLineField()) {
        const quickAddInput = getQuickAddInput();
        quickAddInput?.focus();
        quickAddInput?.select();
      }
      releaseQuickAdd();
    });
  }, [lines]);

  useLayoutEffect(() => {
    setSaleToolbar?.(null);
    return () => setSaleToolbar?.(null);
  }, [setSaleToolbar]);

  return (
    <div className="flex min-h-0 flex-col gap-3 pb-24 pf-safe-page lg:pb-0">
      {toast && (
        <div
          className={`fixed bottom-5 right-5 z-[9999] max-w-md animate-[toast-in_0.3s_ease-out] rounded-xl border px-4 py-3 shadow-xl ${
            toast.type === "print"
              ? "border-pf-info/35 bg-pf-info-soft text-pf-info"
              : "border-pf-success/35 bg-pf-success-soft text-pf-success"
          }`}
        >
          <div className="flex items-center gap-2.5">
            {toast.type === "print" ? (
              <Printer className="h-5 w-5 shrink-0" strokeWidth={2} />
            ) : (
              <CheckCircle2 className="h-5 w-5 shrink-0" strokeWidth={2} />
            )}
            <span className="text-sm font-semibold">{toast.message}</span>
          </div>
        </div>
      )}
      {cashRequiredLoading ? (
        <div className="rounded-xl border border-pf-border bg-pf-surface-elevated p-6 text-center shadow-sm">
          <p className="text-sm font-semibold text-pf-text">Verificando caja abierta…</p>
          <p className="mt-1 text-sm text-pf-muted">Un momento antes de iniciar la venta.</p>
        </div>
      ) : cashRequiredBlocked && token ? (
        <SaleCashOpening
          token={token}
          symbol={sym}
          error={cashSessionError}
          retry={refreshCashSession}
          onOpened={() => void refreshCashSession()}
        />
      ) : null}
      {cashRequiredLoading || cashRequiredBlocked ? null : (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-4">
        {isEditMode ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-pf-primary/35 bg-pf-primary-soft/55 px-4 py-2.5">
            <div className="flex flex-wrap items-center gap-2.5 text-sm">
              <span className="inline-flex items-center gap-1.5 rounded-md bg-pf-primary px-2.5 py-0.5 text-xs font-bold text-white">
                Modo edición
              </span>
              <span className="font-bold text-pf-text">
                Factura {loadedInvoiceNumber ?? editSaleId?.slice(0, 8)}
              </span>
              <span className="text-xs font-medium text-pf-text-tertiary">· {saleDateDisplayStr}</span>
            </div>
            <Button
              type="button"
              variant="secondary"
              className="!min-h-9 px-3 py-1.5 text-xs"
              onClick={() => navigate("/ventas")}
            >
              <ArrowLeft className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
              Volver a ventas
            </Button>
          </div>
        ) : null}

        {lastSavedSale && lines.length === 0 ? (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-pf-success/40 bg-pf-success-soft px-4 py-2.5 text-sm text-pf-text shadow-[var(--pf-shadow-sm)]"
          >
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="inline-flex items-center gap-1.5 font-bold text-pf-success">
                <CheckCircle2 className="h-4 w-4 shrink-0" strokeWidth={2.2} aria-hidden />
                Venta {lastSavedSale.invoiceNumber} guardada
              </span>
              <span className="tabular-nums font-semibold text-pf-text-secondary">
                Total {formatMoney(sym, lastSavedSale.total)}
              </span>
              {typeof lastSavedSale.cashChange === "number" && lastSavedSale.cashChange > 0 ? (
                <span className="rounded-md bg-white px-2.5 py-0.5 font-bold tabular-nums text-pf-success shadow-xs">
                  Cambio {formatMoney(sym, lastSavedSale.cashChange)}
                </span>
              ) : null}
            </div>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant="secondary"
                className="!min-h-8 px-2.5 py-1 text-xs"
                title="Reimprimir ticket (Alt+P)"
                onClick={() => printSaleTicketInHiddenFrame(lastSavedSale.id)}
              >
                <Printer className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
                Imprimir
              </Button>
              <Button
                type="button"
                variant="secondary"
                className="!min-h-8 px-2.5 py-1 text-xs"
                onClick={() =>
                  navigate(`/ventas/${lastSavedSale.id}/ticket`, {
                    state:
                      typeof lastSavedSale.cashReceived === "number"
                        ? { cashReceived: lastSavedSale.cashReceived, cashChange: lastSavedSale.cashChange ?? 0 }
                        : undefined,
                  })
                }
              >
                <FileText className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
                Ver ticket
              </Button>
              <button
                type="button"
                onClick={() => setLastSavedSale(null)}
                aria-label="Cerrar aviso de última venta"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-pf-text-secondary hover:bg-white/70"
              >
                <X className="h-4 w-4" strokeWidth={2} aria-hidden />
              </button>
            </div>
          </div>
        ) : null}

        {/* Espacio de venta de 2 columnas: Izquierda (Buscador + Artículos) · Derecha (Resumen y Cobro) */}
        <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_360px] xl:grid-cols-[minmax(0,1fr)_395px]">
          {/* COLUMNA IZQUIERDA: Hoja única de productos */}
          <section className="flex min-w-0 flex-col rounded-2xl border border-pf-border bg-pf-surface-elevated shadow-[var(--pf-shadow-card)] lg:min-h-[555px]">
            {/* 1. Buscador inteligente arriba */}
            <div className="border-b border-pf-border p-3 sm:p-4">
              <div className="flex items-center gap-1.5 sm:gap-2">
                <div className="relative min-w-0 flex-1">
                  <Search
                    className="pointer-events-none absolute left-3 top-1/2 h-[17px] w-[17px] -translate-y-1/2 text-pf-text-tertiary sm:left-3.5 sm:h-[18px] sm:w-[18px]"
                    strokeWidth={2}
                    aria-hidden
                  />
                  <label className="block">
                    <span className="sr-only">Agregar otro producto por código</span>
                    <Input
                      ref={bottomQuickAddInputRef}
                      value={quickAddCode}
                      onBlur={() => window.setTimeout(() => setInlineHits([]), 120)}
                      onChange={(e) => {
                        setQuickAddCode(e.target.value);
                        setQuickAddErr("");
                      }}
                      onKeyDown={(e) => {
                        if (inlineHits.length > 0) {
                          if (e.key === "ArrowDown") {
                            e.preventDefault();
                            setInlineHitIdx((idx) => Math.min(idx + 1, inlineHits.length - 1));
                            return;
                          }
                          if (e.key === "ArrowUp") {
                            e.preventDefault();
                            setInlineHitIdx((idx) => Math.max(idx - 1, 0));
                            return;
                          }
                          if (e.key === "Escape") {
                            e.preventDefault();
                            setInlineHits([]);
                            return;
                          }
                          if (e.key === "Enter") {
                            if (e.nativeEvent.isComposing) return;
                            e.preventDefault();
                            e.stopPropagation();
                            const chosen = inlineHits[inlineHitIdx];
                            if (chosen) {
                              addProductToSale(chosen, { focusAfterAdd: posBehavior.barcodeFocusAfterAdd });
                              setQuickAddCode("");
                              setInlineHits([]);
                              setQuickAddErr("");
                              return;
                            }
                          }
                        }
                        if (e.key === "ArrowDown" && lines.length > 0) {
                          e.preventDefault();
                          focusSaleLineField(0, "qty");
                          return;
                        }
                        if (e.key === "ArrowUp" && lines.length > 0) {
                          e.preventDefault();
                          focusSaleLineField(lines.length - 1, "qty");
                          return;
                        }
                        if (e.key === "Enter") {
                          if (e.nativeEvent.isComposing) return;
                          e.preventDefault();
                          e.stopPropagation();
                          if (quickAddBusyRef.current) return;
                          setInlineHits([]);
                          void submitQuickAddByCode();
                        }
                      }}
                      placeholder="Código o nombre…"
                      readOnly={quickAddBusy}
                      disabled={loadingSale || !token || cashRequiredBlocked || cashRequiredLoading}
                      autoComplete="off"
                      className="min-h-[46px] !pl-9 !pr-2.5 text-sm font-medium read-only:bg-pf-surface-muted sm:!pl-10 sm:!pr-3.5 sm:text-[15px]"
                      aria-label="Agregar otro producto por código"
                    />
                  </label>

                  {inlineHits.length > 0 ? (
                    <div
                      role="listbox"
                      aria-label="Sugerencias de productos"
                      className="absolute left-0 right-0 top-[calc(100%+0.45rem)] z-40 overflow-hidden rounded-xl border border-pf-border-strong bg-pf-surface-elevated shadow-[var(--pf-shadow-lg)]"
                    >
                      {inlineHits.map((hit, idx) => {
                        const active = idx === inlineHitIdx;
                        return (
                          <button
                            key={hit.id}
                            type="button"
                            role="option"
                            aria-selected={active}
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => {
                              addProductToSale(hit, { focusAfterAdd: posBehavior.barcodeFocusAfterAdd });
                              setQuickAddCode("");
                              setInlineHits([]);
                              setQuickAddErr("");
                            }}
                            className={`flex w-full items-center justify-between gap-3 border-b border-pf-border-soft px-3.5 py-2.5 text-left transition-colors last:border-b-0 ${
                              active
                                ? "bg-pf-primary-soft shadow-[inset_4px_0_0_0_var(--pf-primary)]"
                                : "hover:bg-pf-surface"
                            }`}
                          >
                            <span className="min-w-0">
                              <span className="block truncate text-sm font-semibold text-pf-text">{hit.name}</span>
                              <span className="block truncate font-mono text-xs text-pf-text-tertiary">
                                {hit.sku}
                                {posBehavior.showStockWhileSelling && tracksStock(hit) ? ` · Exist. ${hit.stock}` : ""}
                              </span>
                            </span>
                            <span className="shrink-0 text-sm font-bold tabular-nums text-pf-text">
                              {formatMoney(sym, hit.price)}
                            </span>
                          </button>
                        );
                      })}
                      <div className="flex items-center justify-between border-t border-pf-border bg-pf-surface-soft px-3.5 py-1.5 text-xs font-medium text-pf-text-tertiary">
                        <span>↓ ↑ mover · Enter agregar · Esc cerrar</span>
                        <span>F4 catálogo completo</span>
                      </div>
                    </div>
                  ) : null}
                </div>

                <Button
                  type="button"
                  variant="secondary"
                  className="min-h-[46px] shrink-0 gap-1 !px-2.5 text-xs font-semibold sm:gap-1.5 sm:!px-3.5 sm:text-sm"
                  onClick={() => openProductSearchModal()}
                  title="Buscar productos en el catálogo (F4)"
                >
                  <LayoutGrid className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                  <span>Catálogo</span>
                  <kbd className="hidden rounded border border-current/30 px-1 font-sans text-[11px] font-semibold opacity-80 lg:inline">
                    F4
                  </kbd>
                </Button>
                {canEditProducts ? (
                  <Button
                    type="button"
                    variant="secondary"
                    className="min-h-[46px] w-11 shrink-0 !px-0 md:w-auto md:!px-3"
                    onClick={() => setCatalogModal({ kind: "new" })}
                    title="Crear producto nuevo (F3)"
                    aria-label="Crear producto nuevo"
                  >
                    <Plus className="h-4 w-4 shrink-0" strokeWidth={2.2} aria-hidden />
                    <span className="hidden md:inline">Nuevo</span>
                  </Button>
                ) : null}
              </div>

              {quickAddErr ? (
                <div
                  role="alert"
                  className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-pf-danger/30 bg-pf-danger-soft px-3 py-2 text-xs font-semibold text-pf-danger"
                >
                  <span>{quickAddErr}</span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        const q = quickAddCode.trim();
                        setQuickAddErr("");
                        openProductSearchModal();
                        if (q) setProductSearchQ(q);
                      }}
                      className="rounded-lg border border-pf-danger/30 bg-white/80 px-2.5 py-1 text-xs font-semibold text-pf-text transition hover:bg-white"
                    >
                      Buscar en catálogo
                    </button>
                    {canEditProducts ? (
                      <button
                        type="button"
                        onClick={() => {
                          const q = quickAddCode.trim();
                          setQuickAddErr("");
                          setCatalogModal({
                            kind: "new",
                            prefill: q ? { sku: q, name: q } : undefined,
                          });
                        }}
                        className="rounded-lg bg-pf-primary px-2.5 py-1 text-xs font-semibold text-white transition hover:bg-pf-primary-hover"
                      >
                        + Crear producto
                      </button>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </div>

            {/* 2. Lista limpia de artículos (móvil: tarjetas tipo recibo · escritorio: tabla espaciosa) */}
            {lines.length === 0 ? (
              <div className="flex flex-1 min-h-[240px] flex-col items-center justify-center px-6 py-12 text-center sm:min-h-[360px]">
                <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-pf-border bg-pf-surface-soft text-pf-primary-hover">
                  <Receipt className="h-6 w-6" strokeWidth={1.8} aria-hidden />
                </div>
                <p className="text-base font-bold text-pf-text">
                  Listo para agregar productos
                </p>
                <p className="mt-1 max-w-sm text-sm text-pf-text-tertiary">
                  <span className="lg:hidden">
                    Busque un producto arriba por código o nombre, o abra el catálogo para elegirlo.
                  </span>
                  <span className="hidden lg:inline">
                    Escanee un código arriba, escriba el nombre de un producto o presione{" "}
                    <kbd className="rounded border border-pf-control-border bg-pf-surface px-1.5 py-0.5 font-sans text-xs font-semibold text-pf-text">
                      F4
                    </kbd>{" "}
                    para abrir el catálogo.
                  </span>
                </p>
                <Button
                  type="button"
                  variant="secondary"
                  className="mt-4 min-h-10 gap-1.5 text-sm lg:hidden"
                  onClick={() => openProductSearchModal()}
                >
                  <LayoutGrid className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                  Abrir catálogo
                </Button>
              </div>
            ) : (
              <>
                {/* Vista móvil de líneas (diseño limpio tipo recibo: 2 filas sin campos huérfanos) */}
                <div className="divide-y divide-pf-border sm:hidden">
                  {lines.map((l, i) => {
                    const exceeded = posBehavior.showStockWhileSelling && tracksStock(l.product) && l.qty > l.product.stock;
                    const outOfStock = posBehavior.showStockWhileSelling && tracksStock(l.product) && l.product.stock <= 0;
                    return (
                      <article
                        key={l.lineKey}
                        data-sale-form-line-row={i}
                        onClick={() => setSelectedLineIndex(i)}
                        className={`px-3.5 py-3 transition-colors ${
                          selectedLineIndex === i
                            ? "bg-pf-primary-soft/25 shadow-[inset_3px_0_0_0_var(--pf-primary)]"
                            : exceeded || outOfStock
                              ? "bg-pf-danger-soft/20"
                              : ""
                        }`}
                      >
                        {/* Fila 1: Nombre (doble clic / doble toque para editar) + Total + Editar + Quitar */}
                        <div className="flex items-start justify-between gap-2">
                          <div
                            className="min-w-0 flex-1 cursor-pointer select-none"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleProductHeaderTap(i);
                            }}
                            onDoubleClick={(e) => {
                              e.stopPropagation();
                              openProductEditorFromLine(i);
                            }}
                            title={canEditProducts ? "Doble clic o toque para editar producto" : undefined}
                          >
                            <p className="truncate text-[15px] font-bold leading-snug text-pf-text">
                              {l.product.name}
                            </p>
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-mono text-[11px] text-pf-text-tertiary">
                              <span>{l.product.sku}</span>
                              {posBehavior.showStockWhileSelling ? (
                                <span className={outOfStock || exceeded ? "font-sans font-semibold text-pf-danger" : ""}>
                                  · {l.product.productType === "KIT" ? "Combo" : `Exist. ${l.product.stock}`}
                                </span>
                              ) : null}
                              {outOfStock ? (
                                <span className="rounded bg-pf-danger-soft px-1.5 py-0.5 font-sans text-[10px] font-semibold text-pf-danger">
                                  Sin stock
                                </span>
                              ) : exceeded ? (
                                <span className="rounded bg-pf-danger-soft px-1.5 py-0.5 font-sans text-[10px] font-semibold text-pf-danger">
                                  Excede stock
                                </span>
                              ) : null}
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-0.5">
                            <span className="mr-1 text-base font-bold tabular-nums text-pf-text">
                              {formatMoney(sym, computeLineTotal(l))}
                            </span>
                            {canEditProducts ? (
                              <button
                                type="button"
                                aria-label={`Editar producto ${l.product.name}`}
                                title={`Editar ${l.product.name}`}
                                className="flex h-8 w-8 items-center justify-center rounded-lg text-pf-text-tertiary transition hover:bg-pf-surface hover:text-pf-text"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openProductEditorFromLine(i);
                                }}
                              >
                                <Pencil className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
                              </button>
                            ) : null}
                            <button
                              type="button"
                              aria-label={`Quitar ${l.product.name}`}
                              className="flex h-8 w-8 items-center justify-center rounded-lg text-pf-text-tertiary transition hover:bg-pf-danger-soft hover:text-pf-danger"
                              onClick={(e) => {
                                e.stopPropagation();
                                removeLine(i);
                              }}
                            >
                              <X className="h-4 w-4" strokeWidth={2.2} aria-hidden />
                            </button>
                          </div>
                        </div>

                        {/* Fila 2: Cantidad (- 1 +) · Precio · Desc. % en una sola fila alineada */}
                        <div
                          className="mt-2.5 flex items-end gap-2"
                          onClick={(e) => e.stopPropagation()}
                          onDoubleClick={(e) => e.stopPropagation()}
                        >
                          <div className="shrink-0">
                            <span className="mb-1 block text-[11px] font-semibold text-pf-text-tertiary">Cant.</span>
                            <div className="flex items-center gap-1">
                              {qtyStepButton(i, l, -1)}
                              <Input
                                type="number"
                                step="any"
                                aria-label={`Cantidad de ${l.product.name}`}
                                data-sale-form-line={i}
                                data-sale-form-field="qty"
                                className="!min-h-9 w-12 px-1 py-1 text-center text-sm font-semibold tabular-nums [-moz-appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                value={l.qty}
                                onFocus={() => setSelectedLineIndex(i)}
                                onKeyDown={(e) => handleSaleLineInputKeyDown(e, i, "qty")}
                                onChange={(e) => changeLineQty(i, l, Number(e.target.value))}
                              />
                              {qtyStepButton(i, l, 1)}
                            </div>
                          </div>

                          {canOverridePrice ? (
                            <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_64px] gap-1.5">
                              <label className="min-w-0">
                                <span className="mb-1 block text-[11px] font-semibold text-pf-text-tertiary">
                                  Precio ({sym})
                                </span>
                                <Input
                                  type="number"
                                  step="any"
                                  data-sale-form-line={i}
                                  data-sale-form-field="price"
                                  className="!min-h-9 w-full px-2 py-1 text-right text-sm font-medium tabular-nums [-moz-appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                  value={l.unitPrice}
                                  onFocus={() => setSelectedLineIndex(i)}
                                  onKeyDown={(e) => handleSaleLineInputKeyDown(e, i, "price")}
                                  onChange={(e) => updateLine(i, { unitPrice: Number(e.target.value) || 0 })}
                                />
                              </label>
                              <label className="min-w-0">
                                <span className="mb-1 block text-[11px] font-semibold text-pf-text-tertiary">
                                  Desc. %
                                </span>
                                <Input
                                  type="number"
                                  step="any"
                                  data-sale-form-line={i}
                                  data-sale-form-field="disc"
                                  className="!min-h-9 w-full px-1.5 py-1 text-right text-sm tabular-nums [-moz-appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                  value={l.discountPercent}
                                  onFocus={() => setSelectedLineIndex(i)}
                                  onKeyDown={(e) => handleSaleLineInputKeyDown(e, i, "disc")}
                                  onChange={(e) => updateLine(i, { discountPercent: Number(e.target.value) || 0 })}
                                />
                              </label>
                            </div>
                          ) : (
                            <div className="flex min-w-0 flex-1 flex-col items-end justify-end pb-1">
                              <span className="text-xs font-medium tabular-nums text-pf-text-secondary">
                                {formatMoney(sym, l.unitPrice)} c/u
                              </span>
                              {l.discountPercent > 0 ? (
                                <span className="text-[11px] font-semibold text-pf-primary-hover">
                                  -{l.discountPercent}% desc.
                                </span>
                              ) : null}
                            </div>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>

                {/* Vista escritorio: tabla limpia de 5 columnas sin ruido visual */}
                <div className="hidden flex-1 overflow-x-auto sm:block">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-pf-border bg-pf-surface-soft text-left text-xs font-bold uppercase tracking-wide text-pf-text-tertiary">
                        <th className="px-4 py-3">Producto</th>
                        <th className="w-24 px-3 py-3 text-right">Cant.</th>
                        <th className="w-32 px-3 py-3 text-right">Precio</th>
                        {canOverridePrice || lines.some((l) => l.discountPercent > 0) ? (
                          <th className="w-24 px-3 py-3 text-right">Desc. %</th>
                        ) : null}
                        <th className="w-32 px-4 py-3 text-right">Total</th>
                        <th className={canEditProducts ? "w-20 px-2 py-3" : "w-12 px-2 py-3"} />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-pf-border-soft">
                      {lines.map((l, i) => {
                        const exceeded = posBehavior.showStockWhileSelling && tracksStock(l.product) && l.qty > l.product.stock;
                        const outOfStock = posBehavior.showStockWhileSelling && tracksStock(l.product) && l.product.stock <= 0;
                        const showDiscCol = canOverridePrice || lines.some((row) => row.discountPercent > 0);
                        return (
                          <tr
                            key={l.lineKey}
                            data-sale-form-line-row={i}
                            onClick={() => setSelectedLineIndex(i)}
                            onDoubleClick={() => openProductEditorFromLine(i)}
                            className={`cursor-pointer transition-colors ${
                              selectedLineIndex === i
                                ? "bg-pf-primary-soft/55 shadow-[inset_4px_0_0_0_var(--pf-primary)]"
                                : exceeded
                                  ? "bg-pf-danger-soft/30"
                                  : "hover:bg-pf-surface-soft"
                            }`}
                          >
                            <td
                              className="select-none px-4 py-3"
                              title={canEditProducts ? "Doble clic para editar producto" : undefined}
                            >
                              <span className="block font-semibold text-pf-text">{l.product.name}</span>
                              <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-xs text-pf-text-tertiary">
                                <span>{l.product.sku}</span>
                                <span>· {l.product.unit}</span>
                                {l.product.taxPercent > 0 ? <span>· ISV {l.product.taxPercent}%</span> : <span>· Exento</span>}
                                {posBehavior.showStockWhileSelling ? (
                                  <span className={outOfStock || exceeded ? "font-sans font-semibold text-pf-danger" : ""}>
                                    · {l.product.productType === "KIT" ? "Combo" : `Exist. ${l.product.stock}`}
                                  </span>
                                ) : null}
                              </span>
                              {outOfStock ? (
                                <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-pf-danger-soft px-2 py-0.5 text-xs font-semibold text-pf-danger">
                                  <AlertTriangle className="h-3 w-3 shrink-0" />
                                  Sin existencia
                                </span>
                              ) : exceeded ? (
                                <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-pf-danger-soft px-2 py-0.5 text-xs font-semibold text-pf-danger">
                                  <AlertTriangle className="h-3 w-3 shrink-0" />
                                  Excede existencia por {(l.qty - l.product.stock).toFixed(l.product.esGranel ? 2 : 0)}
                                </span>
                              ) : null}
                            </td>
                            <td
                              className="px-3 py-3 text-right"
                              onClick={(e) => e.stopPropagation()}
                              onDoubleClick={(e) => e.stopPropagation()}
                            >
                              <div className="flex items-center justify-end gap-1">
                                {qtyStepButton(i, l, -1)}
                                <Input
                                  type="number"
                                  step="any"
                                  aria-label={`Cantidad de ${l.product.name}`}
                                  data-sale-form-line={i}
                                  data-sale-form-field="qty"
                                  className="!min-h-10 w-16 px-2 py-1.5 text-center text-sm font-semibold tabular-nums [-moz-appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                  value={l.qty}
                                  onFocus={() => setSelectedLineIndex(i)}
                                  onKeyDown={(e) => handleSaleLineInputKeyDown(e, i, "qty")}
                                  onChange={(e) => changeLineQty(i, l, Number(e.target.value))}
                                />
                                {qtyStepButton(i, l, 1)}
                              </div>
                            </td>
                            <td
                              className="px-3 py-3 text-right"
                              onClick={(e) => e.stopPropagation()}
                              onDoubleClick={(e) => e.stopPropagation()}
                            >
                              {canOverridePrice ? (
                                <Input
                                  type="number"
                                  step="any"
                                  data-sale-form-line={i}
                                  data-sale-form-field="price"
                                  className="!min-h-10 w-28 px-2.5 py-1.5 text-right text-sm tabular-nums [-moz-appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                  value={l.unitPrice}
                                  title="Ajustar precio unitario"
                                  onFocus={() => setSelectedLineIndex(i)}
                                  onKeyDown={(e) => handleSaleLineInputKeyDown(e, i, "price")}
                                  onChange={(e) => updateLine(i, { unitPrice: Number(e.target.value) || 0 })}
                                />
                              ) : (
                                <span className="font-medium tabular-nums text-pf-text-secondary">
                                  {formatMoney(sym, l.unitPrice)}
                                </span>
                              )}
                            </td>
                            {showDiscCol ? (
                              <td
                                className="px-3 py-3 text-right"
                                onClick={(e) => e.stopPropagation()}
                                onDoubleClick={(e) => e.stopPropagation()}
                              >
                                {canOverridePrice ? (
                                  <Input
                                    type="number"
                                    step="any"
                                    data-sale-form-line={i}
                                    data-sale-form-field="disc"
                                    className="!min-h-10 w-20 px-2 py-1.5 text-right text-sm tabular-nums [-moz-appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                    value={l.discountPercent}
                                    title="Porcentaje de descuento"
                                    onFocus={() => setSelectedLineIndex(i)}
                                    onKeyDown={(e) => handleSaleLineInputKeyDown(e, i, "disc")}
                                    onChange={(e) => updateLine(i, { discountPercent: Number(e.target.value) || 0 })}
                                  />
                                ) : l.discountPercent > 0 ? (
                                  <span className="rounded-md bg-pf-primary-soft px-2 py-0.5 text-xs font-semibold text-pf-primary-hover">
                                    -{l.discountPercent}%
                                  </span>
                                ) : (
                                  <span className="text-pf-muted">—</span>
                                )}
                              </td>
                            ) : null}
                            <td className="px-4 py-3 text-right font-bold tabular-nums text-pf-text">
                              {formatMoney(sym, computeLineTotal(l))}
                            </td>
                            <td
                              className="px-2 py-3 text-right"
                              onClick={(e) => e.stopPropagation()}
                              onDoubleClick={(e) => e.stopPropagation()}
                            >
                              <div className="inline-flex items-center justify-end gap-0.5">
                                {canEditProducts ? (
                                  <button
                                    type="button"
                                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-pf-text-tertiary transition hover:bg-pf-surface hover:text-pf-text"
                                    aria-label={`Editar ${l.product.name}`}
                                    title={`Editar ${l.product.name}`}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      openProductEditorFromLine(i);
                                    }}
                                  >
                                    <Pencil className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
                                  </button>
                                ) : null}
                                <button
                                  type="button"
                                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-pf-text-tertiary transition hover:bg-pf-danger-soft hover:text-pf-danger"
                                  aria-label={`Quitar ${l.product.name}`}
                                  title={`Quitar ${l.product.name}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    removeLine(i);
                                  }}
                                >
                                  <X className="h-4 w-4" strokeWidth={2.2} aria-hidden />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Pie sutil de conteo dentro de la tarjeta de productos */}
                <div className="flex items-center justify-between gap-3 border-t border-pf-border bg-pf-surface-soft/70 px-4 py-2.5 text-xs font-medium text-pf-text-tertiary">
                  <span>
                    {lines.length} {lines.length === 1 ? "producto" : "productos"} ·{" "}
                    {lines.reduce((acc, row) => acc + row.qty, 0)} unidad{lines.reduce((acc, row) => acc + row.qty, 0) === 1 ? "" : "es"}
                  </span>
                  <button
                    type="button"
                    onClick={requestClearLines}
                    className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold text-pf-text-secondary transition hover:bg-pf-danger-soft hover:text-pf-danger"
                    title="Vaciar líneas (F11)"
                  >
                    <Eraser className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
                    Vaciar
                  </button>
                </div>
              </>
            )}
          </section>

          {/* COLUMNA DERECHA: Panel limpio de Resumen, Cliente, Pago y Cobro */}
          <aside
            id="sale-checkout-panel"
            aria-label="Resumen y cobro de venta"
            className="flex min-w-0 flex-col gap-3.5 rounded-2xl border border-pf-border bg-pf-surface-elevated p-4 shadow-[var(--pf-shadow-card)] sm:p-5 lg:sticky lg:top-[4.5rem] lg:gap-4"
          >
            {/* Cliente */}
            <div>
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-pf-text-secondary">Cliente</span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setCustomerCatalogModal({ kind: "new" })}
                    title="Crear cliente nuevo (F6)"
                    className="inline-flex min-h-8 items-center gap-1 rounded-md px-2 text-xs font-semibold text-pf-primary-hover transition hover:bg-pf-primary-soft/50"
                  >
                    <UserPlus className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
                    <span>Nuevo</span>
                  </button>
                  {customerId.trim() ? (
                    <button
                      type="button"
                      onClick={startEditCustomerFlow}
                      title="Editar datos del cliente seleccionado"
                      className="inline-flex min-h-8 items-center gap-1 rounded-md px-2 text-xs font-semibold text-pf-text-secondary transition hover:bg-pf-surface hover:text-pf-text"
                    >
                      <Pencil className="h-3 w-3" strokeWidth={2} aria-hidden />
                      <span>Editar</span>
                    </button>
                  ) : null}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCustomerSearchOpen(true)}
                className="flex min-h-[44px] w-full items-center gap-2.5 rounded-xl border border-pf-border-strong bg-pf-surface-soft px-3.5 py-2 text-left transition hover:border-pf-primary/50 hover:bg-pf-surface"
                title="Cambiar cliente (F2)"
              >
                <Users className="h-4 w-4 shrink-0 text-pf-primary-hover" strokeWidth={2} aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-bold text-pf-text">
                    {customerName.trim() || "Consumidor final"}
                  </span>
                  {customerTaxId.trim() || customerPhone.trim() ? (
                    <span className="block truncate text-xs text-pf-text-tertiary">
                      {[customerTaxId.trim() ? `RTN ${customerTaxId.trim()}` : null, customerPhone.trim() || null]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  ) : null}
                </span>
                <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-semibold text-pf-primary-hover">
                  Cambiar
                  <kbd className="hidden rounded border border-pf-border bg-pf-surface-elevated px-1.5 py-0.5 font-sans text-[11px] font-semibold text-pf-text-tertiary lg:inline">
                    F2
                  </kbd>
                </span>
              </button>
            </div>

            {/* Condición / forma de pago: un solo menú desplegable con todas las opciones */}
            <div className="space-y-2">
              <label className="block">
                <span className="mb-1.5 block text-xs font-semibold text-pf-text-secondary">
                  Forma de pago
                </span>
                <Select
                  ref={saleTermsRef}
                  aria-label="Forma de pago"
                  value={terms}
                  onChange={(e) => {
                    setTerms(e.target.value);
                    setErr("");
                  }}
                  className="!min-h-11 text-sm font-semibold"
                >
                  <SaleTermsOptions options={allowedSaleTermOptions} value={terms} />
                </Select>
              </label>

              {isCreditSaleTerm(terms) ? (
                <p className="rounded-lg border border-pf-warning/30 bg-pf-warning-soft px-3 py-2 text-xs font-medium text-pf-text-secondary">
                  Requiere cliente registrado. El abono inicial se pide al cobrar.
                </p>
              ) : null}

              {/* Venta Exonerada SAR (Honduras): en escritorio visible siempre; en móvil solo si está activa o en el acordeón */}
              <div className={`${taxExempt ? "block" : "hidden lg:block"} rounded-xl border border-pf-border bg-pf-surface/60 px-3 py-2.5`}>
                <label className="flex cursor-pointer items-center justify-between gap-2 text-xs font-semibold text-pf-text-secondary">
                  <span>Venta exonerada de ISV (SAR)</span>
                  <input
                    type="checkbox"
                    checked={taxExempt}
                    onChange={(e) => {
                      setTaxExempt(e.target.checked);
                      setErr("");
                    }}
                    className="h-4 w-4 rounded border-pf-border accent-[color:var(--pf-primary)]"
                  />
                </label>
                {taxExempt ? (
                  <div className="mt-2.5 space-y-2 border-t border-pf-border-soft pt-2.5">
                    <Field label="N° Orden de Compra Exenta *" compact>
                      <Input
                        value={exemptOrderNumber}
                        onChange={(e) => {
                          setExemptOrderNumber(e.target.value);
                          setErr("");
                        }}
                        placeholder="Ej. OCE-2026-0014"
                        className="!min-h-9 text-xs"
                      />
                    </Field>
                    <Field label="N° Constancia Registro Exonerado" compact>
                      <Input
                        value={exemptConstancyNumber}
                        onChange={(e) => {
                          setExemptConstancyNumber(e.target.value);
                          setErr("");
                        }}
                        placeholder="Ej. CRE-99812"
                        className="!min-h-9 text-xs"
                      />
                    </Field>
                    <Field label="N° Registro SAG (opcional)" compact>
                      <Input
                        value={exemptSagNumber}
                        onChange={(e) => setExemptSagNumber(e.target.value)}
                        placeholder="Si aplica"
                        className="!min-h-9 text-xs"
                      />
                    </Field>
                  </div>
                ) : null}
              </div>
            </div>

            {/* Selector de caja (solo admin con sesiones abiertas) */}
            {admin && cashSessions.length > 0 ? (
              <div>
                <label className="block">
                  <span className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-pf-text-secondary">
                    <WalletCards className="h-3.5 w-3.5 text-pf-primary-hover" strokeWidth={2} aria-hidden />
                    Caja de registro
                  </span>
                  <Select
                    aria-label="Caja para registrar la venta"
                    value={cashSessionId}
                    onChange={(e) => setCashSessionId(e.target.value)}
                    className="!min-h-10 text-sm font-medium"
                  >
                    {cashSessions.map((session) => (
                      <option key={session.id} value={session.id}>
                        {session.user.displayName} (@{session.user.username})
                      </option>
                    ))}
                  </Select>
                </label>
              </div>
            ) : null}

            {/* Acordeón limpio: Datos de factura, vendedor, lista de precios y notas */}
            <div className="border-t border-pf-border-soft pt-3">
              <button
                type="button"
                onClick={() => setHeaderDetailsOpen((v) => !v)}
                aria-expanded={headerDetailsOpen}
                className="flex w-full items-center justify-between gap-2 rounded-lg px-1 py-1 text-left text-xs font-bold text-pf-text-secondary transition hover:text-pf-text"
              >
                <span className="inline-flex items-center gap-2">
                  <span>Datos de factura, vendedor y notas</span>
                  {!headerDetailsOpen && (priceTier > 1 || notes.trim() || customerTaxId.trim()) ? (
                    <span className="h-2 w-2 rounded-full bg-pf-primary" aria-hidden />
                  ) : null}
                </span>
                <ChevronDown
                  className={`h-4 w-4 shrink-0 text-pf-text-tertiary transition-transform ${headerDetailsOpen ? "rotate-180" : ""}`}
                  strokeWidth={2}
                  aria-hidden
                />
              </button>

              <div className={headerDetailsOpen ? "mt-3 space-y-3" : "hidden"}>
                {/* En móvil permite activar exoneración SAR sin ocupar espacio permanente */}
                {!taxExempt ? (
                  <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-pf-border bg-pf-surface/60 px-3 py-2.5 text-xs font-semibold text-pf-text-secondary lg:hidden">
                    <span>Venta exonerada de ISV (SAR)</span>
                    <input
                      type="checkbox"
                      checked={taxExempt}
                      onChange={(e) => {
                        setTaxExempt(e.target.checked);
                        setErr("");
                      }}
                      className="h-4 w-4 rounded border-pf-border accent-[color:var(--pf-primary)]"
                    />
                  </label>
                ) : null}
                <div className="grid grid-cols-2 gap-2.5">
                  <Field label="Nº factura" compact>
                    <Input
                      readOnly
                      ref={saleInvoiceRef}
                      tabIndex={-1}
                      value={loadedInvoiceNumber && String(loadedInvoiceNumber).trim() ? loadedInvoiceNumber : "—"}
                      className="!min-h-10 cursor-default bg-pf-surface text-sm tabular-nums text-pf-text"
                      onKeyDown={(e) => { tryHeaderArrowNav(e, "invoice"); }}
                    />
                  </Field>
                  <Field label="Lista de precios" compact>
                    <Select
                      ref={salePriceTierRef}
                      value={priceTier}
                      onChange={(e) => changePriceTier(Number(e.target.value))}
                      onKeyDown={handleSalePriceTierKeyDown}
                      className="!min-h-10 text-sm"
                    >
                      <option value={1}>Precio 1</option>
                      <option value={2}>Precio 2</option>
                      <option value={3}>Precio 3</option>
                      <option value={4}>Precio 4</option>
                    </Select>
                  </Field>
                </div>

                <div>
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-pf-text-secondary">Fecha</span>
                    {!isEditMode && user?.role === "admin" ? (
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 text-xs font-semibold text-pf-primary-hover hover:underline"
                        onClick={() => {
                          setSaleDateDraft(toDatetimeLocalValue(documentSaleDate));
                          setSaleDatePickerOpen(true);
                        }}
                      >
                        <CalendarClock className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
                        Editar fecha
                      </button>
                    ) : null}
                  </div>
                  <div
                    ref={saleFechaRef}
                    tabIndex={0}
                    role="textbox"
                    aria-readonly="true"
                    aria-label={`Fecha de la venta, ${saleDateDisplayStr}`}
                    className="flex min-h-10 items-center rounded-[var(--radius-pf)] border border-pf-border bg-pf-surface px-3 text-sm font-medium tabular-nums text-pf-text"
                    onKeyDown={(e) => { tryHeaderArrowNav(e, "fecha"); }}
                  >
                    {saleDateDisplayStr}
                  </div>
                </div>

                <Field label="Nombre en factura" compact>
                  <div className="relative">
                    <Input
                      ref={saleCustomerRef}
                      value={customerName}
                      onFocus={() => {
                        setCustomerSearchQ(customerName);
                        setCustomerSuggestionsOpen(customerName.trim().length >= 2);
                      }}
                      onBlur={() => window.setTimeout(() => setCustomerSuggestionsOpen(false), 140)}
                      onChange={(e) => {
                        const nextName = e.target.value;
                        setCustomerName(nextName);
                        setCustomerSearchQ(nextName);
                        setCustomerSuggestionsOpen(nextName.trim().length >= 2);
                        if (customerId && nextName.trim() !== customerName.trim()) {
                          setCustomerId("");
                          setCustomerAddress("");
                          setCustomerPhone("");
                          setCustomerTaxId("");
                        }
                      }}
                      placeholder="Consumidor final o cliente"
                      autoComplete="off"
                      className="!min-h-10 text-sm"
                      onKeyDown={(e) => {
                        if (customerSuggestionsOpen && customerSearchHasQuery && filteredPickCustomers.length > 0) {
                          if (e.key === "ArrowDown") {
                            e.preventDefault();
                            setCustomerPickHighlight((h) => Math.min(h + 1, filteredPickCustomers.length - 1));
                            return;
                          }
                          if (e.key === "ArrowUp") {
                            e.preventDefault();
                            setCustomerPickHighlight((h) => Math.max(h - 1, 0));
                            return;
                          }
                          if (e.key === "Enter") {
                            e.preventDefault();
                            const selected = filteredPickCustomers[customerPickHighlight];
                            if (selected) applyCustomer(selected);
                            return;
                          }
                        }
                        if (tryHeaderArrowNav(e, "customer")) return;
                        handleSaleHeaderInputKeyDown(e, "customer");
                      }}
                    />
                    {customerSuggestionsOpen && customerSearchHasQuery ? (
                      <div
                        className="absolute left-0 right-0 top-[calc(100%+0.3rem)] z-40 overflow-hidden rounded-xl border border-pf-border bg-pf-surface-elevated shadow-[var(--pf-shadow-lg)]"
                        role="listbox"
                        aria-label="Clientes coincidentes"
                      >
                        {filteredPickCustomers.slice(0, 5).map((c, index) => (
                          <button
                            key={c.id}
                            type="button"
                            role="option"
                            aria-selected={index === customerPickHighlight}
                            className={`flex w-full items-center justify-between gap-2 border-b border-pf-border-soft px-3 py-2 text-left text-xs last:border-b-0 ${
                              index === customerPickHighlight ? "bg-pf-primary-soft" : "hover:bg-pf-surface"
                            }`}
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => applyCustomer(c)}
                          >
                            <span className="truncate font-semibold text-pf-text">{c.name}</span>
                            {c.taxId ? <span className="shrink-0 text-pf-text-tertiary">{c.taxId}</span> : null}
                          </button>
                        ))}
                        {filteredPickCustomers.length === 0 && !customerHasExactMatch ? (
                          <div className="flex items-center justify-between gap-2 px-3 py-2.5 text-xs">
                            <span className="text-pf-text-tertiary">Sin coincidencias</span>
                            <Button
                              type="button"
                              variant="secondary"
                              className="!min-h-8 px-2.5 py-1 text-xs"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => {
                                setCustomerSuggestionsOpen(false);
                                setCustomerCatalogModal({ kind: "new" });
                              }}
                            >
                              Guardar cliente
                            </Button>
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                </Field>

                <div className="grid grid-cols-2 gap-2.5">
                  <Field label="RTN" compact>
                    <Input
                      ref={saleTaxIdRef}
                      value={customerTaxId}
                      onChange={(e) => setCustomerTaxId(e.target.value)}
                      placeholder="RTN"
                      className="!min-h-10 text-sm"
                      onKeyDown={(e) => {
                        if (tryHeaderArrowNav(e, "taxId")) return;
                        handleSaleHeaderInputKeyDown(e, "taxId");
                      }}
                    />
                  </Field>
                  <Field label="Teléfono" compact>
                    <Input
                      ref={salePhoneRef}
                      value={customerPhone}
                      onChange={(e) => setCustomerPhone(e.target.value)}
                      placeholder="Teléfono"
                      autoComplete="tel"
                      className="!min-h-10 text-sm"
                      onKeyDown={(e) => {
                        if (tryHeaderArrowNav(e, "phone")) return;
                        handleSaleHeaderInputKeyDown(e, "phone");
                      }}
                    />
                  </Field>
                </div>

                <Field label="Dirección" compact>
                  <Input
                    ref={saleAddressRef}
                    value={customerAddress}
                    onChange={(e) => setCustomerAddress(e.target.value)}
                    placeholder="Dirección (opcional)"
                    autoComplete="street-address"
                    className="!min-h-10 text-sm"
                    onKeyDown={(e) => {
                      if (tryHeaderArrowNav(e, "address")) return;
                      handleSaleHeaderInputKeyDown(e, "address");
                    }}
                  />
                </Field>

                <Field label={posBehavior.requireSeller ? "Vendedor" : "Vendedor (opc.)"} compact>
                  <SellerPicker
                    value={sellerName}
                    onChange={setSellerName}
                    required={posBehavior.requireSeller}
                    fallbackName={isEditMode ? undefined : user?.displayName?.trim() || user?.username?.trim() || undefined}
                    className="!min-h-10 text-sm"
                  />
                </Field>

                <Field label="Notas (opc.)" compact>
                  <Input
                    ref={saleNotesRef}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Observación de la factura"
                    className="!min-h-10 text-sm"
                    onKeyDown={(e) => {
                      if (tryHeaderArrowNav(e, "notes")) return;
                      handleSaleHeaderInputKeyDown(e, "notes");
                    }}
                  />
                </Field>
              </div>
            </div>

            {/* Desglose monetario tipo recibo limpio */}
            <div className="border-t border-pf-border pt-4">
              <dl className="space-y-1.5 text-sm">
                {totals.exonerado > 0 ? (
                  <div className="flex items-center justify-between gap-2 text-pf-info">
                    <dt className="font-semibold">Importe exonerado (SAR)</dt>
                    <dd className="font-semibold tabular-nums">{formatMoney(sym, totals.exonerado)}</dd>
                  </div>
                ) : null}
                {totals.exento > 0 ? (
                  <div className="flex items-center justify-between gap-2 text-pf-text-tertiary">
                    <dt>Importe exento</dt>
                    <dd className="font-medium tabular-nums text-pf-text-secondary">{formatMoney(sym, totals.exento)}</dd>
                  </div>
                ) : null}
                <div className="flex items-center justify-between gap-2 text-pf-text-tertiary">
                  <dt>Subtotal gravado</dt>
                  <dd className="font-medium tabular-nums text-pf-text-secondary">{formatMoney(sym, totals.gravado)}</dd>
                </div>
                <div className="flex items-center justify-between gap-2 text-pf-text-tertiary">
                  <dt>Impuestos (ISV)</dt>
                  <dd className="font-medium tabular-nums text-pf-text-secondary">{formatMoney(sym, totals.tax)}</dd>
                </div>
              </dl>

              <div className="mt-3 flex items-baseline justify-between gap-3 border-t border-dashed border-pf-border-strong pt-3">
                <span className="text-base font-bold text-pf-text">Total</span>
                <span className="text-3xl font-bold tabular-nums tracking-tight text-pf-text">
                  {formatMoney(sym, totals.total)}
                </span>
              </div>
            </div>

            {!hasPriceOverride && !isEditMode ? (
              <button
                type="button"
                onClick={() => (priceAuth ? setPriceAuth(null) : setPriceAuthOpen(true))}
                className={`inline-flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition ${
                  priceAuth
                    ? "border-pf-primary/40 bg-pf-primary-soft/50 text-pf-primary-hover"
                    : "border-pf-border bg-pf-surface-soft text-pf-text-secondary hover:bg-pf-surface hover:text-pf-text"
                }`}
              >
                {priceAuth ? (
                  <>
                    <LockKeyholeOpen className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
                    Bloquear precio autorizado
                  </>
                ) : (
                  <>
                    <LockKeyhole className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
                    Autorizar precio o descuento
                  </>
                )}
              </button>
            ) : null}

            {/* Acciones principales: Imprimir es la acción principal, Cobrar sin imprimir y Factura carta debajo */}
            <div className="space-y-2.5">
              <Button
                type="button"
                variant="primary"
                className="min-h-[52px] w-full text-base font-bold"
                onClick={() => openCheckout({ destination: "ticket", autoPrintTicket: true })}
                disabled={busy || !canSubmitSaleLines || loadingSale || cashRequiredBlocked || cashRequiredLoading}
                title={isEditMode ? "Guardar cambios e imprimir ticket (F8 o Ctrl+Enter)" : "Cobrar e imprimir ticket térmico (F8 o Ctrl+Enter)"}
              >
                <Printer className="h-5 w-5 shrink-0" strokeWidth={2} aria-hidden />
                <span>{isEditMode ? "Guardar e imprimir" : "Cobrar e imprimir"}</span>
                <kbd className="ml-1 hidden rounded border border-current/30 bg-current/10 px-1.5 py-0.5 font-sans text-xs font-semibold lg:inline">
                  F8
                </kbd>
              </Button>

              <div className="grid grid-cols-2 gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  className="h-10 !gap-1.5 whitespace-nowrap !px-2.5 text-xs font-bold sm:text-sm"
                  onClick={() => openCheckout({ destination: "ticket" })}
                  disabled={busy || !canSubmitSaleLines || loadingSale || cashRequiredBlocked || cashRequiredLoading}
                  title={isEditMode ? "Guardar cambios sin imprimir (F5)" : "Cobrar la venta sin imprimir la factura (F5)"}
                >
                  <Save className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                  <span>{isEditMode ? "Guardar" : "Cobrar sin imprimir"}</span>
                  {/* "Cobrar sin imprimir" no deja sitio a la tecla en el panel (ancho fijo); el title ya indica F5. */}
                  {isEditMode ? (
                    <kbd className="hidden rounded border border-current/30 px-1 font-sans text-[11px] font-semibold opacity-80 sm:inline">
                      F5
                    </kbd>
                  ) : null}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  className="h-10 whitespace-nowrap px-2.5 text-xs font-bold sm:text-sm"
                  onClick={() => openCheckout({ destination: "comprobante" })}
                  disabled={busy || !canSubmitSaleLines || loadingSale || cashRequiredBlocked || cashRequiredLoading}
                  title="Guardar y abrir factura tamaño carta"
                >
                  <FileText className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                  <span>Factura carta</span>
                </Button>
              </div>
            </div>

            {stockIssueCount > 0 ? (
              <div className="flex items-start gap-2 rounded-xl border border-pf-danger/40 bg-pf-danger-soft px-3.5 py-2.5 text-xs font-semibold text-pf-danger">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <p>
                  {stockIssueCount === 1
                    ? "1 producto excede la existencia disponible."
                    : `${stockIssueCount} productos exceden la existencia disponible.`}
                </p>
              </div>
            ) : null}

            {err ? (
              <p role="alert" className="rounded-xl border border-pf-danger/35 bg-pf-danger-soft px-3.5 py-2.5 text-xs font-semibold text-pf-danger">
                {err}
              </p>
            ) : null}
          </aside>
        </div>

        {/* Barra fija de cobro en celular: total siempre visible + Cobrar a 1 toque */}
        <div
          aria-label="Barra rápida de cobro móvil"
          className="fixed inset-x-0 bottom-0 z-30 border-t border-pf-border bg-pf-surface-elevated/95 px-3.5 py-2.5 shadow-[0_-6px_24px_rgba(20,24,22,0.08)] backdrop-blur-md lg:hidden"
        >
          <div className="mx-auto flex max-w-2xl items-center justify-between gap-2.5">
            <button
              type="button"
              onClick={() =>
                document.getElementById("sale-checkout-panel")?.scrollIntoView({ behavior: "smooth", block: "start" })
              }
              className="min-w-0 text-left"
              title="Ver cliente, forma de pago y desglose"
            >
              <span className="block truncate text-[11px] font-medium text-pf-text-tertiary">
                {lines.length} {lines.length === 1 ? "prod." : "prods."} · {saleTermsLabel(terms)}
              </span>
              <span className="block text-xl font-bold leading-tight tabular-nums text-pf-text">
                {formatMoney(sym, totals.total)}
              </span>
            </button>

            <div className="flex shrink-0 items-center gap-1.5">
              <Button
                type="button"
                variant="secondary"
                className="min-h-11 gap-1.5 px-3 text-xs font-bold"
                onClick={() => openCheckout({ destination: "ticket" })}
                disabled={busy || !canSubmitSaleLines || loadingSale || cashRequiredBlocked || cashRequiredLoading}
                title={isEditMode ? "Guardar cambios sin imprimir" : "Cobrar sin imprimir"}
              >
                <Save className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                <span>{isEditMode ? "Guardar" : "Sin imp."}</span>
              </Button>
              <Button
                type="button"
                variant="primary"
                className="min-h-11 gap-1.5 px-4 text-sm font-bold"
                onClick={() => openCheckout({ destination: "ticket", autoPrintTicket: true })}
                disabled={busy || !canSubmitSaleLines || loadingSale || cashRequiredBlocked || cashRequiredLoading}
              >
                <Printer className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                <span>{isEditMode ? "Guardar" : "Cobrar"}</span>
              </Button>
            </div>
          </div>
        </div>
        {/* Teclas de uso diario a la vista (solo con teclado: en pantallas táctiles se ocultan). */}
        <div
          aria-label="Atajos de teclado"
          className="mt-4 hidden flex-wrap items-center gap-x-5 gap-y-1.5 rounded-xl border border-pf-border bg-pf-surface-muted px-4 py-2.5 text-xs font-medium text-pf-text-secondary lg:flex"
        >
          {(
            [
              ["F2", "Cliente"],
              ["F4", "Catálogo"],
              ["F5", isEditMode ? "Guardar cambios" : "Cobrar sin imprimir"],
              ["F8", "Cobrar e imprimir"],
              ["F10", "Quitar línea"],
              ["F11", "Vaciar"],
            ] as const
          ).map(([key, label]) => (
            <span key={key} className="inline-flex items-center gap-1.5">
              <kbd className="rounded border border-pf-border bg-pf-surface-elevated px-1.5 py-0.5 font-sans text-xs font-bold text-pf-text">
                {key}
              </kbd>
              {label}
            </span>
          ))}
        </div>
        <Modal
          open={customerSearchOpen}
          title="Buscar cliente"
          onClose={() => {
            setCustomerSearchOpen(false);
            window.setTimeout(() => getQuickAddInput()?.focus({ preventScroll: true }), 40);
          }}
          wide
          maxWidthClass="sm:max-w-2xl"
        >
          <div
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              const n = filteredPickCustomers.length;
              // Con resultados y texto escrito, la última fila es «Crear cliente «texto»» (índice n).
              const total = n + (n > 0 && customerSearchQ.trim() ? 1 : 0);
              if (e.key === "ArrowDown") {
                e.preventDefault();
                if (total === 0) return;
                setCustomerPickHighlight((h) => Math.min(h + 1, total - 1));
                return;
              }
              if (e.key === "ArrowUp") {
                e.preventDefault();
                if (n === 0) return;
                setCustomerPickHighlight((h) => Math.max(h - 1, 0));
                return;
              }
              if (e.key === "Enter" && n > 0) {
                e.preventDefault();
                if (customerPickHighlight >= n) {
                  openNewCustomerFromSearch();
                  return;
                }
                applyCustomer(filteredPickCustomers[customerPickHighlight]!);
                setCustomerSearchOpen(false);
                window.setTimeout(() => getQuickAddInput()?.focus({ preventScroll: true }), 40);
                return;
              }
              // Sin resultados, Enter crea el cliente con lo escrito; F6 lo crea siempre.
              if ((e.key === "Enter" && n === 0 && customerSearchQ.trim()) || e.key === "F6") {
                e.preventDefault();
                e.stopPropagation();
                openNewCustomerFromSearch();
              }
            }}
          >
            <div className="mb-3 flex justify-end">
              <Button
                type="button"
                variant="secondary"
                className="!min-h-10 gap-1.5 text-sm"
                onClick={openNewCustomerFromSearch}
                title="Crear un cliente nuevo (F6)"
              >
                <UserPlus className="h-4 w-4" strokeWidth={2} aria-hidden />
                Nuevo cliente
                <kbd className="rounded border border-pf-border bg-pf-surface px-1.5 py-0.5 font-sans text-[11px] font-semibold text-pf-text-tertiary">
                  F6
                </kbd>
              </Button>
            </div>
            <Field label="Código, nombre, teléfono o RTN">
              <Input
                ref={customerSearchInputRef}
                value={customerSearchQ}
                onChange={(e) => setCustomerSearchQ(e.target.value)}
                placeholder="Escriba para filtrar… (↓ ↑ mover · Enter elegir · Esc cerrar)"
                autoComplete="off"
                autoFocus
              />
            </Field>
            <ul className={`mt-3 max-h-[min(400px,55vh)] divide-y divide-pf-border/70 overflow-y-auto rounded-lg border border-pf-border ${filteredPickCustomers.length === 0 ? "hidden" : ""}`}>
              {filteredPickCustomers.map((c, idx) => (
                <li key={c.id}>
                  <button
                    type="button"
                    data-customer-pick-index={idx}
                    className={`flex w-full flex-col gap-0.5 px-3 py-2.5 text-left transition hover:bg-pf-primary-soft/50 ${
                      idx === customerPickHighlight
                        ? "bg-pf-primary-soft shadow-[inset_4px_0_0_0_var(--pf-primary)] ring-2 ring-inset ring-pf-primary"
                        : ""
                    }`}
                    onClick={() => {
                      setCustomerPickHighlight(idx);
                      applyCustomer(c);
                      setCustomerSearchOpen(false);
                      window.setTimeout(() => getQuickAddInput()?.focus({ preventScroll: true }), 40);
                    }}
                  >
                    <span className="font-semibold text-pf-text">{c.name}</span>
                    <span className="text-xs text-pf-text-tertiary">
                      {[
                        c.code && c.code !== "0" ? `Cód. ${c.code}` : null,
                        c.phone,
                        c.taxId,
                      ]
                        .filter(Boolean)
                        .join(" · ") || "—"}
                    </span>
                  </button>
                </li>
              ))}
              {customerSearchQ.trim() ? (
                <li>
                  <button
                    type="button"
                    data-customer-pick-index={filteredPickCustomers.length}
                    className={`flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm font-semibold text-pf-primary transition hover:bg-pf-primary-soft/50 ${
                      customerPickHighlight === filteredPickCustomers.length
                        ? "bg-pf-primary-soft shadow-[inset_4px_0_0_0_var(--pf-primary)] ring-2 ring-inset ring-pf-primary"
                        : ""
                    }`}
                    onClick={openNewCustomerFromSearch}
                  >
                    <UserPlus className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                    Crear cliente «{customerSearchQ.trim()}»
                    <kbd className="ml-auto rounded border border-pf-border bg-pf-surface px-1.5 py-0.5 font-sans text-[11px] font-semibold text-pf-text-tertiary">
                      F6
                    </kbd>
                  </button>
                </li>
              ) : null}
            </ul>
            {filteredPickCustomers.length === 0 ? (
              <div className="mt-3 flex flex-col items-center gap-2 rounded-lg border border-dashed border-pf-border px-4 py-5 text-center">
                <p className="text-sm text-pf-text-secondary">
                  {customerSearchQ.trim() ? `No hay clientes con «${customerSearchQ.trim()}».` : "Todavía no hay clientes guardados."}
                </p>
                <Button type="button" onClick={openNewCustomerFromSearch} className="!min-h-10 gap-1.5 text-sm">
                  <UserPlus className="h-4 w-4" strokeWidth={2} aria-hidden />
                  {customerSearchQ.trim() ? `Crear cliente «${customerSearchQ.trim()}»` : "Crear cliente"}
                </Button>
                {customerSearchQ.trim() ? (
                  <p className="text-xs text-pf-text-tertiary">o presione Enter</p>
                ) : null}
              </div>
            ) : null}
            <p className="pf-keyboard-hint mt-2.5 text-xs font-medium text-pf-text-tertiary">
              Teclado: <kbd className="rounded border border-pf-control-border bg-pf-surface px-1.5 py-0.5 font-sans">↓</kbd>{" "}
              <kbd className="rounded border border-pf-control-border bg-pf-surface px-1.5 py-0.5 font-sans">↑</kbd> mover ·{" "}
              <kbd className="rounded border border-pf-control-border bg-pf-surface px-1.5 py-0.5 font-sans">Enter</kbd> elegir ·{" "}
              <kbd className="rounded border border-pf-control-border bg-pf-surface px-1.5 py-0.5 font-sans">Esc</kbd> cerrar
            </p>
          </div>
        </Modal>

        <Modal
          open={saleDatePickerOpen}
          title="Fecha y hora del documento"
          onClose={() => setSaleDatePickerOpen(false)}
        >
          <p className="mb-3 text-sm text-pf-muted">
            Esta fecha se guardará en la factura al cobrar (con o sin imprimir)
            (informes y caja la usan como fecha de venta).
          </p>
          <Input
            type="datetime-local"
            value={saleDateDraft}
            onChange={(e) => setSaleDateDraft(e.target.value)}
            className="w-full min-h-[44px] max-w-md"
          />
          <div className="mt-4 flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              onClick={() => setSaleDatePickerOpen(false)}
            >
              Cancelar
            </Button>
            <Button
              type="button"
              onClick={() => {
                const d = new Date(saleDateDraft);
                if (Number.isNaN(d.getTime())) {
                  setErr("Fecha u hora no válida.");
                  return;
                }
                setDocumentSaleDate(d);
                setSaleDateManual(true);
                setSaleDatePickerOpen(false);
                setErr("");
              }}
            >
              Aplicar
            </Button>
          </div>
        </Modal>

        <CustomerModal
          open={customerCatalogModal.kind !== "closed"}
          existingCustomerId={
            customerCatalogModal.kind === "edit" ? customerId : null
          }
          initialValues={
            customerCatalogModal.kind === "new"
              ? customerCatalogModal.prefill ?? customerCreateInitialValues
              : undefined
          }
          onClose={() => setCustomerCatalogModal({ kind: "closed" })}
          onSaved={(customer) => {
            setCustomerPickList((list) => [...list.filter((item) => item.id !== customer.id), customer]);
            applyCustomer(customer);
          }}
        />

        <Modal
          open={productSearchOpen}
          title="Buscar producto"
          onClose={() => {
            setProductSearchOpen(false);
            window.setTimeout(() => getQuickAddInput()?.focus({ preventScroll: true }), 40);
          }}
          wide
          maxWidthClass="sm:max-w-5xl"
        >
          <div
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              // F3 crea el producto siempre; sin resultados, Enter lo crea con lo escrito.
              const canCreateHere =
                canEditProducts &&
                (e.key === "F3" ||
                  (e.key === "Enter" &&
                    !productSearchLoading &&
                    productSearchRows.length === 0 &&
                    productSearchQ.trim() !== "" &&
                    (e.target as HTMLElement)?.tagName === "INPUT"));
              if (canCreateHere) {
                e.preventDefault();
                e.stopPropagation();
                openNewProductFromSearch();
                return;
              }
              if (productSearchLoading || productSearchRows.length === 0) return;
              if ((e.target as HTMLElement)?.tagName === "SELECT") return;
              const n = productSearchRows.length;
              // Con permiso y texto escrito, la última fila es «Crear producto «texto»» (índice n).
              const total = n + (canEditProducts && productSearchQ.trim() ? 1 : 0);
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setProductSearchHighlight((h) => Math.min(h + 1, total - 1));
                return;
              }
              if (e.key === "ArrowUp") {
                e.preventDefault();
                setProductSearchHighlight((h) => Math.max(h - 1, 0));
                return;
              }
              if (e.key === "Enter") {
                e.preventDefault();
                if (productSearchHighlight >= n) {
                  openNewProductFromSearch();
                  return;
                }
                const p = productSearchRows[productSearchHighlight];
                if (!p) return;
                addProductToSale(p, { focusAfterAdd: posBehavior.barcodeFocusAfterAdd });
                setProductSearchOpen(false);
                window.setTimeout(() => getQuickAddInput()?.focus({ preventScroll: true }), 40);
              }
            }}
          >
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-12 lg:items-end">
            <Field
              label="Buscar por nombre, código, código de barras o código rápido"
              className="lg:col-span-5 min-w-0"
            >
              <Input
                ref={productSearchInputRef}
                value={productSearchQ}
                onChange={(e) => setProductSearchQ(e.target.value)}
                placeholder="Escriba para filtrar… (↓ ↑ mover · Enter agregar)"
                autoFocus
              />
            </Field>
            <Field label="Proveedor" className="lg:col-span-4 min-w-0">
              <Select
                value={productSupplierId}
                onChange={(e) => setProductSupplierId(e.target.value)}
              >
                <option value="">Todos los proveedores</option>
                {productSuppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="flex flex-wrap items-center gap-3 lg:col-span-3">
              <label className="flex cursor-pointer items-center gap-2 text-sm font-medium text-pf-text-secondary">
                <input
                  type="checkbox"
                  checked={productInStockOnly}
                  onChange={(e) => setProductInStockOnly(e.target.checked)}
                  className="h-4 w-4 rounded border-pf-border text-pf-primary"
                />
                Solo con existencia
              </label>
              <button
                type="button"
                className="text-sm font-semibold text-pf-primary-hover underline-offset-2 hover:underline"
                onClick={() => {
                  setProductSearchQ("");
                  setProductSupplierId("");
                  setProductInStockOnly(false);
                }}
              >
                Limpiar búsqueda
              </button>
              {canEditProducts ? (
                <Button
                  type="button"
                  variant="secondary"
                  className="!min-h-10 gap-1.5 text-sm"
                  onClick={openNewProductFromSearch}
                  title="Crear un producto nuevo (F3)"
                >
                  <Plus className="h-4 w-4" strokeWidth={2} aria-hidden />
                  Nuevo producto
                  <kbd className="rounded border border-pf-border bg-pf-surface px-1.5 py-0.5 font-sans text-[11px] font-semibold text-pf-text-tertiary">
                    F3
                  </kbd>
                </Button>
              ) : null}
            </div>
          </div>

          {productSearchErr ? (
            <p className="mt-3 text-sm text-pf-danger">{productSearchErr}</p>
          ) : null}

          <div className="mt-3 max-h-[min(65vh,560px)] overflow-auto rounded-xl border border-pf-border bg-pf-surface-elevated shadow-sm">
            <table className="w-full min-w-[900px] text-sm">
              <thead className="sticky top-0 z-10">
                <tr className="pf-table-thead text-left text-xs font-semibold">
                  <th className="px-3 py-2.5">Código</th>
                  <th className="px-3 py-2.5">Descripción</th>
                  <th className="px-3 py-2.5">Und.</th>
                  {posBehavior.showStockWhileSelling ? (
                    <th className="px-3 py-2.5 text-right">Exist.</th>
                  ) : null}
                  <th className="px-3 py-2.5 text-right">Precio</th>
                  <th className="px-3 py-2.5">Categoría</th>
                  <th className="px-3 py-2.5">Ubicación</th>
                  <th className="px-3 py-2.5">Cód. rápido</th>
                  <th className="px-3 py-2.5 text-right">ISV %</th>
                </tr>
              </thead>
              <tbody className="pf-table-body">
                {productSearchLoading ? (
                  <tr>
                    <td
                      colSpan={posBehavior.showStockWhileSelling ? 9 : 8}
                      className="px-4 py-12 text-center text-pf-muted"
                    >
                      Cargando…
                    </td>
                  </tr>
                ) : productSearchRows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={posBehavior.showStockWhileSelling ? 9 : 8}
                      className="px-4 py-12 text-center text-pf-muted"
                    >
                      <div className="flex flex-col items-center gap-2">
                        <span>
                          {productSearchQ.trim()
                            ? `No hay productos con «${productSearchQ.trim()}».`
                            : "No hay productos para mostrar. Ajuste filtros o la búsqueda."}
                        </span>
                        {canEditProducts && productSearchQ.trim() ? (
                          <>
                            <Button type="button" onClick={openNewProductFromSearch} className="!min-h-10 gap-1.5 text-sm">
                              <Plus className="h-4 w-4" strokeWidth={2} aria-hidden />
                              Crear producto «{productSearchQ.trim()}»
                            </Button>
                            <span className="text-xs text-pf-text-tertiary">o presione Enter</span>
                          </>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ) : (
                  productSearchRows.map((p, idx) => {
                    const outOfStock =
                      posBehavior.showStockWhileSelling &&
                      tracksStock(p) &&
                      p.stock <= 0;
                    const isHi = idx === productSearchHighlight;
                    return (
                      <tr
                        key={p.id}
                        data-product-search-row={idx}
                        tabIndex={-1}
                        className={`pf-table-row cursor-pointer transition hover:bg-pf-primary-soft/50 ${outOfStock ? "bg-pf-danger-soft/20 opacity-70" : ""} ${
                          isHi
                            ? "bg-pf-primary-soft shadow-[inset_4px_0_0_0_var(--pf-primary)] ring-2 ring-inset ring-pf-primary"
                            : ""
                        }`}
                        onClick={() => {
                          setProductSearchHighlight(idx);
                          addProductToSale(p, { focusAfterAdd: posBehavior.barcodeFocusAfterAdd });
                          setProductSearchOpen(false);
                          window.setTimeout(() => getQuickAddInput()?.focus({ preventScroll: true }), 40);
                        }}
                      >
                        <td className="whitespace-nowrap px-3 py-2 font-mono text-xs text-pf-text-tertiary">
                          {p.sku}
                        </td>
                        <td className="max-w-[280px] px-3 py-2">
                          <span className="font-medium text-pf-text">
                            {p.name}
                          </span>
                          {outOfStock && (
                            <span className="ml-2 inline-flex items-center gap-1 rounded-full bg-pf-danger-soft/60 px-2 py-0.5 text-[10px] font-semibold text-pf-danger">
                              <AlertTriangle className="h-3 w-3" />
                              Sin stock
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-pf-text-secondary">
                          {p.unit}
                        </td>
                        {posBehavior.showStockWhileSelling ? (
                          <td
                            className={`px-3 py-2 text-right tabular-nums ${outOfStock ? "font-semibold text-pf-danger" : ""}`}
                          >
                            {p.stock}
                          </td>
                        ) : null}
                        <td className="px-3 py-2 text-right tabular-nums font-medium">
                          {formatMoney(sym, p.price)}
                        </td>
                        <td className="px-3 py-2 text-pf-text-tertiary">
                          {p.category ?? "—"}
                        </td>
                        <td className="px-3 py-2 text-pf-text-tertiary">
                          {p.location ?? "—"}
                        </td>
                        <td className="px-3 py-2 font-mono text-xs text-pf-text-tertiary">
                          {p.quickCode ?? "—"}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          {p.taxPercent}
                        </td>
                      </tr>
                    );
                  })
                )}
                {!productSearchLoading && productSearchRows.length > 0 && canEditProducts && productSearchQ.trim() ? (
                  <tr
                    data-product-search-row={productSearchRows.length}
                    className={`cursor-pointer ${
                      productSearchHighlight === productSearchRows.length
                        ? "bg-pf-primary-soft shadow-[inset_4px_0_0_0_var(--pf-primary)]"
                        : "hover:bg-pf-primary-soft/50"
                    }`}
                    onClick={openNewProductFromSearch}
                  >
                    <td colSpan={posBehavior.showStockWhileSelling ? 9 : 8} className="px-3 py-2.5">
                      <span className="flex items-center gap-2 text-sm font-semibold text-pf-primary">
                        <Plus className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                        Crear producto «{productSearchQ.trim()}»
                        <kbd className="rounded border border-pf-border bg-pf-surface px-1.5 py-0.5 font-sans text-[11px] font-semibold text-pf-text-tertiary">
                          F3
                        </kbd>
                      </span>
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
          <p className="pf-keyboard-hint mt-2.5 text-xs font-medium text-pf-text-tertiary">
            Teclado: <kbd className="rounded border border-pf-control-border bg-pf-surface px-1.5 py-0.5 font-sans">↓</kbd>{" "}
            <kbd className="rounded border border-pf-control-border bg-pf-surface px-1.5 py-0.5 font-sans">↑</kbd> mover ·{" "}
            <kbd className="rounded border border-pf-control-border bg-pf-surface px-1.5 py-0.5 font-sans">Enter</kbd> agregar a la venta ·{" "}
            <kbd className="rounded border border-pf-control-border bg-pf-surface px-1.5 py-0.5 font-sans">Esc</kbd> cerrar
          </p>
          </div>
        </Modal>

        <Modal
          open={pickLineForEditOpen}
          title="¿Qué producto editar?"
          onClose={() => setPickLineForEditOpen(false)}
        >
          <p className="mb-3 text-sm text-pf-muted">
            Hay varias líneas en la venta. Elija cuál desea abrir en el
            catálogo.
          </p>
          <div
            ref={pickLinePanelRef}
            tabIndex={-1}
            className="outline-none focus-visible:ring-2 focus-visible:ring-pf-primary focus-visible:ring-offset-2"
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              const n = lines.length;
              if (n === 0) return;
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setPickLineHighlight((h) => Math.min(h + 1, n - 1));
                return;
              }
              if (e.key === "ArrowUp") {
                e.preventDefault();
                setPickLineHighlight((h) => Math.max(h - 1, 0));
                return;
              }
              if (e.key === "Enter") {
                e.preventDefault();
                const l = lines[pickLineHighlight];
                if (!l) return;
                setPickLineForEditOpen(false);
                setCatalogModal({ kind: "edit", productId: l.productId });
              }
            }}
          >
            <ul className="max-h-[min(360px,50vh)] space-y-2 overflow-y-auto">
              {lines.map((l, idx) => (
                <li key={l.productId}>
                  <button
                    type="button"
                    data-pick-line-index={idx}
                    className={`w-full rounded-lg border border-pf-border bg-pf-surface-elevated px-3 py-2.5 text-left text-sm transition hover:bg-pf-primary-soft/40 ${
                      idx === pickLineHighlight
                        ? "bg-pf-primary-soft/50 ring-2 ring-inset ring-pf-primary"
                        : ""
                    }`}
                    onClick={() => {
                      setPickLineHighlight(idx);
                      setPickLineForEditOpen(false);
                      setCatalogModal({ kind: "edit", productId: l.productId });
                    }}
                  >
                    <span className="font-mono text-xs text-pf-muted">
                      {l.product.sku}
                    </span>
                    <span className="ml-2 font-medium text-pf-text">
                      {l.product.name}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </Modal>

        <AdminPasswordDialog
          open={priceAuthOpen}
          title="Autorizar precio o descuento"
          reason="Para cambiar el precio o dar un descuento en esta venta, un administrador debe escribir su clave. Queda anotado en la bitácora."
          onClose={() => setPriceAuthOpen(false)}
          onApproved={(pw) => {
            setPriceAuth(pw);
            setPriceAuthOpen(false);
          }}
        />

        <ConfirmDialog
          open={confirmClearOpen}
          title="¿Vaciar la venta?"
          confirmLabel="Vaciar venta"
          onConfirm={clearLines}
          onClose={() => setConfirmClearOpen(false)}
        >
          Se quitarán {lines.length} {lines.length === 1 ? "producto" : "productos"} de esta venta. No se puede deshacer.
        </ConfirmDialog>

        <NewProductModal
          open={catalogModal.kind !== "closed"}
          existingProductId={
            catalogModal.kind === "edit" ? catalogModal.productId : null
          }
          initialValues={catalogModal.kind === "new" ? catalogModal.prefill : undefined}
          onClose={() => setCatalogModal({ kind: "closed" })}
          onSaved={(p) => void addProductById(p.id)}
          onUpdated={refreshLinesWithProduct}
        />

        <Modal
          open={checkoutOpen}
          title={
            isCreditSaleTerm(terms)
              ? "Abono inicial"
              : isNonCashImmediateSaleTerm(terms)
                ? nonCashCheckoutCopy(terms).title
                : "Cobrar Factura"
          }
          onClose={() => {
            setCheckoutOpen(false);
            setErr("");
          }}
          maxWidthClass="sm:max-w-md"
        >
          {(() => {
            const creditCheckout = isCreditSaleTerm(terms);
            const transferCheckout = terms === "TRANSFERENCIA";
            const nonCashCheckout = isNonCashImmediateSaleTerm(terms);
            const nonCashCopy = nonCashCheckoutCopy(terms);
            const total = totals.total;
            const received = Number(checkoutAmountReceived) || 0;
            const cambio = Math.max(0, received - total);
            const saldo = Math.max(0, total - received);
            const excede = Math.max(0, received - total);
            return (
              <div className="space-y-4">
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-4 rounded-xl border border-pf-border bg-pf-primary-soft/25 px-4 py-3">
                    <span className="text-sm font-semibold text-pf-text-tertiary">
                      Total
                    </span>
                    <span className="text-2xl font-semibold tabular-nums tracking-tight text-pf-text">
                      {formatMoney(sym, total)}
                    </span>
                  </div>

                  {transferCheckout ? (
                    <div className="space-y-1.5">
                      <label htmlFor="checkout-reference" className="text-sm font-semibold text-pf-text-tertiary">
                        Número de transferencia
                      </label>
                      <Input
                        ref={checkoutAmountInputRef}
                        id="checkout-reference"
                        className="text-lg font-semibold"
                        value={checkoutReference}
                        maxLength={60}
                        onChange={(e) => {
                          setCheckoutReference(e.target.value);
                          setErr("");
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            if (!busy) confirmCheckout();
                          }
                        }}
                        placeholder="Ej. 123456789"
                        autoComplete="off"
                      />
                      <p className="text-xs text-pf-muted">Sale impreso en la factura. Esta venta no suma al efectivo de la caja.</p>
                    </div>
                  ) : nonCashCheckout ? (
                    <p className="text-sm text-pf-text-secondary">{nonCashCopy.hint}</p>
                  ) : (
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between gap-4 rounded-xl border-2 border-pf-primary/50 bg-white px-4 py-3">
                        <label
                          htmlFor="checkout-amount"
                          className="text-sm font-semibold text-pf-text-secondary"
                        >
                          {creditCheckout ? "Abono inicial" : "¿Con cuánto paga?"}
                        </label>
                        <Input
                          ref={checkoutAmountInputRef}
                          id="checkout-amount"
                          type="number"
                          step="any"
                          min={0}
                          className="max-w-[180px] text-right text-xl font-semibold"
                          value={checkoutAmountReceived}
                          onChange={(e) => {
                            setCheckoutAmountReceived(e.target.value);
                            setErr("");
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              if (!busy) {
                                if (creditCheckout) confirmCreditCheckout();
                                else confirmCheckout();
                              }
                            }
                          }}
                          placeholder={total.toFixed(2)}
                          autoComplete="off"
                        />
                      </div>
                      {!creditCheckout ? (
                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                          <button
                            type="button"
                            onClick={() => {
                              setCheckoutAmountReceived(total.toFixed(2));
                              setErr("");
                              checkoutAmountInputRef.current?.focus();
                            }}
                            className="min-h-10 rounded-lg border border-pf-control-border bg-pf-surface-elevated px-2.5 text-sm font-semibold text-pf-text hover:bg-pf-surface"
                          >
                            Exacto
                          </button>
                          {[100, 200, 500].filter((b) => b >= total || b === 500).slice(0, 3).map((bill) => (
                            <button
                              key={bill}
                              type="button"
                              onClick={() => {
                                setCheckoutAmountReceived(String(bill));
                                setErr("");
                                checkoutAmountInputRef.current?.focus();
                              }}
                              className="min-h-10 rounded-lg border border-pf-control-border bg-pf-surface-elevated px-2.5 text-sm font-semibold tabular-nums text-pf-text hover:bg-pf-surface"
                            >
                              {formatMoney(sym, bill)}
                            </button>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  )}

                  {!creditCheckout && !nonCashCheckout && (
                    <div
                      className={`flex items-center justify-between gap-4 rounded-xl border px-4 py-3 ${
                        cambio > 0
                          ? "border-pf-success-soft bg-pf-success-soft"
                          : "border-pf-border bg-pf-surface-elevated"
                      }`}
                    >
                      <span className="text-sm font-semibold text-pf-text-tertiary">
                        Cambio
                      </span>
                      <span
                        className={`text-xl font-semibold tabular-nums ${cambio > 0 ? "text-pf-success" : "text-pf-text-tertiary"}`}
                      >
                        {formatMoney(sym, cambio)}
                      </span>
                    </div>
                  )}

                  {!nonCashCheckout && <div
                    className={`flex items-center justify-between gap-4 rounded-xl border px-4 py-3 ${
                      saldo > 0
                        ? "border-pf-warning-soft bg-pf-warning-soft"
                        : "border-pf-border bg-pf-surface-elevated"
                    }`}
                  >
                    <span className="text-sm font-semibold text-pf-text-tertiary">
                      Saldo
                    </span>
                    <span
                      className={`text-xl font-semibold tabular-nums ${saldo > 0 ? "text-pf-warning" : "text-pf-text-tertiary"}`}
                    >
                      {formatMoney(sym, saldo)}
                    </span>
                  </div>}

                  {creditCheckout && received === total && total > 0 ? (
                    <p className="rounded-xl border border-pf-info-soft bg-pf-info-soft px-3 py-2 text-sm font-medium text-pf-info">
                      El abono cubre todo el total. Puedes cambiar esta factura a contado antes de guardarla.
                    </p>
                  ) : null}

                  {creditCheckout && excede > 0 ? (
                    <p className="rounded-xl border border-pf-danger-soft bg-pf-danger-soft px-3 py-2 text-sm font-medium text-pf-danger">
                      El abono excede el total por {formatMoney(sym, excede)}.
                    </p>
                  ) : null}
                </div>

                {err ? (
                  <p className="text-sm font-medium text-pf-danger">{err}</p>
                ) : null}

                <Button
                  id="checkout-confirm-btn"
                  type="button"
                  className="w-full min-h-12 gap-3 text-base"
                  onClick={creditCheckout ? confirmCreditCheckout : confirmCheckout}
                  disabled={busy}
                >
                  <CheckCircle2
                    className="h-5 w-5 shrink-0"
                    strokeWidth={2.5}
                  />
                  {busy ? "Guardando…" : creditCheckout
                    ? received > 0 ? "Guardar con abono" : "Guardar a crédito"
                    : nonCashCheckout ? nonCashCopy.cta : "Cobrar Factura"}
                </Button>

                {checkoutOpts.autoPrintTicket && (
                  <p className="flex items-center justify-center gap-1.5 text-center text-xs text-pf-muted">
                    <Printer className="h-3.5 w-3.5 shrink-0" />
                    Tras cobrar verá solo el diálogo de impresión; no se abre
                    otra pestaña ni la página del comprobante.
                  </p>
                )}
              </div>
            );
          })()}
        </Modal>

        <Modal
          open={authorizedEdit !== null}
          title="Autorizar edición"
          onClose={() => {
            if (busy) return;
            setAuthorizedEdit(null);
            setEditPassword("");
            setErr("");
          }}
        >
          <form className="space-y-4" onSubmit={(e) => {
            e.preventDefault();
            if (authorizedEdit && editPassword && !busy) void saveSale(authorizedEdit, editPassword);
          }}>
            <label className="block space-y-1 text-sm">
              <span>Contraseña de administrador</span>
              <Input
                type="password"
                autoComplete="current-password"
                autoFocus
                required
                value={editPassword}
                onChange={(e) => setEditPassword(e.target.value)}
              />
            </label>
            {err ? <p role="alert" className="text-sm text-pf-danger">{err}</p> : null}
            <Button type="submit" disabled={busy || !editPassword} className="w-full">
              {busy ? "Guardando…" : "Autorizar y guardar"}
            </Button>
          </form>
        </Modal>

        <Modal
          open={creditFullPaymentConfirmOpen}
          title="Abono igual al total"
          onClose={() => setCreditFullPaymentConfirmOpen(false)}
          maxWidthClass="sm:max-w-md"
        >
          <div className="space-y-4">
            <p className="text-sm leading-6 text-pf-text-secondary">
              El abono inicial cubre el total completo de la factura. ¿Quieres cambiar el tipo de factura a contado?
            </p>
            <div className="rounded-xl border border-pf-border bg-pf-surface-elevated px-4 py-3">
              <div className="flex items-center justify-between gap-4 text-sm">
                <span className="font-semibold text-pf-text-tertiary">Total</span>
                <span className="text-lg font-semibold tabular-nums text-pf-text">{formatMoney(sym, totals.total)}</span>
              </div>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <Button
                type="button"
                variant="secondary"
                className="min-h-12"
                disabled={busy}
                onClick={() => {
                  const amount = totals.total;
                  setPaid(String(amount));
                  setCreditFullPaymentConfirmOpen(false);
                  setCheckoutOpen(false);
                  void saveSale({ ...checkoutOpts, paidOverride: amount });
                }}
              >
                Mantener plazo
              </Button>
              <Button
                type="button"
                className="min-h-12"
                disabled={busy || !posBehavior.allowedSaleTerms.includes("CONTADO")}
                onClick={() => {
                  if (!posBehavior.allowedSaleTerms.includes("CONTADO")) return;
                  setPaid("");
                  setTerms("CONTADO");
                  setCreditFullPaymentConfirmOpen(false);
                  setCheckoutOpen(false);
                  void saveSale({ ...checkoutOpts, termsOverride: "CONTADO" });
                }}
              >
                {posBehavior.allowedSaleTerms.includes("CONTADO") ? "Cambiar a contado" : "Contado desactivado"}
              </Button>
            </div>
          </div>
        </Modal>
      </div>
      )}
    </div>
  );
}
