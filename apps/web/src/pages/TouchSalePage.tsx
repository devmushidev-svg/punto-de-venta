import {
  CalendarClock,
  CheckCircle2,
  Eraser,
  Minus,
  Monitor,
  Plus,
  Printer,
  Save,
  Search,
  ShoppingCart,
  Star,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ApiError, apiFetch } from "../api/client";
import { SaleCashOpening } from "../components/CashOpeningForm";
import { defaultSaleCustomer } from "../lib/defaultCustomer";
import { loadSaleCashSessions, type CashSessionOption } from "../lib/saleCashSessions";
import { useAuth } from "../auth/AuthContext";
import { useSaleDocumentToolbarSetter } from "../layouts/SaleDocumentToolbarContext";
import { Button, Field, Input, Modal, Select } from "../components/ui";
import { formatMoney } from "../lib/format";
import { defaultQtyForNewLine, tracksStock } from "../lib/saleLineHelpers";
import {
  isCreditSaleTerm,
  isNonCashImmediateSaleTerm,
  nonCashCheckoutCopy,
  SALE_TERMS_OPTIONS,
} from "../lib/saleTerms";
import { printSaleTicketInHiddenFrame } from "../lib/ticketPrint";
import { submitSale, isOfflineError } from "../lib/offlineSales";
import { DEFAULT_POS_BEHAVIOR, parsePosBehavior, type PosBehavior } from "../lib/posBehavior";
import { SellerPicker } from "../components/SellerPicker";
import { resolveProductUnitPrice } from "../lib/volumePrice";
import type { Customer, Product, Sale } from "../types";
import { isGenericCustomerName, planSaleCustomer } from "../lib/saleCustomer";
import { SaleTermsOptions } from "../components/SaleTermsOptions";
import { ConfirmDialog } from "../components/ConfirmDialog";

function roundMoney2(n: number): number {
  return Math.round(n * 100) / 100;
}

function toDatetimeLocalValue(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const y = d.getFullYear();
  const m = pad(d.getMonth() + 1);
  const day = pad(d.getDate());
  const h = pad(d.getHours());
  const min = pad(d.getMinutes());
  return `${y}-${m}-${day}T${h}:${min}`;
}

type Line = {
  productId: string;
  product: Product;
  qty: number;
  unitPrice: number;
  discountPercent: number;
};

type Toast = { message: string; kind: "success" | "print" };


export function TouchSalePage() {
  const setSaleToolbar = useSaleDocumentToolbarSetter();
  const { token, organization, user } = useAuth();
  const navigate = useNavigate();
  const sym = organization?.currencySymbol ?? "L";
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [customerId, setCustomerId] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [customerAddress, setCustomerAddress] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [customerTaxId, setCustomerTaxId] = useState("");
  const [priceTier, setPriceTier] = useState(1);
  const [terms, setTerms] = useState("CONTADO");
  const [paid, setPaid] = useState("");
  const [notes, setNotes] = useState("");
  const [sellerName, setSellerName] = useState("");
  const [documentSaleDate, setDocumentSaleDate] = useState(() => new Date());
  // Sin «Editar fecha», la venta lleva la hora del cobro, no la de cuando se vació la pantalla.
  const [saleDateManual, setSaleDateManual] = useState(false);
  const [saleDatePickerOpen, setSaleDatePickerOpen] = useState(false);
  const [saleDateDraft, setSaleDateDraft] = useState("");
  const [search, setSearch] = useState("");
  const [products, setProducts] = useState<Product[]>([]);
  const [favIds, setFavIds] = useState<string[]>([]);
  const [lines, setLines] = useState<Line[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [showCart, setShowCart] = useState(false);
  const [saleInfoOpen, setSaleInfoOpen] = useState(false);

  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [checkoutAmount, setCheckoutAmount] = useState("");
  const [checkoutReference, setCheckoutReference] = useState("");
  const [checkoutMode, setCheckoutMode] = useState<"save" | "print">("save");
  const checkoutAmountRef = useRef<HTMLInputElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const [toast, setToast] = useState<Toast | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [posBehavior, setPosBehavior] = useState<PosBehavior>(DEFAULT_POS_BEHAVIOR);
  const [cashSessionChecked, setCashSessionChecked] = useState(false);
  const [cashSessionOpen, setCashSessionOpen] = useState(false);
  const [cashSessions, setCashSessions] = useState<CashSessionOption[]>([]);
  const [cashSessionId, setCashSessionId] = useState("");
  const [cashSessionError, setCashSessionError] = useState("");
  const cashRequiredBlocked = cashSessionChecked && !cashSessionOpen;
  const cashRequiredLoading = !cashSessionChecked;

  const refreshCashSession = useCallback(async () => {
    if (!token || !user) {
      setCashSessionChecked(true);
      setCashSessionOpen(false);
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
  }, [token, user]);

  const showToast = useCallback((message: string, kind: Toast["kind"]) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ message, kind });
    toastTimerRef.current = setTimeout(() => setToast(null), 3500);
  }, []);

  const loadPosBehavior = useCallback(() => {
    if (!token) return;
    apiFetch<{ general: { posBehavior?: unknown } }>("/api/settings", { token }).then((s) => {
      setPosBehavior(parsePosBehavior(s.general?.posBehavior));
    });
  }, [token]);

  function applyCustomer(c: Customer) {
    setCustomerId(c.id);
    setCustomerName(c.name);
    setCustomerAddress(c.address ?? "");
    setCustomerPhone(c.phone ?? "");
    setCustomerTaxId(c.taxId ?? "");
    const dt = c.defaultPriceTier;
    if (dt != null && dt >= 1 && dt <= 4) {
      const tier = Math.trunc(dt);
      setPriceTier(tier);
      setLines((prev) =>
        prev.map((l) => ({
          ...l,
          unitPrice: resolveProductUnitPrice(l.product, l.qty, tier),
        }))
      );
    }
  }

  useEffect(() => {
    if (!token) return;
    apiFetch<Customer[]>("/api/customers", { token }).then((c) => {
      setCustomers(c);
      const def = defaultSaleCustomer(c);
      if (def) applyCustomer(def);
      else {
        setCustomerId("");
        setCustomerName("");
        setCustomerAddress("");
        setCustomerPhone("");
        setCustomerTaxId("");
      }
    });
    loadPosBehavior();
    // Los favoritos son de cada usuario, no de la empresa.
    apiFetch<{ productIds: string[] }>("/api/settings/touch-favorites", { token })
      .then((r) => setFavIds(r.productIds.filter((x) => typeof x === "string")))
      .catch(() => setFavIds([]));
    apiFetch<Product[]>("/api/products?touch=1&forPos=1", { token }).then(setProducts).catch(() => setProducts([]));
  }, [loadPosBehavior, token]);

  useEffect(() => {
    window.addEventListener("pf-settings-saved", loadPosBehavior);
    return () => window.removeEventListener("pf-settings-saved", loadPosBehavior);
  }, [loadPosBehavior]);

  useEffect(() => {
    refreshCashSession();
  }, [refreshCashSession]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return products;
    return products.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        (p.barcode && p.barcode.toLowerCase().includes(q)) ||
        (p.quickCode && p.quickCode.toLowerCase().includes(q))
    );
  }, [products, search]);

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

  const favorites = useMemo(() => {
    const set = new Set(favIds);
    return products.filter((p) => set.has(p.id));
  }, [products, favIds]);

  const qtyByProductId = useMemo(() => {
    const map = new Map<string, number>();
    for (const line of lines) {
      if (line.qty > 0) map.set(line.productId, line.qty);
    }
    return map;
  }, [lines]);

  function addProduct(p: Product) {
    setErr("");
    if (cashRequiredBlocked || cashRequiredLoading) {
      setErr("Abra una caja antes de agregar productos a una venta.");
      return;
    }
    if (!p.active || p.productType === "INSUMO") return;
    setLines((prev) => {
      const i = prev.findIndex((l) => l.productId === p.id);
      const qty = defaultQtyForNewLine(p, { allowOutOfStock: posBehavior.warnOutOfStock });
      if (i >= 0) {
        const current = prev[i];
        const nextQty = current.qty + qty;
        if (!posBehavior.warnOutOfStock && tracksStock(current.product) && nextQty > current.product.stock) {
          queueMicrotask(() =>
            setErr(`«${current.product.name}»: máximo ${current.product.stock} en existencia.`)
          );
          return prev;
        }
        const next = [...prev];
        next[i] = {
          ...current,
          qty: nextQty,
          unitPrice: resolveProductUnitPrice(current.product, nextQty, priceTier),
        };
        return next;
      }
      return [
        ...prev,
        {
          productId: p.id,
          product: p,
          qty,
          unitPrice: resolveProductUnitPrice(p, qty, priceTier),
          discountPercent: 0,
        },
      ];
    });
  }

  function removeOneProduct(productId: string) {
    setErr("");
    setLines((prev) => {
      const i = prev.findIndex((l) => l.productId === productId);
      if (i < 0) return prev;
      const line = prev[i];
      const step = line.product.esGranel ? 0.1 : 1;
      const nextQtyRaw = line.qty - step;
      const nextQty = line.product.esGranel ? Math.round(nextQtyRaw * 1000) / 1000 : Math.round(nextQtyRaw);
      if (nextQty <= 0) return prev.filter((_, index) => index !== i);
      const next = [...prev];
      next[i] = {
        ...line,
        qty: nextQty,
        unitPrice: resolveProductUnitPrice(line.product, nextQty, priceTier),
      };
      return next;
    });
  }

  function updateLineQty(i: number, delta: number) {
    setErr("");
    setLines((prev) => {
      const l = prev[i];
      const step = l.product.esGranel ? 0.1 : 1;
      let newQty = l.qty + delta * step;
      // El paso de 0.1 en granel arrastra error de coma flotante y se veia crudo en el carrito.
      newQty = l.product.esGranel ? Math.round(newQty * 1000) / 1000 : Math.round(newQty);
      if (newQty < 0) newQty = 0;
      if (!posBehavior.warnOutOfStock && tracksStock(l.product) && newQty > l.product.stock) {
        queueMicrotask(() =>
          setErr(`«${l.product.name}»: máximo ${l.product.stock} en existencia.`)
        );
        return prev;
      }
      const next = [...prev];
      next[i] = { ...next[i], qty: newQty, unitPrice: resolveProductUnitPrice(l.product, newQty, priceTier) };
      return next;
    });
  }

  function removeLine(i: number) {
    setLines((prev) => prev.filter((_, j) => j !== i));
  }

  const totals = useMemo(() => {
    let sub = 0;
    let tax = 0;
    for (const l of lines) {
      // El precio de catálogo ya incluye ISV, igual que en la venta normal y la API.
      const gross = l.unitPrice * l.qty * (1 - l.discountPercent / 100);
      const rate = l.product.taxPercent;
      const includedTax = Number.isFinite(rate) && rate > 0 ? gross * rate / (100 + rate) : 0;
      sub += gross - includedTax;
      tax += includedTax;
    }
    const rawTotal = sub + tax;
    if (!posBehavior.roundTotals) return { subtotal: sub, tax, total: rawTotal };
    return { subtotal: roundMoney2(sub), tax: roundMoney2(tax), total: roundMoney2(rawTotal) };
  }, [lines, posBehavior.roundTotals]);

  useEffect(() => {
    // El reloj de la pantalla sigue la hora real mientras nadie fije la fecha a mano.
    if (saleDateManual) return;
    const id = window.setInterval(() => setDocumentSaleDate(new Date()), 30_000);
    return () => window.clearInterval(id);
  }, [saleDateManual]);

  const saleDateDisplayStr = useMemo(
    () =>
      documentSaleDate.toLocaleString("es-HN", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      }),
    [documentSaleDate]
  );

  const cartLineCount = lines.length;
  const hasBillableLines = lines.some((l) => l.qty > 0);
  const termsLabel = SALE_TERMS_OPTIONS.find((o) => o.value === terms)?.label ?? terms;

  const persistFavorites = useCallback(
    async (nextIds: string[]) => {
      if (!token) return;
      setFavIds(nextIds);
      try {
        await apiFetch("/api/settings/touch-favorites", {
          method: "POST",
          body: JSON.stringify({ productIds: nextIds }),
          token,
        });
      } catch {
        /* keep local state */
      }
    },
    [token]
  );

  function toggleFavorite(id: string) {
    const next = favIds.includes(id) ? favIds.filter((x) => x !== id) : [...favIds, id];
    void persistFavorites(next);
  }

  function openCheckout(mode: "save" | "print") {
    if (!token || lines.length === 0) return;
    if (cashRequiredBlocked || cashRequiredLoading) {
      setErr("Abra una caja antes de cobrar esta venta.");
      return;
    }
    if (posBehavior.requireSeller && !sellerName.trim()) {
      setErr("Elija el vendedor que atendió la venta.");
      return;
    }
    setErr("");
    if (!lines.some((l) => l.qty > 0)) {
      setErr("Indique una cantidad mayor que cero en al menos una línea.");
      return;
    }
    if (isCreditSaleTerm(terms) && posBehavior.creditRequiresInitialPayment && !(Number(paid) > 0)) {
      setErr("Esta empresa exige un abono inicial para las ventas a plazo.");
      return;
    }
    if (!posBehavior.allowedSaleTerms.includes(terms)) {
      setErr("Este tipo de venta no está permitido en configuración.");
      return;
    }
    if (
      isCreditSaleTerm(terms) &&
      (!customerId.trim() || isGenericCustomerName(customers.find((c) => c.id === customerId)?.name ?? customerName))
    ) {
      setErr("Las ventas a crédito requieren un cliente registrado (no Consumidor final).");
      return;
    }
    const stockProblems = lines.filter((l) => tracksStock(l.product) && l.qty > l.product.stock);
    if (stockProblems.length > 0 && !posBehavior.warnOutOfStock) {
      const detail = stockProblems
        .map((l) =>
          l.product.stock <= 0
            ? `«${l.product.name}» sin existencia`
            : `«${l.product.name}» (pide ${l.qty}, exist. ${l.product.stock})`
        )
        .join("; ");
      setErr(`Existencia insuficiente — ${detail}`);
      return;
    }
    setCheckoutMode(mode);
    setCheckoutAmount("");
    setCheckoutReference("");
    setCheckoutOpen(true);
    setTimeout(() => {
      if (isNonCashImmediateSaleTerm(terms)) {
        (document.getElementById("touch-checkout-confirm-btn") as HTMLButtonElement | null)?.focus();
      } else {
        checkoutAmountRef.current?.focus();
      }
    }, 80);
  }

  const clearLines = useCallback(() => {
    setLines([]);
    setErr("");
  }, []);

  async function confirmCheckout() {
    if (!token || !user || !organization || lines.length === 0 || busy) return;
    setErr("");
    if (!lines.some((l) => l.qty > 0)) {
      setErr("Indique una cantidad mayor que cero en al menos una línea.");
      return;
    }
    // Igual que venta estándar: un pago al contado menor al total dejaría un faltante en caja. Vacío = pago exacto.
    const received = Number(checkoutAmount);
    const transfer = terms === "TRANSFERENCIA";
    if (transfer && !checkoutReference.trim()) {
      setErr("Escriba el número de la transferencia.");
      return;
    }
    if (!isCreditSaleTerm(terms) && !isNonCashImmediateSaleTerm(terms) && checkoutAmount.trim() !== "" && received < totals.total) {
      setErr(`Cantidad recibida insuficiente: faltan ${formatMoney(sym, totals.total - received)} para completar la factura.`);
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
        customers,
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
          setCustomers((prev) => [...prev, created]);
          setCustomerId(created.id);
        }
      } catch (e) {
        if (!isOfflineError(e)) throw e; // sin red: la venta sigue; el cambio de cliente se omite
      }
      const body = {
        customerId: saleCustomerId,
        terms,
        priceTier,
        notes: notes.trim() || undefined,
        sellerName: sellerName.trim() || undefined,
        cashSessionId: cashSessionId || undefined,
        // En crédito el cobro muestra el saldo con lo escrito en "Cantidad": ese monto es el abono si no se puso en los datos de la venta.
        paid: isCreditSaleTerm(terms) ? Number(paid) || Number(checkoutAmount) || 0 : undefined,
        paymentReference: transfer ? checkoutReference.trim() : undefined,
        // Efectivo entregado: la factura imprime EFECTIVO y CAMBIO.
        amountTendered: (terms === "CONTADO" || terms === "EFECTIVO") && checkoutAmount.trim() !== "" ? received : undefined,
        saleDate: (saleDateManual ? documentSaleDate : new Date()).toISOString(),
        lines: lines
          .filter((l) => l.qty > 0)
          .map((l) => ({
            productId: l.productId,
            qty: l.qty,
            unitPrice: l.unitPrice,
            discountPercent: l.discountPercent,
          })),
      };
      const res = await submitSale<Sale>(body, { token, userId: user.id, organizationId: organization.id });

      setCheckoutOpen(false);
      setShowCart(false);

      if (res.offline) {
        showToast("Sin conexión: venta guardada y se enviará al reconectar.", "success");
      } else if (checkoutMode === "print") {
        showToast("Factura guardada. Aparecerá el cuadro de impresión.", "print");
        printSaleTicketInHiddenFrame(res.sale.id);
      } else if (!isCreditSaleTerm(terms) && posBehavior.immediateSaleDocument === "comprobante") {
        showToast("Factura guardada correctamente", "success");
        navigate(`/ventas/${res.sale.id}/comprobante`);
      } else if (!isCreditSaleTerm(terms) && posBehavior.immediateSaleDocument === "ticket") {
        showToast("Factura guardada correctamente", "success");
        navigate(`/ventas/${res.sale.id}/ticket${posBehavior.autoPrintImmediateSale ? "?print=1" : ""}`);
      } else {
        showToast("Factura guardada correctamente", "success");
      }

      setLines([]);
      setPaid("");
      setNotes("");
      setSellerName("");
      setDocumentSaleDate(new Date());
      setSaleDateManual(false);
      setTerms(allowedSaleTermOptions[0]?.value ?? "CONTADO");
      setErr("");

      if (token) {
        apiFetch<Customer[]>("/api/customers", { token }).then((list) => {
          setCustomers(list);
          const def = defaultSaleCustomer(list);
          if (def) applyCustomer(def);
          else {
            // Sin «Consumidor final» registrado: la siguiente venta va sin cliente, no al de la anterior.
            setCustomerId("");
            setCustomerName("");
            setCustomerAddress("");
            setCustomerPhone("");
            setCustomerTaxId("");
          }
        }).catch(() => {});
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Error");
      if (e instanceof ApiError && e.code === "CASH_SESSION_REQUIRED") {
        setCheckoutOpen(false);
        void refreshCashSession();
      }
    } finally {
      setBusy(false);
    }
  }

  const saleInfoPanel = (
    <div className="space-y-3">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <Field label="Nº factura" className="min-w-0" compact>
          <Input
            readOnly
            tabIndex={-1}
            value="—"
            className="!h-9 cursor-default bg-pf-primary-soft/25 px-2 py-0 text-sm tabular-nums text-pf-text"
            title="Se asignará al guardar"
          />
        </Field>
        <Field label="Términos" className="min-w-0" compact>
          <Select
            value={terms}
            onChange={(e) => setTerms(e.target.value)}
            className="w-full min-w-0"
          >
            <SaleTermsOptions options={allowedSaleTermOptions} value={terms} />
          </Select>
        </Field>
      </div>

      <div>
        <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] font-semibold text-pf-text-tertiary">Fecha</span>
          {user?.role === "admin" && <Button
            type="button"
            variant="ghost"
            className="h-7 min-h-0 shrink-0 gap-1 px-2 py-0 text-[11px] font-semibold text-pf-primary"
            title="Cambiar fecha y hora del documento"
            onClick={() => {
              setSaleDateDraft(toDatetimeLocalValue(documentSaleDate));
              setSaleDatePickerOpen(true);
            }}
          >
            <CalendarClock className="h-3 w-3 shrink-0" strokeWidth={2} aria-hidden />
            Editar fecha
          </Button>}
        </div>
        <div className="flex min-h-[2.25rem] items-center rounded-[var(--radius-pf)] border border-pf-border bg-pf-surface-elevated px-3 text-sm font-semibold tabular-nums text-pf-text shadow-[var(--pf-control-shadow)]">
          {saleDateDisplayStr}
        </div>
      </div>

      <Field label="Cliente" className="min-w-0" compact>
        <Select
          value={customerId}
          onChange={(e) => {
            const c = customers.find((x) => x.id === e.target.value);
            if (c) applyCustomer(c);
            else {
              setCustomerId(e.target.value);
              setCustomerName("");
              setCustomerAddress("");
              setCustomerPhone("");
              setCustomerTaxId("");
            }
          }}
          className="w-full min-w-0"
        >
          <option value="">Seleccione cliente…</option>
          {customers.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
      </Field>

      <Field label="Nombre / razón social" className="min-w-0" compact>
        <Input
          value={customerName}
          onChange={(e) => setCustomerName(e.target.value)}
          placeholder="Consumidor final"
          className="px-3 py-2 text-sm"
        />
      </Field>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <Field label="DIR" className="min-w-0" compact>
          <Input
            value={customerAddress}
            onChange={(e) => setCustomerAddress(e.target.value)}
            placeholder="Dirección"
            className="px-3 py-2 text-sm"
          />
        </Field>
        <Field label="TEL" className="min-w-0" compact>
          <Input
            value={customerPhone}
            onChange={(e) => setCustomerPhone(e.target.value)}
            placeholder="Teléfono"
            className="px-3 py-2 text-sm"
          />
        </Field>
        <Field label="RTN" className="min-w-0" compact>
          <Input
            value={customerTaxId}
            onChange={(e) => setCustomerTaxId(e.target.value)}
            placeholder="RTN"
            className="px-3 py-2 text-sm"
          />
        </Field>
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <Field label="Lista de precios" className="min-w-0" compact>
          <Select
            value={priceTier}
            onChange={(e) => setPriceTier(Number(e.target.value))}
            className="w-full min-w-0"
          >
            <option value={1}>Precio 1</option>
            <option value={2}>Precio 2</option>
            <option value={3}>Precio 3</option>
            <option value={4}>Precio 4</option>
          </Select>
        </Field>
        {isCreditSaleTerm(terms) ? (
          <Field label="Abono inicial" className="min-w-0" compact>
            <Input
              type="number"
              step="any"
              value={paid}
              onChange={(e) => setPaid(e.target.value)}
              className="px-3 py-2 text-sm"
            />
          </Field>
        ) : null}
      </div>

      <Field label={posBehavior.requireSeller ? "Vendedor" : "Vendedor (opc.)"} className="min-w-0" compact>
        <SellerPicker value={sellerName} onChange={setSellerName} required={posBehavior.requireSeller} fallbackName={user?.displayName?.trim() || user?.username?.trim() || undefined} className="!h-9 !min-h-9 !py-0" buttonClassName="size-9" />
      </Field>
      <Field label="Notas (opc.)" className="min-w-0" compact>
        <Input
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Opcional"
          className="px-3 py-2 text-sm"
        />
      </Field>

      {isCreditSaleTerm(terms) ? (
        <p className="text-xs font-medium text-pf-muted">Cliente obligatorio para crédito.</p>
      ) : null}
    </div>
  );

  const cartPanel = (
    <div className="space-y-4">
      <button
        type="button"
        onClick={() => setSaleInfoOpen(true)}
        className="flex w-full items-center gap-3 rounded-xl border border-pf-border bg-pf-surface/50 px-3.5 py-2.5 text-left transition-colors hover:border-pf-border-strong hover:bg-pf-surface focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--pf-primary-mid)]"
      >
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-pf-text">
            {customerName.trim() || "Consumidor final"}
          </span>
          <span className="mt-0.5 block truncate text-xs text-pf-text-tertiary">
            {termsLabel} · Precio {priceTier} · {saleDateDisplayStr}
          </span>
        </span>
        <span className="shrink-0 text-xs font-semibold text-pf-primary-hover">Cambiar</span>
      </button>

      {user?.role === "admin" && cashSessions.length > 0 && (
        <div className="space-y-1.5">
          <label className="block text-[11px] font-semibold uppercase tracking-[0.06em] text-pf-text-tertiary">
            Caja de registro
          </label>
          <Select
            value={cashSessionId}
            onChange={(e) => setCashSessionId(e.target.value)}
            className="!h-9 !min-h-9 w-full text-xs"
          >
            {cashSessions.map((session) => (
              <option key={session.id} value={session.id}>
                {session.user.displayName} (@{session.user.username})
              </option>
            ))}
          </Select>
        </div>
      )}

      <div className="divide-y divide-[var(--pf-border-soft)] overflow-y-auto rounded-xl border border-pf-border bg-pf-surface/35 text-sm lg:max-h-[calc(100dvh-29rem)]">
        {lines.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 px-4 py-10 text-center">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-pf-surface text-pf-muted">
              <ShoppingCart className="h-5 w-5" strokeWidth={1.75} aria-hidden />
            </span>
            <p className="text-sm font-medium text-pf-text-secondary">Carrito vacío</p>
            <p className="text-xs text-pf-muted">Toque cualquier producto para agregarlo.</p>
          </div>
        ) : (
          lines.map((l, i) => (
            <div key={l.productId} className="bg-pf-surface-elevated px-3 py-2.5">
              <div className="flex items-baseline justify-between gap-2">
                <p className="min-w-0 flex-1 truncate text-sm font-semibold text-pf-text">{l.product.name}</p>
                <p className="shrink-0 text-sm font-semibold tabular-nums text-pf-text">
                  {formatMoney(sym, l.qty * l.unitPrice)}
                </p>
              </div>
              <div className="mt-1.5 flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => updateLineQty(i, -1)}
                  aria-label={`Quitar uno de ${l.product.name}`}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-pf-border bg-pf-surface-elevated text-pf-text-tertiary transition-colors hover:bg-pf-surface touch-manipulation focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--pf-primary-mid)]"
                >
                  <Minus className="h-4 w-4" strokeWidth={2.5} aria-hidden />
                </button>
                <span className="w-9 shrink-0 text-center text-sm font-semibold tabular-nums text-pf-text">{l.qty}</span>
                <button
                  type="button"
                  onClick={() => updateLineQty(i, 1)}
                  aria-label={`Agregar uno de ${l.product.name}`}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-pf-border bg-pf-surface-elevated text-pf-text-tertiary transition-colors hover:bg-pf-surface touch-manipulation focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--pf-primary-mid)]"
                >
                  <Plus className="h-4 w-4" strokeWidth={2.5} aria-hidden />
                </button>
                <span className="min-w-0 flex-1 truncate text-xs tabular-nums text-pf-text-tertiary">
                  × {formatMoney(sym, l.unitPrice)}
                </span>
                <button
                  type="button"
                  onClick={() => removeLine(i)}
                  aria-label={`Quitar ${l.product.name} de la venta`}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-pf-danger transition-colors hover:bg-pf-danger-soft touch-manipulation focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--pf-primary-mid)]"
                >
                  <Trash2 className="h-4 w-4" strokeWidth={2} aria-hidden />
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      <div className="space-y-1.5 border-t border-[var(--pf-border-soft)] pt-3">
        <div className="flex justify-between text-sm text-pf-text-tertiary">
          <span>Subtotal</span>
          <span className="tabular-nums text-pf-text-secondary">{formatMoney(sym, totals.subtotal)}</span>
        </div>
        <div className="flex justify-between text-sm text-pf-text-tertiary">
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

      {err && (
        <p className="rounded-xl border border-pf-danger-soft bg-pf-danger-soft px-3 py-2 text-sm font-medium text-pf-danger">
          {err}
        </p>
      )}

      <div className="space-y-2">
        <Button
          type="button"
          className="min-h-12 w-full rounded-xl text-base font-bold"
          onClick={() => openCheckout("print")}
          disabled={busy || !hasBillableLines}
        >
          <Printer className="h-5 w-5 shrink-0" strokeWidth={2} aria-hidden />
          Cobrar e imprimir
        </Button>
        <Button
          type="button"
          variant="secondary"
          className="min-h-10 w-full rounded-xl text-sm"
          onClick={() => openCheckout("save")}
          disabled={busy || !hasBillableLines}
        >
          <Save className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
          Cobrar sin imprimir
        </Button>
      </div>
    </div>
  );

  useLayoutEffect(() => {
    setSaleToolbar?.(null);
    return () => setSaleToolbar?.(null);
  }, [setSaleToolbar]);

  return (
    <div className="space-y-4 pb-28 pf-safe-page lg:pb-4">
      {/* Toast notification */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed left-1/2 top-4 z-[100] flex items-center gap-2.5 rounded-[var(--radius-pf)] border px-5 py-3 shadow-[var(--pf-shadow-warm-md)] ${
            toast.kind === "print"
              ? "border-pf-info-soft bg-pf-info-soft text-pf-info"
              : "border-pf-success-soft bg-pf-success-soft text-pf-success"
          }`}
          style={{ transform: "translateX(-50%)", animation: "toast-in 0.3s ease-out" }}
        >
          {toast.kind === "print" ? (
            <Printer className="h-5 w-5 shrink-0" strokeWidth={2} />
          ) : (
            <CheckCircle2 className="h-5 w-5 shrink-0" strokeWidth={2} />
          )}
          <span className="text-sm font-semibold">{toast.message}</span>
        </div>
      )}

      {cashRequiredLoading ? (
        <div className="rounded-xl border border-pf-border bg-pf-surface-elevated p-6 text-center shadow-sm">
          <p className="text-sm font-semibold text-pf-text">Verificando caja abierta…</p>
          <p className="mt-1 text-sm text-pf-muted">Un momento antes de iniciar la venta táctil.</p>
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
      <>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_360px] xl:grid-cols-[minmax(0,1fr)_395px]">
        {/* Catalogo de productos */}
        <div className="min-w-0 space-y-4">
          <div className="flex items-center gap-2.5">
            <div className="relative min-w-0 flex-1">
              <Search
                className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-pf-muted"
                strokeWidth={2}
                aria-hidden
              />
              <Input
                ref={searchInputRef}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar producto por nombre, SKU o código…"
                aria-label="Buscar producto"
                className="!h-11 !rounded-xl !pl-10 text-sm bg-pf-surface-elevated"
              />
            </div>
            <Link to="/venta" className="shrink-0">
              <Button variant="secondary" type="button" className="min-h-11 rounded-xl" title="Cambiar a venta estándar">
                <Monitor className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                <span className="hidden sm:inline">Venta estándar</span>
                <span className="sr-only sm:hidden">Venta estándar</span>
              </Button>
            </Link>
          </div>

          {favorites.length > 0 && (
            <div className="space-y-2">
              <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-pf-text-tertiary">
                <Star className="h-3.5 w-3.5 text-pf-warning" fill="currentColor" strokeWidth={0} />
                Favoritos
              </p>
              <div className="flex gap-2.5 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [-webkit-overflow-scrolling:touch]">
                {favorites.map((p) => {
                  const outOfStock = posBehavior.showStockWhileSelling && tracksStock(p) && p.stock <= 0;
                  const cartQty = qtyByProductId.get(p.id) ?? 0;
                  return (
                    <div key={p.id} className="relative w-[176px] shrink-0">
                      <button
                        type="button"
                        onClick={() => addProduct(p)}
                        className={`flex min-h-[84px] w-full flex-col justify-between rounded-xl border p-3 pr-10 text-left transition-all touch-manipulation focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--pf-primary-mid)] ${
                          outOfStock
                            ? "border-pf-danger-soft bg-pf-danger-soft/50"
                            : cartQty > 0
                              ? "border-pf-primary bg-pf-primary-soft/60 shadow-[inset_0_0_0_1px_var(--pf-primary)]"
                              : "border-pf-border bg-pf-surface-elevated shadow-[var(--pf-shadow-warm-sm)] hover:border-pf-border-strong hover:bg-pf-surface/50"
                        }`}
                      >
                        <span className="block line-clamp-2 text-sm font-semibold leading-snug text-pf-text">{p.name}</span>
                        <span className="mt-1.5 block text-sm font-bold tabular-nums text-pf-primary-hover">
                          {formatMoney(sym, resolveProductUnitPrice(p, 1, priceTier))}
                        </span>
                      </button>
                      {cartQty > 0 ? (
                        <>
                          <span className="absolute right-2 top-2 flex min-h-6 min-w-6 items-center justify-center rounded-full bg-pf-primary px-1.5 text-xs font-semibold tabular-nums text-[color:var(--pf-primary-foreground)] shadow-sm">
                            {cartQty}
                          </span>
                          <button
                            type="button"
                            onClick={() => removeOneProduct(p.id)}
                            aria-label={`Quitar uno de ${p.name}`}
                            title="Quitar uno"
                            className="absolute bottom-2 right-2 flex h-8 w-8 items-center justify-center rounded-lg border border-pf-border bg-pf-surface-elevated text-pf-danger shadow-sm transition-colors hover:bg-pf-danger-soft touch-manipulation focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--pf-primary-mid)]"
                          >
                            <Minus className="h-3.5 w-3.5" strokeWidth={2.5} aria-hidden />
                          </button>
                        </>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-3 xl:grid-cols-4">
            {filtered.map((p) => {
              const outOfStock = posBehavior.showStockWhileSelling && tracksStock(p) && p.stock <= 0;
              const isFav = favIds.includes(p.id);
              const cartQty = qtyByProductId.get(p.id) ?? 0;
              return (
                <div key={p.id} className="relative">
                  <button
                    type="button"
                    onClick={() => addProduct(p)}
                    className={`flex min-h-[112px] w-full flex-col rounded-xl border p-3.5 pr-10 text-left transition-all touch-manipulation focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--pf-primary-mid)] ${
                      outOfStock
                        ? "border-pf-danger-soft bg-pf-danger-soft/50"
                        : cartQty > 0
                          ? "border-pf-primary bg-pf-primary-soft/60 shadow-[inset_0_0_0_1px_var(--pf-primary)]"
                          : "border-pf-border bg-pf-surface-elevated shadow-[var(--pf-shadow-warm-sm)] hover:border-pf-border-strong hover:bg-pf-surface/50"
                    }`}
                  >
                    <span className="line-clamp-2 text-sm font-semibold leading-snug text-pf-text">{p.name}</span>
                    {p.productType === "SERVICIO" ? null : p.productType === "KIT" ? (
                      <span className="mt-1 text-[11px] font-medium text-pf-info">Combo</span>
                    ) : posBehavior.showStockWhileSelling ? (
                      <span className={`mt-1 text-[11px] font-medium ${p.stock <= 5 ? "text-pf-warning" : "text-pf-muted"}`}>
                        {outOfStock ? "Sin existencia" : `Stock ${p.stock}`}
                      </span>
                    ) : null}
                    <span className="mt-auto block pt-2.5 text-base font-bold tabular-nums text-pf-text">
                      {formatMoney(sym, resolveProductUnitPrice(p, 1, priceTier))}
                    </span>
                    {cartQty > 0 ? (
                      <span className="mt-1 inline-flex w-fit items-center rounded-full bg-pf-primary px-2 py-0.5 text-[11px] font-semibold tabular-nums text-[color:var(--pf-primary-foreground)]">
                        En carrito: {cartQty}
                      </span>
                    ) : null}
                  </button>
                  {cartQty > 0 ? (
                    <button
                      type="button"
                      onClick={() => removeOneProduct(p.id)}
                      aria-label={`Quitar uno de ${p.name}`}
                      title="Quitar uno"
                      className="absolute bottom-2.5 right-2.5 flex h-8 w-8 items-center justify-center rounded-lg border border-pf-border bg-pf-surface-elevated text-pf-danger shadow-sm transition-colors hover:bg-pf-danger-soft touch-manipulation focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--pf-primary-mid)]"
                    >
                      <Minus className="h-3.5 w-3.5" strokeWidth={2.5} aria-hidden />
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => toggleFavorite(p.id)}
                    aria-pressed={isFav}
                    aria-label={isFav ? `Quitar ${p.name} de favoritos` : `Marcar ${p.name} como favorito`}
                    title={isFav ? "Quitar de favoritos" : "Marcar como favorito"}
                    className={`absolute right-1.5 top-1.5 flex h-8 w-8 items-center justify-center rounded-lg transition-colors touch-manipulation focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--pf-primary-mid)] ${
                      isFav ? "text-pf-warning" : "text-pf-border-strong hover:text-pf-muted"
                    }`}
                  >
                    <Star className="h-4 w-4" fill={isFav ? "currentColor" : "none"} strokeWidth={2} aria-hidden />
                  </button>
                </div>
              );
            })}
          </div>
          {filtered.length === 0 && (
            <div className="rounded-2xl border border-pf-border bg-pf-surface-elevated py-12 text-center text-sm text-pf-muted">
              No se encontraron productos
            </div>
          )}
        </div>

        {/* Desktop cart sidebar */}
        <aside id="touch-sale-cart" className="hidden h-fit lg:sticky lg:top-[7rem] lg:block" aria-label="Carrito">
          <div className="rounded-2xl border border-pf-border bg-pf-surface-elevated p-4 sm:p-5 shadow-[var(--pf-shadow-warm-sm)]">
            <div className="mb-3 flex items-center justify-between gap-2">
              <p className="flex items-center gap-2 text-sm font-semibold text-pf-text">
                <ShoppingCart className="h-4 w-4 text-pf-primary-hover" strokeWidth={2} aria-hidden />
                Carrito
                {cartLineCount > 0 ? (
                  <span className="rounded-full bg-pf-primary-soft px-2 py-0.5 text-xs font-semibold tabular-nums text-[color:var(--pf-sale-tab-ink)]">
                    {cartLineCount}
                  </span>
                ) : null}
              </p>
              {lines.length > 0 ? (
                <button
                  type="button"
                  onClick={() => setConfirmClearOpen(true)}
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-pf-text-tertiary transition hover:bg-pf-danger-soft hover:text-pf-danger"
                  title="Vaciar carrito"
                >
                  <Eraser className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
                  Vaciar
                </button>
              ) : null}
              <ConfirmDialog
                open={confirmClearOpen}
                title="¿Vaciar el carrito?"
                confirmLabel="Vaciar carrito"
                onConfirm={clearLines}
                onClose={() => setConfirmClearOpen(false)}
              >
                Se quitarán {lines.length} {lines.length === 1 ? "producto" : "productos"}. No se puede deshacer.
              </ConfirmDialog>
            </div>
            {cartPanel}
          </div>
        </aside>
      </div>

      {/* Mobile bottom bar */}
      <div className="fixed inset-x-0 bottom-[max(0.5rem,env(safe-area-inset-bottom))] z-30 px-3 lg:hidden">
        <div className="mx-auto flex w-full max-w-xl items-center gap-3 rounded-[var(--radius-pf)] border border-pf-border bg-pf-surface-elevated p-2.5 shadow-[var(--pf-shadow-warm-xl)]">
          <div className="min-w-0 flex-1 pl-1">
            <p className="truncate text-[11px] font-semibold text-pf-muted">
              {cartLineCount} {cartLineCount === 1 ? "línea" : "líneas"}
            </p>
            <p className="truncate text-xl font-semibold tabular-nums text-pf-text">{formatMoney(sym, totals.total)}</p>
          </div>
          <Button type="button" className="min-h-12 shrink-0" onClick={() => setShowCart(true)}>
            <ShoppingCart className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
            Ver carrito
          </Button>
        </div>
      </div>

      {/* Mobile cart drawer */}
      {showCart && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 pf-mobile-menu-scrim" onClick={() => setShowCart(false)} />
          <div className="absolute inset-y-0 right-0 flex w-full max-w-md flex-col pf-mobile-drawer-shell overflow-y-auto">
            <div className="sticky top-0 z-10 flex items-center justify-between pf-mobile-drawer-head px-4 py-3">
              <p className="flex items-center gap-2 text-sm font-semibold text-pf-text">
                <ShoppingCart className="h-4 w-4 text-pf-primary-hover" strokeWidth={2} />
                Carrito ({cartLineCount})
              </p>
              <button
                type="button"
                onClick={() => setShowCart(false)}
                className="flex h-9 w-9 items-center justify-center rounded-lg text-pf-text-tertiary hover:bg-pf-surface-muted touch-manipulation"
              >
                <X className="h-5 w-5" strokeWidth={2} />
              </button>
            </div>
            <div className="flex-1 p-4">
              {cartPanel}
            </div>
          </div>
        </div>
      )}
      </>
      )}

      {/* Datos del documento: fuera del carrito para no tapar el total */}
      <Modal
        open={saleInfoOpen}
        title="Datos de la venta"
        onClose={() => setSaleInfoOpen(false)}
        maxWidthClass="sm:max-w-lg"
      >
        {saleInfoPanel}
        <div className="mt-4 flex justify-end">
          <Button type="button" onClick={() => setSaleInfoOpen(false)}>
            Listo
          </Button>
        </div>
      </Modal>

      {/* Checkout confirmation modal */}
      <Modal
        open={checkoutOpen}
        title={isNonCashImmediateSaleTerm(terms) ? nonCashCheckoutCopy(terms).title : "Cobrar Factura"}
        onClose={() => setCheckoutOpen(false)}
        maxWidthClass="sm:max-w-md"
      >
        {(() => {
          const nonCashCheckout = isNonCashImmediateSaleTerm(terms);
          const nonCashCopy = nonCashCheckoutCopy(terms);
          const total = totals.total;
          const received = Number(checkoutAmount) || 0;
          const cambio = Math.max(0, received - total);
          const saldo = Math.max(0, total - received);
          return (
            <div className="space-y-4">
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-4 rounded-xl border border-pf-border bg-pf-primary-soft/25 px-4 py-3">
                  <span className="text-sm font-semibold text-pf-text-tertiary">Total</span>
                  <span className="text-2xl font-semibold tabular-nums tracking-tight text-pf-text">
                    {formatMoney(sym, total)}
                  </span>
                </div>

                {terms === "TRANSFERENCIA" ? (
                  <div className="space-y-1.5">
                    <label htmlFor="checkout-reference-touch" className="text-sm font-semibold text-pf-text-tertiary">
                      Número de transferencia
                    </label>
                    <Input
                      ref={checkoutAmountRef}
                      id="checkout-reference-touch"
                      className="text-lg font-semibold"
                      value={checkoutReference}
                      maxLength={60}
                      onChange={(e) => setCheckoutReference(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          if (!busy) void confirmCheckout();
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
                  <>
                    <div className="flex items-center justify-between gap-4 rounded-xl border-2 border-pf-primary/40 bg-pf-surface-elevated px-4 py-3">
                      <label htmlFor="checkout-amount-touch" className="text-sm font-semibold text-pf-text-tertiary">
                        Cantidad
                      </label>
                      <Input
                        ref={checkoutAmountRef}
                        id="checkout-amount-touch"
                        type="number"
                        step="any"
                        min={0}
                        className="max-w-[180px] text-right text-xl font-semibold"
                        value={checkoutAmount}
                        onChange={(e) => setCheckoutAmount(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            if (!busy) void confirmCheckout();
                          }
                        }}
                        placeholder={total.toFixed(2)}
                        autoComplete="off"
                      />
                    </div>

                    <div className={`flex items-center justify-between gap-4 rounded-xl border px-4 py-3 ${
                      cambio > 0
                        ? "border-pf-success-soft bg-pf-success-soft/40"
                        : "border-pf-border bg-pf-surface-elevated"
                    }`}>
                      <span className="text-sm font-semibold text-pf-text-tertiary">Cambio</span>
                      <span className={`text-xl font-semibold tabular-nums ${cambio > 0 ? "text-pf-success" : "text-pf-text-tertiary"}`}>
                        {formatMoney(sym, cambio)}
                      </span>
                    </div>

                    <div className={`flex items-center justify-between gap-4 rounded-xl border px-4 py-3 ${
                      saldo > 0
                        ? "border-pf-warning-soft bg-pf-warning-soft/40"
                        : "border-pf-border bg-pf-surface-elevated"
                    }`}>
                      <span className="text-sm font-semibold text-pf-text-tertiary">Saldo</span>
                      <span className={`text-xl font-semibold tabular-nums ${saldo > 0 ? "text-pf-warning" : "text-pf-text-tertiary"}`}>
                        {formatMoney(sym, saldo)}
                      </span>
                    </div>
                  </>
                )}
              </div>

              {err && <p className="text-sm font-medium text-pf-danger">{err}</p>}

              <Button
                id="touch-checkout-confirm-btn"
                type="button"
                className="w-full min-h-12 gap-3 text-base"
                onClick={() => void confirmCheckout()}
                disabled={busy}
              >
                {checkoutMode === "print" ? (
                  <Printer className="h-5 w-5 shrink-0" strokeWidth={2} />
                ) : (
                  <CheckCircle2 className="h-5 w-5 shrink-0" strokeWidth={2.5} />
                )}
                {busy
                  ? "Guardando…"
                  : nonCashCheckout
                    ? checkoutMode === "print"
                      ? `${nonCashCopy.cta} e imprimir`
                      : nonCashCopy.cta
                    : checkoutMode === "print"
                      ? "Cobrar e imprimir"
                      : "Cobrar sin imprimir"}
              </Button>

              {checkoutMode === "print" && (
                <p className="flex items-center justify-center gap-1.5 text-xs text-pf-muted">
                  <Printer className="h-3.5 w-3.5" />
                  Se imprimirá el ticket automáticamente
                </p>
              )}
            </div>
          );
        })()}
      </Modal>

      <Modal
        open={saleDatePickerOpen}
        title="Fecha y hora del documento"
        onClose={() => setSaleDatePickerOpen(false)}
      >
        <p className="mb-3 text-sm text-pf-muted">
          Esta fecha se guardará en la factura al cobrar (informes y caja la usan como fecha de venta).
        </p>
        <Input
          type="datetime-local"
          value={saleDateDraft}
          onChange={(e) => setSaleDateDraft(e.target.value)}
          className="w-full min-h-[44px] max-w-md"
        />
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <Button type="button" variant="ghost" onClick={() => setSaleDatePickerOpen(false)}>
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
    </div>
  );
}
